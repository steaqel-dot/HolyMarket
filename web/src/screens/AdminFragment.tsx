// Admin section for Telegram Stars / Premium bought on Fragment.
import { useEffect, useRef, useState } from "react";
import { api, ApiError } from "../api";
import { dateTime } from "../format";
import { usd } from "../money";
import { FRAG_CLASS, fragTitle, resetFragMeta, type FragOrder } from "../stars";
import { confirmDialog, openLink } from "../tg";
import { Copy, Notice, Rows, Sheet, toast } from "../ui/kit";
import { useLoad } from "./Admin";

type Sub = "status" | "settings" | "orders" | "events" | "errors";
const SUBS: { id: Sub; label: string }[] = [
  { id: "status", label: "Подключение" }, { id: "settings", label: "Цены и настройки" }, { id: "orders", label: "Заказы" },
  { id: "events", label: "Журнал" }, { id: "errors", label: "Ошибки" },
];

interface Period { enabled: boolean; cost_usd: number }
interface Config {
  auto: "off" | "auto"; pay: "usdt" | "ton"; max_slippage_percent: number; kzt_per_usd: number | null;
  stars: { enabled: boolean; min: number; max: number; presets: number[]; cost_per_star_usd: number; markup_percent: number; daily_limit: number };
  premium: { enabled: boolean; markup_percent: number; daily_limit: number; periods: Record<string, Period> };
}
interface Overview {
  config: Config; kzt_auto: number | null;
  fragment: { logged: boolean; source: "login" | "env" | null; saved_at: string | null; ok: boolean | null; checked_at: string | null; message: string | null; paused: string | null; login_pending: { mode: string; link: string | null } | null };
  wallet: { configured: boolean; address?: string; gram?: number; usdt?: number; error?: string };
  counts: Record<string, number>; sold_today: { stars: number; premium: number };
}

export function FragmentAdmin() {
  const [sub, setSub] = useState<Sub>("status");
  return (
    <>
      <div className="chips scroll band">
        {SUBS.map((s) => <button key={s.id} className={s.id === sub ? "chip on" : "chip"} onClick={() => setSub(s.id)}>{s.label}</button>)}
      </div>
      {sub === "status" && <Status />}
      {sub === "settings" && <Settings />}
      {sub === "orders" && <Orders />}
      {sub === "events" && <Events />}
      {sub === "errors" && <Errors />}
    </>
  );
}

function Status() {
  const { data, error, reload } = useLoad<Overview>("/admin/fragment/overview");
  const [busy, setBusy] = useState(false);
  if (error) return <Notice title="Ошибка" text={error.message} action="Повторить" onAction={reload} />;
  if (!data) return <Rows n={3} />;
  const f = data.fragment, w = data.wallet;
  const waiting = (data.counts.manual ?? 0) + (data.counts.review ?? 0);
  const act = async (path: string, ok: string) => {
    setBusy(true);
    try { const r = await api<{ ok?: boolean; message?: string; requeued?: number }>(path, { method: "POST" }); toast(r.message ?? (r.requeued != null ? `${ok}: ${r.requeued} в очередь` : ok), r.ok === false ? "err" : "ok"); reload(); }
    catch (e) { toast((e as ApiError).message, "err"); } finally { setBusy(false); }
  };
  return (
    <>
      <section className="band">
        <span className="muted small">Кошелёк магазина (тот же, что для аренды)</span>
        {w.configured && w.gram != null ? (
          <div className="kpis">
            <div className="kpi"><span className="muted small">USD₮</span><b>{(w.usdt ?? 0).toFixed(2)}</b></div>
            <div className="kpi"><span className="muted small">Gram</span><b>{w.gram.toFixed(3)}</b></div>
          </div>
        ) : <div className="alert">{w.configured ? `Не удалось прочитать кошелёк: ${w.error}` : "Секреты RENT_WALLET_* не заданы в Supabase"}</div>}
        {w.address && <><pre className="body">{w.address}</pre><Copy value={w.address} label="Скопировать адрес" /></>}
        <p className="small muted">С этого кошелька оплачиваются Stars и Premium. Для оплаты в USD₮ держите на нём USD₮ и немного Gram на комиссию сети (≈0,05 за заказ).</p>
      </section>

      <section className="band">
        <h2>Fragment</h2>
        <dl className="specs">
          <div><dt>Вход</dt><dd className={f.logged ? (f.ok === false ? "neg" : "pos") : "neg"}>{f.logged ? (f.source === "env" ? "из секрета FRAGMENT_COOKIES" : "выполнен") : "не выполнен"}</dd></div>
          {f.saved_at && <div><dt>Вошли</dt><dd>{dateTime(f.saved_at)}</dd></div>}
          {f.message && <div><dt>Последняя проверка</dt><dd className={f.ok ? "pos" : "neg"}>{f.message}{f.checked_at ? ` · ${dateTime(f.checked_at)}` : ""}</dd></div>}
          <div><dt>Автопокупка</dt><dd className={data.config.auto === "auto" && !f.paused ? "pos" : ""}>{data.config.auto !== "auto" ? "выключена (заказы ждут вас)" : f.paused ? "на паузе" : "включена"}</dd></div>
          <div><dt>Ждут администратора</dt><dd className={waiting ? "neg" : ""}>{waiting}</dd></div>
          <div><dt>В работе</dt><dd>{(data.counts.reserved ?? 0) + (data.counts.processing ?? 0) + (data.counts.sending ?? 0)}</dd></div>
          <div><dt>За сутки</dt><dd>{data.sold_today.stars.toLocaleString("ru-RU")} Stars · {data.sold_today.premium} Premium</dd></div>
        </dl>
        {f.paused && <div className="alert">Пауза: {f.paused}. Устраните причину на fragment.com и нажмите «Снять паузу».</div>}
        <div className="row-actions">
          <button className="btn ghost" disabled={busy || !f.logged} onClick={() => act("/admin/fragment/check", "Проверено")}>Проверить вход</button>
          {f.paused && <button className="btn" disabled={busy} onClick={() => act("/admin/fragment/resume", "Пауза снята")}>Снять паузу</button>}
          {f.logged && f.source === "login" && <button className="btn ghost" disabled={busy} onClick={async () => { if (await confirmDialog("Выйти из Fragment? Автопокупка остановится до нового входа.")) act("/admin/fragment/logout", "Вы вышли"); }}>Выйти</button>}
        </div>
      </section>

      <Login onDone={reload} pending={f.login_pending} />

      <section className="band">
        <h2>Как это работает</h2>
        <ul className="steps small muted">
          <li>У Fragment нет официального API. Сервер работает с fragment.com так же, как браузер: те же запросы, что в KzStarsBot. Если Fragment изменит сайт, автопокупка может перестать работать — заказы тогда уйдут вам, деньги покупателей не теряются.</li>
          <li>Вход: кошелёк магазина подключается к Fragment подписью (TON Connect), а вход в Telegram вы подтверждаете в приложении. Сессия хранится в базе в зашифрованном виде.</li>
          <li>Пока автопокупка выключена или что-то не так (нет входа, KYC, цена выше потолка, мало денег на кошельке), заказы ждут вас во вкладке «Заказы»: купите на fragment.com и нажмите «Выполнено», или верните деньги.</li>
        </ul>
      </section>
    </>
  );
}

function Login({ onDone, pending }: { onDone: () => void; pending: Overview["fragment"]["login_pending"] }) {
  const [phone, setPhone] = useState("");
  const [stage, setStage] = useState<"idle" | "starting" | "waiting">(pending ? "waiting" : "idle");
  const [link, setLink] = useState<string | null>(pending?.link ?? null);
  const [msg, setMsg] = useState<string | null>(null);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);

  const poll = async () => {
    for (let i = 0; i < 100 && alive.current; i++) {
      await new Promise((r) => setTimeout(r, 3000));
      try {
        const r = await api<{ status: string; message?: string; requeued?: number }>("/admin/fragment/login/poll", { method: "POST" });
        if (r.status === "pending") continue;
        setStage("idle"); setLink(null);
        if (r.status === "done") { toast(`Вход в Fragment выполнен${r.requeued ? `, ${r.requeued} заказ(ов) снова в очереди` : ""}`); onDone(); }
        else setMsg(r.message ?? "Вход не выполнен");
        return;
      } catch (e) { setMsg((e as ApiError).message); }
    }
  };
  useEffect(() => { if (pending) poll(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const start = async () => {
    setMsg(null); setStage("starting");
    try {
      const r = await api<{ mode: string; link: string | null }>("/admin/fragment/login/start", { method: "POST", body: { phone } });
      setLink(r.link); setStage("waiting");
      if (r.link) openLink(r.link);
      poll();
    } catch (e) { setStage("idle"); setMsg((e as ApiError).message); }
  };

  return (
    <section className="band">
      <h2>Войти в Fragment</h2>
      {stage === "waiting" ? (
        <>
          <div className="note"><b>Подтвердите вход в Telegram</b>
            <p className="small muted">{link ? "Откройте ссылку и подтвердите вход в Telegram." : "Telegram прислал запрос на вход — подтвердите его в приложении (сообщение от Telegram)."} Ждём подтверждения…</p>
          </div>
          {link && <div className="row-actions"><button className="btn" onClick={() => openLink(link)}>Открыть Telegram</button></div>}
        </>
      ) : (
        <>
          <label className="field">Номер телефона аккаунта Telegram
            <input inputMode="tel" placeholder="+7 700 000 00 00" value={phone} onChange={(e) => setPhone(e.target.value)} />
          </label>
          <p className="small muted">Номер нужен только для запроса входа у Telegram и нигде не сохраняется. Оставьте поле пустым, чтобы войти по ссылке.</p>
          <div className="row-actions"><button className="btn" disabled={stage === "starting"} onClick={start}>{stage === "starting" ? "Подключаем…" : "Войти"}</button></div>
        </>
      )}
      {msg && <div className="alert">{msg}</div>}
    </section>
  );
}

const n = (v: string) => (v.trim() === "" ? NaN : Number(v.replace(",", ".")));

function Settings() {
  const { data, error, reload } = useLoad<Overview>("/admin/fragment/overview");
  const [cfg, setCfg] = useState<Config | null>(null);
  const [presets, setPresets] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (data) { setCfg(data.config); setPresets(data.config.stars.presets.join(", ")); } }, [data]);
  if (error) return <Notice title="Ошибка" text={error.message} action="Повторить" onAction={reload} />;
  if (!cfg || !data) return <Rows n={3} />;
  const st = (p: Partial<Config["stars"]>) => setCfg({ ...cfg, stars: { ...cfg.stars, ...p } });
  const pr = (p: Partial<Config["premium"]>) => setCfg({ ...cfg, premium: { ...cfg.premium, ...p } });
  const per = (m: string, p: Partial<Period>) => pr({ periods: { ...cfg.premium.periods, [m]: { ...cfg.premium.periods[m], ...p } } });
  const sale = (cost: number, mk: number) => Math.ceil(cost * (1 + mk / 100) * 100) / 100;

  const save = async (next: Config, msg = "Сохранено") => {
    setBusy(true);
    try {
      const r = await api<{ config: Config }>("/admin/fragment/settings", { method: "PUT", body: { config: next } });
      setCfg(r.config); setPresets(r.config.stars.presets.join(", ")); resetFragMeta(); toast(msg);
    } catch (e) { toast((e as ApiError).message, "err"); setCfg(data.config); } finally { setBusy(false); }
  };
  const withPresets = (): Config => ({ ...cfg, stars: { ...cfg.stars, presets: presets.split(/[\s,;]+/).map(Number).filter((x) => x > 0) } });

  return (
    <>
      <section className="band">
        <label className="toggle"><span>Продажа Stars</span><input type="checkbox" disabled={busy} checked={cfg.stars.enabled} onChange={(e) => save({ ...withPresets(), stars: { ...withPresets().stars, enabled: e.target.checked } }, e.target.checked ? "Stars включены" : "Stars выключены")} /><i /></label>
        <label className="toggle"><span>Продажа Premium</span><input type="checkbox" disabled={busy} checked={cfg.premium.enabled} onChange={(e) => save({ ...withPresets(), premium: { ...cfg.premium, enabled: e.target.checked } }, e.target.checked ? "Premium включён" : "Premium выключен")} /><i /></label>
        <label className="toggle"><span>Автопокупка на Fragment</span><input type="checkbox" disabled={busy} checked={cfg.auto === "auto"} onChange={(e) => save({ ...withPresets(), auto: e.target.checked ? "auto" : "off" }, e.target.checked ? "Автопокупка включена" : "Автопокупка выключена")} /><i /></label>
        <p className="small muted">Без автопокупки каждый заказ ждёт вас: купите на fragment.com и отметьте выполненным.</p>
        <div className="segment">
          <button className={cfg.pay === "usdt" ? "on" : ""} onClick={() => setCfg({ ...cfg, pay: "usdt" })}>Платить USD₮</button>
          <button className={cfg.pay === "ton" ? "on" : ""} onClick={() => setCfg({ ...cfg, pay: "ton" })}>Платить Gram</button>
        </div>
      </section>

      <section className="band">
        <h2>Stars</h2>
        <div className="grid3">
          <label className="field">Закупка 1 ⭐, $<input inputMode="decimal" value={cfg.stars.cost_per_star_usd} onChange={(e) => st({ cost_per_star_usd: n(e.target.value) })} /></label>
          <label className="field">Наценка, %<input inputMode="decimal" value={cfg.stars.markup_percent} onChange={(e) => st({ markup_percent: n(e.target.value) })} /></label>
          <label className="field">В сутки, ⭐<input inputMode="numeric" value={cfg.stars.daily_limit} onChange={(e) => st({ daily_limit: n(e.target.value) })} /></label>
        </div>
        <div className="grid3">
          <label className="field">Минимум<input inputMode="numeric" value={cfg.stars.min} onChange={(e) => st({ min: n(e.target.value) })} /></label>
          <label className="field">Максимум<input inputMode="numeric" value={cfg.stars.max} onChange={(e) => st({ max: n(e.target.value) })} /></label>
        </div>
        <label className="field">Готовые варианты (через запятую)<input value={presets} onChange={(e) => setPresets(e.target.value)} /></label>
        <p className="small muted">100 ⭐ покупателю: {Number.isFinite(cfg.stars.cost_per_star_usd * cfg.stars.markup_percent) ? usd(sale(100 * cfg.stars.cost_per_star_usd, cfg.stars.markup_percent)) : "—"}. Закупку смотрите на fragment.com/stars: Fragment сам берёт цену при покупке, сервер не заплатит больше закупки + допуск.</p>
      </section>

      <section className="band">
        <h2>Premium</h2>
        <div className="grid3">
          <label className="field">Наценка, %<input inputMode="decimal" value={cfg.premium.markup_percent} onChange={(e) => pr({ markup_percent: n(e.target.value) })} /></label>
          <label className="field">В сутки, шт.<input inputMode="numeric" value={cfg.premium.daily_limit} onChange={(e) => pr({ daily_limit: n(e.target.value) })} /></label>
        </div>
        {["3", "6", "12"].map((m) => (
          <div key={m} className="grid3">
            <label className="switch"><input type="checkbox" checked={cfg.premium.periods[m].enabled} onChange={(e) => per(m, { enabled: e.target.checked })} /><span>{m} мес.</span></label>
            <label className="field">Закупка, $<input inputMode="decimal" value={cfg.premium.periods[m].cost_usd} onChange={(e) => per(m, { cost_usd: n(e.target.value) })} /></label>
            <span className="field">Покупателю<b>{Number.isFinite(cfg.premium.periods[m].cost_usd) ? usd(sale(cfg.premium.periods[m].cost_usd, cfg.premium.markup_percent)) : "—"}</b></span>
          </div>
        ))}
      </section>

      <section className="band">
        <h2>Курс и защита</h2>
        <div className="grid3">
          <label className="field">Тенге за $1<input inputMode="decimal" placeholder={data.kzt_auto ? `авто: ${data.kzt_auto.toFixed(1)}` : "авто"} value={cfg.kzt_per_usd ?? ""} onChange={(e) => setCfg({ ...cfg, kzt_per_usd: e.target.value.trim() === "" ? null : n(e.target.value) })} /></label>
          <label className="field">Допуск цены, %<input inputMode="decimal" value={cfg.max_slippage_percent} onChange={(e) => setCfg({ ...cfg, max_slippage_percent: n(e.target.value) })} /></label>
        </div>
        <p className="small muted">Баланс и цены в магазине в долларах, тенге показываются для справки. Пусто — курс берётся автоматически. Если Fragment попросит больше закупки + допуск (и никогда больше цены покупателя), заказ остановится и придёт вам.</p>
        <div className="row-actions"><button className="btn" disabled={busy} onClick={() => save(withPresets())}>{busy ? "Сохраняем…" : "Сохранить"}</button></div>
      </section>
    </>
  );
}

type AdminOrder = FragOrder & {
  user: { telegram_id: number; username: string | null; first_name: string | null } | null;
  cost_usd: number | null; cost_usd_est: number; profit_usd: number | null; pay_method: string | null;
  error_code: string | null; error_message: string | null; admin_note: string | null; chain_tx: string | null; attempts: number;
};
const FILTERS = [
  { id: "", label: "Все" }, { id: "manual", label: "Ждут вас" }, { id: "review", label: "На проверке" }, { id: "sending", label: "Отправлены" },
  { id: "completed", label: "Выполнены" }, { id: "refunded", label: "Возвраты" },
];

function Orders() {
  const [status, setStatus] = useState("manual");
  const { data, error, reload } = useLoad<{ items: AdminOrder[] }>(`/admin/fragment/orders?status=${status}`);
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
                <div className="row-main">
                  <div className="row-title">{fragTitle(o)} → @{o.recipient}</div>
                  <div className="row-meta">
                    <span className={`status ${FRAG_CLASS[o.status]}`}>{o.status_text}</span>
                    <span className="muted">{o.user?.username ? `@${o.user.username}` : o.user?.telegram_id} · {dateTime(o.created_at)}</span>
                  </div>
                  {o.error_message && o.status !== "completed" && <div className="small muted">{o.error_message}</div>}
                </div>
                <div className="row-price">{usd(o.price_usd)}<span className={`small ${o.profit_usd != null ? "pos" : "muted"}`}>{o.profit_usd != null ? `+${usd(o.profit_usd)}` : `закупка ≈${usd(o.cost_usd ?? o.cost_usd_est)}`}</span></div>
              </button>
            ))}
          </div>
        )}
      {open && <OrderSheet id={open} onClose={() => { setOpen(null); reload(); }} />}
    </>
  );
}

type Detail = AdminOrder & { pay_units: string | null; events: { status: string | null; note: string | null; created_at: string }[] };

function OrderSheet({ id, onClose }: { id: string; onClose: () => void }) {
  const [d, setD] = useState<Detail | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { api<Detail>(`/admin/fragment/orders/${id}`).then(setD).catch((e) => toast((e as ApiError).message, "err")); }, [id]);
  const act = async (a: "retry" | "complete" | "refund" | "check") => {
    const ask: Record<string, string> = {
      complete: "Отметить выполненным? Сделайте это, только если звёзды/Premium уже отправлены получателю (например, вы купили их на fragment.com).",
      refund: "Вернуть деньги покупателю? Сделайте это, только если оплата Fragment точно не прошла.",
    };
    if (ask[a] && !(await confirmDialog(ask[a]))) return;
    setBusy(true);
    try { setD(await api<Detail>(`/admin/fragment/orders/${id}/${a}`, { method: "POST", body: { note } })); toast("Готово"); }
    catch (e) { toast((e as ApiError).message, "err"); } finally { setBusy(false); }
  };
  return (
    <Sheet open onClose={onClose} title="Заказ Stars/Premium">
      {!d ? <Rows n={2} /> : (
        <>
          <p className="confirm-title">{fragTitle(d)} → @{d.recipient}{d.recipient_name ? ` (${d.recipient_name})` : ""}</p>
          <div className="row-actions tight"><Copy value={d.recipient} label="Скопировать username" /></div>
          <dl className="specs">
            <div><dt>Статус</dt><dd><span className={`status ${FRAG_CLASS[d.status]}`}>{d.status_text}</span></dd></div>
            <div><dt>Покупатель</dt><dd>{d.user?.username ? `@${d.user.username}` : d.user?.telegram_id}</dd></div>
            <div><dt>Цена покупателю</dt><dd>{usd(d.price_usd)}{d.kzt ? ` · ≈${d.kzt.toLocaleString("ru-RU")} ₸` : ""}</dd></div>
            <div><dt>Закупка</dt><dd>{d.cost_usd != null ? `${usd(d.cost_usd)} (${d.pay_method === "ton" ? "Gram" : "USD₮"})` : `≈${usd(d.cost_usd_est)} по настройкам`}</dd></div>
            {d.profit_usd != null && <div><dt>Прибыль</dt><dd className="pos">{usd(d.profit_usd)}</dd></div>}
            <div><dt>Попыток</dt><dd>{d.attempts}</dd></div>
            {d.error_message && <div><dt>Причина</dt><dd>{d.error_message}</dd></div>}
            {d.admin_note && <div><dt>Заметка</dt><dd>{d.admin_note}</dd></div>}
            {d.chain_tx && <div><dt>Транзакция</dt><dd className="small mono">{d.chain_tx}</dd></div>}
          </dl>
          <div className="events">
            {(d.events ?? []).map((e, i) => <p key={i} className="small"><span className="muted">{dateTime(e.created_at)}</span> {e.note}</p>)}
          </div>
          {["manual", "review"].includes(d.status) && (
            <label className="field">Заметка (необязательно)<input value={note} onChange={(e) => setNote(e.target.value)} placeholder="например, куплено вручную" /></label>
          )}
          <div className="row-actions">
            {d.status === "manual" && <button className="btn ghost" disabled={busy} onClick={() => act("retry")}>Повторить автопокупку</button>}
            {["manual", "review"].includes(d.status) && <button className="btn" disabled={busy} onClick={() => act("complete")}>Выполнено</button>}
            {["manual", "review", "reserved"].includes(d.status) && <button className="btn ghost" disabled={busy} onClick={() => act("refund")}>Вернуть деньги</button>}
            {d.status === "sending" && <button className="btn ghost" disabled={busy} onClick={() => act("check")}>Проверить оплату</button>}
          </div>
          {d.status === "manual" && <p className="small muted">Купите на fragment.com ({d.kind === "stars" ? "Stars → Buy" : "Premium → Gift"}) для @{d.recipient} и нажмите «Выполнено». Или устраните причину и нажмите «Повторить».</p>}
          {d.status === "review" && <p className="small muted">Оплата ушла с кошелька, но подтверждение не пришло. Проверьте кошелёк в обозревателе TON и получателя: если доставлено — «Выполнено», если деньги вернулись на кошелёк — «Вернуть деньги».</p>}
        </>
      )}
    </Sheet>
  );
}

function Events() {
  const { data, error, reload } = useLoad<{ items: { id: number; status: string | null; note: string | null; created_at: string; fragment_orders: { kind: "stars" | "premium"; quantity: number; recipient: string } | null }[] }>("/admin/fragment/events");
  if (error) return <Notice title="Ошибка" text={error.message} action="Повторить" onAction={reload} />;
  if (!data) return <Rows n={4} />;
  if (!data.items.length) return <Notice title="Журнал пуст" />;
  return (
    <div className="list">
      {data.items.map((e) => (
        <div key={e.id} className="row static">
          <div className="row-main">
            <div className="row-title">{e.note}</div>
            <div className="row-meta">
              {e.fragment_orders && <span className="tag">{fragTitle(e.fragment_orders)} → @{e.fragment_orders.recipient}</span>}
              <span className="muted">{dateTime(e.created_at)}</span>
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

function Errors() {
  const { data, error, reload } = useLoad<{ items: { id: number; method: string; error_kind: string; message: string; order_id: string | null; created_at: string }[] }>("/admin/fragment/errors");
  if (error) return <Notice title="Ошибка" text={error.message} action="Повторить" onAction={reload} />;
  if (!data) return <Rows n={4} />;
  if (!data.items.length) return <Notice title="Ошибок нет" />;
  return (
    <div className="list">
      {data.items.map((e) => (
        <div key={e.id} className="row static">
          <div className="row-main">
            <div className="row-title">{e.message}</div>
            <div className="row-meta"><span className="tag">{e.error_kind}</span><span className="muted">{e.method} · {dateTime(e.created_at)}</span></div>
          </div>
        </div>
      ))}
    </div>
  );
}
