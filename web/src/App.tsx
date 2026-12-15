import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError, type Me, type Meta } from "./api";
import { money, startRates, useMoney } from "./money";
import { inTelegram } from "./tg";
import { Notice, Rows, ToastHost, useBackButton } from "./ui/kit";
import { Catalog } from "./screens/Catalog";
import { Home } from "./screens/Home";
import { ItemScreen } from "./screens/Item";
import { Orders } from "./screens/Orders";
import { OrderScreen } from "./screens/Order";
import { Admin } from "./screens/Admin";
import { RentCatalog } from "./screens/Rent";
import { RentalScreen } from "./screens/Rental";
import type { RentCategory } from "./rent";
import { StarsScreen } from "./screens/Stars";
import type { FragKind } from "./stars";

// TON Connect is heavy: load it only when the top-up screen opens.
const TopUp = lazy(() => import("./screens/TopUp"));

export type Route =
  | { name: "home" }
  | { name: "catalog"; cat: string }
  | { name: "item"; id: number }
  | { name: "orders" }
  | { name: "order"; id: string }
  | { name: "admin" }
  | { name: "topup" }
  | { name: "rent"; cat: RentCategory }
  | { name: "rental"; id: string }
  | { name: "stars"; kind: FragKind };

export interface Nav {
  push(r: Route): void;
  back(): void;
  tab(r: Route): void;
  refreshMe(): Promise<void>;
  me: Me | null;
  meta: Meta | null;
}

export function App() {
  const [stack, setStack] = useState<Route[]>([{ name: "home" }]);
  const [me, setMe] = useState<Me | null>(null);
  const [meta, setMeta] = useState<Meta | null>(null);
  const [fatal, setFatal] = useState<ApiError | null>(null);

  const refreshMe = useCallback(async () => {
    try { setMe((await api<{ user: Me }>("/me")).user); } catch (e) { if (e instanceof ApiError) setFatal(e); }
  }, []);

  // Re-render the whole app when the buyer switches $ / Gram or the rate updates.
  useMoney();
  useEffect(() => startRates(), []);

  useEffect(() => {
    refreshMe();
    api<Meta>("/accounts/meta").then(setMeta).catch((e) => e instanceof ApiError && setFatal(e));
  }, [refreshMe]);

  // Screens below the top of the stack stay mounted (hidden) so the catalog
  // keeps its results, filters and scroll position when you come back.
  const scrolls = useRef<number[]>([]);
  const route = stack[stack.length - 1];
  const nav: Nav = {
    push: (r) => { scrolls.current[stack.length - 1] = scrollY; setStack((s) => [...s, r]); scrollTo(0, 0); },
    back: () => {
      if (stack.length < 2) return;
      const y = scrolls.current[stack.length - 2] ?? 0;
      setStack((s) => s.slice(0, -1));
      requestAnimationFrame(() => scrollTo(0, y));
    },
    tab: (r) => { setStack([r]); scrollTo(0, 0); },
    refreshMe, me, meta,
  };
  useBackButton(stack.length > 1 ? nav.back : null);

  if (!inTelegram && !import.meta.env.DEV) {
    return <div className="center"><Notice title="Откройте HolyMarket в Telegram" text="Магазин работает как Mini App: авторизация и баланс привязаны к вашему Telegram-аккаунту." /></div>;
  }
  if (fatal && !me) {
    return <div className="center"><Notice title="Не удалось открыть магазин" text={fatal.message} action="Повторить" onAction={() => location.reload()} /></div>;
  }

  const tabs: { r: Route; label: string; icon: string }[] = [
    { r: { name: "home" }, label: "Магазин", icon: "M4 10l1.5-5h13L20 10M4 10v9h16v-9M4 10h16M9 19v-5h6v5" },
    { r: { name: "orders" }, label: "Покупки", icon: "M6 7h12l-1 13H7L6 7zm3 0a3 3 0 016 0" },
    ...(me?.isAdmin ? [{ r: { name: "admin" } as Route, label: "Админ", icon: "M12 3l8 4v5c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V7l8-4z" }] : []),
  ];
  const root = stack[0].name;
  void route;
  const showTabs = stack.length === 1;

  return (
    <div className={`app ${showTabs ? "with-tabs" : ""}`}>
      <header className="top">
        <div className="brand"><i className="logo" aria-hidden="true">H</i><span>Holy<b>Market</b></span></div>
        {me && <button className="balance" onClick={() => nav.tab({ name: "orders" })} aria-label="Баланс">{money(me.balance)}<span className="plus" aria-hidden="true">＋</span></button>}
      </header>

      <main>
        {stack.map((r, i) => (
          <section key={`${i}:${r.name}:${"id" in r ? r.id : "cat" in r ? r.cat : "kind" in r ? r.kind : ""}`} hidden={i !== stack.length - 1}>
            <Screen r={r} nav={nav} active={i === stack.length - 1} />
          </section>
        ))}
      </main>

      {showTabs && (
        <nav className="tabs" aria-label="Разделы">
          {tabs.map((t) => (
            <button key={t.r.name} className={root === t.r.name ? "on" : ""} onClick={() => nav.tab(t.r)}>
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d={t.icon} /></svg>
              <span>{t.label}</span>
            </button>
          ))}
        </nav>
      )}
      <ToastHost />
    </div>
  );
}

function Screen({ r, nav, active }: { r: Route; nav: Nav; active: boolean }) {
  switch (r.name) {
    case "home": return <Home nav={nav} active={active} />;
    case "catalog": return <Catalog nav={nav} active={active} initial={r.cat} />;
    case "item": return <ItemScreen id={r.id} nav={nav} active={active} />;
    case "orders": return <Orders nav={nav} active={active} />;
    case "order": return <OrderScreen id={r.id} nav={nav} active={active} />;
    case "admin": return nav.me?.isAdmin ? <Admin nav={nav} /> : null;
    case "rent": return <RentCatalog nav={nav} active={active} initial={r.cat} />;
    case "rental": return <RentalScreen id={r.id} nav={nav} active={active} />;
    case "stars": return <StarsScreen nav={nav} active={active} initial={r.kind} />;
    case "topup": return <Suspense fallback={<Rows n={3} />}><TopUp nav={nav} active={active} /></Suspense>;
  }
}
