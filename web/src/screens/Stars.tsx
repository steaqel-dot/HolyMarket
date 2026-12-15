// Telegram Stars and Telegram Premium: choose, confirm, pay from the balance.
// The server re-prices every order and buys it on Fragment.
import { useEffect, useId, useRef, useState } from "react";
import type { Nav } from "../App";
import { api, ApiError, newKey } from "../api";
import { dateTime } from "../format";
import { money } from "../money";
import { FRAG_CLASS, fragMeta, fragTitle, kzt, monthsLabel, waitFragOrder, type FragKind, type FragMeta, type FragOrder } from "../stars";
import { haptic } from "../tg";
import { Notice, Rows, Sheet, toast } from "../ui/kit";

const USER_RE = /^[A-Za-z][A-Za-z0-9_]{3,31}$/;
const clean = (s: string) => s.trim().replace(/^https?:\/\/(t\.me|telegram\.me)\//i, "").replace(/^@/, "").split(/[/?#]/)[0];

export function StarsScreen({ nav, initial, active }: { nav: Nav; initial: FragKind; active: boolean }) {
  const [meta, setMeta] = useState<FragMeta | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [kind, setKind] = useState<FragKind>(initial);
  const [recipient, setRecipient] = useState("");
  const [qty, setQty] = useState<number | null>(null);
  const [custom, setCustom] = useState("");
  const [months, setMonths] = useState<number | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [history, setHistory] = useState<FragOrder[] | null>(null);

  const load = () => {
    setError(null);
    fragMeta().then((m) => {
      setMeta(m);
      setRecipient((r) => r || m.own_username || "");
      setQty((q) => q ?? m.stars.presets[1] ?? m.stars.presets[0] ?? m.stars.min);
      setMonths((x) => x ?? m.premium.periods[0]?.months ?? null);
      if (!m.stars.enabled && m.premium.enabled) setKind("premium");
      if (m.stars.enabled && !m.premium.enabled) setKind("stars");
    }).catch((e) => setError((e as ApiError).message));
  };
  useEffect(load, []);
  const loadHistory = () => api<{ items: FragOrder[] }>("/fragment/orders").then((r) => setHistory(r.items)).catch(() => {});
  useEffect(() => { if (active) loadHistory(); }, [active]);

  const isCustom = custom !== "";
  const quantity = kind === "stars" ? (isCustom ? Math.floor(Number(custom)) : qty ?? 0) : months ?? 0;
  const user = clean(recipient);
  const userOk = USER_RE.test(user);
  const q = useFragQuote(kind, quantity, !!meta && active);

  if (error && !meta) return <Notice title="Раздел недоступен" text={error} action="Повторить" onAction={load} />;
  if (!meta) return <Rows n={4} />;
  if (!meta.available) return <Notice title="Stars и Premium скоро появятся" text="Раздел пока выключен. Загляните позже." action="На главную" onAction={() => nav.tab({ name: "home" })} />;

  const rangeErr = kind === "stars" && isCustom && (quantity < meta.stars.min || quantity > meta.stars.max)
    ? `От ${meta.stars.min.toLocaleString("ru-RU")} до ${meta.stars.max.toLocaleString("ru-RU")} звёзд` : null;
  const balance = nav.me?.balance ?? 0;
  const canBuy = userOk && !rangeErr && q.price != null && !q.loading;

  return (
    <div className={`frag ${kind}`}>
      <div className="frag-hero band">
        <span className={`frag-orb ${kind}`} aria-hidden="true">{kind === "stars" ? <StarIcon /> : <PremiumIcon />}</span>
        <h1>{kind === "stars" ? "Telegram Stars" : "Telegram Premium"}</h1>
        <p className="muted">{kind === "stars"
          ? "Звёзды для подарков, реакций и оплаты в ботах. Приходят на аккаунт получателя через Fragment."
          : "Подписка Premium в подарок: без рекламы, больше лимитов, эксклюзивные стикеры и реакции."}</p>
      </div>

      {meta.stars.enabled && meta.premium.enabled && (
        <div className="segment band" role="tablist">
          <button role="tab" aria-selected={kind === "stars"} className={kind === "stars" ? "on" : ""} onClick={() => { haptic("select"); setKind("stars"); }}>Stars</button>
          <button role="tab" aria-selected={kind === "premium"} className={kind === "premium" ? "on" : ""} onClick={() => { haptic("select"); setKind("premium"); }}>Premium</button>
        </div>
      )}

      <section className="band">
        <label className="field">Кому отправить
          <div className="frag-user">
            <span aria-hidden="true">@</span>
            <input value={recipient} onChange={(e) => setRecipient(e.target.value)} placeholder="username" autoCapitalize="off" autoCorrect="off" spellCheck={false} inputMode="text" />
            {meta.own_username && clean(recipient) !== meta.own_username && (
              <button className="chip" onClick={() => setRecipient(meta.own_username!)}>Себе</button>
            )}
          </div>
        </label>
        {recipient && !userOk && <p className="small neg">Username: латиница, цифры и _, от 4 до 32 символов</p>}
        {!meta.own_username && !recipient && <p className="small muted">У вашего аккаунта нет username — укажите получателя.</p>}
      </section>

      {kind === "stars" ? (
        <section className="band">
          <h2 className="frag-h">Количество</h2>
          <div className="frag-grid">
            {meta.stars.prices.map((p) => (
              <button key={p.quantity} className={`frag-pack ${!isCustom && qty === p.quantity ? "on" : ""}`}
                onClick={() => { haptic("select"); setQty(p.quantity); setCustom(""); }}>
                <span className="frag-pack-n"><StarIcon small />{p.quantity.toLocaleString("ru-RU")}</span>
                <span className="muted small">{money(p.price_usd)}</span>
              </button>
            ))}
          </div>
          <label className="field">Своё количество
            <input inputMode="numeric" placeholder={`от ${meta.stars.min} до ${meta.stars.max.toLocaleString("ru-RU")}`} value={custom}
              onChange={(e) => setCustom(e.target.value.replace(/\D/g, "").slice(0, 7))} />
          </label>
          {rangeErr && <p className="small neg">{rangeErr}</p>}
        </section>
      ) : (
        <section className="band">
          <h2 className="frag-h">Срок подписки</h2>
          {meta.premium.periods.length === 0 ? <p className="muted">Сейчас нет доступных сроков.</p> : (
            <div className="frag-periods">
              {meta.premium.periods.map((p) => (
                <button key={p.months} className={`frag-period ${months === p.months ? "on" : ""}`} onClick={() => { haptic("select"); setMonths(p.months); }}>
                  <b>{monthsLabel(p.months)}</b>
                  <span>{money(p.price_usd)}</span>
                  <span className="muted small">{money(p.price_usd / p.months)} в месяц</span>
                </button>
              ))}
            </div>
          )}
        </section>
      )}

      <section className="band">
        <dl className="specs">
          <div><dt>Итого</dt><dd>{q.loading ? "…" : q.price != null ? money(q.price) : "—"}</dd></div>
          {q.kzt != null && <div><dt>В тенге</dt><dd>≈ {kzt(q.kzt)}</dd></div>}
          {q.rate != null && <div><dt>Курс</dt><dd>1 $ = {q.rate.toLocaleString("ru-RU", { maximumFractionDigits: 2 })} ₸</dd></div>}
          <div><dt>Ваш баланс</dt><dd>{money(balance)}</dd></div>
        </dl>
        {q.err && !rangeErr && <div className="alert">{q.err}</div>}
        <button className="btn wide frag-buy" disabled={!canBuy} onClick={() => { haptic("light"); setConfirm(true); }}>
          {q.price != null ? `Купить за ${money(q.price)}` : "Выберите вариант"}
        </button>
        <p className="small muted">Оплата с баланса HolyMarket. Если отправить не получится, деньги вернутся на баланс автоматически.</p>
      </section>

      {history && history.length > 0 && (
        <>
          <div className="shelf-head band"><h2>Ваши заказы</h2></div>
          <FragList items={history.slice(0, 5)} />
        </>
      )}

      {confirm && q.price != null && (
        <Confirm nav={nav} kind={kind} recipient={user} quantity={quantity} price={q.price} kztSum={q.kzt}
          onClose={() => setConfirm(false)} onPrice={q.setPrice} onDone={loadHistory} />
      )}
    </div>
  );
}

function useFragQuote(kind: FragKind, quantity: number, enabled: boolean) {
  const [price, setPrice] = useState<number | null>(null);
  const [kztSum, setKzt] = useState<number | null>(null);
  const [rate, setRate] = useState<number | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const seq = useRef(0);
  useEffect(() => {
    if (!enabled || !quantity) { setPrice(null); return; }
    const my = ++seq.current;
    setLoading(true); setErr(null);
    const t = setTimeout(async () => {
      try {
        const r = await api<{ price_usd: number; kzt: number | null; kzt_per_usd: number | null }>("/fragment/quote", { method: "POST", body: { kind, quantity } });
        if (my === seq.current) { setPrice(r.price_usd); setKzt(r.kzt); setRate(r.kzt_per_usd); }
      } catch (e) {
        if (my === seq.current) { setPrice(null); setKzt(null); setErr((e as ApiError).message); }
      } finally { if (my === seq.current) setLoading(false); }
    }, 300);
    return () => clearTimeout(t);
  }, [kind, quantity, enabled]);
  return { price, kzt: kztSum, rate, err, loading, setPrice };
}

function Confirm({ nav, kind, recipient, quantity, price, kztSum, onClose, onPrice, onDone }: {
  nav: Nav; kind: FragKind; recipient: string; quantity: number; price: number; kztSum: number | null;
  onClose: () => void; onPrice: (p: number) => void; onDone: () => void;
}) {
  const key = useRef(newKey());
  const [stage, setStage] = useState<"idle" | "paying" | "waiting" | "done">("idle");
  const [order, setOrder] = useState<FragOrder | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const balance = nav.me?.balance ?? 0;
  const enough = balance >= price;
  const busy = stage === "paying" || stage === "waiting";

  const pay = async () => {
    setErr(null); setStage("paying"); haptic("medium");
    try {
      const r = await api<{ order: FragOrder }>("/fragment/orders", {
        method: "POST", body: { kind, recipient, quantity, expected_price: price, idempotency_key: key.current },
      });
      setOrder(r.order);
      setStage("waiting");
      const o = ["completed", "refunded", "manual", "review"].includes(r.order.status) ? r.order : await waitFragOrder(r.order.id, setOrder);
      setOrder(o);
      setStage("done");
      await nav.refreshMe();
      if (o.status === "completed") toast(kind === "stars" ? "Звёзды отправлены" : "Premium подарен");
      else if (o.status === "refunded") toast("Не удалось отправить, деньги вернулись на баланс", "err");
      onDone();
    } catch (e) {
      const ae = e as ApiError;
      setStage("idle");
      if (ae.code === "price_changed" && typeof ae.data.price_usd === "number") {
        onPrice(ae.data.price_usd as number);
        key.current = newKey();
        setErr(`Цена изменилась: теперь ${money(ae.data.price_usd as number)}. Проверьте и подтвердите ещё раз.`);
      } else if (ae.code === "network") {
        setErr("Нет связи. Нажмите ещё раз — повторного списания не будет.");
      } else {
        key.current = newKey();
        setErr(ae.message);
      }
    }
  };

  const what = kind === "stars" ? `${quantity.toLocaleString("ru-RU")} Stars` : `Telegram Premium на ${monthsLabel(quantity)}`;
  return (
    <Sheet open onClose={() => !busy && onClose()} title="Подтверждение"
      footer={stage === "done"
        ? <button className="btn wide" onClick={onClose}>Готово</button>
        : <button className="btn wide" disabled={busy || !enough} onClick={pay}>
          {stage === "paying" ? "Оплачиваем…" : stage === "waiting" ? "Отправляем…" : `Оплатить ${money(price)}`}
        </button>}>
      <div className="frag-confirm">
        <span className={`frag-orb ${kind}`} aria-hidden="true">{kind === "stars" ? <StarIcon /> : <PremiumIcon />}</span>
        <p className="confirm-title">{what}</p>
        <p className="muted">для @{recipient}{order?.recipient_name ? ` · ${order.recipient_name}` : ""}</p>
      </div>
      <dl className="specs">
        <div><dt>Сумма</dt><dd>{money(price)}</dd></div>
        {kztSum != null && <div><dt>В тенге</dt><dd>≈ {kzt(kztSum)}</dd></div>}
        <div><dt>Баланс после оплаты</dt><dd className={enough ? "" : "neg"}>{money(balance - price)}</dd></div>
        {order && <div><dt>Статус</dt><dd><span className={`status ${FRAG_CLASS[order.status]}`}>{order.status_text}</span></dd></div>}
      </dl>
      {!enough && stage === "idle" && <div className="alert">Не хватает {money(price - balance)}. <button className="link" onClick={() => { onClose(); nav.push({ name: "topup" }); }}>Пополнить баланс</button></div>}
      {err && <div className="alert">{err}</div>}
      {stage === "waiting" && <p className="small muted">Покупаем на Fragment и отправляем оплату в сеть TON. Обычно это 10–40 секунд.</p>}
      {order?.status === "manual" && <div className="note"><b>Заказ принят</b><p className="small muted">Его выполнит администратор, обычно в течение часа. Статус — в «Покупки» → «Stars». Если выполнить не получится, деньги вернутся на баланс.</p></div>}
      {order?.status === "sending" && stage === "done" && <p className="small muted">Оплата отправлена, ждём подтверждения сети. Статус обновится в «Покупки» → «Stars».</p>}
      {order?.status === "review" && <p className="small muted">Проверяем оплату. Если что-то пошло не так, деньги вернутся на баланс.</p>}
      {order?.status === "refunded" && order.error && <div className="alert">{order.error}</div>}
    </Sheet>
  );
}

export function FragList({ items }: { items: FragOrder[] }) {
  return (
    <div className="list">
      {items.map((o) => (
        <div key={o.id} className="row static">
          <span className={`frag-orb mini ${o.kind}`} aria-hidden="true">{o.kind === "stars" ? <StarIcon small /> : <PremiumIcon small />}</span>
          <div className="row-main">
            <div className="row-title">{fragTitle(o)} → @{o.recipient}</div>
            <div className="row-meta"><span className={`status ${FRAG_CLASS[o.status]}`}>{o.status_text}</span><span className="muted">{dateTime(o.created_at)}</span></div>
            {o.error && <div className="small muted">{o.error}</div>}
          </div>
          <div className={`row-price ${o.status === "refunded" ? "struck" : ""}`}>{money(o.price_usd)}</div>
        </div>
      ))}
    </div>
  );
}

export function StarIcon({ small }: { small?: boolean }) {
  const s = small ? 16 : 40;
  const id = useId();
  return (
    <svg width={s} height={s} viewBox="0 0 24 24" aria-hidden="true">
      <defs><linearGradient id={id} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#ffe27a" /><stop offset="1" stopColor="#f5a10a" /></linearGradient></defs>
      <path fill={`url(#${id})`} d="M12 2.2l2.9 6.1 6.6.8-4.9 4.6 1.3 6.6L12 17.1l-5.9 3.2 1.3-6.6L2.5 9.1l6.6-.8z" />
    </svg>
  );
}

export function PremiumIcon({ small }: { small?: boolean }) {
  const s = small ? 16 : 40;
  const id = useId();
  return (
    <svg width={s} height={s} viewBox="0 0 24 24" aria-hidden="true">
      <defs><linearGradient id={id} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#c084fc" /><stop offset=".5" stopColor="#818cf8" /><stop offset="1" stopColor="#f472b6" /></linearGradient></defs>
      <path fill={`url(#${id})`} d="M12 2l2.6 6.4L21 9l-5 4.3L17.6 20 12 16.6 6.4 20 8 13.3 3 9l6.4-.6z" />
    </svg>
  );
}
