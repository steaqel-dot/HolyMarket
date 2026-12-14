import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Nav } from "../App";
import { api, ApiError, type Category, type ListItem } from "../api";
import { ago } from "../format";
import { inputToUsd, money, unitLabel, useMoney } from "../money";
import { haptic } from "../tg";
import { Mark, Notice, Rows, Sheet } from "../ui/kit";

type Filters = Record<string, string>; // flat: pmin, pmax, games, <id>_min, <id>_max, <toggleId>

interface Page { items: ListItem[]; page: number; hasNextPage: boolean; total: number; stale: boolean }

export function Catalog({ nav, active }: { nav: Nav; active: boolean }) {
  const cats = nav.meta?.categories ?? [];
  const [cat, setCat] = useState<string>("");
  const [q, setQ] = useState("");
  const [qDebounced, setQDebounced] = useState("");
  const [sort, setSort] = useState("newest");
  const [filters, setFilters] = useState<Filters>({});
  const [items, setItems] = useState<ListItem[]>([]);
  const [page, setPage] = useState(1);
  const [hasNext, setHasNext] = useState(false);
  const [total, setTotal] = useState(0);
  const [stale, setStale] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [sheet, setSheet] = useState<"filters" | "sort" | null>(null);
  const reqId = useRef(0);
  const { currency, tonUsd } = useMoney();
  // Reload on a currency/rate change only when a price filter depends on it.
  const priceKey = filters.pmin || filters.pmax ? `${currency}:${currency === "gram" ? tonUsd : ""}` : "";

  useEffect(() => { if (!cat && cats[0]) setCat(cats[0].slug); }, [cats, cat]);
  useEffect(() => { const t = setTimeout(() => setQDebounced(q.trim()), 450); return () => clearTimeout(t); }, [q]);

  const category = cats.find((c) => c.slug === cat);

  const query = useCallback((p: number) => {
    const sp = new URLSearchParams({ category: cat, sort, page: String(p) });
    if (qDebounced) sp.set("q", qDebounced);
    for (const [k, v] of Object.entries(filters)) {
      if (!v) continue;
      if (k === "pmin" || k === "pmax") {
        // Typed in $ or Gram; the server filters in USD (cents, inclusive).
        const usd = inputToUsd(Number(v.replace(",", ".")));
        if (!Number.isFinite(usd) || usd <= 0) continue;
        sp.set(k, String(k === "pmin" ? Math.floor(usd * 100) / 100 : Math.ceil(usd * 100) / 100));
      } else sp.set(k, v);
    }
    return `/accounts/search?${sp}`;
  }, [cat, sort, qDebounced, filters, priceKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const load = useCallback(async (p: number) => {
    if (!cat) return;
    const id = ++reqId.current;
    setLoading(true);
    setError(null);
    try {
      const r = await api<Page>(query(p));
      if (id !== reqId.current) return;
      setItems((prev) => {
        if (p === 1) return r.items;
        const seen = new Set(prev.map((x) => x.id));
        return [...prev, ...r.items.filter((x) => !seen.has(x.id))];
      });
      setPage(p); setHasNext(r.hasNextPage); setTotal(r.total); setStale(r.stale);
    } catch (e) {
      if (id === reqId.current) setError(e as ApiError);
    } finally {
      if (id === reqId.current) setLoading(false);
    }
  }, [cat, query]);

  useEffect(() => { setItems([]); load(1); }, [load]);

  // Infinite scroll.
  const sentinel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = sentinel.current;
    if (!el || !active) return;
    const io = new IntersectionObserver((es) => {
      if (es[0].isIntersecting && hasNext && !loading && !error) load(page + 1);
    }, { rootMargin: "600px" });
    io.observe(el);
    return () => io.disconnect();
  }, [hasNext, loading, error, page, load, active]);

  const activeCount = Object.values(filters).filter(Boolean).length;
  const sortLabel = nav.meta?.sorts.find((s) => s.id === sort)?.label ?? "";

  return (
    <div className="catalog">
      <div className="hero band">
        <h1>Игровые аккаунты</h1>
        <p className="muted">Живые лоты LZT.Market с гарантией маркета. Данные для входа приходят сразу после оплаты.</p>
      </div>

      <div className="search band">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11 4a7 7 0 105.3 11.6L20 19.3M11 4a7 7 0 017 7" /></svg>
        <input
          id="catalog-search" type="search" inputMode="search" enterKeyHint="search"
          placeholder={category ? `Поиск: ${category.title}` : "Поиск"} value={q}
          onChange={(e) => setQ(e.target.value)} aria-label="Поиск по названию"
        />
      </div>

      <div className="chips scroll band" role="tablist" aria-label="Игры">
        {cats.map((c) => (
          <button key={c.slug} role="tab" aria-selected={c.slug === cat} className={c.slug === cat ? "chip on" : "chip"}
            onClick={() => { haptic("select"); setCat(c.slug); setFilters({}); }}>
            {c.title}
          </button>
        ))}
      </div>

      <div className="toolbar band">
        <button className="tool" onClick={() => setSheet("sort")}>{sortLabel}</button>
        <button className={`tool ${activeCount ? "on" : ""}`} onClick={() => setSheet("filters")}>
          Фильтры{activeCount ? ` · ${activeCount}` : ""}
        </button>
        <span className="muted small grow-right">{total ? `${total.toLocaleString("ru-RU")} лотов` : ""}</span>
      </div>

      {stale && <p className="band small muted">LZT.Market сейчас не отвечает — показаны недавние предложения. Цена и наличие проверятся при покупке.</p>}

      {error && items.length === 0 ? (
        <Notice title="Каталог недоступен" text={error.message} action="Повторить" onAction={() => load(1)} />
      ) : items.length === 0 && loading ? (
        <Rows />
      ) : items.length === 0 ? (
        <Notice title="Ничего не нашлось" text="Измените запрос или ослабьте фильтры." action={activeCount ? "Сбросить фильтры" : undefined} onAction={() => setFilters({})} />
      ) : (
        <div className="list">
          {items.map((it) => <Row key={it.id} it={it} onOpen={() => nav.push({ name: "item", id: it.id })} />)}
          {loading && <Rows n={2} />}
          {error && <Notice title="Не удалось загрузить ещё" text={error.message} action="Повторить" onAction={() => load(page + 1)} />}
        </div>
      )}
      <div ref={sentinel} style={{ height: 1 }} />

      <Sheet open={sheet === "sort"} onClose={() => setSheet(null)} title="Сортировка">
        <div className="options">
          {nav.meta?.sorts.map((s) => (
            <button key={s.id} className={s.id === sort ? "option on" : "option"} onClick={() => { setSort(s.id); setSheet(null); haptic("select"); }}>
              {s.label}
            </button>
          ))}
        </div>
        <p className="small muted">LZT.Market не отдаёт сортировку по популярности, поэтому её нет в списке.</p>
      </Sheet>

      {category && (
        <FiltersSheet open={sheet === "filters"} category={category} value={filters}
          onClose={() => setSheet(null)} onApply={(f) => { setFilters(f); setSheet(null); }} />
      )}
    </div>
  );
}

function Row({ it, onOpen }: { it: ListItem; onOpen: () => void }) {
  const specs = it.summary.map((s) => `${s.label.toLowerCase()} ${s.value}`).join(" · ");
  return (
    <button className="row" onClick={onOpen}>
      <Mark mark={it.mark} image={it.image} />
      <div className="row-main">
        <div className="row-title">{it.title}</div>
        {specs && <div className="row-sub">{specs}</div>}
        <div className="row-meta">
          {it.guarantee && <span className="tag">гарантия {it.guarantee}</span>}
          {it.email && <span className="tag">с почтой</span>}
          {it.publishedAt && <span className="muted">{ago(it.publishedAt)}</span>}
        </div>
      </div>
      <div className="row-price">{money(it.price)}</div>
    </button>
  );
}

function FiltersSheet({ open, category, value, onClose, onApply }: {
  open: boolean; category: Category; value: Filters; onClose: () => void; onApply: (f: Filters) => void;
}) {
  const [f, setF] = useState<Filters>(value);
  useEffect(() => { if (open) setF(value); }, [open, value]);
  const set = (k: string, v: string) => setF((p) => ({ ...p, [k]: v.replace(/[^\d]/g, "").slice(0, 10) }));
  // Prices may have decimals ($9.99, 0.5 Gram).
  const setPrice = (k: string, v: string) => setF((p) => ({ ...p, [k]: v.replace(",", ".").replace(/[^\d.]/g, "").replace(/(\..*)\./g, "$1").slice(0, 12) }));

  return (
    <Sheet open={open} onClose={onClose} title={`Фильтры · ${category.title}`}
      footer={<>
        <button className="btn ghost" onClick={() => setF({})}>Сбросить</button>
        <button className="btn" onClick={() => { haptic("light"); onApply(Object.fromEntries(Object.entries(f).filter(([, v]) => v))); }}>Показать</button>
      </>}>
      <Range id="price" label={`Цена, ${unitLabel()}`} decimal a={f.pmin ?? ""} b={f.pmax ?? ""} onA={(v) => setPrice("pmin", v)} onB={(v) => setPrice("pmax", v)} />
      {category.filters.map((x) => {
        if (x.type === "range") {
          return <Range key={x.id} id={x.id} label={x.label} a={f[`${x.id}_min`] ?? ""} b={f[`${x.id}_max`] ?? ""}
            onA={(v) => set(`${x.id}_min`, v)} onB={(v) => set(`${x.id}_max`, v)} />;
        }
        if (x.type === "toggle") {
          const on = f[x.id] === "1";
          return (
            <label key={x.id} className="toggle" htmlFor={`f-${x.id}`}>
              <span>{x.label}</span>
              <input id={`f-${x.id}`} type="checkbox" checked={on} onChange={() => setF((p) => ({ ...p, [x.id]: on ? "" : "1" }))} />
              <i aria-hidden="true" />
            </label>
          );
        }
        return <Games key={x.id} category={category.slug} value={f.games ?? ""} onChange={(v) => setF((p) => ({ ...p, games: v }))} />;
      })}
    </Sheet>
  );
}

function Range({ id, label, a, b, onA, onB, decimal }: { id: string; label: string; a: string; b: string; onA: (v: string) => void; onB: (v: string) => void; decimal?: boolean }) {
  return (
    <fieldset className="range">
      <legend>{label}</legend>
      <input id={`f-${id}-min`} inputMode={decimal ? "decimal" : "numeric"} placeholder="от" value={a} onChange={(e) => onA(e.target.value)} />
      <span className="muted">—</span>
      <input id={`f-${id}-max`} inputMode={decimal ? "decimal" : "numeric"} placeholder="до" value={b} onChange={(e) => onB(e.target.value)} />
    </fieldset>
  );
}

function Games({ category, value, onChange }: { category: string; value: string; onChange: (v: string) => void }) {
  const [games, setGames] = useState<{ id: string; title: string; img: string | null }[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [q, setQ] = useState("");
  useEffect(() => {
    api<{ games: { id: string; title: string; img: string | null }[] }>(`/accounts/games?category=${category}`)
      .then((r) => setGames(r.games)).catch((e) => setErr(e.message));
  }, [category]);
  const selected = useMemo(() => new Set(value.split(",").filter(Boolean)), [value]);
  const list = (games ?? []).filter((g) => !q || g.title.toLowerCase().includes(q.toLowerCase()));
  const toggle = (id: string) => {
    const s = new Set(selected);
    if (s.has(id)) s.delete(id); else if (s.size < 10) s.add(id);
    onChange([...s].join(","));
  };
  return (
    <fieldset className="games">
      <legend>Игры на аккаунте{selected.size ? ` · ${selected.size}` : ""}</legend>
      {err ? <p className="small muted">{err}</p> : !games ? <p className="small muted">Загружаем список игр…</p> : (
        <>
          <input id="f-games-q" placeholder="Найти игру" value={q} onChange={(e) => setQ(e.target.value)} />
          <div className="game-list">
            {[...list.filter((g) => selected.has(g.id)), ...list.filter((g) => !selected.has(g.id)).slice(0, 40)].map((g) => (
              <button key={g.id} className={selected.has(g.id) ? "game on" : "game"} onClick={() => toggle(g.id)}>{g.title}</button>
            ))}
          </div>
        </>
      )}
    </fieldset>
  );
}
