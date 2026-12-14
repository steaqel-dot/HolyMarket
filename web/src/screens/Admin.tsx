import { useCallback, useEffect, useState } from "react";
import type { Nav } from "../App";
import { api, ApiError, newKey } from "../api";
import { dateTime, rub } from "../format";
import { Notice, Rows, Sheet, toast } from "../ui/kit";
import { confirmDialog } from "../tg";

type Tab = "overview" | "orders" | "errors" | "pricing" | "hidden" | "users";
const TABS: { id: Tab; label: string }[] = [
  { id: "overview", label: "Обзор" }, { id: "orders", label: "Заказы" }, { id: "errors", label: "Ошибки API" },
  { id: "pricing", label: "Наценка" }, { id: "hidden", label: "Скрытые" }, { id: "users", label: "Пользователи" },
];
const STATUSES: Record<string, string> = {
  reserved: "Оформляется", processing: "Покупка", pending_verification: "Проверка", completed: "Выполнен", refunded: "Возврат",
};

export function Admin({ nav }: { nav: Nav }) {
  const [tab, setTab] = useState<Tab>("overview");
  void nav;
  return (
    <div className="admin">
      <div className="hero band"><h1>Управление</h1></div>
      <div className="chips scroll band">
        {TABS.map((t) => <button key={t.id} className={t.id === tab ? "chip on" : "chip"} onClick={() => setTab(t.id)}>{t.label}</button>)}
      </div>
      {tab === "overview" && <Overview />}
      {tab === "orders" && <OrdersAdmin />}
      {tab === "errors" && <Errors />}
      {tab === "pricing" && <Pricing />}
      {tab === "hidden" && <Hidden />}
      {tab === "users" && <Users />}
    </div>
  );
}

function useLoad<T>(path: string | null) {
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
  const { data, error, reload } = useLoad<{ stats: Record<"day" | "month" | "all", Stats>; errors24h: number; lzt: { username: string; balance: string; hold: string; currency: string; currencyOk: boolean } | null; lztError: string | null }>("/admin/overview");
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
              <b>{rub(Number(s.profit))}</b>
              <span className="small muted">прибыль · {s.completed_count} продаж · выручка {rub(Number(s.revenue))}</span>
            </div>
          ))}
        </div>
      </section>
      <section className="band">
        <h2>Аккаунт LZT.Market</h2>
        {data.lzt ? (
          <dl className="specs">
            <div><dt>Пользователь</dt><dd>{data.lzt.username}</dd></div>
            <div><dt>Баланс</dt><dd>{data.lzt.balance} {data.lzt.currency.toUpperCase()}</dd></div>
            <div><dt>В холде</dt><dd>{data.lzt.hold}</dd></div>
            <div><dt>Валюта</dt><dd className={data.lzt.currencyOk ? "" : "neg"}>{data.lzt.currencyOk ? "RUB — ок" : `${data.lzt.currency.toUpperCase()} — покупки заблокированы`}</dd></div>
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
              <div className="row-price">{rub(Number(o.price_amount))}<span className={`small ${o.status === "completed" ? "pos" : "muted"}`}>+{rub(Number(o.profit_amount))}</span></div>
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
            <div><dt>Себестоимость</dt><dd>{rub(Number(data.order.cost_amount))}</dd></div>
            <div><dt>Цена продажи</dt><dd>{rub(Number(data.order.price_amount))}</dd></div>
            <div><dt>Прибыль</dt><dd className="pos">{rub(Number(data.order.profit_amount))}</dd></div>
            <div><dt>Наценка</dt><dd>{data.order.pricing_rule?.markup_percent}% · {data.order.pricing_rule?.min_markup}–{data.order.pricing_rule?.max_markup} ₽</dd></div>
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
      {([["markup_percent", "Процент наценки, %"], ["min_markup", "Минимальная наценка, ₽"], ["max_markup", "Максимальная наценка, ₽"]] as const).map(([k, l]) => (
        <label key={k} className="field" htmlFor={`p-${k}`}>
          <span>{l}</span>
          <input id={`p-${k}`} inputMode="decimal" value={form[k]} onChange={(e) => setForm({ ...form, [k]: e.target.value.replace(",", ".").replace(/[^\d.]/g, "") })} />
        </label>
      ))}
      <h3>Пример</h3>
      <dl className="specs">
        {[50, 300, 1000, 5000, 30000].map((c) => <div key={c}><dt>Цена LZT {rub(c)}</dt><dd>{rub(priceOf(c))} <span className="pos small">+{rub(priceOf(c) - c)}</span></dd></div>)}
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
      <p className="muted">Платёжный провайдер не подключён, поэтому баланс пополняется здесь вручную. Каждая операция записывается в журнал.</p>
      <input id="users-q" type="search" placeholder="@username или Telegram ID" value={q} onChange={(e) => setQ(e.target.value)} />
      {error ? <p className="alert">{error.message}</p> : !data ? <Rows n={3} /> : (
        <div className="list flush">
          {data.users.map((u) => (
            <button key={u.id} className="row" onClick={() => { setSel(u); setAmount(""); setComment(""); setKey(newKey()); }}>
              <div className="row-main">
                <div className="row-title">{u.username ? `@${u.username}` : u.first_name ?? "Без имени"}</div>
                <div className="row-meta"><span className="muted">ID {u.telegram_id}</span></div>
              </div>
              <div className="row-price">{rub(Number(u.balance))}</div>
            </button>
          ))}
        </div>
      )}
      <Sheet open={!!sel} onClose={() => setSel(null)} title="Изменить баланс">
        {sel && <>
          <p>{sel.username ? `@${sel.username}` : sel.first_name} · сейчас {rub(Number(sel.balance))}</p>
          <label className="field" htmlFor="adj-amount"><span>Сумма, ₽ (минус — списание)</span>
            <input id="adj-amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(",", ".").replace(/[^\d.-]/g, ""))} /></label>
          <label className="field" htmlFor="adj-comment"><span>Комментарий</span>
            <input id="adj-comment" value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Например: оплата по счёту №…" /></label>
          <button className="btn wide" disabled={busy || !Number(amount)} onClick={async () => {
            setBusy(true);
            try {
              const r = await api<{ balance: number }>(`/admin/users/${sel.id}/balance`, { method: "POST", body: { amount: Number(amount), comment, idempotencyKey: key } });
              toast(`Баланс: ${rub(Number(r.balance))}`); setSel(null); reload();
            } catch (e) { toast((e as ApiError).message, "err"); } finally { setBusy(false); }
          }}>{busy ? "Сохраняем…" : "Применить"}</button>
        </>}
      </Sheet>
    </section>
  );
}

function Pager({ page, hasNext, setPage }: { page: number; hasNext: boolean; setPage: (p: number) => void }) {
  if (page === 1 && !hasNext) return null;
  return (
    <div className="pager band">
      <button className="btn ghost" disabled={page === 1} onClick={() => setPage(page - 1)}>Назад</button>
      <span className="muted small">стр. {page}</span>
      <button className="btn ghost" disabled={!hasNext} onClick={() => setPage(page + 1)}>Дальше</button>
    </div>
  );
}
