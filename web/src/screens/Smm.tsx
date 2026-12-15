// «Накрутка»: subscribers, views and likes for Telegram, Instagram, TikTok and YouTube.
import { useEffect, useMemo, useRef, useState } from "react";
import type { Nav } from "../App";
import { api, ApiError, newKey } from "../api";
import { money } from "../money";
import { fmtQty, SMM_HINT, SMM_PLATFORMS, SMM_TITLE, smmMeta, smmPrice, type SmmMeta, type SmmOrder, type SmmPlatform, type SmmService } from "../smm";
import { haptic } from "../tg";
import { Notice, Rows, Sheet, toast } from "../ui/kit";

export function SmmScreen({ nav, initial }: { nav: Nav; initial?: SmmPlatform }) {
  const [meta, setMeta] = useState<SmmMeta | null>(null);
  const [platform, setPlatform] = useState<SmmPlatform>(initial ?? "telegram");
  const [services, setServices] = useState<SmmService[] | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<SmmService | null>(null);

  useEffect(() => { smmMeta().then(setMeta).catch((e) => setError(e as ApiError)); }, []);
  useEffect(() => {
    setServices(null); setError(null);
    api<{ services: SmmService[] }>(`/smm/services?platform=${platform}`).then((r) => setServices(r.services)).catch((e) => setError(e as ApiError));
  }, [platform]);

  const groups = useMemo(() => {
    const s = q.trim().toLowerCase();
    const list = (services ?? []).filter((x) => !s || x.name.toLowerCase().includes(s) || x.category.toLowerCase().includes(s));
    const m = new Map<string, SmmService[]>();
    for (const x of list) m.set(x.category || "Другое", [...(m.get(x.category || "Другое") ?? []), x]);
    return [...m.entries()];
  }, [services, q]);

  const off = meta && !meta.enabled && !nav.me?.isAdmin;

  return (
    <div className="smm">
      <div className="hero band">
        <h1>Накрутка</h1>
        <p className="muted">Подписчики, просмотры и лайки. Оплата с баланса, запуск — сразу после оплаты.</p>
      </div>
      {off ? <Notice title="Раздел временно недоступен" text="Загляните чуть позже." /> : (
        <>
          <div className="segment band" role="tablist">
            {SMM_PLATFORMS.map((p) => (
              <button key={p} role="tab" aria-selected={p === platform} className={p === platform ? "on" : ""}
                onClick={() => { haptic("select"); setPlatform(p); setQ(""); }}>{SMM_TITLE[p]}</button>
            ))}
          </div>
          <div className="band">
            <label className="search smm-search">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11 4a7 7 0 1 0 4.2 12.6l4.1 4.1 1.4-1.4-4.1-4.1A7 7 0 0 0 11 4Zm0 2a5 5 0 1 1 0 10 5 5 0 0 1 0-10Z" /></svg>
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Поиск: ${SMM_TITLE[platform]}`} />
            </label>
          </div>
          {error ? <Notice title="Не удалось загрузить услуги" text={error.message} />
            : !services ? <Rows n={5} />
            : groups.length === 0 ? <Notice title={q ? "Ничего не нашлось" : "Пока нет услуг"} text={q ? "Попробуйте другой запрос." : "Для этой платформы услуги скоро появятся."} />
            : groups.map(([cat, list]) => (
              <section key={cat} className="band smm-group">
                <h2 className="smm-cat">{cat}</h2>
                <div className="glist glass">
                  {list.map((s) => (
                    <button key={s.id} className="glist-row smm-row" onClick={() => { haptic("light"); setOpen(s); }}>
                      <span className={`glist-ic smm-ic ${s.platform}`} aria-hidden="true">{SMM_TITLE[s.platform].slice(0, 2)}</span>
                      <span className="glist-t"><b>{s.name}</b><span>от {fmtQty(s.min)} до {fmtQty(s.max)}{s.refill ? " · есть докрутка" : ""}</span></span>
                      <span className="smm-price"><b>{money(s.per1000)}</b><span>за 1000</span></span>
                    </button>
                  ))}
                </div>
              </section>
            ))}
        </>
      )}
      {open && <OrderSheet s={open} nav={nav} onClose={() => setOpen(null)} />}
    </div>
  );
}

function OrderSheet({ s, nav, onClose }: { s: SmmService; nav: Nav; onClose: () => void }) {
  const [link, setLink] = useState("");
  const [qtyText, setQtyText] = useState(String(Math.max(s.min, Math.min(1000, s.max))));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const key = useRef(newKey());
  const qty = Number(qtyText.replace(/\s/g, ""));
  const qtyOk = Number.isInteger(qty) && qty >= s.min && qty <= s.max;
  const price = qtyOk ? smmPrice(s, qty) : null;
  const balance = nav.me?.balance ?? 0;
  const enough = price != null && balance >= price;
  const presets = [s.min, 1000, 5000, 10000].filter((v, i, a) => v >= s.min && v <= s.max && a.indexOf(v) === i).slice(0, 4);

  const pay = async () => {
    if (!qtyOk || price == null) return;
    setErr(null); setBusy(true); haptic("medium");
    try {
      const r = await api<{ order: SmmOrder }>("/smm/orders", { method: "POST", body: { service: s.id, link, quantity: qty, price, key: key.current } });
      key.current = newKey();
      await nav.refreshMe();
      if (r.order.status === "refunded") { setErr(r.order.error ?? "Заказ не принят, деньги вернулись на баланс"); setBusy(false); return; }
      toast(r.order.status === "placed" ? "Заказ запущен" : "Заказ принят");
      onClose();
      nav.push({ name: "orders", view: "smm" });
    } catch (e) {
      const ae = e as ApiError;
      setBusy(false);
      if (ae.code === "network") { setErr("Нет связи. Нажмите ещё раз — повторного списания не будет."); return; }
      key.current = newKey();
      setErr(ae.code === "price_changed" ? "Цена изменилась. Закройте окно и откройте услугу заново." : ae.message);
    }
  };

  return (
    <Sheet open onClose={() => !busy && onClose()} title="Заказ"
      footer={<button className="btn wide" disabled={busy || !qtyOk || !enough || link.trim().length < 3} onClick={pay}>
        {busy ? "Оплачиваем…" : price != null ? `Оплатить ${money(price)}` : "Укажите количество"}
      </button>}>
      <p className="confirm-title">{s.name}</p>
      <p className="small muted">{s.category} · {money(s.per1000)} за 1000</p>
      {s.description && <p className="small muted smm-desc">{s.description}</p>}
      <label className="field">
        <span>Ссылка</span>
        <input value={link} onChange={(e) => setLink(e.target.value)} placeholder={SMM_HINT[s.platform]} inputMode="url" autoCapitalize="off" autoCorrect="off" spellCheck={false} />
      </label>
      <label className="field">
        <span>Количество · от {fmtQty(s.min)} до {fmtQty(s.max)}</span>
        <input value={qtyText} onChange={(e) => setQtyText(e.target.value.replace(/[^\d]/g, ""))} inputMode="numeric" />
      </label>
      {presets.length > 1 && (
        <div className="chips">{presets.map((v) => <button key={v} className={qty === v ? "chip on" : "chip"} onClick={() => setQtyText(String(v))}>{fmtQty(v)}</button>)}</div>
      )}
      {!qtyOk && qtyText !== "" && <div className="alert">Количество: от {fmtQty(s.min)} до {fmtQty(s.max)}</div>}
      <dl className="specs">
        <div><dt>Итого</dt><dd>{price != null ? money(price) : "—"}</dd></div>
        <div><dt>Ваш баланс</dt><dd>{money(balance)}</dd></div>
        {price != null && <div><dt>После оплаты</dt><dd className={enough ? "" : "neg"}>{money(balance - price)}</dd></div>}
      </dl>
      {price != null && !enough && <div className="alert">Не хватает {money(price - balance)}. <button className="link" onClick={() => { onClose(); nav.push({ name: "topup" }); }}>Пополнить баланс</button></div>}
      {err && <div className="alert">{err}</div>}
      <div className="note">
        <b>Как это работает</b>
        <p className="small muted">Профиль или канал должен быть открытым. Если выполнить заказ полностью не получится, деньги за невыполненную часть вернутся на баланс автоматически.</p>
      </div>
    </Sheet>
  );
}

/** Purchases → «Накрутка». */
export function SmmOrders({ nav, active }: { nav: Nav; active: boolean }) {
  const [orders, setOrders] = useState<SmmOrder[] | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  useEffect(() => {
    if (!active) return;
    api<{ orders: SmmOrder[] }>("/smm/orders").then((r) => setOrders(r.orders)).catch((e) => setError(e as ApiError));
  }, [active]);
  if (error && !orders) return <Notice title="Не удалось загрузить заказы" text={error.message} />;
  if (!orders) return <Rows n={3} />;
  if (!orders.length) return <Notice title="Заказов пока нет" text="Подписчики, просмотры и лайки — в разделе «Накрутка»." action="Открыть" onAction={() => nav.push({ name: "smm" })} />;
  return (
    <div className="band smm-orders">
      {orders.map((o) => {
        const done = o.progress ? Math.min(o.progress.delivered / o.quantity, 1) : o.status === "completed" ? 1 : 0;
        return (
          <article key={o.id} className="smm-order glass">
            <div className="smm-order-top">
              <b>{o.service}</b>
              <span className={`pill ${["completed", "partial"].includes(o.status) ? "ok" : ["canceled", "refunded"].includes(o.status) ? "bad" : "hot"}`}>{o.statusLabel}</span>
            </div>
            <a className="smm-link small" href={o.link} target="_blank" rel="noreferrer">{o.link.replace(/^https:\/\//, "")}</a>
            <div className="smm-bar" aria-hidden="true"><i style={{ width: `${Math.round(done * 100)}%` }} /></div>
            <div className="smm-order-foot small muted">
              <span>{o.progress ? `${fmtQty(o.progress.delivered)} из ${fmtQty(o.quantity)}` : `${fmtQty(o.quantity)} шт.`}</span>
              <span>{money(o.price)}{o.refunded > 0 ? ` · возврат ${money(o.refunded)}` : ""}</span>
            </div>
            {o.error && <p className="small muted">{o.error}</p>}
          </article>
        );
      })}
    </div>
  );
}
