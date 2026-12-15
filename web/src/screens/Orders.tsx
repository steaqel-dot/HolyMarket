import { useCallback, useEffect, useState } from "react";
import type { Nav } from "../App";
import { api, ApiError, type OrderRow } from "../api";
import { dateTime } from "../format";
import { money, setCurrency, useMoney } from "../money";
import { Mark, Notice, Rows } from "../ui/kit";
import { daysLabel, endDate, ORDER_CLASS, RENT_MARK, rentMeta, type Rental, type RentOrder } from "../rent";
import type { FragOrder } from "../stars";
import { FragList } from "./Stars";

interface Tx { id: number; amount: number; balance_after: number; currency?: "USD" | "RUB"; kind: string; comment: string | null; created_at: string }

export function Orders({ nav, active }: { nav: Nav; active: boolean }) {
  const [orders, setOrders] = useState<OrderRow[] | null>(null);
  const [page, setPage] = useState(1);
  const [hasNext, setHasNext] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [view, setView] = useState<"orders" | "rent" | "stars" | "balance">("orders");
  const [frag, setFrag] = useState<FragOrder[] | null>(null);
  const [rentOn, setRentOn] = useState(false);
  const [rent, setRent] = useState<{ rentals: Rental[]; orders: RentOrder[] } | null>(null);
  const [txs, setTxs] = useState<Tx[] | null>(null);
  const { currency, tonUsd } = useMoney();

  const load = useCallback(async (p: number) => {
    setError(null);
    try {
      const r = await api<{ orders: OrderRow[]; hasNextPage: boolean }>(`/accounts/orders?page=${p}`);
      setOrders((prev) => (p === 1 ? r.orders : [...(prev ?? []), ...r.orders]));
      setPage(p); setHasNext(r.hasNextPage);
    } catch (e) { setError(e as ApiError); }
  }, []);

  useEffect(() => { if (active) { load(1); nav.refreshMe(); } }, [active]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    rentMeta().then((m) => setRentOn(m.categories.some((c) => c.enabled))).catch(() => {});
  }, []);
  useEffect(() => {
    if (!active) return;
    api<{ rentals: Rental[]; orders: RentOrder[] }>("/rent/rentals").then((r) => {
      setRent(r);
      if (r.rentals.length || r.orders.length) setRentOn(true);
    }).catch(() => {});
  }, [active]);
  useEffect(() => {
    if (active) api<{ items: FragOrder[] }>("/fragment/orders").then((r) => setFrag(r.items)).catch(() => {});
  }, [active, view]);
  useEffect(() => {
    if (view === "balance" && active) api<{ transactions: Tx[] }>("/balance/history").then((r) => setTxs(r.transactions)).catch((e) => setError(e));
  }, [view, active]);

  return (
    <div>
      <div className="hero band">
        <h1>Мои покупки</h1>
        <p className="balance-big">{money(nav.me?.balance ?? 0)}<span className="muted small"> на балансе</span></p>
        <div className="hero-actions">
          <button className="btn small" onClick={() => nav.push({ name: "topup" })}>Пополнить</button>
          <div className="segment mini" role="radiogroup" aria-label="Показывать суммы">
            <button role="radio" aria-checked={currency === "usd"} className={currency === "usd" ? "on" : ""} onClick={() => setCurrency("usd")}>$</button>
            <button role="radio" aria-checked={currency === "gram"} className={currency === "gram" ? "on" : ""} disabled={!tonUsd} onClick={() => setCurrency("gram")}>Gram</button>
          </div>
        </div>
        {currency === "gram" && tonUsd && <p className="small muted">1 Gram ≈ ${tonUsd.toFixed(2)}. Баланс хранится в долларах, в Gram он только показывается по текущему курсу.</p>}
      </div>
      <div className="segment band" role="tablist">
        <button role="tab" aria-selected={view === "orders"} className={view === "orders" ? "on" : ""} onClick={() => setView("orders")}>Заказы</button>
        {rentOn && <button role="tab" aria-selected={view === "rent"} className={view === "rent" ? "on" : ""} onClick={() => setView("rent")}>Аренда</button>}
        {frag && frag.length > 0 && <button role="tab" aria-selected={view === "stars"} className={view === "stars" ? "on" : ""} onClick={() => setView("stars")}>Stars</button>}
        <button role="tab" aria-selected={view === "balance"} className={view === "balance" ? "on" : ""} onClick={() => setView("balance")}>Операции</button>
      </div>

      {view === "stars" ? (frag ? <FragList items={frag} /> : <Rows n={3} />) : view === "rent" ? <RentList data={rent} nav={nav} /> : view === "orders" ? (
        error && !orders ? <Notice title="Не удалось загрузить заказы" text={error.message} action="Повторить" onAction={() => load(1)} />
        : !orders ? <Rows n={4} />
        : orders.length === 0 ? <Notice title="Покупок пока нет" text="Выберите аккаунт в каталоге — после оплаты он появится здесь вместе с данными для входа." action="Перейти в магазин" onAction={() => nav.tab({ name: "home" })} />
        : (
          <div className="list">
            {orders.map((o) => (
              <button key={o.id} className="row" onClick={() => nav.push({ name: "order", id: o.id })}>
                <Mark mark={o.mark} />
                <div className="row-main">
                  <div className="row-title">{o.title}</div>
                  <div className="row-meta"><span className={`status ${o.status}`}>{o.statusLabel}</span><span className="muted">{dateTime(o.createdAt)}</span></div>
                </div>
                <div className={`row-price ${o.status === "refunded" ? "struck" : ""}`}>{money(o.price)}</div>
              </button>
            ))}
            {hasNext && <div className="band"><button className="btn ghost wide" onClick={() => load(page + 1)}>Показать ещё</button></div>}
          </div>
        )
      ) : !txs ? <Rows n={4} /> : txs.length === 0 ? <Notice title="Операций пока нет" /> : (
        <div className="list">
          {txs.map((t) => (
            <div key={t.id} className="row static">
              <div className="row-main">
                <div className="row-title">{t.comment ?? t.kind}</div>
                <div className="row-meta"><span className="muted">{dateTime(t.created_at)}</span></div>
              </div>
              <div className={`row-price ${Number(t.amount) > 0 ? "pos" : ""}`}>{Number(t.amount) > 0 ? "+" : "−"}{t.currency === "RUB"
                ? `${Math.abs(Number(t.amount))} ₽` // recorded before the shop switched to USD
                : money(Math.abs(Number(t.amount)))}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function RentList({ data, nav }: { data: { rentals: Rental[]; orders: RentOrder[] } | null; nav: Nav }) {
  if (!data) return <Rows n={3} />;
  const pending = data.orders.filter((o) => o.status !== "refunded" || Date.now() - new Date(o.created_at).getTime() < 3 * 86400_000);
  if (!data.rentals.length && !pending.length) {
    return <Notice title="Аренд пока нет" text="Анонимные номера, юзернеймы и подарки Telegram можно арендовать на главной." action="Перейти в магазин" onAction={() => nav.tab({ name: "home" })} />;
  }
  return (
    <div className="list">
      {pending.map((o) => (
        <div key={o.id} className="row static">
          <Mark mark={RENT_MARK[o.category]} image={o.image} />
          <div className="row-main">
            <div className="row-title">{o.name}</div>
            <div className="row-meta"><span className={`status ${ORDER_CLASS[o.status]}`}>{o.kind === "extend" ? "Продление · " : ""}{o.status_text}</span><span className="muted">{dateTime(o.created_at)}</span></div>
            {o.error && <div className="small muted">{o.error}</div>}
          </div>
          <div className={`row-price ${o.status === "refunded" ? "struck" : ""}`}>{money(o.price_usd)}</div>
        </div>
      ))}
      {data.rentals.map((r) => (
        <button key={r.id} className="row" onClick={() => nav.push({ name: "rental", id: r.id })}>
          <Mark mark={RENT_MARK[r.category]} image={r.image} />
          <div className="row-main">
            <div className="row-title">{r.name}</div>
            <div className="row-meta">
              {r.status === "active"
                ? <span className={`status ${r.ending_soon ? "refunded" : "completed"}`}>до {endDate(r.end_time)}</span>
                : <span className="status refunded">Закончилась</span>}
            </div>
          </div>
          <div className="row-price small muted">{r.status === "active" ? daysLabel(r.days_left) : ""}</div>
        </button>
      ))}
    </div>
  );
}
