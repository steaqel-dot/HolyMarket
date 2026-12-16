// Search across a platform's lots, with recent queries kept on this device.
import { useEffect, useRef, useState } from "react";
import type { Nav } from "../App";
import { api, ApiError, type ListItem } from "../api";
import { haptic } from "../tg";
import { Notice } from "../ui/kit";
import { LotCard, LotSkeletons } from "../ui/LotCard";

const KEY = "hm.search.recent";
const readRecent = (): string[] => {
  try { const v = JSON.parse(localStorage.getItem(KEY) ?? "[]"); return Array.isArray(v) ? v.filter((x) => typeof x === "string").slice(0, 8) : []; } catch { return []; }
};
const saveRecent = (list: string[]) => { try { localStorage.setItem(KEY, JSON.stringify(list.slice(0, 8))); } catch { /* private mode */ } };

export function SearchScreen({ nav, active }: { nav: Nav; active: boolean }) {
  const cats = nav.meta?.categories ?? [];
  const sorts = nav.meta?.sorts ?? [];
  const [cat, setCat] = useState<string>("");
  const [sort, setSort] = useState("newest");
  const [q, setQ] = useState("");
  const [term, setTerm] = useState("");
  const [recent, setRecent] = useState<string[]>(readRecent);
  const [items, setItems] = useState<ListItem[] | null>(null);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState<ApiError | null>(null);
  const [retry, setRetry] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const req = useRef(0);

  useEffect(() => { if (!cat && cats[0]) setCat(cats[0].slug); }, [cats, cat]);
  useEffect(() => { const t = setTimeout(() => setTerm(q.trim()), 450); return () => clearTimeout(t); }, [q]);

  useEffect(() => {
    if (!cat || !term) { setItems(null); setError(null); return; }
    const id = ++req.current;
    setItems(null); setError(null);
    const sp = new URLSearchParams({ category: cat, sort, page: "1", q: term });
    api<{ items: ListItem[]; total: number }>(`/accounts/search?${sp}`)
      .then((r) => { if (id === req.current) { setItems(r.items); setTotal(r.total); } })
      .catch((e) => { if (id === req.current) setError(e as ApiError); });
  }, [cat, sort, term, retry]);

  const remember = (v: string) => {
    const t = v.trim();
    if (t.length < 2) return;
    const next = [t, ...recent.filter((x) => x.toLowerCase() !== t.toLowerCase())].slice(0, 8);
    setRecent(next); saveRecent(next);
  };
  const openItem = (id: number) => { remember(q); nav.push({ name: "item", id }); };
  const category = cats.find((c) => c.slug === cat);

  return (
    <div className="search-screen">
      <div className="hero band"><h1>Поиск</h1></div>
      <form className="search band" role="search" onSubmit={(e) => { e.preventDefault(); remember(q); setTerm(q.trim()); input.current?.blur(); }}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11 4a7 7 0 105.3 11.6L20 19.3M11 4a7 7 0 017 7" /></svg>
        <input ref={input} id="global-search" type="search" inputMode="search" enterKeyHint="search" autoComplete="off"
          placeholder={category ? `Искать в ${category.title}` : "Название, игра, ранг…"} value={q}
          onChange={(e) => setQ(e.target.value)} aria-label="Поиск" autoFocus={active} />
      </form>

      <div className="chips scroll band" aria-label="Платформа">
        {cats.map((c) => (
          <button key={c.slug} className={c.slug === cat ? "chip on" : "chip"} onClick={() => { haptic("select"); setCat(c.slug); }}>{c.title}</button>
        ))}
      </div>

      {!term ? (
        <div className="band">
          {recent.length > 0 && (
            <>
              <div className="sec-row">
                <h2>Недавние запросы</h2>
                <button className="link" onClick={() => { setRecent([]); saveRecent([]); }}>Очистить</button>
              </div>
              <div className="recent">
                {recent.map((r) => (
                  <button key={r} className="chip" onClick={() => { haptic("select"); setQ(r); setTerm(r); }}>
                    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 7v5l3 2M12 21a9 9 0 110-18 9 9 0 010 18z" /></svg>{r}
                  </button>
                ))}
              </div>
            </>
          )}
          <div className="sec-row"><h2>Подсказка</h2></div>
          <p className="muted small">Ищите по названию игры, рангу, скину или региону. Цены и наличие проверяются перед покупкой.</p>
        </div>
      ) : (
        <>
          <div className="toolbar band">
            {sorts.slice(0, 3).map((s) => (
              <button key={s.id} className={`tool ${s.id === sort ? "on" : ""}`} onClick={() => { haptic("select"); setSort(s.id); }}>{s.label}</button>
            ))}
            {category && (
              <button className="tool grow-right" onClick={() => { remember(q); nav.push({ name: "catalog", cat, q: term }); }}>Фильтры</button>
            )}
          </div>
          {error ? <Notice title="Поиск недоступен" text={error.message} action="Повторить" onAction={() => setRetry((n) => n + 1)} />
            : !items ? <div className="lc-list band"><LotSkeletons n={4} /></div>
            : items.length === 0 ? <Notice title="Ничего не нашлось" text="Попробуйте другое слово или выберите другую платформу." />
            : (
              <>
                <p className="band small muted">{total.toLocaleString("ru-RU")} {total % 10 === 1 && total % 100 !== 11 ? "лот" : "лотов"}</p>
                <div className="lc-list band">
                  {items.map((it) => <LotCard key={it.id} it={it} onOpen={() => openItem(it.id)} />)}
                </div>
                {total > items.length && category && (
                  <div className="band" style={{ marginTop: 14 }}>
                    <button className="btn ghost wide" onClick={() => nav.push({ name: "catalog", cat, q: term })}>Все результаты в каталоге</button>
                  </div>
                )}
              </>
            )}
        </>
      )}
    </div>
  );
}
