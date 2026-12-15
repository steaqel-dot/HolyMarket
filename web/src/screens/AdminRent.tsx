// Admin section for the Marketapp rent integration.
import { useEffect, useState } from "react";
import { api, ApiError } from "../api";
import { dateTime } from "../format";
import { usd } from "../money";
import type { Nav } from "../App";
import { endDate, ORDER_CLASS, RENT_MARK, RENT_SHORT, resetRentMeta, type RentCategory, type RentItem, type RentOrder } from "../rent";
import { confirmDialog } from "../tg";
import { Copy, Mark, Notice, Rows, Sheet, toast } from "../ui/kit";
import { useLoad } from "./Admin";

const CATS: RentCategory[] = ["numbers", "usernames", "gifts"];
type Sub = "status" | "settings" | "catalog" | "orders" | "rentals" | "errors";
const SUBS: { id: Sub; label: string }[] = [
  { id: "status", label: "Подключение" }, { id: "settings", label: "Категории и наценка" }, { id: "catalog", label: "Каталог" },
  { id: "orders", label: "Заказы" }, { id: "rentals", label: "Активные аренды" }, { id: "errors", label: "Ошибки" },
];

interface CatCfg { enabled: boolean; min_days: number | null; max_days: number | null }
interface Rule { markup_percent: number; min_markup: number; max_markup: number }
interface Overview {
  config: { categories: Record<RentCategory, CatCfg>; catalog_ttl_seconds: number };
  pricing: Record<RentCategory, Rule>;
  connection: { ok: boolean; message: string; rented?: number };
  wallet: { configured: boolean; address?: string; version?: string; status?: string; balance_gram?: number; balance_usd?: number | null; error?: string };
  orders: Record<string, number>; active_rentals: number; errors_24h: number;
}

export function RentAdmin({ nav }: { nav: Nav }) {
  const [sub, setSub] = useState<Sub>("status");
  return (
    <>
      <div className="chips scroll band">
        {SUBS.map((s) => <button key={s.id} className={s.id === sub ? "chip on" : "chip"} onClick={() => setSub(s.id)}>{s.label}</button>)}
      </div>
      {sub === "status" && <Status />}
      {sub === "settings" && <Settings />}
      {sub === "catalog" && <Catalog nav={nav} />}
      {sub === "orders" && <Orders />}
      {sub === "rentals" && <Rentals />}
      {sub === "errors" && <Errors />}
    </>
  );
}

function Status() {
  const { data, error, reload } = useLoad<Overview>("/admin/rent/overview");
  if (error) return <Notice title="Ошибка" text={error.message} action="Повторить" onAction={reload} />;
  if (!data) return <Rows n={3} />;
  const w = data.wallet;
  return (
    <>
      <section className="band">
        <span className="muted small">Кошелёк аренды{w.version ? ` · ${w.version}` : ""}</span>
        {w.balance_gram != null ? <div className="lzt-balance">{w.balance_gram.toFixed(3)} Gram</div> : (
          <div className="alert">{w.configured ? `Не удалось прочитать кошелёк: ${w.error}` : "Секрет RENT_WALLET_MNEMONIC не задан в Supabase"}</div>
        )}
        {w.balance_usd != null && <p className="muted small">≈ {usd(w.balance_usd)}. С этого кошелька оплачиваются аренды — держите на нём небольшой оборотный запас.</p>}
        {w.address && <><pre className="body">{w.address}</pre><Copy value={w.address} label="Скопировать адрес" /></>}
        <dl className="specs">
          <div><dt>Marketapp API</dt><dd className={data.connection.ok ? "pos" : "neg"}>{data.connection.ok ? "подключено" : data.connection.message}</dd></div>
          {data.connection.ok && <div><dt>Аренд у Marketapp</dt><dd>{data.connection.rented}</dd></div>}
          <div><dt>Активных аренд покупателей</dt><dd>{data.active_rentals}</dd></div>
          <div><dt>Заказов в работе</dt><dd>{(data.orders.reserved ?? 0) + (data.orders.sending ?? 0) + (data.orders.sent ?? 0)}</dd></div>
          <div><dt>На проверке</dt><dd className={data.orders.review ? "neg" : ""}>{data.orders.review ?? 0}</dd></div>
          <div><dt>Ошибок за сутки</dt><dd className={data.errors_24h ? "neg" : ""}>{data.errors_24h}</dd></div>
        </dl>
        <div className="row-actions"><button className="btn ghost" onClick={reload}>Проверить подключение</button></div>
      </section>
      <section className="band">
        <h2>Что нужно для работы</h2>
        <ul className="steps small muted">
          <li><b>MARKETAPP_API_TOKEN</b> — токен с marketapp.org/api-token, выпущенный на кошелёк аренды.</li>
          <li><b>RENT_WALLET_MNEMONIC</b> — 24 слова этого кошелька; <b>RENT_WALLET_VERSION</b> — v5r1 (по умолчанию) или v4r2.</li>
          <li><b>RENT_WALLET_ADDRESS</b> — адрес кошелька: сервер сверит его со словами и не будет подписывать, если они не совпадут.</li>
          <li>Категории включаются в «Категории и наценка». Пока категория выключена, покупатели её не видят.</li>
        </ul>
      </section>
    </>
  );
}

const numOrNull = (v: string) => (v.trim() === "" ? null : Math.max(1, Math.floor(Number(v))));

function Settings() {
  const { data, error, reload } = useLoad<Overview>("/admin/rent/overview");
  const [cfg, setCfg] = useState<Overview["config"] | null>(null);
  const [pricing, setPricing] = useState<Overview["pricing"] | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (data) { setCfg(data.config); setPricing(data.pricing); } }, [data]);
  if (error) return <Notice title="Ошибка" text={error.message} action="Повторить" onAction={reload} />;
  if (!cfg || !pricing) return <Rows n={3} />;
  const setCat = (c: RentCategory, patch: Partial<CatCfg>) => setCfg({ ...cfg, categories: { ...cfg.categories, [c]: { ...cfg.categories[c], ...patch } } });
  const setRule = (c: RentCategory, patch: Partial<Rule>) => setPricing({ ...pricing, [c]: { ...pricing[c], ...patch } });
  // The on/off switch is saved at once (with the rest of the form), so it never
  // looks switched on while the server still has the category off.
  const toggle = async (c: RentCategory, enabled: boolean) => {
    const next = { ...cfg, categories: { ...cfg.categories, [c]: { ...cfg.categories[c], enabled } } };
    setCfg(next); setBusy(true);
    try {
      await api("/admin/rent/settings", { method: "PUT", body: { config: next, pricing } });
      resetRentMeta();
      toast(enabled ? `${RENT_SHORT[c]}: включено` : `${RENT_SHORT[c]}: выключено`);
    } catch (e) {
      setCfg(cfg);
      toast((e as ApiError).message, "err");
    } finally { setBusy(false); }
  };
  return (
    <>
      {CATS.map((c) => (
        <section key={c} className="band">
          <div className="rent-cfg-head">
            <h2>{RENT_SHORT[c]}</h2>
            <label className="switch"><input type="checkbox" disabled={busy} checked={cfg.categories[c].enabled} onChange={(e) => toggle(c, e.target.checked)} /><span>{cfg.categories[c].enabled ? "Включена" : "Выключена"}</span></label>
          </div>
          <div className="grid3">
            <label className="field">Наценка, %<input inputMode="decimal" value={pricing[c].markup_percent} onChange={(e) => setRule(c, { markup_percent: Number(e.target.value) })} /></label>
            <label className="field">Мин., $<input inputMode="decimal" value={pricing[c].min_markup} onChange={(e) => setRule(c, { min_markup: Number(e.target.value) })} /></label>
            <label className="field">Макс., $<input inputMode="decimal" value={pricing[c].max_markup} onChange={(e) => setRule(c, { max_markup: Number(e.target.value) })} /></label>
          </div>
          <div className="grid3">
            <label className="field">Срок от, дн.<input inputMode="numeric" placeholder="авто" value={cfg.categories[c].min_days ?? ""} onChange={(e) => setCat(c, { min_days: numOrNull(e.target.value) })} /></label>
            <label className="field">Срок до, дн.<input inputMode="numeric" placeholder="авто" value={cfg.categories[c].max_days ?? ""} onChange={(e) => setCat(c, { max_days: numOrNull(e.target.value) })} /></label>
          </div>
        </section>
      ))}
      <section className="band">
        <label className="field">Обновлять каталог раз в, сек<input inputMode="numeric" value={cfg.catalog_ttl_seconds} onChange={(e) => setCfg({ ...cfg, catalog_ttl_seconds: Number(e.target.value) })} /></label>
        <p className="small muted">Сроки ограничивают выбор покупателя внутри того, что разрешил владелец позиции. Цена всегда пересчитывается на сервере по свежей транзакции Marketapp перед оплатой.</p>
        <div className="row-actions">
          <button className="btn" disabled={busy} onClick={async () => {
            setBusy(true);
            try { await api("/admin/rent/settings", { method: "PUT", body: { config: cfg, pricing } }); resetRentMeta(); toast("Сохранено"); reload(); }
            catch (e) { toast((e as ApiError).message, "err"); } finally { setBusy(false); }
          }}>{busy ? "Сохраняем…" : "Сохранить"}</button>
        </div>
      </section>
    </>
  );
}

function Catalog({ nav }: { nav: Nav }) {
  const [cat, setCat] = useState<RentCategory>("gifts");
  const { data, error, reload } = useLoad<{ items: RentItem[]; stale: boolean }>(`/rent/catalog?category=${cat}&admin=1`);
  const ov = useLoad<Overview>("/admin/rent/overview");
  const enabled = ov.data?.config.categories[cat].enabled ?? false;
  const open = () => {
    if (!enabled) { toast(`«${RENT_SHORT[cat]}» выключена: включите её в «Категории и наценка»`, "err"); return; }
    resetRentMeta();
    nav.push({ name: "rent", cat });
  };
  return (
    <>
      <div className="segment band">
        {CATS.map((c) => <button key={c} className={c === cat ? "on" : ""} onClick={() => setCat(c)}>{RENT_SHORT[c]}</button>)}
      </div>
      {ov.data && !enabled && <div className="alert band">Категория выключена: покупатели её не видят. Включите её в «Категории и наценка».</div>}
      {error ? <Notice title="Ошибка" text={error.message} action="Повторить" onAction={reload} />
        : !data ? <Rows n={4} />
        : data.items.length === 0 ? <Notice title="Нет предложений" />
        : (
          <div className="list">
            {data.items.map((it) => (
              <button key={it.id} className="row" onClick={open}>
                <Mark mark={RENT_MARK[it.category]} image={it.image} />
                <div className="row-main">
                  <div className="row-title">{it.name}</div>
                  <div className="row-meta"><span className="muted">{it.min_days}–{it.max_days} дн.</span><span className="muted">закупка {usd(it.cost_per_day_usd ?? 0)}/день</span></div>
                </div>
                <div className="row-price">{usd(it.per_day_usd)}<span className="muted small">/день</span></div>
              </button>
            ))}
          </div>
        )}
    </>
  );
}

type AdminOrder = RentOrder & { user: { telegram_id: number; username: string | null; first_name: string | null } | null; cost_usd: number; cost_gram: number; profit_usd: number; error_code: string | null; error_message: string | null; attempts: number };
const FILTERS: { id: string; label: string }[] = [
  { id: "", label: "Все" }, { id: "review", label: "На проверке" }, { id: "sent", label: "Ждут подтверждения" }, { id: "completed", label: "Выполнены" }, { id: "refunded", label: "Возвраты" },
];

function Orders() {
  const [status, setStatus] = useState("");
  const { data, error, reload } = useLoad<{ total: number; items: AdminOrder[] }>(`/admin/rent/orders?status=${status}&limit=50`);
  const [open, setOpen] = useState<string | null>(null);
  return (
    <>
      <div className="chips scroll band">
        {FILTERS.map((f) => <button key={f.id} className={f.id === status ? "chip on" : "chip"} onClick={() => setStatus(f.id)}>{f.label}</button>)}
      </div>
      {error ? <Notice title="Ошибка" text={error.message} action="Повторить" onAction={reload} />
        : !data ? <Rows n={4} />
        : data.items.length === 0 ? <Notice title="Заказов нет" />
        : (
          <div className="list">
            {data.items.map((o) => (
              <button key={o.id} className="row" onClick={() => setOpen(o.id)}>
                <Mark mark={RENT_MARK[o.category]} image={o.image} />
                <div className="row-main">
                  <div className="row-title">{o.name}{o.kind === "extend" ? " · продление" : ""}</div>
                  <div className="row-meta">
                    <span className={`status ${ORDER_CLASS[o.status]}`}>{o.status_text}</span>
                    <span className="muted">{o.user?.username ? `@${o.user.username}` : o.user?.telegram_id} · {dateTime(o.created_at)}</span>
                  </div>
                </div>
                <div className="row-price">{usd(o.price_usd)}<span className={`small ${o.status === "completed" ? "pos" : "muted"}`}>{o.status === "completed" ? `+${usd(o.profit_usd)}` : `закупка ${usd(o.cost_usd)}`}</span></div>
              </button>
            ))}
          </div>
        )}
      {open && <OrderSheet id={open} onClose={() => { setOpen(null); reload(); }} />}
    </>
  );
}

interface OrderDetail {
  id: string; kind: string; nft_name: string; nft_address: string; status: string; days: number; price_usd: string; cost_usd: string; cost_nano: string;
  ton_usd: string; wallet_seqno: number | null; msg_hash: string | null; valid_until: string | null; end_time: string | null;
  error_code: string | null; error_message: string | null; attempts: number; created_at: string;
  events: { status: string | null; note: string | null; created_at: string }[];
}

function OrderSheet({ id, onClose }: { id: string; onClose: () => void }) {
  const [d, setD] = useState<OrderDetail | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { api<OrderDetail>(`/admin/rent/orders/${id}`).then(setD).catch((e) => toast((e as ApiError).message, "err")); }, [id]);
  const act = async (a: "check" | "refund") => {
    if (a === "refund" && !(await confirmDialog("Вернуть деньги покупателю? Сделайте это, только если аренда точно не оформлена у Marketapp."))) return;
    setBusy(true);
    try { setD(await api<OrderDetail>(`/admin/rent/orders/${id}/${a}`, { method: "POST" })); toast(a === "check" ? "Проверено" : "Возвращено"); }
    catch (e) { toast((e as ApiError).message, "err"); } finally { setBusy(false); }
  };
  return (
    <Sheet open onClose={onClose} title="Заказ аренды">
      {!d ? <Rows n={2} /> : (
        <>
          <p className="confirm-title">{d.nft_name}</p>
          <dl className="specs">
            <div><dt>Статус</dt><dd>{d.status}</dd></div>
            <div><dt>Срок</dt><dd>{d.days} дн. · {d.kind === "extend" ? "продление" : "аренда"}</dd></div>
            <div><dt>Цена покупателю</dt><dd>{usd(Number(d.price_usd))}</dd></div>
            <div><dt>Закупка</dt><dd>{(Number(d.cost_nano) / 1e9).toFixed(3)} Gram · {usd(Number(d.cost_usd))}</dd></div>
            <div><dt>Прибыль</dt><dd>{usd(Number(d.price_usd) - Number(d.cost_usd))}</dd></div>
            {d.end_time && <div><dt>Аренда до</dt><dd>{endDate(d.end_time)}</dd></div>}
            <div><dt>Seqno кошелька</dt><dd>{d.wallet_seqno ?? "—"}</dd></div>
            {d.error_message && <div><dt>Ошибка</dt><dd>{d.error_message}</dd></div>}
            <div><dt>NFT</dt><dd className="small">{d.nft_address}</dd></div>
          </dl>
          <div className="events">
            {d.events.map((e, i) => <p key={i} className="small"><span className="muted">{dateTime(e.created_at)}</span> {e.note}</p>)}
          </div>
          <div className="row-actions">
            {["reserved", "sending", "sent", "review"].includes(d.status) && <button className="btn ghost" disabled={busy} onClick={() => act("check")}>Проверить у Marketapp</button>}
            {["review", "reserved"].includes(d.status) && <button className="btn ghost" disabled={busy} onClick={() => act("refund")}>Вернуть деньги</button>}
          </div>
          {d.status === "review" && <p className="small muted">Транзакция прошла в сети, но Marketapp не показывает аренду. Нажмите «Проверить» — если аренда найдётся, заказ завершится. Если её нет, проверьте кошелёк в обозревателе TON и верните деньги.</p>}
        </>
      )}
    </Sheet>
  );
}

function Rentals() {
  const { data, error, reload } = useLoad<{ items: { id: string; category: RentCategory; nft_name: string; image_url: string | null; end_time: string; total_days: number; users: { telegram_id: number; username: string | null } | null }[] }>("/admin/rent/rentals");
  if (error) return <Notice title="Ошибка" text={error.message} action="Повторить" onAction={reload} />;
  if (!data) return <Rows n={4} />;
  if (!data.items.length) return <Notice title="Активных аренд нет" />;
  return (
    <div className="list">
      {data.items.map((r) => (
        <div key={r.id} className="row static">
          <Mark mark={RENT_MARK[r.category]} image={r.image_url} />
          <div className="row-main">
            <div className="row-title">{r.nft_name}</div>
            <div className="row-meta"><span className="muted">{r.users?.username ? `@${r.users.username}` : r.users?.telegram_id}</span><span className="muted">{r.total_days} дн.</span></div>
          </div>
          <div className="row-price small">до {endDate(r.end_time)}</div>
        </div>
      ))}
    </div>
  );
}

function Errors() {
  const { data, error, reload } = useLoad<{ items: { id: number; method: string; endpoint: string; http_status: number | null; error_kind: string; error_code: string | null; message: string | null; created_at: string }[] }>("/admin/rent/errors");
  if (error) return <Notice title="Ошибка" text={error.message} action="Повторить" onAction={reload} />;
  if (!data) return <Rows n={4} />;
  if (!data.items.length) return <Notice title="Ошибок нет" />;
  return (
    <div className="list">
      {data.items.map((e) => (
        <div key={e.id} className="row static">
          <div className="row-main">
            <div className="row-title">{e.message ?? e.error_kind}</div>
            <div className="row-meta"><span className="tag">{e.error_kind}{e.http_status ? ` ${e.http_status}` : ""}{e.error_code ? ` · ${e.error_code}` : ""}</span><span className="muted">{e.method} {e.endpoint} · {dateTime(e.created_at)}</span></div>
          </div>
        </div>
      ))}
    </div>
  );
}
