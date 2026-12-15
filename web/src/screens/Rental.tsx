// One rented number / username / gift: end date, access, extension.
import { useCallback, useEffect, useRef, useState } from "react";
import type { Nav } from "../App";
import { api, ApiError } from "../api";
import { dateTime } from "../format";
import { money } from "../money";
import { daysLabel, endDate, ORDER_CLASS, RENT_MARK, type Rental } from "../rent";
import { haptic, openLink } from "../tg";
import { Copy, Mark, Notice, Rows, Sheet, toast } from "../ui/kit";
import { DaysPicker, usePay, useQuote } from "./Rent";

export function RentalScreen({ id, nav, active }: { id: string; nav: Nav; active: boolean }) {
  const [r, setR] = useState<Rental | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [extend, setExtend] = useState(false);
  const load = useCallback(async () => {
    setError(null);
    try { setR(await api<Rental>(`/rent/rentals/${id}`)); } catch (e) { setError(e as ApiError); }
  }, [id]);
  useEffect(() => { if (active) load(); }, [active, load]);

  if (error) return <Notice title="Не удалось открыть аренду" text={error.message} action="Повторить" onAction={load} />;
  if (!r) return <Rows n={3} />;
  const isActive = r.status === "active";

  return (
    <article className="rental">
      <div className="item-hero band">
        <div className="rental-cover"><Mark mark={RENT_MARK[r.category]} image={r.image} size={96} /></div>
        <div className="item-head">
          <p className="muted small">{r.title}</p>
          <h1>{r.name}</h1>
          {isActive
            ? <p className={r.ending_soon ? "neg" : "muted"}>до {endDate(r.end_time)} · осталось {daysLabel(r.days_left)}</p>
            : <p className="muted">{r.status === "ended_early" ? "Аренда прекращена владельцем" : "Аренда закончилась"} · {endDate(r.end_time)}</p>}
        </div>
      </div>

      {isActive && r.ending_soon && <div className="band"><div className="alert">Аренда скоро закончится. {r.after_end}</div></div>}

      {isActive && r.actions.includes("login_code") && <LoginCode id={r.id} />}
      {isActive && r.actions.includes("telegram") && <TelegramDisplay id={r.id} />}
      {isActive && r.actions.includes("tonconnect") && <FragmentConnect id={r.id} category={r.category} />}

      {r.attributes.length > 0 && (
        <section className="band">
          <h2>Характеристики</h2>
          <dl className="specs">{r.attributes.map((a) => <div key={a.name}><dt>{a.name}</dt><dd>{a.value}</dd></div>)}</dl>
        </section>
      )}

      <section className="band">
        <h2>Срок</h2>
        <dl className="specs">
          <div><dt>Начало</dt><dd>{endDate(r.started_at)}</dd></div>
          <div><dt>Окончание</dt><dd>{endDate(r.end_time)}</dd></div>
          <div><dt>Всего оплачено</dt><dd>{daysLabel(r.total_days)}</dd></div>
        </dl>
        <p className="small muted">{r.after_end}</p>
        {r.can_extend && <div className="row-actions"><button className="btn" onClick={() => { haptic("light"); setExtend(true); }}>Продлить аренду</button></div>}
      </section>

      {r.orders && r.orders.length > 0 && (
        <section className="band">
          <h2>Платежи</h2>
          <div className="list flush">
            {r.orders.map((o) => (
              <div key={o.id} className="row static">
                <div className="row-main">
                  <div className="row-title">{o.kind === "extend" ? "Продление" : "Аренда"} · {daysLabel(o.days)}</div>
                  <div className="row-meta"><span className={`status ${ORDER_CLASS[o.status]}`}>{o.status_text}</span><span className="muted">{dateTime(o.created_at)}</span></div>
                  {o.error && <div className="small muted">{o.error}</div>}
                </div>
                <div className={`row-price ${o.status === "refunded" ? "struck" : ""}`}>{money(o.price_usd)}</div>
              </div>
            ))}
          </div>
        </section>
      )}

      {extend && <Extend r={r} nav={nav} active={active} onClose={() => setExtend(false)} onDone={() => { setExtend(false); load(); }} />}
    </article>
  );
}

function Extend({ r, nav, active, onClose, onDone }: { r: Rental; nav: Nav; active: boolean; onClose: () => void; onDone: () => void }) {
  const [max, setMax] = useState<number | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [days, setDays] = useState(1);
  useEffect(() => {
    api<{ max_days: number }>(`/rent/rentals/${r.id}/extend/quote`, { method: "POST", body: {} })
      .then((x) => { setMax(x.max_days); setDays(Math.min(7, x.max_days)); })
      .catch((e) => setErr((e as ApiError).message));
  }, [r.id]);
  const q = useQuote(`/rent/rentals/${r.id}/extend/quote`, (d) => ({ days: d }), days, active && max != null);
  const balance = nav.me?.balance ?? 0;
  const enough = q.price != null && balance >= q.price;
  const { stage, err: payErr, pay } = usePay(nav, (o) => {
    if (o.status === "completed") { toast("Аренда продлена"); onDone(); }
    else if (o.status === "refunded") { toast(o.error ?? "Продление не оформлено, деньги вернулись", "err"); onDone(); }
    else { toast("Оплата отправлена, ждём подтверждения"); onDone(); }
  });
  const busy = stage !== "idle";
  return (
    <Sheet open onClose={() => !busy && onClose()} title="Продление"
      footer={<button className="btn wide" disabled={busy || max == null || q.loading || !enough}
        onClick={() => pay(`/rent/rentals/${r.id}/extend`, { days, expected_price: q.price }, q.setPrice)}>
        {stage === "paying" ? "Оплачиваем…" : stage === "waiting" ? "Ждём подтверждения…" : q.price != null ? `Продлить за ${money(q.price)}` : "Считаем цену…"}
      </button>}>
      <p className="confirm-title">{r.name}</p>
      {err ? <div className="alert">{err}</div> : max == null ? <Rows n={1} /> : (
        <>
          <DaysPicker days={days} setDays={setDays} min={1} max={max} />
          <dl className="specs">
            <div><dt>Итого</dt><dd>{q.loading ? "…" : q.price != null ? money(q.price) : "—"}</dd></div>
            {q.endsAt && <div><dt>Новая дата окончания</dt><dd>≈ {endDate(q.endsAt)}</dd></div>}
            <div><dt>Ваш баланс</dt><dd>{money(balance)}</dd></div>
          </dl>
          {q.err && <div className="alert">{q.err}</div>}
          {q.price != null && !enough && <div className="alert">Не хватает {money(q.price - balance)}.</div>}
          {payErr && <div className="alert">{payErr}</div>}
        </>
      )}
    </Sheet>
  );
}

function LoginCode({ id }: { id: string }) {
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<{ code: string | null; hint: string | null; details: Record<string, string> } | null>(null);
  return (
    <section className="band">
      <h2>Вход в Telegram</h2>
      <p className="small muted">Введите номер в Telegram, дождитесь запроса кода и нажмите кнопку — код придёт сюда.</p>
      {res?.code && <div className="sms-big code"><span>{res.code}</span><Copy value={res.code} label="Копировать" /></div>}
      {res && !res.code && <p className="small muted">{res.hint}{Object.keys(res.details).length ? ` (${Object.values(res.details).join(", ")})` : ""}</p>}
      <div className="row-actions">
        <button className="btn" disabled={busy} onClick={async () => {
          setBusy(true);
          try { setRes(await api(`/rent/rentals/${id}/login-code`, { method: "POST" })); haptic("success"); }
          catch (e) { toast((e as ApiError).message, "err"); } finally { setBusy(false); }
        }}>{busy ? "Запрашиваем…" : res ? "Запросить снова" : "Получить код входа"}</button>
      </div>
    </section>
  );
}

function FragmentConnect({ id, category }: { id: string; category: Rental["category"] }) {
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <section className="band">
      <h2>{category === "usernames" ? "Привязать юзернейм" : "Подключить через Fragment"}</h2>
      <ol className="steps small muted">
        <li>Откройте <button className="link" onClick={() => openLink("https://fragment.com")}>fragment.com</button> и нажмите «Connect TON».</li>
        <li>Выберите подключение по ссылке и скопируйте ссылку TON Connect.</li>
        <li>Вставьте её сюда — мы подключим арендованный {category === "usernames" ? "юзернейм" : "подарок"} к вашей сессии Fragment.</li>
        {category === "usernames" && <li>На Fragment привяжите юзернейм к своему аккаунту или каналу.</li>}
      </ol>
      <input placeholder="tc://… или https://…ton-connect…" value={url} onChange={(e) => setUrl(e.target.value)} />
      {msg && <p className="small pos">{msg}</p>}
      <div className="row-actions">
        <button className="btn" disabled={busy || url.trim().length < 20} onClick={async () => {
          setBusy(true); setMsg(null);
          try { const r = await api<{ message: string }>(`/rent/rentals/${id}/tonconnect`, { method: "POST", body: { url: url.trim() } }); setMsg(r.message); setUrl(""); haptic("success"); }
          catch (e) { toast((e as ApiError).message, "err"); } finally { setBusy(false); }
        }}>{busy ? "Подключаем…" : "Подключить"}</button>
      </div>
    </section>
  );
}

type TgState = { status: string; link: string | null; telegram: { name: string | null; username: string | null } | null; message?: string };

function TelegramDisplay({ id }: { id: string }) {
  const [st, setSt] = useState<TgState | null>(null);
  const [busy, setBusy] = useState(false);
  const [shown, setShown] = useState<string | null>(null);
  const timer = useRef<number>();
  useEffect(() => {
    api<TgState>(`/rent/rentals/${id}/tg/status`).then(setSt).catch(() => {});
    return () => clearTimeout(timer.current);
  }, [id]);

  const poll = (n = 0) => {
    timer.current = window.setTimeout(async () => {
      try {
        const s = await api<TgState>(`/rent/rentals/${id}/tg/status`);
        setSt(s);
        if (["waiting", "refresh", "consumed"].includes(s.status) && n < 80) poll(n + 1);
      } catch (e) { toast((e as ApiError).message, "err"); }
    }, 2500);
  };

  const connected = st && ["confirmed", "ready"].includes(st.status);
  return (
    <section className="band">
      <h2>Показать в профиле Telegram</h2>
      <p className="small muted">Подтвердите вход своим Telegram — подарок появится в вашем профиле без fragment.com. Показ можно повторять не чаще 3 раз в час.</p>
      {connected && st?.telegram && <p className="small">Подключён: <b>{st.telegram.name}{st.telegram.username ? ` (@${st.telegram.username})` : ""}</b></p>}
      {st?.status === "waiting" && st.link && <p className="small muted">Ждём подтверждения в Telegram…</p>}
      {st?.status === "stopped" && <p className="small neg">{st.message ?? "Подключение прервано"}</p>}
      {shown && <p className="small pos">{shown}</p>}
      <div className="row-actions">
        {!connected && (
          <button className="btn" disabled={busy} onClick={async () => {
            setBusy(true);
            try {
              const s = await api<TgState>(`/rent/rentals/${id}/tg/connect`, { method: "POST" });
              setSt(s);
              if (s.link) openLink(s.link);
              if (!["confirmed", "ready"].includes(s.status)) poll();
            } catch (e) { toast((e as ApiError).message, "err"); } finally { setBusy(false); }
          }}>{busy ? "Открываем…" : "Подтвердить через Telegram"}</button>
        )}
        {connected && (
          <button className="btn" disabled={busy} onClick={async () => {
            setBusy(true);
            try { const r = await api<{ displayed: string | null; message: string }>(`/rent/rentals/${id}/tg/display`, { method: "POST" }); setShown(r.displayed ? `Показан в профиле: ${r.displayed}` : r.message); haptic("success"); }
            catch (e) { toast((e as ApiError).message, "err"); } finally { setBusy(false); }
          }}>{busy ? "Показываем…" : "Показать подарок"}</button>
        )}
      </div>
    </section>
  );
}
