import { Hub } from "./screens/Hub";
import { Favorites } from "./screens/Favorites";
import { useFavs } from "./fav";
import { startMotionGate } from "./motion";
import { refreshMedia, useMediaVersion } from "./media";
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError, type Me, type Meta } from "./api";
import { startRates, useMoney } from "./money";
import { inTelegram } from "./tg";
import { Notice, Rows, ToastHost, useBackButton } from "./ui/kit";
import { Accounts } from "./screens/Accounts";
import { Catalog } from "./screens/Catalog";
import { Home } from "./screens/Home";
import { ItemScreen } from "./screens/Item";
import { Orders } from "./screens/Orders";
import { OrderScreen } from "./screens/Order";
import { Admin } from "./screens/Admin";
import { RentCatalog } from "./screens/Rent";
import { RentalScreen } from "./screens/Rental";
import { SearchScreen } from "./screens/Search";
import { SmmScreen } from "./screens/Smm";
import type { SmmPlatform } from "./smm";
import { Profile, BalanceHistory } from "./screens/Profile";
import { AnimatedMoney, Avatar, ICONS } from "./ui/parts";
import type { RentCategory } from "./rent";
import { StarsScreen } from "./screens/Stars";
import type { FragKind } from "./stars";

// TON Connect is heavy: load it only when the top-up screen opens.
const TopUp = lazy(() => import("./screens/TopUp"));

export type Route =
  | { name: "home" }
  | { name: "accounts"; group?: "games" | "social" }
  | { name: "catalog"; cat: string; q?: string }
  | { name: "search" }
  | { name: "hub" }
  | { name: "fav" }
  | { name: "profile" }
  | { name: "history" }
  | { name: "item"; id: number }
  | { name: "orders"; view?: "orders" | "rent" | "smm" }
  | { name: "order"; id: string }
  | { name: "admin" }
  | { name: "topup" }
  | { name: "rent"; cat: RentCategory }
  | { name: "rental"; id: string }
  | { name: "smm"; platform?: SmmPlatform }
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
  // The profile from the last launch shows at once; the server refreshes it.
  const [me, setMeState] = useState<Me | null>(() => { try { return JSON.parse(localStorage.getItem("hm.me") ?? "null"); } catch { return null; } });
  const setMe = useCallback((m: Me) => { setMeState(m); try { localStorage.setItem("hm.me", JSON.stringify(m)); } catch { /* private mode */ } }, []);
  const [meta, setMeta] = useState<Meta | null>(null);
  const [fatal, setFatal] = useState<ApiError | null>(null);

  const refreshMe = useCallback(async () => {
    try { setMe((await api<{ user: Me }>("/me")).user); } catch (e) { if (e instanceof ApiError) setFatal(e); }
  }, [setMe]);

  // Re-render the whole app when the buyer switches $ / Gram or the rate updates.
  useMoney();
  useEffect(() => startRates(), []);
  // …and when the owner's pictures arrive or change.
  useMediaVersion();
  useEffect(() => { refreshMedia(); startMotionGate(); }, []);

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
  const favCount = useFavs().length;
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const on = () => setScrolled(scrollY > 8);
    on(); addEventListener("scroll", on, { passive: true });
    return () => removeEventListener("scroll", on);
  }, []);

  if (!inTelegram && !import.meta.env.DEV) {
    return <div className="center"><Notice title="Откройте HolyMarket в Telegram" text="Магазин работает как Mini App: авторизация и баланс привязаны к вашему Telegram-аккаунту." /></div>;
  }
  if (fatal && !me) {
    return <div className="center"><Notice title="Не удалось открыть магазин" text={fatal.message} action="Повторить" onAction={() => location.reload()} /></div>;
  }

  const tabs: { r: Route; label: string; icon: string; badge?: number }[] = [
    { r: { name: "home" }, label: "Главная", icon: ICONS.home },
    { r: { name: "hub" }, label: "Каталог", icon: ICONS.grid },
    { r: { name: "fav" }, label: "Избранное", icon: ICONS.heart, badge: favCount },
    { r: { name: "profile" }, label: "Профиль", icon: ICONS.user },
    ...(me?.isAdmin ? [{ r: { name: "admin" } as Route, label: "Админ", icon: ICONS.shield }] : []),
  ];
  // Purchases and balance history live inside the profile.
  const root = stack[0].name === "orders" || stack[0].name === "history" ? "profile" : stack[0].name;
  void route;
  const showTabs = stack.length === 1;

  return (
    <div className={`app ${showTabs ? "with-tabs" : ""}`}>
      <header className={`top ${scrolled || stack.length > 1 ? "scrolled" : ""}`}>
        <button className="brand2" onClick={() => nav.tab({ name: "home" })} aria-label="HolyMarket — на главную">
          <i className="logo2" aria-hidden="true" /><span>HOLY<b>MARKET</b></span>
        </button>
        {me && (
          <div className="top-right">
            <button className="balance" onClick={() => nav.push({ name: "topup" })} aria-label="Пополнить баланс">
              <AnimatedMoney value={me.balance} /><span className="plus" aria-hidden="true">+</span>
            </button>
            <button onClick={() => nav.tab({ name: "profile" })} aria-label="Профиль"><Avatar me={me} /></button>
          </div>
        )}
      </header>

      <main>
        {stack.map((r, i) => (
          <section key={`${i}:${r.name}:${"id" in r ? r.id : "cat" in r ? r.cat : "kind" in r ? r.kind : ""}:${"q" in r ? r.q ?? "" : ""}:${"view" in r ? r.view ?? "" : ""}`} hidden={i !== stack.length - 1}>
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
              {t.badge ? <i className="tab-badge">{t.badge > 99 ? "99+" : t.badge}</i> : null}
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
    case "accounts": return <Accounts key={r.group ?? "pick"} nav={nav} group={r.group} />;
    case "catalog": return <Catalog nav={nav} active={active} initial={r.cat} initialQ={r.q} />;
    case "search": return <SearchScreen nav={nav} active={active} />;
    case "hub": return <Hub nav={nav} active={active} />;
    case "fav": return <Favorites nav={nav} />;
    case "profile": return <Profile nav={nav} active={active} />;
    case "history": return <BalanceHistory active={active} />;
    case "item": return <ItemScreen id={r.id} nav={nav} active={active} />;
    case "orders": return <Orders nav={nav} active={active} initialView={r.view} />;
    case "order": return <OrderScreen id={r.id} nav={nav} active={active} />;
    case "admin": return nav.me?.isAdmin ? <Admin nav={nav} /> : null;
    case "rent": return <RentCatalog nav={nav} active={active} initial={r.cat} />;
    case "rental": return <RentalScreen id={r.id} nav={nav} active={active} />;
    case "smm": return <SmmScreen nav={nav} initial={r.platform} />;
    case "stars": return <StarsScreen nav={nav} active={active} initial={r.kind} />;
    case "topup": return <Suspense fallback={<Rows n={3} />}><TopUp nav={nav} active={active} /></Suspense>;
  }
}
