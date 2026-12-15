// Admin section for the SMS4You integration. Test mode only: numbers bought
// here are paid from the shop's SMS4You balance; buyers are never charged.
import { useEffect, useState } from "react";
import { api, ApiError, newKey } from "../api";
import { dateTime } from "../format";
import { usd } from "../money";
import { Copy, Notice, Rows, Sheet, toast } from "../ui/kit";
import { confirmDialog } from "../tg";
import { Pager, useLoad } from "./Admin";

type Sub = "status" | "catalog" | "orders" | "errors" | "markup";
const SUBS: { id: Sub; label: string }[] = [
  { id: "status", label: "Подключение" }, { id: "catalog", label: "Каталог и цены" }, { id: "orders", label: "Заказы" },
  { id: "errors", label: "Ошибки" }, { id: "markup", label: "Наценка" },
];

const SMS_STATUS: Record<string, string> = {
  creating: "Покупка номера", waiting: "Ждёт SMS", received: "SMS получено", retrying_sms: "Повторное SMS",
  completed: "Завершён", cancelled: "Отменён", expired: "Истёк", failed: "Ошибка",
};
const SMS_CLASS: Record<string, string> = {
  creating: "processing", waiting: "processing", received: "completed", retrying_sms: "processing",
  completed: "completed", cancelled: "refunded", expired: "refunded", failed: "refunded",
};
const HOOK_STATUS: Record<string, string> = { received: "Принят", processed: "Обработан", ignored: "Пропущен", failed: "Сбой" };
const money4 = (v: number | string | null | undefined) => (v == null ? "—" : `$${Number(v).toFixed(4).replace(/0{1,2}$/, "")}`);

export function SmsAdmin() {
  const [sub, setSub] = useState<Sub>("status");
  return (
    <>
      <div className="chips scroll band">
        {SUBS.map((s) => <button key={s.id} className={s.id === sub ? "chip on" : "chip"} onClick={() => setSub(s.id)}>{s.label}</button>)}
      </div>
      {sub === "status" && <SmsStatus />}
      {sub === "catalog" && <SmsCatalog />}
      {sub === "orders" && <SmsOrders />}
      {sub === "errors" && <SmsErrors />}
      {sub === "markup" && <SmsMarkup />}
    </>
  );
}

// ------------------------------------------------------------ status
interface Limits { sms?: { max_active?: number; active?: number; blocked?: boolean } }
interface SmsOverview {
  configured: boolean; webhookSecretSet: boolean; webhookUrl: string; salesEnabled: boolean;
  account: { name: string; balance: number; currency: string; discountPercent: number; limits: Limits | null } | null;
  accountError: string | null; activeOrders: number; orders24h: number; errors24h: number; catalogServices: number;
  lastWebhook: { event: string; status: string; received_at: string; error: string | null } | null;
}

function TestModeNote() {
  return <p className="alert">Тестовый режим — продажи покупателям выключены. Номера покупаются только из админки и оплачиваются с баланса SMS4You; балансы покупателей не трогаются.</p>;
}

function SmsStatus() {
  const { data, error, reload } = useLoad<SmsOverview>("/admin/sms/overview");
  const hooks = useLoad<{ deliveries: { delivery_id: string; event: string; status: string; error: string | null; attempts: number; received_at: string }[] }>("/admin/sms/webhooks");
  const [diag, setDiag] = useState<{ ok: boolean; ms: number; status?: number | null; detail: string } | null>(null);
  const [busy, setBusy] = useState(false);
  if (error) return <Notice title="Ошибка" text={error.message} action="Повторить" onAction={reload} />;
  if (!data) return <Rows n={3} />;
  const a = data.account;
  const lim = a?.limits?.sms;
  return (
    <>
      <section className="band"><TestModeNote /></section>
      <section className="band">
        <span className="muted small">Баланс SMS4You{a?.name ? ` · ${a.name}` : ""}</span>
        {a ? <div className="lzt-balance">{money4(a.balance)}</div> : (
          <div className="alert">{data.configured ? `Нет связи: ${data.accountError}` : "Секрет SMS4YOU_API_TOKEN не задан в Supabase"}</div>
        )}
        <dl className="specs">
          <div><dt>Подключение</dt><dd className={a ? "pos" : "neg"}>{a ? "работает" : "нет"}</dd></div>
          {a && a.discountPercent > 0 && <div><dt>Скидка поставщика</dt><dd>{a.discountPercent}%</dd></div>}
          {lim && <div><dt>Активных номеров у SMS4You</dt><dd>{lim.active ?? 0} из {lim.max_active ?? "—"}{lim.blocked ? " · покупки заблокированы" : ""}</dd></div>}
          <div><dt>Активных заказов магазина</dt><dd>{data.activeOrders}</dd></div>
          <div><dt>Заказов за сутки</dt><dd>{data.orders24h}</dd></div>
          <div><dt>Ошибок API за сутки</dt><dd className={data.errors24h ? "neg" : ""}>{data.errors24h}</dd></div>
          <div><dt>Сервисов в каталоге</dt><dd>{data.catalogServices || "каталог не загружен"}</dd></div>
        </dl>
        <div className="row-actions">
          <button className="btn ghost" disabled={busy} onClick={async () => {
            setBusy(true);
            try { setDiag(await api("/admin/sms/diagnose", { method: "POST" })); reload(); }
            catch (e) { toast((e as ApiError).message, "err"); } finally { setBusy(false); }
          }}>{busy ? "Проверяем…" : "Проверить связь"}</button>
          <button className="btn ghost" onClick={() => { reload(); hooks.reload(); }}>Обновить</button>
        </div>
        {diag && <p className={diag.ok ? "small pos" : "small neg"}>{diag.ok ? "Связь есть" : "Нет связи"} · {(diag.ms / 1000).toFixed(1)} с · {diag.detail}</p>}
      </section>
      <section className="band">
        <h2>Webhook</h2>
        <p className="small muted">Вставьте этот адрес в разделе Webhooks личного кабинета SMS4You и отметьте события activation.sms.received и activation.status.changed. Секрет подписи (whsec_…) добавьте в Supabase как SMS4YOU_WEBHOOK_SECRET.</p>
        <pre className="body">{data.webhookUrl}</pre>
        <Copy value={data.webhookUrl} label="Скопировать адрес" />
        <dl className="specs">
          <div><dt>Секрет подписи</dt><dd className={data.webhookSecretSet ? "pos" : "neg"}>{data.webhookSecretSet ? "задан" : "не задан — webhook отклоняется"}</dd></div>
          <div><dt>Последний webhook</dt><dd>{data.lastWebhook ? `${data.lastWebhook.event} · ${HOOK_STATUS[data.lastWebhook.status] ?? data.lastWebhook.status} · ${dateTime(data.lastWebhook.received_at)}` : "ещё не приходил"}</dd></div>
        </dl>
        <p className="small muted">Без webhook магазин всё равно узнаёт о SMS: сервер раз в минуту опрашивает активные заказы.</p>
        {hooks.data && hooks.data.deliveries.length > 0 && (
          <div className="list flush">
            {hooks.data.deliveries.slice(0, 10).map((d) => (
              <div key={d.delivery_id} className="row static">
                <div className="row-main">
                  <div className="row-title">{d.event}</div>
                  <div className="row-meta"><span className="tag">{HOOK_STATUS[d.status] ?? d.status}</span><span className="muted">{dateTime(d.received_at)}{d.attempts > 1 ? ` · попыток ${d.attempts}` : ""}{d.error ? ` · ${d.error}` : ""}</span></div>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </>
  );
}

// ----------------------------------------------------------- catalog
interface SmsService { service_id: number; name: string; ident: string | null; disabled: boolean }
interface PriceRow { countryId: number; country: string; phoneCode: string | null; inStock: number; cost: number | null; costRaw: string | null; price: number | null; disabled: boolean }

function SmsCatalog() {
  const [q, setQ] = useState("");
  const [query, setQuery] = useState("");
  useEffect(() => { const t = setTimeout(() => setQuery(q.trim()), 300); return () => clearTimeout(t); }, [q]);
  const services = useLoad<{ services: SmsService[] }>(`/admin/sms/services?q=${encodeURIComponent(query)}`);
  const [svc, setSvc] = useState<SmsService | null>(null);
  const [syncing, setSyncing] = useState(false);

  if (svc) return <SmsPrices svc={svc} onBack={() => { setSvc(null); services.reload(); }} />;
  return (
    <section className="band">
      <div className="row-actions">
        <button className="btn ghost" disabled={syncing} onClick={async () => {
          setSyncing(true);
          try { const r = await api<{ countries: number; services: number }>("/admin/sms/catalog/sync", { method: "POST" }); toast(`Загружено: ${r.services} сервисов, ${r.countries} стран`); services.reload(); }
          catch (e) { toast((e as ApiError).message, "err"); } finally { setSyncing(false); }
        }}>{syncing ? "Загружаем…" : "Обновить каталог из SMS4You"}</button>
      </div>
      <input type="search" placeholder="Поиск сервиса: Telegram, WhatsApp…" value={q} onChange={(e) => setQ(e.target.value)} />
      {services.error ? <p className="alert">{services.error.message}</p> : !services.data ? <Rows n={4} /> : services.data.services.length === 0 ? (
        <p className="muted">{query ? "Ничего не найдено." : "Каталог пуст — нажмите «Обновить каталог из SMS4You»."}</p>
      ) : (
        <div className="list flush">
          {services.data.services.map((s) => (
            <div key={s.service_id} className="row static">
              <button className="row-main linklike" onClick={() => setSvc(s)}>
                <div className="row-title">{s.name}</div>
                <div className="row-meta"><span className="muted">#{s.service_id}{s.ident ? ` · ${s.ident}` : ""}{s.disabled ? " · отключён" : ""}</span></div>
              </button>
              <DisableToggle kind="services" id={s.service_id} disabled={s.disabled} onDone={services.reload} />
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

function DisableToggle({ kind, id, disabled, onDone }: { kind: "services" | "countries"; id: number; disabled: boolean; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  return (
    <button className="btn ghost small" disabled={busy} onClick={async () => {
      setBusy(true);
      try { await api(`/admin/sms/${kind}/${id}`, { method: "PUT", body: { disabled: !disabled } }); onDone(); }
      catch (e) { toast((e as ApiError).message, "err"); } finally { setBusy(false); }
    }}>{disabled ? "Включить" : "Отключить"}</button>
  );
}

function SmsPrices({ svc, onBack }: { svc: SmsService; onBack: () => void }) {
  const { data, error, reload } = useLoad<{ service: { id: number; name: string | null; disabled: boolean }; rows: PriceRow[] }>(`/admin/sms/prices?service=${svc.service_id}`);
  const [buy, setBuy] = useState<PriceRow | null>(null);
  const [created, setCreated] = useState<string | null>(null);
  return (
    <section className="band">
      <button className="btn ghost small" onClick={onBack}>← Все сервисы</button>
      <p className="confirm-title">{svc.name}</p>
      <p className="small muted">Цены SMS4You в реальном времени. «Себестоимость» — самая дешёвая цена с номерами в наличии, «Розница» — с наценкой магазина (пока только расчёт: продажи выключены).</p>
      {data?.service.disabled && <p className="alert">Сервис отключён — тестовые покупки по нему запрещены.</p>}
      {error ? <Notice title="Ошибка" text={error.message} action="Повторить" onAction={reload} /> : !data ? <Rows n={5} /> : data.rows.length === 0 ? <p className="muted">У SMS4You нет предложений для этого сервиса.</p> : (
        <div className="list flush">
          {data.rows.map((r) => (
            <div key={r.countryId} className="row static">
              <div className="row-main">
                <div className="row-title">{r.country}{r.phoneCode ? ` +${r.phoneCode}` : ""}</div>
                <div className="row-meta">
                  <span className="muted">{r.cost != null ? `${money4(r.cost)} → ${usd(r.price ?? 0)}` : "нет номеров"} · в наличии {r.inStock}{r.disabled ? " · отключена" : ""}</span>
                </div>
              </div>
              <div className="row-actions tight">
                {r.cost != null && !r.disabled && !data.service.disabled && <button className="btn small" onClick={() => setBuy(r)}>Тест</button>}
                <DisableToggle kind="countries" id={r.countryId} disabled={r.disabled} onDone={reload} />
              </div>
            </div>
          ))}
        </div>
      )}
      <TestBuySheet svc={svc} row={buy} onClose={() => setBuy(null)} onCreated={(id) => { setBuy(null); setCreated(id); reload(); }} />
      <SmsOrderSheet id={created} onClose={() => setCreated(null)} />
    </section>
  );
}

function TestBuySheet({ svc, row, onClose, onCreated }: { svc: SmsService; row: PriceRow | null; onClose: () => void; onCreated: (id: string) => void }) {
  const [key, setKey] = useState(newKey());
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (row) setKey(newKey()); }, [row]);
  return (
    <Sheet open={!!row} onClose={onClose} title="Тестовая покупка номера">
      {row && (
        <>
          <p className="confirm-title">{svc.name} · {row.country}</p>
          <dl className="specs">
            <div><dt>Цена SMS4You</dt><dd>{money4(row.cost)}</dd></div>
            <div><dt>Оплата</dt><dd>с баланса SMS4You магазина</dd></div>
            <div><dt>Покупатели</dt><dd>не списывается ничего</dd></div>
          </dl>
          <p className="small muted">Сервер ещё раз проверит цену у SMS4You. Если она выросла, покупка не состоится. Номер можно отменить через 2–5 минут, если SMS не пришло — SMS4You вернёт деньги.</p>
          <button className="btn" disabled={busy} onClick={async () => {
            if (!(await confirmDialog(`Купить номер ${svc.name} (${row.country}) за ${money4(row.cost)} с баланса SMS4You?`))) return;
            setBusy(true);
            try {
              const r = await api<{ orderId: string; status: string }>("/admin/sms/orders", {
                method: "POST", body: { serviceId: svc.service_id, countryId: row.countryId, expectedCost: row.cost, idempotencyKey: key },
              });
              toast(SMS_STATUS[r.status] ?? r.status, r.status === "failed" ? "err" : "ok");
              onCreated(r.orderId);
            } catch (e) { toast((e as ApiError).message, "err"); } finally { setBusy(false); }
          }}>{busy ? "Покупаем…" : "Купить тестовый номер"}</button>
        </>
      )}
    </Sheet>
  );
}

// ------------------------------------------------------------ orders
interface SmsOrderRow {
  id: string; mode: string; status: string; service_name: string; country_name: string; phone_number: string | null;
  cost_usd: number | null; price_usd: number | null; charged: boolean; created_at: string; error_message: string | null;
}
function SmsOrders() {
  const [filter, setFilter] = useState("active");
  const [page, setPage] = useState(1);
  const { data, error, reload } = useLoad<{ orders: SmsOrderRow[]; hasNextPage: boolean; total: number }>(`/admin/sms/orders?page=${page}${filter ? `&status=${filter}` : ""}`);
  const [open, setOpen] = useState<string | null>(null);
  return (
    <>
      <div className="chips scroll band">
        {[["active", "Активные"], ["", "Все"], ["completed", "Завершённые"], ["cancelled", "Отменённые"], ["failed", "С ошибкой"]].map(([k, v]) => (
          <button key={k} className={k === filter ? "chip on" : "chip"} onClick={() => { setFilter(k); setPage(1); }}>{v}</button>
        ))}
      </div>
      {error ? <Notice title="Ошибка" text={error.message} action="Повторить" onAction={reload} /> : !data ? <Rows /> : data.orders.length === 0 ? <Notice title="Заказов нет" text="Тестовый номер покупается в «Каталог и цены»." /> : (
        <div className="list">
          <p className="band small muted">Всего: {data.total}</p>
          {data.orders.map((o) => (
            <button key={o.id} className="row" onClick={() => setOpen(o.id)}>
              <div className="row-main">
                <div className="row-title">{o.service_name} · {o.country_name}</div>
                <div className="row-meta">
                  <span className={`status ${SMS_CLASS[o.status] ?? ""}`}>{SMS_STATUS[o.status] ?? o.status}</span>
                  <span className="muted">{o.phone_number ?? "без номера"} · {o.mode === "test" ? "тест" : "продажа"} · {dateTime(o.created_at)}</span>
                </div>
              </div>
              <div className="row-price">{money4(o.cost_usd)}</div>
            </button>
          ))}
          <Pager page={page} hasNext={data.hasNextPage} setPage={setPage} />
        </div>
      )}
      <SmsOrderSheet id={open} onClose={() => { setOpen(null); reload(); }} />
    </>
  );
}

interface SmsOrderDetail {
  order: SmsOrderRow & { activation_id: string | null; provider_status: string | null; supplier_cost_usd: number | null; can_retry_sms: boolean;
    expires_at: string | null; cancel_available_at: string | null; error_code: string | null; refunded_at: string | null };
  messages: { provider_message_id: string; code: string | null; text: string | null; sender: string | null; received_at: string | null; source: string }[];
  events: { kind: string; status: string | null; note: string | null; created_at: string }[];
  errors: { endpoint: string; http_status: number | null; error_kind: string; error_code: string | null; message: string; created_at: string }[];
}
const ACTIVE = ["creating", "waiting", "received", "retrying_sms"];

function SmsOrderSheet({ id, onClose }: { id: string | null; onClose: () => void }) {
  const { data: loaded, error, reload } = useLoad<SmsOrderDetail>(id ? `/admin/sms/orders/${id}` : null);
  const [data, setData] = useState<SmsOrderDetail | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  useEffect(() => setData(loaded), [loaded]);
  const o = data?.order;
  // While the sheet is open on an active order, poll every 5 s for the SMS.
  useEffect(() => {
    if (!id || !o || !ACTIVE.includes(o.status)) return;
    const t = setInterval(reload, 5000);
    return () => clearInterval(t);
  }, [id, o, reload]);
  const act = async (path: string, label: string, ask?: string) => {
    if (ask && !(await confirmDialog(ask))) return;
    setBusy(path);
    try { setData(await api<SmsOrderDetail>(`/admin/sms/orders/${id}/${path}`, { method: "POST" })); toast(label); }
    catch (e) { toast((e as ApiError).message, "err"); } finally { setBusy(null); }
  };
  return (
    <Sheet open={!!id} onClose={onClose} title="SMS-заказ">
      {error ? <p className="alert">{error.message}</p> : !data || !o ? <p className="muted">Загрузка…</p> : (
        <>
          <p className="confirm-title">{o.service_name} · {o.country_name}</p>
          {o.phone_number && <div className="sms-big"><span>{o.phone_number}</span><Copy value={o.phone_number} /></div>}
          {data.messages.map((m) => (
            <div key={m.provider_message_id} className="sms-msg">
              {m.code && <div className="sms-big code"><span>{m.code}</span><Copy value={m.code} /></div>}
              {m.text && <p className="small">{m.text}</p>}
              <p className="small muted">{m.sender ?? ""}{m.received_at ? ` · ${dateTime(m.received_at)}` : ""}</p>
            </div>
          ))}
          {ACTIVE.includes(o.status) && data.messages.length === 0 && <p className="small muted">Ждём SMS… экран обновляется сам.</p>}
          <dl className="specs">
            <div><dt>Статус</dt><dd>{SMS_STATUS[o.status] ?? o.status}{o.provider_status ? ` (${o.provider_status})` : ""}</dd></div>
            <div><dt>Режим</dt><dd>{o.mode === "test" ? "тест, покупатель не списан" : "продажа"}</dd></div>
            <div><dt>Себестоимость</dt><dd>{money4(o.supplier_cost_usd ?? o.cost_usd)}</dd></div>
            <div><dt>Розница (расчёт)</dt><dd>{o.price_usd != null ? usd(Number(o.price_usd)) : "—"}</dd></div>
            {o.activation_id && <div><dt>Активация SMS4You</dt><dd className="small">{o.activation_id}</dd></div>}
            {o.expires_at && <div><dt>Истекает</dt><dd>{dateTime(o.expires_at)}</dd></div>}
            {o.cancel_available_at && ACTIVE.includes(o.status) && <div><dt>Отмена доступна с</dt><dd>{dateTime(o.cancel_available_at)}</dd></div>}
            {o.error_message && <div><dt>Причина</dt><dd>{o.error_message}</dd></div>}
          </dl>
          <div className="row-actions">
            <button className="btn ghost" disabled={!!busy} onClick={() => act("refresh", "Обновлено")}>{busy === "refresh" ? "Обновляем…" : "Обновить"}</button>
            {o.activation_id && ACTIVE.includes(o.status) && o.can_retry_sms && (
              <button className="btn ghost" disabled={!!busy} onClick={() => act("retry-sms", "Запрошено новое SMS")}>Ещё SMS</button>
            )}
            {o.activation_id && ACTIVE.includes(o.status) && data.messages.length > 0 && (
              <button className="btn" disabled={!!busy} onClick={() => act("complete", "Завершено", "Завершить активацию? Номер больше не будет принимать SMS.")}>Завершить</button>
            )}
            {o.activation_id && ACTIVE.includes(o.status) && data.messages.length === 0 && (
              <button className="btn ghost" disabled={!!busy} onClick={() => act("cancel", "Отменено", "Отменить номер? SMS4You вернёт деньги, если SMS не пришло.")}>Отменить</button>
            )}
          </div>
          <h3>История</h3>
          <ol className="events">{data.events.map((e, i) => <li key={i}><b>{SMS_STATUS[e.status ?? ""] ?? e.kind}</b> <span className="muted small">{dateTime(e.created_at)}</span>{e.note && <><br /><span className="small">{e.note}</span></>}</li>)}</ol>
          {data.errors.length > 0 && <>
            <h3>Ошибки API</h3>
            {data.errors.map((e, i) => <p key={i} className="small"><b>{e.error_code ?? e.error_kind}{e.http_status ? ` ${e.http_status}` : ""}</b> {e.endpoint} — {e.message}</p>)}
          </>}
        </>
      )}
    </Sheet>
  );
}

// ------------------------------------------------------------ errors
function SmsErrors() {
  const [page, setPage] = useState(1);
  const { data, error, reload } = useLoad<{ errors: { id: number; method: string; endpoint: string; http_status: number | null; error_kind: string; error_code: string | null; message: string | null; created_at: string }[] }>(`/admin/sms/errors?page=${page}`);
  if (error) return <Notice title="Ошибка" text={error.message} action="Повторить" onAction={reload} />;
  if (!data) return <Rows />;
  if (data.errors.length === 0 && page === 1) return <Notice title="Ошибок нет" text="Сбои запросов к SMS4You будут появляться здесь." />;
  return (
    <div className="list">
      {data.errors.map((e) => (
        <div key={e.id} className="row static">
          <div className="row-main">
            <div className="row-title">{e.message ?? e.error_kind}</div>
            <div className="row-meta"><span className="tag">{e.error_code ?? e.error_kind}{e.http_status ? ` ${e.http_status}` : ""}</span><span className="muted">{e.method} {e.endpoint} · {dateTime(e.created_at)}</span></div>
          </div>
        </div>
      ))}
      <Pager page={page} hasNext={data.errors.length === 50} setPage={setPage} />
    </div>
  );
}

// ------------------------------------------------------------ markup
function SmsMarkup() {
  const { data, error, reload } = useLoad<{ pricing: { markup_percent: number; min_markup: number; max_markup: number }; salesEnabled: boolean }>("/admin/sms/settings");
  const [form, setForm] = useState({ markup_percent: "", min_markup: "", max_markup: "" });
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (data) setForm({ markup_percent: String(data.pricing.markup_percent), min_markup: String(data.pricing.min_markup), max_markup: String(data.pricing.max_markup) });
  }, [data]);
  if (error) return <Notice title="Ошибка" text={error.message} action="Повторить" onAction={reload} />;
  if (!data) return <Rows n={2} />;
  const r = { p: Number(form.markup_percent) || 0, min: Number(form.min_markup) || 0, max: Number(form.max_markup) || 0 };
  const priceOf = (c: number) => Math.ceil((c + Math.min(Math.max(c * r.p / 100, r.min), r.max)) * 100) / 100;
  return (
    <section className="band">
      <TestModeNote />
      <p className="muted">Наценка на номера SMS4You — отдельная от наценки на аккаунты. Процент от цены поставщика, но не меньше минимума и не больше максимума. Розница округляется вверх до цента.</p>
      {([["markup_percent", "Процент наценки, %"], ["min_markup", "Минимальная наценка, $"], ["max_markup", "Максимальная наценка, $"]] as const).map(([k, l]) => (
        <label key={k} className="field" htmlFor={`sp-${k}`}>
          <span>{l}</span>
          <input id={`sp-${k}`} inputMode="decimal" value={form[k]} onChange={(e) => setForm({ ...form, [k]: e.target.value.replace(",", ".").replace(/[^\d.]/g, "") })} />
        </label>
      ))}
      <h3>Пример</h3>
      <dl className="specs">
        {[0.05, 0.2, 0.5, 1, 3].map((c) => <div key={c}><dt>Цена SMS4You {money4(c)}</dt><dd>{usd(priceOf(c))} <span className="pos small">+{usd(priceOf(c) - c)}</span></dd></div>)}
      </dl>
      <button className="btn" disabled={busy} onClick={async () => {
        setBusy(true);
        try {
          await api("/admin/sms/settings", { method: "PUT", body: { pricing: { markup_percent: r.p, min_markup: r.min, max_markup: r.max } } });
          toast("Наценка сохранена"); reload();
        } catch (e) { toast((e as ApiError).message, "err"); } finally { setBusy(false); }
      }}>{busy ? "Сохраняем…" : "Сохранить"}</button>
    </section>
  );
}
