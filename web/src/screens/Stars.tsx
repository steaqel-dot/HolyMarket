// Telegram Stars and Telegram Premium: choose, confirm, pay from the balance.
// The server re-prices every order and buys it on Fragment.
import { useEffect, useId, useRef, useState } from "react";
import type { Nav } from "../App";
import { api, ApiError, newKey } from "../api";
import { dateTime } from "../format";
import { money } from "../money";
import { FRAG_CLASS, fragMeta, fragTitle, monthsLabel, waitFragOrder, type FragKind, type FragMeta, type FragOrder } from "../stars";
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
  const canBuy = userOk && !rangeErr && q.price != null && !q.loading;

  const popular = meta.stars.presets[1] ?? meta.stars.presets[0];
  const perMonthMax = Math.max(0, ...meta.premium.periods.map((p) => p.price_usd / p.months));
  const what = kind === "stars"
    ? (quantity ? `${quantity.toLocaleString("ru-RU")} звёзд` : "Выберите количество")
    : (quantity ? `Premium на ${monthsLabel(quantity)}` : "Выберите срок");

  return (
    <div className={`fx ${kind}`}>
      {meta.stars.enabled && meta.premium.enabled && (
        <div className="fx-switch band" role="tablist">
          {(["stars", "premium"] as const).map((k) => (
            <button key={k} role="tab" aria-selected={kind === k} className={kind === k ? "on" : ""}
              onClick={() => { haptic("select"); setKind(k); }}>
              {k === "stars" ? <StarIcon small /> : <PremiumIcon small />}{k === "stars" ? "Stars" : "Premium"}
            </button>
          ))}
        </div>
      )}

      <div className="band">
        <div className={`fx-hero ${kind}`}>
          <i className="fx-spark s1" /><i className="fx-spark s2" /><i className="fx-spark s3" /><i className="fx-spark s4" /><i className="fx-spark s5" />
          <span className="fx-orb" aria-hidden="true">{kind === "stars" ? <StarIcon big /> : <PremiumIcon big />}</span>
          <div className="fx-hero-txt">
            <h1>{kind === "stars" ? "Telegram Stars" : "Telegram Premium"}</h1>
            <p>{kind === "stars"
              ? "Для подарков, реакций и оплаты в ботах. Приходят на аккаунт за пару минут."
              : "Без рекламы, больше лимитов, эксклюзивные стикеры и реакции. Дарится на любой аккаунт."}</p>
          </div>
        </div>
      </div>

      <section className="band fx-card">
        <div className="fx-label">Кому</div>
        <div className={`fx-user ${recipient && !userOk ? "bad" : ""}`}>
          <span aria-hidden="true">@</span>
          <input value={recipient} onChange={(e) => setRecipient(e.target.value)} placeholder="username получателя" autoCapitalize="off" autoCorrect="off" spellCheck={false} inputMode="text" />
          {meta.own_username && clean(recipient) !== meta.own_username && (
            <button className="fx-self" onClick={() => { haptic("select"); setRecipient(meta.own_username!); }}>Себе</button>
          )}
        </div>
        {recipient && !userOk && <p className="small neg">Латиница, цифры и _, от 4 до 32 символов</p>}
        {!meta.own_username && !recipient && <p className="small muted">У вашего аккаунта нет username — укажите получателя.</p>}
      </section>

      {kind === "stars" ? (
        <section className="band fx-card">
          <div className="fx-label">Сколько звёзд</div>
          <div className="fx-packs">
            {meta.stars.prices.map((p) => {
              const on = !isCustom && qty === p.quantity;
              const tier = p.quantity >= 1000 ? 3 : p.quantity >= 250 ? 2 : 1;
              return (
                <button key={p.quantity} className={`fx-pack ${on ? "on" : ""}`}
                  onClick={() => { haptic("select"); setQty(p.quantity); setCustom(""); }}>
                  {p.quantity === popular && <span className="fx-badge">Хит</span>}
                  <span className={`fx-stack t${tier}`} aria-hidden="true">{Array.from({ length: tier }, (_, i) => <StarIcon key={i} small />)}</span>
                  <b>{p.quantity.toLocaleString("ru-RU")}</b>
                  <span className="fx-price">{money(p.price_usd)}</span>
                </button>
              );
            })}
          </div>
          <div className={`fx-custom ${isCustom ? "on" : ""}`}>
            <StarIcon small />
            <input inputMode="numeric" placeholder={`Своё: от ${meta.stars.min} до ${meta.stars.max.toLocaleString("ru-RU")}`} value={custom}
              onChange={(e) => setCustom(e.target.value.replace(/\D/g, "").slice(0, 7))} />
            {isCustom && !rangeErr && q.price != null && <span className="fx-price">{money(q.price)}</span>}
          </div>
          {rangeErr && <p className="small neg">{rangeErr}</p>}
        </section>
      ) : (
        <section className="band fx-card">
          <div className="fx-label">Срок подписки</div>
          {meta.premium.periods.length === 0 ? <p className="muted">Сейчас нет доступных сроков.</p> : (
            <div className="fx-periods">
              {meta.premium.periods.map((p) => {
                const per = p.price_usd / p.months;
                const save = perMonthMax > 0 ? Math.round((1 - per / perMonthMax) * 100) : 0;
                return (
                  <button key={p.months} className={`fx-period ${months === p.months ? "on" : ""}`} onClick={() => { haptic("select"); setMonths(p.months); }}>
                    {save >= 5 && <span className="fx-badge">−{save}%</span>}
                    <b>{p.months}</b>
                    <span className="fx-unit">{p.months === 1 ? "месяц" : p.months >= 2 && p.months <= 4 ? "месяца" : "месяцев"}</span>
                    <span className="fx-price">{money(p.price_usd)}</span>
                    <span className="fx-per">{money(per)} / мес</span>
                  </button>
                );
              })}
            </div>
          )}
        </section>
      )}

      {q.err && !rangeErr && <div className="band"><div className="alert">{q.err}</div></div>}

      <p className="band small muted fx-note">Оплата с баланса HolyMarket. Если отправить не получится, деньги сразу вернутся на баланс.</p>

      {history && history.length > 0 && (
        <>
          <div className="shelf-head band"><h2>Ваши заказы</h2></div>
          <FragList items={history.slice(0, 5)} />
        </>
      )}

      <div className="fx-bar">
        <div className="fx-bar-in">
          <div className="fx-sum">
            <span>{what}{userOk ? ` · @${user}` : ""}</span>
            <b>{q.loading ? "…" : q.price != null ? money(q.price) : "—"}</b>
          </div>
          <button className="fx-buy" disabled={!canBuy} onClick={() => { haptic("light"); setConfirm(true); }}>
            Купить
          </button>
        </div>
      </div>

      {confirm && q.price != null && (
        <Confirm nav={nav} kind={kind} recipient={user} quantity={quantity} price={q.price}
          onClose={() => setConfirm(false)} onPrice={q.setPrice} onDone={loadHistory} />
      )}
    </div>
  );
}

function useFragQuote(kind: FragKind, quantity: number, enabled: boolean) {
  const [price, setPrice] = useState<number | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const seq = useRef(0);
  useEffect(() => {
    if (!enabled || !quantity) { setPrice(null); return; }
    const my = ++seq.current;
    setLoading(true); setErr(null);
    const t = setTimeout(async () => {
      try {
        const r = await api<{ price_usd: number }>("/fragment/quote", { method: "POST", body: { kind, quantity } });
        if (my === seq.current) setPrice(r.price_usd);
      } catch (e) {
        if (my === seq.current) { setPrice(null); setErr((e as ApiError).message); }
      } finally { if (my === seq.current) setLoading(false); }
    }, 300);
    return () => clearTimeout(t);
  }, [kind, quantity, enabled]);
  return { price, err, loading, setPrice };
}

function Confirm({ nav, kind, recipient, quantity, price, onClose, onPrice, onDone }: {
  nav: Nav; kind: FragKind; recipient: string; quantity: number; price: number;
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
        : <button className={`btn wide fx-pay ${kind}`} disabled={busy || !enough} onClick={pay}>
          {stage === "paying" ? "Оплачиваем…" : stage === "waiting" ? "Отправляем…" : `Оплатить ${money(price)}`}
        </button>}>
      <div className="frag-confirm">
        <span className={`frag-orb ${kind}`} aria-hidden="true">{kind === "stars" ? <StarIcon /> : <PremiumIcon />}</span>
        <p className="confirm-title">{what}</p>
        <p className="muted">для @{recipient}{order?.recipient_name ? ` · ${order.recipient_name}` : ""}</p>
      </div>
      <dl className="specs">
        <div><dt>Сумма</dt><dd>{money(price)}</dd></div>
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

export function StarIcon({ small, big }: { small?: boolean; big?: boolean }) {
  const s = small ? 16 : big ? 64 : 40;
  const id = useId();
  return (
    <svg width={s} height={s} viewBox="0 0 24 24" aria-hidden="true">
      <defs><linearGradient id={id} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#ffe27a" /><stop offset="1" stopColor="#f5a10a" /></linearGradient></defs>
      <path fill={`url(#${id})`} d="M12 2.2l2.9 6.1 6.6.8-4.9 4.6 1.3 6.6L12 17.1l-5.9 3.2 1.3-6.6L2.5 9.1l6.6-.8z" />
    </svg>
  );
}

export function PremiumIcon({ small, big }: { small?: boolean; big?: boolean }) {
  const s = small ? 16 : big ? 64 : 40;
  const id = useId();
  return (
    <svg width={s} height={s} viewBox="0 0 24 24" aria-hidden="true">
      <defs><linearGradient id={id} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#c084fc" /><stop offset=".5" stopColor="#818cf8" /><stop offset="1" stopColor="#f472b6" /></linearGradient></defs>
      <path fill={`url(#${id})`} d="M12 2l2.6 6.4L21 9l-5 4.3L17.6 20 12 16.6 6.4 20 8 13.3 3 9l6.4-.6z" />
    </svg>
  );
}
