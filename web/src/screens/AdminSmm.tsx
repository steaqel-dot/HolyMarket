// Admin section for the SMM supplier (AutoSMO): connection, catalogue, prices, orders, errors.
import { useEffect, useState } from "react";
import { api, ApiError } from "../api";
import { dateTime } from "../format";
import { usd } from "../money";
import { fmtQty, SMM_TITLE, type SmmPlatform } from "../smm";
import { confirmDialog, haptic, openLink } from "../tg";
import { Copy, Notice, Rows, Sheet, toast } from "../ui/kit";
import { useLoad } from "./Admin";

const TOPUP_URL = "https://autosmo.com/addfunds";
const LOW_BALANCE = 5;

type Sub = "status" | "services" | "orders" | "errors";
const SUBS: { id: Sub; label: string }[] = [
  { id: "status", label: "Подключение" }, { id: "services", label: "Услуги и цены" }, { id: "orders", label: "Заказы" }, { id: "errors", label: "Ошибки" },
];
const STATUS: Record<string, string> = {
  reserved: "Оплачен", sending: "Отправляется", placed: "Выполняется", review: "На проверке",
  completed: "Выполнен", partial: "Частично", canceled: "Отменён", refunded: "Возврат",
};

interface Overview {
  config: { enabled: boolean; markup_percent: number; min_price: number };
  configured: boolean;
  connection: { ok: boolean; message: string; balance?: number; currency?: string };
  services: { total: number; available: number; onSale: number; belowCost: number; byPlatform: Record<string, number> };
  lastSync: { at: string; total: number; added: number; gone: number } | null;
  orders: Record<string, number>;
  month: { revenue: number; cost: number; profit: number };
  errors24h: number;
}

export function SmmAdmin() {
  const [sub, setSub] = useState<Sub>("status");
  return (
    <>
      <div className="chips scroll band">
        {SUBS.map((s) => <button key={s.id} className={s.id === sub ? "chip on" : "chip"} onClick={() => setSub(s.id)}>{s.label}</button>)}
      </div>
      {sub === "status" && <Status />}
      {sub === "services" && <Services />}
      {sub === "orders" && <Orders />}
      {sub === "errors" && <Errors />}
    </>
  );
}

function Status() {
  const { data, error, reload } = useLoad<Overview>("/admin/smm/overview");
  const [busy, setBusy] = useState("");
  const [markup, setMarkup] = useState("");
  const [minPrice, setMinPrice] = useState("");
  useEffect(() => {
    if (data) { setMarkup(String(data.config.markup_percent)); setMinPrice(String(data.config.min_price)); }
  }, [data]);
  if (error) return <Notice title="Ошибка" text={error.message} action="Повторить" onAction={reload} />;
  if (!data) return <Rows n={3} />;
  const c = data.connection;

  const run = async (id: string, fn: () => Promise<unknown>, ok: string) => {
    setBusy(id);
    try { await fn(); toast(ok); await reload(); } catch (e) { toast((e as ApiError).message, "err"); } finally { setBusy(""); }
  };
  const save = (body: Record<string, unknown>, ok: string) => run("save", () => api("/admin/smm/settings", { method: "PUT", body }), ok);

  return (
    <>
      <section className="band">
        <span className="muted small">Баланс AutoSMO</span>
        {c.balance != null ? <div className="lzt-balance">{c.currency === "USD" ? usd(c.balance) : `${c.balance} ${c.currency}`}</div> : <div className="alert">{c.message}</div>}
        {c.balance != null && !c.ok && <div className="alert">{c.message}</div>}
        {c.balance != null && c.balance < LOW_BALANCE && <div className="alert">Баланс почти закончился — новые заказы будут отклоняться, а деньги возвращаться покупателям.</div>}
        <div className="row-actions smm-topup">
          <button className="btn" onClick={() => { haptic("medium"); openLink(TOPUP_URL); }}>Пополнить AutoSMO</button>
          <button className="btn ghost" disabled={!!busy} onClick={() => run("bal", async () => {}, "Баланс обновлён")}>{busy === "bal" ? "Обновляем…" : "Обновить баланс"}</button>
        </div>
        <p className="muted small">Пополнение открывается на сайте AutoSMO: войдите в аккаунт, выберите способ оплаты и сумму. После оплаты нажмите «Обновить баланс». API AutoSMO не умеет пополнять баланс, поэтому оплата идёт у них на сайте. Заказ проходит, только пока баланса хватает; при нехватке покупателю автоматически возвращаются деньги, а вам приходит уведомление.</p>
        <dl className="specs">
          <div><dt>Подключение</dt><dd className={c.ok ? "" : "neg"}>{c.ok ? "Работает" : "Нет"}</dd></div>
          <div><dt>Услуг в каталоге</dt><dd>{data.services.total} · доступно {data.services.available}</dd></div>
          <div><dt>В продаже</dt><dd>{data.services.onSale}</dd></div>
          {Object.entries(data.services.byPlatform).map(([p, n]) => <div key={p}><dt>{SMM_TITLE[p as SmmPlatform] ?? p}</dt><dd>{n}</dd></div>)}
          {data.services.belowCost > 0 && <div><dt>Цена ниже себестоимости</dt><dd className="neg">{data.services.belowCost} — сняты с продажи</dd></div>}
          <div><dt>Синхронизация</dt><dd>{data.lastSync ? `${dateTime(data.lastSync.at)} · ${data.lastSync.total}` : "ещё не было"}</dd></div>
          <div><dt>Ошибок API за сутки</dt><dd>{data.errors24h}</dd></div>
        </dl>
        <button className="btn ghost wide" disabled={!!busy || !data.configured} onClick={() => run("sync", () => api("/admin/smm/sync", { method: "POST" }), "Каталог обновлён")}>
          {busy === "sync" ? "Синхронизируем…" : "Синхронизировать каталог"}
        </button>
        <p className="muted small">Каталог также обновляется автоматически раз в 6 часов. Скрытие, отключение и цены услуг при синхронизации сохраняются.</p>
      </section>

      <section className="band">
        <h2>Продажи</h2>
        <dl className="specs">
          <div><dt>Раздел «Накрутка»</dt><dd>{data.config.enabled ? "Включён" : "Выключен"}</dd></div>
          <div><dt>Заказы за 30 дней</dt><dd>{Object.entries(data.orders).map(([k, v]) => `${STATUS[k] ?? k}: ${v}`).join(" · ") || "—"}</dd></div>
          <div><dt>Выручка / себестоимость</dt><dd>{usd(data.month.revenue)} / {usd(data.month.cost)}</dd></div>
          <div><dt>Прибыль за 30 дней</dt><dd>{usd(data.month.profit)}</dd></div>
        </dl>
        <button className={data.config.enabled ? "btn ghost wide" : "btn wide"} disabled={!!busy || (!data.config.enabled && !c.ok)}
          onClick={async () => {
            if (data.config.enabled || await confirmDialog("Включить продажи накрутки покупателям?")) save({ enabled: !data.config.enabled }, data.config.enabled ? "Продажи выключены" : "Продажи включены");
          }}>
          {data.config.enabled ? "Выключить продажи" : "Включить продажи"}
        </button>
      </section>

      <section className="band">
        <h2>Глобальная наценка</h2>
        <label className="field"><span>Наценка, % к цене AutoSMO</span><input value={markup} onChange={(e) => setMarkup(e.target.value)} inputMode="decimal" /></label>
        <label className="field"><span>Минимальная сумма заказа, $</span><input value={minPrice} onChange={(e) => setMinPrice(e.target.value)} inputMode="decimal" /></label>
        <button className="btn wide" disabled={!!busy} onClick={() => save({ markup_percent: Number(markup), min_price: Number(minPrice) }, "Наценка сохранена")}>Сохранить</button>
        <p className="muted small">Розничная цена = цена AutoSMO × (1 + наценка). Пересчитывается сама при каждой синхронизации. У отдельной услуги можно задать свою наценку или фиксированную цену.</p>
      </section>
    </>
  );
}

interface AdminService {
  id: number; name: string; category: string; platform: string; type: string; rate: number; retail: number; profitPer1000: number;
  markupPercent: number | null; retailFixed: number | null; min: number; max: number; refill: boolean; cancel: boolean;
  available: boolean; hidden: boolean; disabled: boolean; onSale: boolean; reason: string | null; syncedAt: string;
}

function Services() {
  const [platform, setPlatform] = useState("all");
  const [q, setQ] = useState("");
  const [query, setQuery] = useState("");
  const [off, setOff] = useState(false);
  const { data, error, reload } = useLoad<{ services: AdminService[] }>(`/admin/smm/services?platform=${platform}&q=${encodeURIComponent(query)}${off ? "&filter=off" : ""}`);
  const [edit, setEdit] = useState<AdminService | null>(null);

  const patch = async (id: number, body: Record<string, unknown>) => {
    try { await api(`/admin/smm/services/${id}`, { method: "PUT", body }); await reload(); } catch (e) { toast((e as ApiError).message, "err"); }
  };

  return (
    <>
      <div className="chips scroll band">
        {["all", "telegram", "instagram", "tiktok", "youtube", "other"].map((p) => (
          <button key={p} className={p === platform ? "chip on" : "chip"} onClick={() => setPlatform(p)}>{p === "all" ? "Все" : p === "other" ? "Другие" : SMM_TITLE[p as SmmPlatform]}</button>
        ))}
        <button className={off ? "chip on" : "chip"} onClick={() => setOff(!off)}>Выключенные</button>
      </div>
      <div className="band">
        <label className="field"><span>Поиск по названию, категории или ID</span>
          <input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Enter" && setQuery(q)} onBlur={() => setQuery(q)} />
        </label>
      </div>
      {error ? <Notice title="Ошибка" text={error.message} action="Повторить" onAction={reload} />
        : !data ? <Rows n={4} />
        : data.services.length === 0 ? <Notice title="Пусто" text="Синхронизируйте каталог на вкладке «Подключение»." />
        : (
          <div className="band smm-admin-table">
            {data.services.length === 300 && <p className="muted small">Показаны первые 300 — уточните поиск.</p>}
            {data.services.map((s) => (
              <div key={s.id} className={`smm-svc glass ${s.onSale ? "" : "off"}`}>
                <div className="smm-svc-top"><b>#{s.id} · {s.name}</b><span>{usd(s.retail)}</span></div>
                <div className="muted">{s.category} · {s.type} · {fmtQty(s.min)}–{fmtQty(s.max)}{s.refill ? " · refill" : ""}{s.cancel ? " · cancel" : ""}</div>
                <div className="muted">Себестоимость {usd(s.rate)} · розница {usd(s.retail)} · прибыль {usd(s.profitPer1000)} за 1000
                  {s.retailFixed != null ? " · фикс. цена" : s.markupPercent != null ? ` · наценка ${s.markupPercent}%` : ""}</div>
                {!s.onSale && s.reason && <div className="muted">Не продаётся: {s.reason}</div>}
                <div className="smm-svc-actions">
                  <button className={s.hidden ? "chip on" : "chip"} onClick={() => patch(s.id, { hidden: !s.hidden })}>{s.hidden ? "Скрыта" : "Скрыть"}</button>
                  <button className={s.disabled ? "chip on" : "chip"} onClick={() => patch(s.id, { disabled: !s.disabled })}>{s.disabled ? "Отключена" : "Отключить"}</button>
                  <button className="chip" onClick={() => setEdit(s)}>Цена</button>
                </div>
              </div>
            ))}
          </div>
        )}
      {edit && <PriceSheet s={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); }} />}
    </>
  );
}

function PriceSheet({ s, onClose, onSaved }: { s: AdminService; onClose: () => void; onSaved: () => void }) {
  const [markup, setMarkup] = useState(s.markupPercent != null ? String(s.markupPercent) : "");
  const [retail, setRetail] = useState(s.retailFixed != null ? String(s.retailFixed) : "");
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      await api(`/admin/smm/services/${s.id}`, { method: "PUT", body: { markup_percent: markup.trim() === "" ? null : Number(markup), retail_per_1000: retail.trim() === "" ? null : Number(retail) } });
      toast("Сохранено"); onSaved();
    } catch (e) { toast((e as ApiError).message, "err"); setBusy(false); }
  };
  return (
    <Sheet open onClose={onClose} title={`Услуга #${s.id}`} footer={<button className="btn wide" disabled={busy} onClick={save}>Сохранить</button>}>
      <p className="confirm-title">{s.name}</p>
      <p className="small muted">Себестоимость {usd(s.rate)} за 1000</p>
      <label className="field"><span>Своя наценка, % (пусто — глобальная)</span><input value={markup} onChange={(e) => setMarkup(e.target.value)} inputMode="decimal" /></label>
      <label className="field"><span>Фиксированная цена за 1000, $ (пусто — по наценке)</span><input value={retail} onChange={(e) => setRetail(e.target.value)} inputMode="decimal" /></label>
      <p className="small muted">Фиксированная цена важнее наценки. Если AutoSMO поднимет цену выше неё, услуга сама снимется с продажи.</p>
    </Sheet>
  );
}

interface AdminOrder {
  id: string; service: string; serviceId: number; platform: string; link: string; quantity: number; price: number; refunded: number;
  status: string; statusLabel: string; createdAt: string; supplierOrderId: number | null; supplierStatus: string | null;
  cost: number; charge: number | null; remains: number | null; errorCode: string | null; errorMessage: string | null;
  refillId: string | null; refillStatus: string | null; userId: string;
}

function Orders() {
  const [status, setStatus] = useState("all");
  const { data, error, reload } = useLoad<{ orders: AdminOrder[] }>(`/admin/smm/orders?status=${status}`);
  const [open, setOpen] = useState<string | null>(null);
  return (
    <>
      <div className="chips scroll band">
        {["all", "review", "placed", "completed", "partial", "canceled", "refunded"].map((s) => (
          <button key={s} className={s === status ? "chip on" : "chip"} onClick={() => setStatus(s)}>{s === "all" ? "Все" : STATUS[s]}</button>
        ))}
      </div>
      {error ? <Notice title="Ошибка" text={error.message} action="Повторить" onAction={reload} />
        : !data ? <Rows n={4} />
        : data.orders.length === 0 ? <Notice title="Заказов нет" text="" />
        : (
          <div className="list">
            {data.orders.map((o) => (
              <button key={o.id} className="row" onClick={() => setOpen(o.id)}>
                <div className="row-main">
                  <div className="row-title">{o.service}</div>
                  <div className="row-meta"><span className={`status ${o.status === "review" ? "refunded" : ""}`}>{STATUS[o.status] ?? o.status}</span>
                    <span className="muted">{fmtQty(o.quantity)} · {dateTime(o.createdAt)}{o.supplierOrderId ? ` · #${o.supplierOrderId}` : ""}</span></div>
                  {o.errorMessage && <div className="small muted">{o.errorMessage}</div>}
                </div>
                <div className="row-price">{usd(o.price)}</div>
              </button>
            ))}
          </div>
        )}
      {open && <OrderSheet id={open} onClose={() => { setOpen(null); reload(); }} />}
    </>
  );
}

function OrderSheet({ id, onClose }: { id: string; onClose: () => void }) {
  const { data, error, reload } = useLoad<{ order: AdminOrder; events: { status: string | null; note: string; created_at: string }[]; user: { telegram_id: number; username: string | null } | null }>(`/admin/smm/orders/${id}`);
  const [busy, setBusy] = useState(false);
  const [supplierId, setSupplierId] = useState("");
  const act = async (action: string, body: Record<string, unknown> = {}, confirmText?: string) => {
    if (confirmText && !(await confirmDialog(confirmText))) return;
    setBusy(true);
    try { await api(`/admin/smm/orders/${id}/${action}`, { method: "POST", body }); toast("Готово"); await reload(); } catch (e) { toast((e as ApiError).message, "err"); } finally { setBusy(false); }
  };
  return (
    <Sheet open onClose={onClose} title="Заказ накрутки">
      {error ? <Notice title="Ошибка" text={error.message} /> : !data ? <Rows n={3} /> : (() => {
        const o = data.order;
        return (
          <>
            <p className="confirm-title">{o.service}</p>
            <dl className="specs">
              <div><dt>Статус</dt><dd>{STATUS[o.status] ?? o.status}{o.supplierStatus ? ` · ${o.supplierStatus}` : ""}</dd></div>
              <div><dt>Покупатель</dt><dd>{data.user ? (data.user.username ? `@${data.user.username}` : data.user.telegram_id) : "—"}</dd></div>
              <div><dt>Ссылка</dt><dd className="small">{o.link}</dd></div>
              <div><dt>Количество</dt><dd>{fmtQty(o.quantity)}{o.remains != null ? ` · осталось ${fmtQty(o.remains)}` : ""}</dd></div>
              <div><dt>Цена / возврат</dt><dd>{usd(o.price)} / {usd(o.refunded)}</dd></div>
              <div><dt>Себестоимость</dt><dd>{usd(o.charge ?? o.cost)}{o.charge != null ? " (факт)" : " (расчёт)"}</dd></div>
              <div><dt>Заказ AutoSMO</dt><dd>{o.supplierOrderId ?? "—"}</dd></div>
              {o.refillId && <div><dt>Докрутка</dt><dd>#{o.refillId} · {o.refillStatus}</dd></div>}
              {o.errorMessage && <div><dt>Ошибка</dt><dd className="small">{o.errorMessage}</dd></div>}
            </dl>
            <Copy value={o.id} label="Скопировать ID заказа" />
            {o.status === "review" && (
              <div className="note">
                <b>Ответ AutoSMO не получен</b>
                <p className="small muted">Заказ мог создаться. Найдите его в панели AutoSMO по ссылке и времени. Если нашли — укажите номер, и мы будем следить за ним. Если заказа там нет — верните деньги покупателю.</p>
                <label className="field"><span>Номер заказа AutoSMO</span><input value={supplierId} onChange={(e) => setSupplierId(e.target.value.replace(/\D/g, ""))} inputMode="numeric" /></label>
                <button className="btn wide" disabled={busy || !supplierId} onClick={() => act("link", { supplierOrderId: Number(supplierId) })}>Связать</button>
                <button className="btn ghost wide" disabled={busy} onClick={() => act("refund", {}, "Вернуть покупателю всю сумму? Сделайте это, только если заказа нет в панели AutoSMO.")}>Вернуть деньги</button>
              </div>
            )}
            {o.status === "placed" && (
              <div className="smm-svc-actions">
                <button className="chip" disabled={busy} onClick={() => act("check")}>Проверить статус</button>
                <button className="chip" disabled={busy} onClick={() => act("cancel", {}, "Запросить отмену у AutoSMO? Деньги вернутся, когда поставщик подтвердит отмену.")}>Отменить у поставщика</button>
              </div>
            )}
            {["completed", "partial"].includes(o.status) && (
              <div className="smm-svc-actions">
                <button className="chip" disabled={busy} onClick={() => act("refill")}>Запросить докрутку</button>
                {o.refillId && <button className="chip" disabled={busy} onClick={() => act("refill-status")}>Статус докрутки</button>}
              </div>
            )}
            <h3 className="small muted">История</h3>
            <ul className="events">{data.events.map((e, i) => <li key={i}><span className="muted small">{dateTime(e.created_at)}</span> {e.note}</li>)}</ul>
          </>
        );
      })()}
    </Sheet>
  );
}

function Errors() {
  const { data, error, reload } = useLoad<{ errors: { id: number; action: string; http_status: number | null; error_kind: string; message: string | null; created_at: string }[] }>("/admin/smm/errors");
  if (error) return <Notice title="Ошибка" text={error.message} action="Повторить" onAction={reload} />;
  if (!data) return <Rows n={3} />;
  if (!data.errors.length) return <Notice title="Ошибок нет" text="" />;
  return (
    <div className="list">
      {data.errors.map((e) => (
        <div key={e.id} className="row static">
          <div className="row-main">
            <div className="row-title">{e.action} · {e.error_kind}{e.http_status ? ` · HTTP ${e.http_status}` : ""}</div>
            <div className="small muted">{dateTime(e.created_at)} · {e.message}</div>
          </div>
        </div>
      ))}
    </div>
  );
}
