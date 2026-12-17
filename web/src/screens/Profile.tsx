// Profile: who you are, balance, history links and display settings.
import { useEffect, useState, useSyncExternalStore } from "react";
import type { Nav } from "../App";
import { api, ApiError } from "../api";
import { dateTime } from "../format";
import { money, setCurrency, useMoney } from "../money";
import { getTheme, haptic, setTheme, subscribeTheme } from "../tg";
import { readFavs, subscribeFavs } from "../recent";
import { Notice, Rows } from "../ui/kit";
import { AnimatedMoney, Avatar, Icon, ICONS } from "../ui/parts";

export function Profile({ nav, active }: { nav: Nav; active: boolean }) {
  const me = nav.me;
  const { currency, tonUsd } = useMoney();
  const theme = useSyncExternalStore(subscribeTheme, getTheme);
  const favCount = useSyncExternalStore(subscribeFavs, readFavs).length;
  useEffect(() => { if (active) nav.refreshMe(); }, [active]); // eslint-disable-line react-hooks/exhaustive-deps
  const name = [me?.firstName].filter(Boolean).join(" ") || (me?.username ? `@${me.username}` : "Покупатель");
  const go = (fn: () => void) => () => { haptic("light"); fn(); };

  return (
    <div className="profile">
      <div className="band rise">
        <div className="profile-head">
          <Avatar me={me} />
          <div>
            <h1>{name}</h1>
            <p className="muted small">{me?.username ? `@${me.username} · ` : ""}ID {me?.telegramId ?? "—"}</p>
          </div>
        </div>

        <div className="wallet" style={{ marginTop: 20 }}>
          <span className="eyebrow">Баланс</span>
          <p className="wallet-amount">{me ? <AnimatedMoney value={me.balance} /> : "—"}</p>
          {currency === "gram" && tonUsd ? <p className="wallet-sub">1 Gram ≈ ${tonUsd.toFixed(2)} · баланс хранится в долларах</p> : <p className="wallet-sub">Пополнение в USD₮ и Gram через TON</p>}
          <div className="wallet-actions">
            <button className="btn" onClick={go(() => nav.push({ name: "topup" }))}><span aria-hidden="true">+</span> Пополнить</button>
            <button className="btn ghost" onClick={go(() => nav.push({ name: "history" }))}>Операции</button>
          </div>
        </div>

        <div className="shelf-head"><h2>История</h2></div>
        <div className="group" style={{ marginTop: 12 }}>
          <Row icon={ICONS.heart} title="Избранное" sub={favCount ? `${favCount} сохранено` : "Лоты с сердечком"} onClick={go(() => nav.push({ name: "favorites" }))} />
          <Row icon={ICONS.bag} title="Покупки" sub="Аккаунты и данные для входа" onClick={go(() => nav.tab({ name: "orders", view: "orders" }))} />
          <Row icon={ICONS.clock} title="Аренды" sub="Номера, юзернеймы и подарки" onClick={go(() => nav.tab({ name: "orders", view: "rent" }))} />
          <Row icon={ICONS.wallet} title="Пополнения" sub="Счета и переводы в TON" onClick={go(() => nav.push({ name: "topup" }))} />
          <Row icon={ICONS.list} title="Операции по балансу" sub="Списания, возвраты, зачисления" onClick={go(() => nav.push({ name: "history" }))} />
        </div>

        <div className="shelf-head"><h2>Настройки</h2></div>
        <div className="group" style={{ marginTop: 12 }}>
          <div className="group-row">
            <span className="gi accent"><Icon d={ICONS.coin} /></span>
            <span className="gt"><b>Валюта цен</b><span className="small muted">Как показывать суммы</span></span>
            <div className="cur" role="radiogroup" aria-label="Валюта">
              <button role="radio" aria-checked={currency === "usd"} className={currency === "usd" ? "on" : ""} onClick={() => { haptic("select"); setCurrency("usd"); }}>USD</button>
              <button role="radio" aria-checked={currency === "gram"} className={currency === "gram" ? "on" : ""} disabled={!tonUsd} onClick={() => { haptic("select"); setCurrency("gram"); }}>Gram</button>
            </div>
          </div>
          <div className="group-row">
            <span className="gi"><Icon d={ICONS.moon} /></span>
            <span className="gt"><b>Тема</b><span className="small muted">Белая или чёрная</span></span>
            <div className="cur" role="radiogroup" aria-label="Тема">
              <button role="radio" aria-checked={theme === "light"} className={theme === "light" ? "on" : ""} onClick={() => { haptic("select"); setTheme("light"); }}>Белая</button>
              <button role="radio" aria-checked={theme === "dark"} className={theme === "dark" ? "on" : ""} onClick={() => { haptic("select"); setTheme("dark"); }}>Чёрная</button>
            </div>
          </div>
          {me?.isAdmin && <Row icon={ICONS.shield} title="Управление магазином" sub="Заказы, платежи, наценка" onClick={go(() => nav.tab({ name: "admin" }))} />}
        </div>
        <p className="small muted" style={{ marginTop: 18, textAlign: "center" }}>HolyMarket · вход через Telegram</p>
      </div>
    </div>
  );
}

function Row({ icon, title, sub, onClick }: { icon: string; title: string; sub: string; onClick: () => void }) {
  return (
    <button className="group-row" onClick={onClick}>
      <span className="gi"><Icon d={icon} /></span>
      <span className="gt"><b>{title}</b><span className="small muted">{sub}</span></span>
      <span className="chev" aria-hidden="true">›</span>
    </button>
  );
}

interface Tx { id: number; amount: number; balance_after: number; currency?: "USD" | "RUB"; kind: string; comment: string | null; created_at: string }

/** Every balance movement: purchases, refunds, top-ups. */
export function BalanceHistory({ active }: { active: boolean }) {
  const [txs, setTxs] = useState<Tx[] | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const load = () => { setError(null); api<{ transactions: Tx[] }>("/balance/history").then((r) => setTxs(r.transactions)).catch((e) => setError(e)); };
  useEffect(() => { if (active) load(); }, [active]);

  return (
    <div>
      <div className="hero band"><h1>Операции</h1><p className="muted">Все движения по балансу</p></div>
      {error && !txs ? <Notice title="Не удалось загрузить операции" text={error.message} action="Повторить" onAction={load} />
        : !txs ? <Rows n={5} />
        : txs.length === 0 ? <Notice title="Операций пока нет" text="Здесь появятся пополнения, покупки и возвраты." />
        : (
          <div className="list">
            {txs.map((t) => {
              const plus = Number(t.amount) > 0;
              return (
                <div key={t.id} className="row static">
                  <span className="gi" style={{ color: plus ? "var(--pos)" : "var(--muted)" }}><Icon d={plus ? ICONS.plus : ICONS.bag} /></span>
                  <div className="row-main">
                    <div className="row-title">{t.comment ?? t.kind}</div>
                    <div className="row-meta"><span className="muted">{dateTime(t.created_at)}</span></div>
                  </div>
                  <div className={`row-price ${plus ? "pos" : ""}`}>{plus ? "+" : "−"}{t.currency === "RUB"
                    ? `${Math.abs(Number(t.amount))} ₽` // recorded before the shop switched to USD
                    : money(Math.abs(Number(t.amount)))}</div>
                </div>
              );
            })}
          </div>
        )}
    </div>
  );
}
