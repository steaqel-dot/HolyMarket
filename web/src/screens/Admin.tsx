import { useCallback, useEffect, useState } from "react";
import type { Nav } from "../App";
import { api, ApiError, newKey } from "../api";
import { dateTime } from "../format";
import { usd } from "../money";
import { Copy, Notice, Rows, Sheet, toast } from "../ui/kit";
import { confirmDialog, openLink } from "../tg";
import { SmsAdmin } from "./AdminSms";
import { RentAdmin } from "./AdminRent";
import { FragmentAdmin } from "./AdminFragment";
import { SmmAdmin } from "./AdminSmm";
import { MediaAdmin } from "./AdminMedia";

type Tab = "overview" | "media" | "lzt" | "sms" | "rent" | "smm" | "fragment" | "orders" | "payments" | "errors" | "pricing" | "hidden" | "users";
const TABS: { id: Tab; label: string }[] = [
  { id: "overview", label: "Обзор" }, { id: "media", label: "Картинки" }, { id: "lzt", label: "Баланс LZT" }, { id: "sms", label: "SMS4You" }, { id: "rent", label: "Marketapp" }, { id: "smm", label: "SMM-поставщик" }, { id: "fragment", label: "Stars и Premium" }, { id: "orders", label: "Заказы" }, { id: "payments", label: "Платежи" }, { id: "errors", label: "Ошибки API" },
  { id: "pricing", label: "Наценка" }, { id: "hidden", label: "Скрытые" }, { id: "users", label: "Пользователи" },
];
const STATUSES: Record<string, string> = {
  reserved: "Оформляется", processing: "Покупка", pending_verification: "Проверка", completed: "Выполнен", refunded: "Возврат",
};

export function Admin({ nav }: { nav: Nav }) {
  const [tab, setTab] = useState<Tab>("overview");
  return (
    <div className="admin">
      <div className="hero band"><h1>Управление</h1></div>
      <div className="chips scroll band">
        {TABS.map((t) => <button key={t.id} className={t.id === tab ? "chip on" : "chip"} onClick={() => setTab(t.id)}>{t.label}</button>)}
      </div>
      {tab === "overview" && <Overview />}
      {tab === "media" && <MediaAdmin nav={nav} />}
      {tab === "lzt" && <LztBalance />}
      {tab === "sms" && <SmsAdmin />}
      {tab === "rent" && <RentAdmin nav={nav} />}
      {tab === "smm" && <SmmAdmin />}
      {tab === "fragment" && <FragmentAdmin />}
      {tab === "orders" && <OrdersAdmin />}
      {tab === "payments" && <Payments />}
      {tab === "errors" && <Errors />}
      {tab === "pricing" && <Pricing />}
      {tab === "hidden" && <Hidden />}
      {tab === "users" && <Users />}
    </div>
  );
}

export function useLoad<T>(path: string | null) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const reload = useCallback(async () => {
    if (!path) return;
    setError(null);
    try { setData(await api<T>(path)); } catch (e) { setError(e as ApiError); }
  }, [path]);
  useEffect(() => { setData(null); reload(); }, [reload]);
  return { data, error, reload };
}

// ------------------------------------------------------------ overview
interface Stats { completed_count: number; revenue: number; cost: number; profit: number; refunded_count: number; in_progress_count: number }
function Overview() {
  const { data, error, reload } = useLoad<{ stats: Record<"day" | "month" | "all", Stats>; errors24h: number; lzt: { username: string; balance: string; hold: string; currency: string; currencyOk: boolean; balanceUsd: number | null; holdUsd: number | null; rubPerUsd: number | null } | null; lztError: string | null; funds?: { owedUsd: number; unmatchedPayments: number } }>("/admin/overview");
  const [busy, setBusy] = useState(false);
  const [busyCur, setBusyCur] = useState(false);
  if (error) return <Notice title="Ошибка" text={error.message} action="Повторить" onAction={reload} />;
  if (!data) return <Rows n={3} />;
  const periods: [string, Stats][] = [["24 часа", data.stats.day], ["30 дней", data.stats.month], ["Всё время", data.stats.all]];
  return (
    <>
      <section className="band">
        <div className="kpis">
          {periods.map(([label, s]) => (
            <div key={label} className="kpi">
              <span className="muted small">{label}</span>
              <b>{usd(Number(s.profit))}</b>
              <span className="small muted">прибыль · {s.completed_count} продаж · выручка {usd(Number(s.revenue))}</span>
            </div>
          ))}
        </div>
      </section>
      <section className="band">
        <h2>Аккаунт LZT.Market</h2>
        {data.lzt ? (
          <dl className="specs">
            <div><dt>Пользователь</dt><dd>{data.lzt.username}</dd></div>
            <div><dt>Баланс</dt><dd>{data.lzt.balanceUsd != null ? usd(data.lzt.balanceUsd) : "—"} <span className="muted small">{data.lzt.balance} {data.lzt.currency.toUpperCase()} на LZT</span></dd></div>
            <div><dt>В холде</dt><dd>{data.lzt.holdUsd != null ? usd(data.lzt.holdUsd) : data.lzt.hold}</dd></div>
            {data.lzt.rubPerUsd && <div><dt>Курс</dt><dd>{data.lzt.rubPerUsd.toFixed(2)} RUB за $1</dd></div>}
            <div><dt>Валюта LZT</dt><dd className={data.lzt.currencyOk ? "" : "neg"}>{data.lzt.currencyOk ? "RUB — ок (LZT отдаёт цены лотов только в RUB, магазин пересчитывает в $)" : `${data.lzt.currency.toUpperCase()} — покупки заблокированы`}</dd></div>
          </dl>
        ) : <div className="alert">LZT.Market недоступен: {data.lztError}</div>}
        {data.lzt && !data.lzt.currencyOk && (
          <button className="btn" disabled={busyCur} onClick={async () => {
            if (!await confirmDialog("Переключить валюту аккаунта LZT.Market на RUB? Баланс LZT будет показываться в рублях.")) return;
            setBusyCur(true);
            try { await api("/admin/lzt/currency", { method: "PUT", body: { currency: "rub" } }); toast("Валюта LZT.Market: RUB"); reload(); }
            catch (e) { toast((e as ApiError).message, "err"); } finally { setBusyCur(false); }
          }}>{busyCur ? "Переключаем…" : "Переключить валюту LZT на RUB"}</button>
        )}
      </section>
      <section className="band">
        <dl className="specs">
          <div><dt>В обработке</dt><dd>{data.stats.all.in_progress_count}</dd></div>
          <div><dt>Возвратов (30 дней)</dt><dd>{data.stats.month.refunded_count}</dd></div>
          <div><dt>Ошибок API за 24 ч</dt><dd>{data.errors24h}</dd></div>
          {data.funds && <div><dt>Должны покупателям</dt><dd>{usd(Number(data.funds.owedUsd))}</dd></div>}
          {data.funds && data.funds.unmatchedPayments > 0 && <div><dt>Неопознанных платежей</dt><dd className="neg">{data.funds.unmatchedPayments}</dd></div>}
        </dl>
        <button className="btn ghost" disabled={busy} onClick={async () => {
          setBusy(true);
          try { const r = await api<{ checked: number }>("/admin/orders/reconcile", { method: "POST" }); toast(`Проверено заказов: ${r.checked}`); reload(); }
          catch (e) { toast((e as ApiError).message, "err"); } finally { setBusy(false); }
        }}>{busy ? "Проверяем…" : "Проверить незавершённые заказы"}</button>
      </section>
    </>
  );
}

// ---------------------------------------------------------- LZT balance
interface LztBalanceData {
  lzt: { username: string; balance: string; hold: string; currency: string; currencyOk: boolean; balanceUsd: number | null; holdUsd: number | null } | null;
  error: string | null; stale: boolean; checkedAt: string | null;
  owedUsd: number; inflightRub: number; lowBalanceUsd: number; depositUrl: string; rubPerUsd: number | null;
  needUsd?: number | null; needRub?: number | null;
}
function LztBalance() {
  const { data, error, reload } = useLoad<LztBalanceData>("/admin/lzt");
  const [refreshing, setRefreshing] = useState(false);
  const [opened, setOpened] = useState(false);
  const [editUrl, setEditUrl] = useState<string | null>(null);
  const [diag, setDiag] = useState<{ results: { label: string; ok: boolean; status: number | null; ms: number; detail: string }[] } | null>(null);
  const [diagBusy, setDiagBusy] = useState(false);
  const refresh = useCallback(async () => {
    setRefreshing(true);
    try { await reload(); } finally { setRefreshing(false); }
  }, [reload]);
  // Coming back from the LZT payment page: show the new balance without a tap.
  useEffect(() => {
    if (!opened) return;
    const onVisible = () => { if (document.visibilityState === "visible") refresh(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [opened, refresh]);

  if (error) return <Notice title="Ошибка" text={error.message} action="Повторить" onAction={reload} />;
  if (!data) return <Rows n={3} />;
  const l = data.lzt;
  const rub = (v: number) => `${new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 }).format(v)} ₽`;
  const low = l?.balanceUsd != null && l.balanceUsd < data.lowBalanceUsd;
  return (
    <>
      <section className="band">
        <span className="muted small">Баланс LZT.Market{l ? ` · ${l.username}` : ""}</span>
        {l ? (
          <>
            <div className={low ? "lzt-balance neg" : "lzt-balance"}>{l.balanceUsd != null ? usd(l.balanceUsd) : "—"}</div>
            <div className="muted small">
              {l.balance} {l.currency.toUpperCase()} на LZT{Number(l.hold) > 0 ? ` · в холде ${l.hold}` : ""}
              {data.rubPerUsd ? ` · ${data.rubPerUsd.toFixed(2)} ₽ за $1` : ""}
            </div>
            <div className="small muted">
              {data.stale
                ? `LZT.Market сейчас не отвечает — показан баланс на ${data.checkedAt ? dateTime(data.checkedAt) : "последнюю проверку"}`
                : `Обновлено ${data.checkedAt ? dateTime(data.checkedAt) : "сейчас"}`}
            </div>
          </>
        ) : <div className="alert">Не удалось получить баланс: {data.error}</div>}
        <div className="row-actions">
          <button className="btn" onClick={() => { openLink(data.depositUrl); setOpened(true); }}>Пополнить баланс LZT</button>
          <button className="btn ghost" disabled={refreshing} onClick={refresh}>{refreshing ? "Обновляем…" : "Обновить"}</button>
        </div>
        {opened && <p className="small muted">Оплатите на странице LZT.Market и вернитесь сюда — баланс обновится сам.</p>}
      </section>
      <section className="band">
        <dl className="specs">
          <div><dt>Должны покупателям</dt><dd>{usd(data.owedUsd)}</dd></div>
          {data.inflightRub > 0 && <div><dt>В текущих покупках</dt><dd>{rub(data.inflightRub)}</dd></div>}
          {data.needUsd != null && (
            <div><dt>Довнести</dt><dd className={data.needUsd > 0 ? "neg" : ""}>
              {data.needUsd > 0 ? `${usd(data.needUsd)}${data.needRub != null ? ` ≈ ${rub(data.needRub)}` : ""}` : "не нужно"}
            </dd></div>
          )}
          <div><dt>Уведомление при балансе ниже</dt><dd>{usd(data.lowBalanceUsd)}</dd></div>
        </dl>
        <p className="small muted">
          «Довнести» — сколько не хватает на LZT, чтобы покрыть все балансы покупателей. LZT.Market не даёт пополнять
          баланс через API, поэтому оплата проходит на его сайте; магазин только показывает баланс и открывает страницу пополнения.
        </p>
      </section>
      <section className="band">
        <h2>Связь с LZT.Market</h2>
        <p className="small muted">Сервер магазина обращается к LZT из-за рубежа, VPN покупателям и вам для работы магазина не нужен. Проверка покажет, отвечает ли LZT серверу.</p>
        {diag && (
          <dl className="specs">
            {diag.results.map((r) => (
              <div key={r.label}><dt>{r.label}</dt><dd className={r.ok || r.status === 401 && r.label.startsWith("Без") ? "" : "neg"}>
                {r.status ?? "—"} · {(r.ms / 1000).toFixed(1)} с{r.detail ? ` · ${r.detail}` : ""}
              </dd></div>
            ))}
          </dl>
        )}
        <button className="btn ghost" disabled={diagBusy} onClick={async () => {
          setDiagBusy(true);
          try { setDiag(await api("/admin/lzt/diagnose", { method: "POST" })); }
          catch (e) { toast((e as ApiError).message, "err"); } finally { setDiagBusy(false); }
        }}>{diagBusy ? "Проверяем… до 40 секунд" : "Проверить связь с LZT"}</button>
      </section>
      <section className="band">
        {editUrl === null ? (
          <button className="btn ghost" onClick={() => setEditUrl(data.depositUrl)}>Изменить ссылку на пополнение</button>
        ) : (
          <>
            <label className="small muted" htmlFor="lzt-dep-url">Страница пополнения на LZT.Market</label>
            <input id="lzt-dep-url" value={editUrl} onChange={(e) => setEditUrl(e.target.value)} placeholder="https://lzt.market/…" />
            <div className="row-actions">
              <button className="btn" onClick={async () => {
                try { await api("/admin/lzt/deposit-url", { method: "PUT", body: { depositUrl: editUrl } }); toast("Ссылка сохранена"); setEditUrl(null); reload(); }
                catch (e) { toast((e as ApiError).message, "err"); }
              }}>Сохранить</button>
              <button className="btn ghost" onClick={() => setEditUrl(null)}>Отмена</button>
            </div>
          </>
        )}
      </section>
    </>
  );
}

// -------------------------------------------------------------- orders
interface AdminOrder {
  id: string; lzt_item_id: number; title: string; status: string; cost_amount: number; price_amount: number; profit_amount: number;
  error_message: string | null; created_at: string; users: { telegram_id: number; username: string | null; first_name: string | null };
}
function OrdersAdmin() {
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const { data, error, reload } = useLoad<{ orders: AdminOrder[]; hasNextPage: boolean; total: number }>(`/admin/orders?page=${page}${status ? `&status=${status}` : ""}`);
  const [open, setOpen] = useState<string | null>(null);
  return (
    <>
      <div className="chips scroll band">
        {[["", "Все"], ...Object.entries(STATUSES)].map(([k, v]) => (
          <button key={k} className={k === status ? "chip on" : "chip"} onClick={() => { setStatus(k); setPage(1); }}>{v}</button>
        ))}
      </div>
      {error ? <Notice title="Ошибка" text={error.message} action="Повторить" onAction={reload} /> : !data ? <Rows /> : data.orders.length === 0 ? <Notice title="Заказов нет" /> : (
        <div className="list">
          <p className="band small muted">Всего: {data.total}</p>
          {data.orders.map((o) => (
            <button key={o.id} className="row" onClick={() => setOpen(o.id)}>
              <div className="row-main">
                <div className="row-title">{o.title}</div>
                <div className="row-meta">
                  <span className={`status ${o.status}`}>{STATUSES[o.status]}</span>
                  <span className="muted">{o.users?.username ? `@${o.users.username}` : o.users?.telegram_id} · {dateTime(o.created_at)}</span>
                </div>
              </div>
              <div className="row-price">{usd(Number(o.price_amount))}<span className={`small ${o.status === "completed" ? "pos" : "muted"}`}>+{usd(Number(o.profit_amount))}</span></div>
            </button>
          ))}
          <Pager page={page} hasNext={data.hasNextPage} setPage={setPage} />
        </div>
      )}
      <OrderSheet id={open} onClose={() => { setOpen(null); reload(); }} />
    </>
  );
}

function OrderSheet({ id, onClose }: { id: string | null; onClose: () => void }) {
  const { data, error, reload } = useLoad<{ order: AdminOrder & { error_code: string | null; attempts: number; pricing_rule: Record<string, number> }; events: { status: string; note: string; created_at: string }[]; errors: { id: number; endpoint: string; http_status: number | null; error_kind: string; message: string; created_at: string }[] }>(id ? `/admin/orders/${id}` : null);
  const [busy, setBusy] = useState(false);
  return (
    <Sheet open={!!id} onClose={onClose} title="Заказ">
      {error ? <p className="alert">{error.message}</p> : !data ? <p className="muted">Загрузка…</p> : (
        <>
          <p className="confirm-title">{data.order.title}</p>
          <dl className="specs">
            <div><dt>Статус</dt><dd>{STATUSES[data.order.status]}</dd></div>
            <div><dt>Лот LZT</dt><dd>#{data.order.lzt_item_id}</dd></div>
            <div><dt>Себестоимость</dt><dd>{usd(Number(data.order.cost_amount))}</dd></div>
            <div><dt>Цена продажи</dt><dd>{usd(Number(data.order.price_amount))}</dd></div>
            <div><dt>Прибыль</dt><dd className="pos">{usd(Number(data.order.profit_amount))}</dd></div>
            <div><dt>Наценка</dt><dd>{data.order.pricing_rule?.markup_percent}% · {usd(Number(data.order.pricing_rule?.min_markup ?? 0))}–{usd(Number(data.order.pricing_rule?.max_markup ?? 0))}</dd></div>
            <div><dt>Попыток</dt><dd>{data.order.attempts}</dd></div>
            {data.order.error_message && <div><dt>Причина</dt><dd>{data.order.error_message}</dd></div>}
          </dl>
          <h3>История</h3>
          <ol className="events">{data.events.map((e, i) => <li key={i}><b>{STATUSES[e.status] ?? e.status}</b> <span className="muted small">{dateTime(e.created_at)}</span><br /><span className="small">{e.note}</span></li>)}</ol>
          {data.errors.length > 0 && <>
            <h3>Ошибки API</h3>
            {data.errors.map((e) => <p key={e.id} className="small"><b>{e.error_kind}{e.http_status ? ` ${e.http_status}` : ""}</b> {e.endpoint} — {e.message}</p>)}
          </>}
          {["reserved", "processing", "pending_verification"].includes(data.order.status) && (
            <button className="btn" disabled={busy} onClick={async () => {
              setBusy(true);
              try { const r = await api<{ status: string }>(`/admin/orders/${id}/reconcile`, { method: "POST" }); toast(`Статус: ${STATUSES[r.status]}`); reload(); }
              catch (e) { toast((e as ApiError).message, "err"); } finally { setBusy(false); }
            }}>{busy ? "Проверяем…" : "Сверить с LZT.Market"}</button>
          )}
        </>
      )}
    </Sheet>
  );
}

// -------------------------------------------------------------- errors
function Errors() {
  const [page, setPage] = useState(1);
  const { data, error, reload } = useLoad<{ errors: { id: number; method: string; endpoint: string; http_status: number | null; error_kind: string; message: string | null; response_body: string | null; order_id: string | null; created_at: string }[]; hasNextPage: boolean }>(`/admin/errors?page=${page}`);
  const [open, setOpen] = useState<number | null>(null);
  if (error) return <Notice title="Ошибка" text={error.message} action="Повторить" onAction={reload} />;
  if (!data) return <Rows />;
  if (data.errors.length === 0) return <Notice title="Ошибок нет" text="Сбои запросов к LZT.Market будут появляться здесь." />;
  return (
    <div className="list">
      {data.errors.map((e) => (
        <button key={e.id} className="row" onClick={() => setOpen(open === e.id ? null : e.id)}>
          <div className="row-main">
            <div className="row-title">{e.message ?? e.error_kind}</div>
            <div className="row-meta"><span className="tag">{e.error_kind}{e.http_status ? ` ${e.http_status}` : ""}</span><span className="muted">{e.method} {e.endpoint} · {dateTime(e.created_at)}</span></div>
            {open === e.id && e.response_body && <pre className="body">{e.response_body}</pre>}
          </div>
        </button>
      ))}
      <Pager page={page} hasNext={data.hasNextPage} setPage={setPage} />
    </div>
  );
}

// ------------------------------------------------------------- pricing
function Pricing() {
  const { data, error, reload } = useLoad<{ pricing: { markup_percent: number; min_markup: number; max_markup: number } }>("/admin/settings");
  const [form, setForm] = useState({ markup_percent: "", min_markup: "", max_markup: "" });
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (data) setForm({ markup_percent: String(data.pricing.markup_percent), min_markup: String(data.pricing.min_markup), max_markup: String(data.pricing.max_markup) });
  }, [data]);
  if (error) return <Notice title="Ошибка" text={error.message} action="Повторить" onAction={reload} />;
  if (!data) return <Rows n={2} />;
  const r = { p: Number(form.markup_percent) || 0, min: Number(form.min_markup) || 0, max: Number(form.max_markup) || 0 };
  const priceOf = (c: number) => Math.ceil(c + Math.min(Math.max(c * r.p / 100, r.min), r.max));
  return (
    <section className="band">
      <p className="muted">Наценка = процент от цены LZT, но не меньше минимума и не больше максимума. Цена округляется вверх до рубля.</p>
      {([["markup_percent", "Процент наценки, %"], ["min_markup", "Минимальная наценка, $"], ["max_markup", "Максимальная наценка, $"]] as const).map(([k, l]) => (
        <label key={k} className="field" htmlFor={`p-${k}`}>
          <span>{l}</span>
          <input id={`p-${k}`} inputMode="decimal" value={form[k]} onChange={(e) => setForm({ ...form, [k]: e.target.value.replace(",", ".").replace(/[^\d.]/g, "") })} />
        </label>
      ))}
      <h3>Пример</h3>
      <dl className="specs">
        {[50, 300, 1000, 5000, 30000].map((c) => <div key={c}><dt>Цена LZT {usd(c)}</dt><dd>{usd(priceOf(c))} <span className="pos small">+{usd(priceOf(c) - c)}</span></dd></div>)}
      </dl>
      <button className="btn" disabled={busy} onClick={async () => {
        setBusy(true);
        try {
          await api("/admin/settings", { method: "PUT", body: { pricing: { markup_percent: r.p, min_markup: r.min, max_markup: r.max } } });
          toast("Наценка сохранена"); reload();
        } catch (e) { toast((e as ApiError).message, "err"); } finally { setBusy(false); }
      }}>{busy ? "Сохраняем…" : "Сохранить"}</button>
      <p className="small muted">Новая наценка применяется к каталогу в течение минуты (кэш поиска) и сразу — к покупкам.</p>
    </section>
  );
}

// -------------------------------------------------------------- hidden
function Hidden() {
  const { data, error, reload } = useLoad<{ hidden: { lzt_item_id: number; title: string | null; reason: string | null; created_at: string }[] }>("/admin/hidden");
  const [id, setId] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <section className="band">
      <p className="muted">Скрытые лоты не показываются в каталоге и не продаются. Номер лота виден в карточке («лот #…»).</p>
      <div className="inline-form">
        <input id="hide-id" inputMode="numeric" placeholder="Номер лота" value={id} onChange={(e) => setId(e.target.value.replace(/\D/g, ""))} />
        <input id="hide-reason" placeholder="Причина (необязательно)" value={reason} onChange={(e) => setReason(e.target.value)} />
        <button className="btn" disabled={!id || busy} onClick={async () => {
          setBusy(true);
          try { await api("/admin/hidden", { method: "POST", body: { itemId: Number(id), reason } }); setId(""); setReason(""); toast("Лот скрыт"); reload(); }
          catch (e) { toast((e as ApiError).message, "err"); } finally { setBusy(false); }
        }}>Скрыть</button>
      </div>
      {error ? <p className="alert">{error.message}</p> : !data ? <Rows n={2} /> : data.hidden.length === 0 ? <p className="muted">Скрытых лотов нет.</p> : (
        <div className="list flush">
          {data.hidden.map((h) => (
            <div key={h.lzt_item_id} className="row static">
              <div className="row-main">
                <div className="row-title">#{h.lzt_item_id}{h.title ? ` · ${h.title}` : ""}</div>
                <div className="row-meta"><span className="muted">{h.reason ?? "без причины"} · {dateTime(h.created_at)}</span></div>
              </div>
              <button className="btn ghost small" onClick={async () => {
                try { await api(`/admin/hidden/${h.lzt_item_id}`, { method: "DELETE" }); toast("Лот снова виден"); reload(); }
                catch (e) { toast((e as ApiError).message, "err"); }
              }}>Вернуть</button>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

// --------------------------------------------------------------- users
interface U { id: string; telegram_id: number; username: string | null; first_name: string | null; balance: number; created_at: string }
function Users() {
  const [q, setQ] = useState("");
  const [query, setQuery] = useState("");
  const { data, error, reload } = useLoad<{ users: U[] }>(`/admin/users?q=${encodeURIComponent(query)}`);
  const [sel, setSel] = useState<U | null>(null);
  const [amount, setAmount] = useState("");
  const [comment, setComment] = useState("");
  const [key, setKey] = useState(newKey());
  const [busy, setBusy] = useState(false);
  useEffect(() => { const t = setTimeout(() => setQuery(q.trim()), 400); return () => clearTimeout(t); }, [q]);
  return (
    <section className="band">
      <p className="muted">Ручная корректировка баланса. Пополнения в Gram и USD₮ зачисляются автоматически (раздел «Платежи»). Каждая операция записывается в журнал.</p>
      <input id="users-q" type="search" placeholder="@username или Telegram ID" value={q} onChange={(e) => setQ(e.target.value)} />
      {error ? <p className="alert">{error.message}</p> : !data ? <Rows n={3} /> : (
        <div className="list flush">
          {data.users.map((u) => (
            <button key={u.id} className="row" onClick={() => { setSel(u); setAmount(""); setComment(""); setKey(newKey()); }}>
              <div className="row-main">
                <div className="row-title">{u.username ? `@${u.username}` : u.first_name ?? "Без имени"}</div>
                <div className="row-meta"><span className="muted">ID {u.telegram_id}</span></div>
              </div>
              <div className="row-price">{usd(Number(u.balance))}</div>
            </button>
          ))}
        </div>
      )}
      <Sheet open={!!sel} onClose={() => setSel(null)} title="Изменить баланс">
        {sel && <>
          <p>{sel.username ? `@${sel.username}` : sel.first_name} · сейчас {usd(Number(sel.balance))}</p>
          <label className="field" htmlFor="adj-amount"><span>Сумма, $ (минус — списание)</span>
            <input id="adj-amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(",", ".").replace(/[^\d.-]/g, ""))} /></label>
          <label className="field" htmlFor="adj-comment"><span>Комментарий</span>
            <input id="adj-comment" value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Например: оплата по счёту №…" /></label>
          <button className="btn wide" disabled={busy || !Number(amount)} onClick={async () => {
            setBusy(true);
            try {
              const r = await api<{ balance: number }>(`/admin/users/${sel.id}/balance`, { method: "POST", body: { amount: Number(amount), comment, idempotencyKey: key } });
              toast(`Баланс: ${usd(Number(r.balance))}`); setSel(null); reload();
            } catch (e) { toast((e as ApiError).message, "err"); } finally { setBusy(false); }
          }}>{busy ? "Сохраняем…" : "Применить"}</button>
        </>}
      </Sheet>
    </section>
  );
}

// ------------------------------------------------------------ payments
interface PayCfg { deposits: { address: string; minUsd: number; maxUsd: number }; alerts: { lowBalanceUsd: number } }
interface ChainPayment {
  id: number; asset: "ton" | "usdt"; amount: string; from: string | null; comment: string | null; code: string | null;
  status: "credited" | "unmatched" | "manual_credited" | "ignored"; note: string | null; credited_usd: number | null; fiat?: string;
  occurred_at: string; txHash: string; users: { telegram_id: number; username: string | null } | null;
}
interface AdminInvoice { id: string; code: string; asset: string; amount: string; amount_usd: number; fiat?: string; status: string; credited_usd: number | null; created_at: string; users: { telegram_id: number; username: string | null } | null }
const PAY_STATUS: Record<string, string> = { credited: "Зачислен", unmatched: "Не опознан", manual_credited: "Зачислен вручную", ignored: "Отклонён" };
const PAY_CLASS: Record<string, string> = { credited: "completed", manual_credited: "completed", unmatched: "processing", ignored: "refunded" };

function Payments() {
  const cfg = useLoad<PayCfg>("/admin/payments/config");
  const [status, setStatus] = useState("unmatched");
  const [page, setPage] = useState(1);
  const list = useLoad<{ payments: ChainPayment[]; invoices: AdminInvoice[]; hasNextPage: boolean }>(`/admin/payments?page=${page}${status ? `&status=${status}` : ""}`);
  const [form, setForm] = useState({ address: "", minUsd: "", maxUsd: "", lowBalanceUsd: "" });
  const [busy, setBusy] = useState(false);
  const [sel, setSel] = useState<ChainPayment | null>(null);
  useEffect(() => {
    if (cfg.data) setForm({ address: cfg.data.deposits.address, minUsd: String(cfg.data.deposits.minUsd), maxUsd: String(cfg.data.deposits.maxUsd), lowBalanceUsd: String(cfg.data.alerts.lowBalanceUsd) });
  }, [cfg.data]);
  const num = (v: string) => v.replace(",", ".").replace(/[^\d.]/g, "");

  return (
    <>
      <section className="band">
        <h2>Приём платежей</h2>
        <p className="muted">Покупатели платят USD₮ или Gram на ваш кошелёк, баланс зачисляется в долларах (USD₮ 1:1, Gram по курсу). Сервер знает только публичный адрес и следит за входящими переводами — отправить деньги с кошелька он не может.</p>
        {cfg.error ? <p className="alert">{cfg.error.message}</p> : !cfg.data ? <Rows n={2} /> : <>
          <label className="field" htmlFor="pay-addr"><span>Адрес TON-кошелька магазина</span>
            <input id="pay-addr" value={form.address} placeholder="UQ… — пусто, чтобы выключить пополнение" onChange={(e) => setForm({ ...form, address: e.target.value.trim() })} /></label>
          <label className="field" htmlFor="pay-min"><span>Минимальное пополнение, $</span>
            <input id="pay-min" inputMode="decimal" value={form.minUsd} onChange={(e) => setForm({ ...form, minUsd: num(e.target.value) })} /></label>
          <label className="field" htmlFor="pay-max"><span>Максимальное пополнение, $</span>
            <input id="pay-max" inputMode="decimal" value={form.maxUsd} onChange={(e) => setForm({ ...form, maxUsd: num(e.target.value) })} /></label>
          <label className="field" htmlFor="pay-low"><span>Уведомлять, когда баланс LZT ниже, $</span>
            <input id="pay-low" inputMode="decimal" value={form.lowBalanceUsd} onChange={(e) => setForm({ ...form, lowBalanceUsd: num(e.target.value) })} /></label>
          <button className="btn" disabled={busy} onClick={async () => {
            if (form.address && form.address !== cfg.data!.deposits.address && !await confirmDialog(`Принимать платежи на ${form.address}? Проверьте адрес: переводы на чужой адрес не вернуть.`)) return;
            setBusy(true);
            try {
              await api("/admin/payments/config", { method: "PUT", body: {
                deposits: { address: form.address, minUsd: Number(form.minUsd), maxUsd: Number(form.maxUsd) },
                alerts: { lowBalanceUsd: Number(form.lowBalanceUsd) },
              } });
              toast("Настройки сохранены"); cfg.reload();
            } catch (e) { toast((e as ApiError).message, "err"); } finally { setBusy(false); }
          }}>{busy ? "Сохраняем…" : "Сохранить"}</button>
          <p className="small muted">LZT.Market не даёт пополнять баланс через API — держите на нём запас сами. Уведомления приходят администраторам от бота (нужно один раз нажать /start).</p>
        </>}
      </section>

      <div className="chips scroll band">
        {[["unmatched", "Не опознаны"], ["", "Все"], ["credited", "Зачислены"], ["manual_credited", "Вручную"], ["ignored", "Отклонены"]].map(([k, v]) => (
          <button key={k} className={k === status ? "chip on" : "chip"} onClick={() => { setStatus(k); setPage(1); }}>{v}</button>
        ))}
        <button className="chip" disabled={busy} onClick={async () => {
          setBusy(true);
          try { const r = await api<{ seen: number; credited: number; skipped?: string }>("/admin/payments/scan", { method: "POST" }); toast(r.skipped === "not_configured" ? "Адрес не задан" : `Новых переводов: ${r.seen}, зачислено: ${r.credited}`); list.reload(); }
          catch (e) { toast((e as ApiError).message, "err"); } finally { setBusy(false); }
        }}>↻ Проверить сеть</button>
      </div>
      {list.error ? <Notice title="Ошибка" text={list.error.message} action="Повторить" onAction={list.reload} /> : !list.data ? <Rows n={3} /> : (
        <>
          {list.data.payments.length === 0 ? <p className="band muted">Платежей нет.</p> : (
            <div className="list">
              {list.data.payments.map((p) => (
                <button key={p.id} className="row" onClick={() => setSel(p)}>
                  <div className="row-main">
                    <div className="row-title">{p.amount} {p.asset === "usdt" ? "USD₮" : "Gram"}{p.code ? ` · ${p.code}` : p.comment ? ` · «${p.comment.slice(0, 24)}»` : ""}</div>
                    <div className="row-meta"><span className={`status ${PAY_CLASS[p.status]}`}>{PAY_STATUS[p.status]}</span><span className="muted">{p.users?.username ? `@${p.users.username}` : p.users?.telegram_id ?? ""} {dateTime(p.occurred_at)}</span></div>
                  </div>
                  <div className="row-price">{p.credited_usd ? `+${p.fiat === "RUB" ? `${p.credited_usd} ₽` : usd(Number(p.credited_usd))}` : ""}</div>
                </button>
              ))}
              <Pager page={page} hasNext={list.data.hasNextPage} setPage={setPage} />
            </div>
          )}
          <h2 className="band">Последние счета</h2>
          {list.data.invoices.length === 0 ? <p className="band muted">Счетов нет.</p> : (
            <div className="list">
              {list.data.invoices.map((i) => (
                <div key={i.id} className="row static">
                  <div className="row-main">
                    <div className="row-title">{i.amount} {i.asset === "usdt" ? "USD₮" : "Gram"} · {i.code}</div>
                    <div className="row-meta"><span className={`status ${i.status === "paid" ? "completed" : i.status === "pending" ? "processing" : "refunded"}`}>{i.status === "paid" ? "Оплачен" : i.status === "pending" ? "Ожидает" : "Истёк"}</span><span className="muted">{i.users?.username ? `@${i.users.username}` : i.users?.telegram_id} · {dateTime(i.created_at)}</span></div>
                  </div>
                  <div className="row-price">{i.fiat === "RUB" ? `${i.amount_usd} ₽` : usd(Number(i.amount_usd))}</div>
                </div>
              ))}
            </div>
          )}
        </>
      )}
      <PaymentSheet p={sel} onClose={() => { setSel(null); list.reload(); }} />
    </>
  );
}

function PaymentSheet({ p, onClose }: { p: ChainPayment | null; onClose: () => void }) {
  const [tg, setTg] = useState("");
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { setTg(""); setAmount(""); }, [p?.id]);
  if (!p) return null;
  return (
    <Sheet open onClose={onClose} title="Платёж">
      <dl className="specs">
        <div><dt>Сумма</dt><dd>{p.amount} {p.asset === "usdt" ? "USD₮" : "Gram"}</dd></div>
        <div><dt>Статус</dt><dd>{PAY_STATUS[p.status]}</dd></div>
        <div><dt>Отправитель</dt><dd className="mono">{p.from ?? "—"}</dd></div>
        <div><dt>Комментарий</dt><dd>{p.comment ?? "—"}</dd></div>
        {p.note && <div><dt>Примечание</dt><dd>{p.note}</dd></div>}
        <div><dt>Транзакция</dt><dd className="mono">{p.txHash} <Copy value={p.txHash} /></dd></div>
      </dl>
      {p.status === "unmatched" && <>
        <p className="small muted">Зачислите вручную, если знаете, чей это платёж. Один платёж можно зачислить только один раз.</p>
        <label className="field" htmlFor="pc-tg"><span>Telegram ID покупателя</span>
          <input id="pc-tg" inputMode="numeric" value={tg} onChange={(e) => setTg(e.target.value.replace(/\D/g, ""))} /></label>
        <label className="field" htmlFor="pc-amount"><span>Зачислить, $</span>
          <input id="pc-amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(",", ".").replace(/[^\d.]/g, ""))} /></label>
        <button className="btn wide" disabled={busy || !tg || !Number(amount)} onClick={async () => {
          setBusy(true);
          try { await api(`/admin/payments/${p.id}/credit`, { method: "POST", body: { telegramId: Number(tg), amountUsd: Number(amount) } }); toast("Зачислено"); onClose(); }
          catch (e) { toast((e as ApiError).message, "err"); } finally { setBusy(false); }
        }}>Зачислить</button>
        <button className="btn ghost wide" disabled={busy} onClick={async () => {
          if (!await confirmDialog("Отклонить платёж? Он останется в журнале со статусом «Отклонён».")) return;
          setBusy(true);
          try { await api(`/admin/payments/${p.id}/ignore`, { method: "POST", body: {} }); toast("Отклонён"); onClose(); }
          catch (e) { toast((e as ApiError).message, "err"); } finally { setBusy(false); }
        }}>Отклонить</button>
      </>}
    </Sheet>
  );
}

export function Pager({ page, hasNext, setPage }: { page: number; hasNext: boolean; setPage: (p: number) => void }) {
  if (page === 1 && !hasNext) return null;
  return (
    <div className="pager band">
      <button className="btn ghost" disabled={page === 1} onClick={() => setPage(page - 1)}>Назад</button>
      <span className="muted small">стр. {page}</span>
      <button className="btn ghost" disabled={!hasNext} onClick={() => setPage(page + 1)}>Дальше</button>
    </div>
  );
}
