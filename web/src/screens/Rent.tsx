// Rent catalog: anonymous numbers, usernames and gifts (Marketapp via the server).
import { useCallback, useEffect, useRef, useState } from "react";
import type { Nav } from "../App";
import { api, ApiError, newKey } from "../api";
import { money } from "../money";
import { daysLabel, endDate, RENT_MARK, RENT_SHORT, RENT_SUB, rentMeta, waitOrder, type RentCategory, type RentItem, type RentMeta, type RentOrder } from "../rent";
import { haptic } from "../tg";
import { Mark, Notice, Rows, Sheet, toast } from "../ui/kit";

const SORTS: { id: string; label: string }[] = [
  { id: "price_per_day", label: "Дешевле" },
  { id: "recently_touch", label: "Новые" },
  { id: "duration_desc", label: "Дольше срок" },
];

export function RentCatalog({ nav, initial, active }: { nav: Nav; initial: RentCategory; active: boolean }) {
  const [meta, setMeta] = useState<RentMeta | null>(null);
  const [cat, setCat] = useState<RentCategory>(initial);
  const [sort, setSort] = useState("price_per_day");
  const [items, setItems] = useState<RentItem[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [open, setOpen] = useState<RentItem | null>(null);
  const [afterEnd, setAfterEnd] = useState("");

  useEffect(() => { rentMeta().then(setMeta).catch(() => {}); }, []);

  const load = useCallback(async (more: string | null) => {
    setError(null);
    if (more) setLoadingMore(true); else setItems(null);
    try {
      const r = await api<{ items: RentItem[]; cursor: string | null; stale: boolean; after_end: string }>(
        `/rent/catalog?category=${cat}&sort=${sort}${more ? `&cursor=${encodeURIComponent(more)}` : ""}`,
      );
      setItems((prev) => (more ? [...(prev ?? []), ...r.items] : r.items));
      setCursor(r.cursor); setStale(r.stale); setAfterEnd(r.after_end);
    } catch (e) { setError(e as ApiError); } finally { setLoadingMore(false); }
  }, [cat, sort]);
  useEffect(() => { load(null); }, [load]);

  const cats = meta?.categories.filter((c) => c.enabled) ?? [];
  const title = meta?.categories.find((c) => c.slug === cat)?.title ?? "Аренда";

  return (
    <div className="rent">
      <div className="hero band">
        <h1>{title}</h1>
        <p className="muted">{RENT_SUB[cat]}. Оплата с баланса, доступ — сразу после подтверждения аренды.</p>
      </div>
      {cats.length > 1 && (
        <div className="segment band" role="tablist">
          {cats.map((c) => (
            <button key={c.slug} role="tab" aria-selected={c.slug === cat} className={c.slug === cat ? "on" : ""}
              onClick={() => { haptic("select"); setCat(c.slug); }}>{RENT_SHORT[c.slug]}</button>
          ))}
        </div>
      )}
      <div className="chips scroll band">
        {SORTS.map((s) => <button key={s.id} className={s.id === sort ? "chip on" : "chip"} onClick={() => setSort(s.id)}>{s.label}</button>)}
      </div>
      {stale && <div className="band"><div className="alert">Marketapp сейчас не отвечает — показаны недавние предложения. Цена проверяется перед оплатой.</div></div>}

      {error && !items ? <Notice title="Не удалось загрузить каталог" text={error.message} action="Повторить" onAction={() => load(null)} />
        : !items ? <Rows n={6} />
        : items.length === 0 ? <Notice title="Сейчас нет предложений" text="Загляните чуть позже — владельцы выставляют позиции в аренду постоянно." />
        : (
          <div className="list">
            {items.map((it) => (
              <button key={it.id} className="row rent-row" onClick={() => { haptic("light"); setOpen(it); }}>
                <Mark mark={RENT_MARK[it.category]} image={it.image} size={48} />
                <div className="row-main">
                  <div className="row-title">{it.name}</div>
                  <div className="row-meta">
                    {it.attributes.slice(0, 2).map((a) => <span key={a.name} className="muted">{a.value}</span>)}
                    <span className="muted">{it.min_days === it.max_days ? daysLabel(it.min_days) : `${it.min_days}–${it.max_days} дн.`}</span>
                  </div>
                </div>
                <div className="row-price rent-price">
                  <b>{money(it.per_day_usd)}</b><span className="muted small">{it.approx ? "≈ " : ""}в день</span>
                </div>
              </button>
            ))}
            {cursor && <div className="band"><button className="btn ghost wide" disabled={loadingMore} onClick={() => load(cursor)}>{loadingMore ? "Загружаем…" : "Показать ещё"}</button></div>}
          </div>
        )}

      {open && <Checkout item={open} afterEnd={afterEnd} nav={nav} active={active} onClose={() => setOpen(null)}
        onGone={() => { setOpen(null); load(null); }} />}
    </div>
  );
}

/** Days picker + server quote + payment, shared by rent and extend. */
export function useQuote(path: string, body: (days: number) => Record<string, unknown>, days: number, enabled: boolean) {
  const [price, setPrice] = useState<number | null>(null);
  const [endsAt, setEndsAt] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const seq = useRef(0);
  useEffect(() => {
    if (!enabled) return;
    const my = ++seq.current;
    setLoading(true); setErr(null);
    const t = setTimeout(async () => {
      try {
        const r = await api<{ price_usd: number; ends_at: string }>(path, { method: "POST", body: body(days) });
        if (my === seq.current) { setPrice(r.price_usd); setEndsAt(r.ends_at); }
      } catch (e) {
        if (my === seq.current) { setPrice(null); setErr((e as ApiError).message); }
      } finally { if (my === seq.current) setLoading(false); }
    }, 350);
    return () => clearTimeout(t);
  }, [path, days, enabled]); // eslint-disable-line react-hooks/exhaustive-deps
  return { price, endsAt, err, loading, setPrice };
}

export function DaysPicker({ days, setDays, min, max }: { days: number; setDays: (d: number) => void; min: number; max: number }) {
  const quick = [...new Set([min, 7, 14, 30, 90, max].filter((d) => d >= min && d <= max))].slice(0, 5);
  return (
    <div className="days">
      <div className="stepper">
        <button className="icon-btn" aria-label="Меньше" disabled={days <= min} onClick={() => { haptic("select"); setDays(days - 1); }}>−</button>
        <span><b>{days}</b> {daysLabel(days).split(" ")[1]}</span>
        <button className="icon-btn" aria-label="Больше" disabled={days >= max} onClick={() => { haptic("select"); setDays(days + 1); }}>+</button>
      </div>
      {quick.length > 1 && (
        <div className="chips">
          {quick.map((d) => <button key={d} className={d === days ? "chip on" : "chip"} onClick={() => setDays(d)}>{d === max && d > 30 ? `макс. ${d}` : daysLabel(d)}</button>)}
        </div>
      )}
      <p className="small muted">Можно от {daysLabel(min)} до {daysLabel(max)}.</p>
    </div>
  );
}

export function usePay(nav: Nav, onDone: (o: RentOrder) => void) {
  const key = useRef(newKey());
  const [stage, setStage] = useState<"idle" | "paying" | "waiting">("idle");
  const [err, setErr] = useState<string | null>(null);
  const pay = async (path: string, body: Record<string, unknown>, onPrice?: (p: number) => void) => {
    setErr(null); setStage("paying"); haptic("medium");
    try {
      let o = await api<RentOrder>(path, { method: "POST", body: { ...body, idempotency_key: key.current } });
      setStage("waiting");
      if (!["completed", "refunded", "review"].includes(o.status)) o = await waitOrder(o.id);
      key.current = newKey();
      await nav.refreshMe();
      setStage("idle");
      onDone(o);
    } catch (e) {
      const ae = e as ApiError;
      setStage("idle");
      if (ae.code === "price_changed" && typeof ae.data.price_usd === "number") {
        onPrice?.(ae.data.price_usd as number);
        key.current = newKey();
        setErr(`Цена изменилась: теперь ${money(ae.data.price_usd as number)}. Подтвердите ещё раз.`);
      } else if (ae.code === "network") {
        setErr("Нет связи. Нажмите ещё раз — повторного списания не будет.");
      } else {
        key.current = newKey();
        setErr(ae.message);
      }
    }
  };
  return { stage, err, pay };
}

function Checkout({ item, afterEnd, nav, active, onClose, onGone }: {
  item: RentItem; afterEnd: string; nav: Nav; active: boolean; onClose: () => void; onGone: () => void;
}) {
  const [days, setDays] = useState(item.min_days);
  const q = useQuote("/rent/quote", (d) => ({ id: item.id, days: d }), days, active);
  const balance = nav.me?.balance ?? 0;
  const enough = q.price != null && balance >= q.price;
  const { stage, err, pay } = usePay(nav, (o) => {
    if (o.status === "completed" && o.rental_id) {
      toast("Аренда оформлена");
      onClose();
      nav.push({ name: "rental", id: o.rental_id });
    } else if (o.status === "refunded") {
      toast(o.error ?? "Аренда не оформлена, деньги вернулись", "err");
      onGone();
    } else {
      toast("Оплата отправлена, ждём подтверждения. Статус — в «Покупки» → «Аренда»");
      onClose();
    }
  });
  const busy = stage !== "idle";
  const gone = q.err && /устарела|недоступна|арендовали/.test(q.err);

  return (
    <Sheet open onClose={() => !busy && onClose()} title="Аренда"
      footer={<button className="btn wide" disabled={busy || q.loading || !enough || !!gone}
        onClick={() => pay("/rent/orders", { id: item.id, days, expected_price: q.price }, q.setPrice)}>
        {stage === "paying" ? "Оплачиваем…" : stage === "waiting" ? "Ждём подтверждения…" : q.price != null ? `Арендовать за ${money(q.price)}` : "Считаем цену…"}
      </button>}>
      <div className="rent-head">
        <Mark mark={RENT_MARK[item.category]} image={item.image} size={64} />
        <div>
          <p className="confirm-title">{item.name}</p>
          <p className="small muted">{RENT_SUB[item.category]}</p>
        </div>
      </div>
      {item.attributes.length > 0 && (
        <dl className="specs">{item.attributes.map((a) => <div key={a.name}><dt>{a.name}</dt><dd>{a.value}</dd></div>)}</dl>
      )}
      <DaysPicker days={days} setDays={setDays} min={item.min_days} max={item.max_days} />
      <dl className="specs">
        <div><dt>Итого</dt><dd>{q.loading ? "…" : q.price != null ? money(q.price) : "—"}</dd></div>
        {q.endsAt && <div><dt>Аренда до</dt><dd>{endDate(q.endsAt)}</dd></div>}
        <div><dt>Ваш баланс</dt><dd>{money(balance)}</dd></div>
        {q.price != null && <div><dt>После оплаты</dt><dd className={enough ? "" : "neg"}>{money(balance - q.price)}</dd></div>}
      </dl>
      {q.err && <div className="alert">{q.err}</div>}
      {q.price != null && !enough && <div className="alert">Не хватает {money(q.price - balance)}. <button className="link" onClick={() => { onClose(); nav.push({ name: "topup" }); }}>Пополнить баланс</button></div>}
      {err && <div className="alert">{err}</div>}
      <div className="note">
        <b>Что будет после окончания</b>
        <p className="small muted">{afterEnd} Мы напомним за 3 дня и за день до конца, аренду можно продлить.</p>
      </div>
      {stage === "waiting" && <p className="small muted">Оплата отправлена в сеть TON. Подтверждение обычно приходит за 10–30 секунд — не закрывайте окно. Если аренда не оформится, деньги вернутся на баланс.</p>}
    </Sheet>
  );
}
