import { useCallback, useEffect, useState } from "react";
import type { Nav } from "../App";
import { api, ApiError, type OrderRow } from "../api";
import { dateTime, rub } from "../format";
import { Mark, Notice, Rows } from "../ui/kit";

interface Tx { id: number; amount: number; balance_after: number; kind: string; comment: string | null; created_at: string }

export function Orders({ nav, active }: { nav: Nav; active: boolean }) {
  const [orders, setOrders] = useState<OrderRow[] | null>(null);
  const [page, setPage] = useState(1);
  const [hasNext, setHasNext] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [view, setView] = useState<"orders" | "balance">("orders");
  const [txs, setTxs] = useState<Tx[] | null>(null);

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
    if (view === "balance" && active) api<{ transactions: Tx[] }>("/balance/history").then((r) => setTxs(r.transactions)).catch((e) => setError(e));
  }, [view, active]);

  return (
    <div>
      <div className="hero band">
        <h1>Мои покупки</h1>
        <p className="balance-big">{rub(nav.me?.balance ?? 0)}<span className="muted small"> на балансе</span></p>
        <button className="btn small" onClick={() => nav.push({ name: "topup" })}>Пополнить</button>
      </div>
      <div className="segment band" role="tablist">
        <button role="tab" aria-selected={view === "orders"} className={view === "orders" ? "on" : ""} onClick={() => setView("orders")}>Заказы</button>
        <button role="tab" aria-selected={view === "balance"} className={view === "balance" ? "on" : ""} onClick={() => setView("balance")}>Операции</button>
      </div>

      {view === "orders" ? (
        error && !orders ? <Notice title="Не удалось загрузить заказы" text={error.message} action="Повторить" onAction={() => load(1)} />
        : !orders ? <Rows n={4} />
        : orders.length === 0 ? <Notice title="Покупок пока нет" text="Выберите аккаунт в каталоге — после оплаты он появится здесь вместе с данными для входа." action="Перейти в каталог" onAction={() => nav.tab({ name: "catalog" })} />
        : (
          <div className="list">
            {orders.map((o) => (
              <button key={o.id} className="row" onClick={() => nav.push({ name: "order", id: o.id })}>
                <Mark mark={o.mark} />
                <div className="row-main">
                  <div className="row-title">{o.title}</div>
                  <div className="row-meta"><span className={`status ${o.status}`}>{o.statusLabel}</span><span className="muted">{dateTime(o.createdAt)}</span></div>
                </div>
                <div className={`row-price ${o.status === "refunded" ? "struck" : ""}`}>{rub(o.price)}</div>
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
              <div className={`row-price ${Number(t.amount) > 0 ? "pos" : ""}`}>{Number(t.amount) > 0 ? "+" : "−"}{rub(Math.abs(Number(t.amount)))}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
