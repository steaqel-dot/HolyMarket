// «Накрутка»: subscribers, views and likes for Telegram, Instagram, TikTok and YouTube.
import { useEffect, useMemo, useRef, useState } from "react";
import type { Nav } from "../App";
import { api, ApiError, newKey } from "../api";
import { money } from "../money";
import { fmtQty, SMM_KIND, SMM_KIND_ORDER, SMM_COLOR, SMM_GLYPH, SMM_PLATFORMS, SMM_TITLE, smmCards, smmLinkHint, smmMeta, smmPrice, type SmmCard, type SmmKind, type SmmMeta, type SmmOrder, type SmmPlatform, type SmmService } from "../smm";
import { haptic } from "../tg";
import { Notice, Rows, Sheet, toast } from "../ui/kit";

type Sort = "cheap" | "expensive";

export function SmmScreen({ nav, initial }: { nav: Nav; initial?: SmmPlatform }) {
  const [meta, setMeta] = useState<SmmMeta | null>(null);
  const [platform, setPlatform] = useState<SmmPlatform>(initial ?? "telegram");
  const [services, setServices] = useState<SmmService[] | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [kind, setKind] = useState<SmmKind | null>(null);
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<Sort>("cheap");
  const [flt, setFlt] = useState({ guarantee: false, fast: false, premium: false });
  const [region, setRegion] = useState<string | null>(null);
  const [open, setOpen] = useState<SmmCard | null>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => { smmMeta().then(setMeta).catch((e) => setError(e as ApiError)); }, []);
  useEffect(() => {
    setServices(null); setError(null);
    api<{ services: SmmService[] }>(`/smm/services?platform=${platform}`).then((r) => setServices(r.services)).catch((e) => setError(e as ApiError));
  }, [platform]);

  const cards = useMemo(() => smmCards(services ?? []), [services]);
  const kinds = useMemo(() => {
    const m = new Map<SmmKind, { n: number; from: number }>();
    for (const c of cards) {
      const k = m.get(c.kind) ?? { n: 0, from: Infinity };
      m.set(c.kind, { n: k.n + 1, from: Math.min(k.from, c.s.per1000) });
    }
    return SMM_KIND_ORDER.filter((k) => m.has(k)).map((k) => ({ k, ...m.get(k)! }));
  }, [cards]);

  const inKind = useMemo(() => cards.filter((c) => c.kind === kind), [cards, kind]);
  const regions = useMemo(() => {
    const m = new Map<string, number>();
    for (const c of inKind) if (c.region) m.set(c.region, (m.get(c.region) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([r]) => r);
  }, [inKind]);

  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    const base = s ? cards : inKind;
    const list = base.filter((c) =>
      (!s || c.title.toLowerCase().includes(s) || c.sub.toLowerCase().includes(s) || String(c.s.id) === s)
      && (!flt.guarantee || c.guarantee) && (!flt.fast || c.fast) && (!flt.premium || c.premium)
      && (!region || c.region === region));
    return list.sort((a, b) => sort === "cheap" ? a.s.per1000 - b.s.per1000 : b.s.per1000 - a.s.per1000);
  }, [cards, inKind, q, flt, region, sort]);

  const best = useMemo(() => {
    const cheap = [...shown].sort((a, b) => a.s.per1000 - b.s.per1000);
    return { cheapest: cheap[0]?.s.id, optimal: cheap.find((c) => c.guarantee && c.s.id !== cheap[0]?.s.id)?.s.id };
  }, [shown]);

  const pickKind = (k: SmmKind) => {
    haptic("select"); setKind(k); setQ(""); setRegion(null); setFlt({ guarantee: false, fast: false, premium: false });
    requestAnimationFrame(() => listRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
  };
  const pickPlatform = (p: SmmPlatform) => { haptic("select"); setPlatform(p); setKind(null); setQ(""); setRegion(null); };
  const toggle = (k: keyof typeof flt) => { haptic("select"); setFlt((f) => ({ ...f, [k]: !f[k] })); };

  const off = meta && !meta.enabled && !nav.me?.isAdmin;
  // Core four always; the rest once the catalogue has something to sell there.
  const plats = SMM_PLATFORMS.filter((p, i) => i < 4 || p === platform || (meta?.platforms.find((x) => x.id === p)?.count ?? 0) > 0);
  const searching = q.trim().length > 0;

  return (
    <div className="smm">
      <div className="hero band">
        <h1>Накрутка</h1>
        <p className="muted">Выберите соцсеть и что нужно — дальше покажем подходящие варианты с ценой за 1000.</p>
      </div>
      {off ? <Notice title="Раздел временно недоступен" text="Загляните чуть позже." /> : (
        <>
          <div className="smm-plat band" role="tablist">
            {plats.map((p) => (
              <button key={p} role="tab" aria-selected={p === platform} className={`smm-plat-b ${p}${p === platform ? " on" : ""}`} onClick={() => pickPlatform(p)}>
                <span className="smm-plat-ic" style={{ background: `linear-gradient(135deg, ${SMM_COLOR[p][0]}, ${SMM_COLOR[p][1]})` }} aria-hidden="true">{SMM_GLYPH[p]}</span>
                <span>{SMM_TITLE[p]}</span>
              </button>
            ))}
          </div>

          <div className="band">
            <label className="search smm-search">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11 4a7 7 0 1 0 4.2 12.6l4.1 4.1 1.4-1.4-4.1-4.1A7 7 0 0 0 11 4Zm0 2a5 5 0 1 1 0 10 5 5 0 0 1 0-10Z" /></svg>
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Поиск по ${SMM_TITLE[platform]}`} />
              {q && <button className="smm-clear" aria-label="Очистить" onClick={() => setQ("")}>×</button>}
            </label>
          </div>

          {error ? <Notice title="Не удалось загрузить услуги" text={error.message} />
            : !services ? <div className="band smm-kinds">{Array.from({ length: 6 }, (_, i) => <div key={i} className="smm-kind skel" />)}</div>
            : !cards.length ? <Notice title="Пока нет услуг" text="Для этой соцсети услуги скоро появятся." />
            : (
              <>
                {!searching && (
                  <section className="band">
                    <h2 className="smm-h">Что нужно?</h2>
                    <div className="smm-kinds">
                      {kinds.map(({ k, n, from }) => (
                        <button key={k} className={`smm-kind${kind === k ? " on" : ""}`} onClick={() => pickKind(k)}>
                          <span className="smm-kind-ic" aria-hidden="true">{SMM_KIND[k].icon}</span>
                          <b>{SMM_KIND[k].title}</b>
                          <span className="smm-kind-sub">{SMM_KIND[k].hint}</span>
                          <span className="smm-kind-price">от {money(from)} · {n} {plural(n, "вариант", "варианта", "вариантов")}</span>
                        </button>
                      ))}
                    </div>
                  </section>
                )}

                {(kind || searching) && (
                  <section className="band smm-results" ref={listRef}>
                    <div className="smm-results-head">
                      <h2 className="smm-h">{searching ? "Результаты поиска" : `${SMM_KIND[kind!].icon} ${SMM_KIND[kind!].title}`}</h2>
                      <button className="smm-sort" onClick={() => { haptic("select"); setSort(sort === "cheap" ? "expensive" : "cheap"); }}>
                        {sort === "cheap" ? "Сначала дешёвые" : "Сначала дорогие"} ↕
                      </button>
                    </div>
                    <div className="chips scroll smm-filters">
                      <button className={flt.guarantee ? "chip on" : "chip"} onClick={() => toggle("guarantee")}>🛡 С гарантией</button>
                      <button className={flt.fast ? "chip on" : "chip"} onClick={() => toggle("fast")}>⚡ Быстрый старт</button>
                      <button className={flt.premium ? "chip on" : "chip"} onClick={() => toggle("premium")}>⭐ Премиум</button>
                      {!searching && regions.map((r) => (
                        <button key={r} className={region === r ? "chip on" : "chip"} onClick={() => { haptic("select"); setRegion(region === r ? null : r); }}>{r}</button>
                      ))}
                    </div>
                    {shown.length === 0 ? <Notice title="Ничего не нашлось" text="Снимите фильтры или измените запрос." />
                      : (
                        <div className="smm-cards">
                          {shown.slice(0, 120).map((c) => (
                            <button key={c.s.id} className="smm-card glass" onClick={() => { haptic("light"); setOpen(c); }}>
                              <div className="smm-card-top">
                                <div className="smm-card-t">
                                  {c.s.id === best.cheapest ? <span className="smm-badge cheap">Дешевле всех</span>
                                    : c.s.id === best.optimal ? <span className="smm-badge best">Оптимально</span> : null}
                                  <b>{c.title}</b>
                                </div>
                                <span className="smm-price"><b>{money(c.s.per1000)}</b><span>за 1000</span></span>
                              </div>
                              <div className="smm-tags">
                                {c.region && <span className="smm-tag">{c.region}</span>}
                                {c.tags.map((t) => <span key={t} className={`smm-tag${t.startsWith("Гарант") || t === "Есть докрутка" ? " ok" : ""}`}>{t}</span>)}
                                <span className="smm-tag mute">{fmtQty(c.s.min)}–{fmtQty(c.s.max)} шт.</span>
                              </div>
                              <span className="smm-card-sub">{c.sub}</span>
                            </button>
                          ))}
                          {shown.length > 120 && <p className="small muted smm-more">Показаны первые 120 — уточните фильтры или поиск.</p>}
                        </div>
                      )}
                  </section>
                )}
              </>
            )}
        </>
      )}
      {open && <OrderSheet c={open} nav={nav} onClose={() => setOpen(null)} />}
    </div>
  );
}

const plural = (n: number, one: string, few: string, many: string) => {
  const m10 = n % 10, m100 = n % 100;
  return m10 === 1 && m100 !== 11 ? one : m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14) ? few : many;
};

function OrderSheet({ c, nav, onClose }: { c: SmmCard; nav: Nav; onClose: () => void }) {
  const s = c.s;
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
  const presets = [s.min, 100, 500, 1000, 5000, 10000, 50000].filter((v, i, a) => v >= s.min && v <= s.max && a.indexOf(v) === i).slice(0, 5);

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
      <p className="confirm-title">{SMM_KIND[c.kind].icon} {c.title}</p>
      <div className="smm-tags">
        {c.region && <span className="smm-tag">{c.region}</span>}
        {c.tags.map((t) => <span key={t} className={`smm-tag${t.startsWith("Гарант") || t === "Есть докрутка" ? " ok" : ""}`}>{t}</span>)}
        <span className="smm-tag mute">{money(s.per1000)} за 1000</span>
      </div>
      <p className="small muted smm-card-sub">{c.sub}</p>
      {s.description && <p className="small muted smm-desc">{s.description}</p>}
      <label className="field">
        <span>Ссылка · {smmLinkHint(c.kind, s.platform).split(" — ")[1] ?? "канал или профиль"}</span>
        <input value={link} onChange={(e) => setLink(e.target.value)} placeholder={smmLinkHint(c.kind, s.platform)} inputMode="url" autoCapitalize="off" autoCorrect="off" spellCheck={false} />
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
