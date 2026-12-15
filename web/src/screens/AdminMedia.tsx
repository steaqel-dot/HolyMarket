import { useEffect, useRef, useState } from "react";
import type { Nav } from "../App";
import { api, ApiError } from "../api";
import { setMediaSlot } from "../media";
import { haptic } from "../tg";
import { toast } from "../ui/kit";

interface Item { slot: string; url: string; bytes: number; width: number | null; height: number | null; updated_at: string }
interface Slot { slot: string; title: string; hint: string }

const MAX_SIDE = 1400;

/** Resizes in the browser: WebP where the browser can encode it, JPEG otherwise. */
async function prepare(file: File): Promise<{ data: string; width: number; height: number; bytes: number }> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => bad(new Error("Не удалось открыть картинку")); i.src = url; });
    const k = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.max(1, Math.round(img.naturalWidth * k)), h = Math.max(1, Math.round(img.naturalHeight * k));
    const c = document.createElement("canvas"); c.width = w; c.height = h;
    c.getContext("2d")!.drawImage(img, 0, 0, w, h);
    const blob = (type: string, q: number) => new Promise<Blob | null>((ok) => c.toBlob(ok, type, q));
    let b = await blob("image/webp", 0.82);
    if (!b || b.type !== "image/webp") b = await blob("image/jpeg", 0.85);
    if (!b) throw new Error("Не удалось сжать картинку");
    const buf = new Uint8Array(await b.arrayBuffer());
    let bin = "";
    for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
    return { data: btoa(bin), width: w, height: h, bytes: buf.length };
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function MediaAdmin({ nav }: { nav: Nav }) {
  const [items, setItems] = useState<Record<string, Item> | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [tab, setTab] = useState<"main" | "cat" | "cover">("main");
  const input = useRef<HTMLInputElement>(null);
  const target = useRef<string>("");

  const load = () => api<{ items: Item[] }>("/admin/media")
    .then((r) => setItems(Object.fromEntries(r.items.map((i) => [i.slot, i]))))
    .catch((e) => setErr((e as Error).message));
  useEffect(() => { load(); }, []);

  const cats = nav.meta?.categories ?? [];
  const groups: { id: typeof tab; title: string; note: string; slots: Slot[] }[] = [
    {
      id: "main", title: "Разделы", note: "Большие карточки на вкладке «Общее» и в «Аккаунтах». Лучше горизонтальные, примерно 16:9.",
      slots: [
        { slot: "hub.accounts", title: "Общее → Аккаунты", hint: "16:9" },
        { slot: "hub.gifts", title: "Общее → Аренда подарков", hint: "16:9" },
        { slot: "hub.smm", title: "Общее → Накрутка", hint: "16:9" },
        { slot: "acc.games", title: "Аккаунты → Игровые аккаунты", hint: "16:9" },
        { slot: "acc.social", title: "Аккаунты → Соцсети", hint: "16:9" },
      ],
    },
    {
      id: "cat", title: "Карточки категорий", note: "Карточки игр и соцсетей в «Аккаунтах». Почти квадрат, главное — в центре; Steam и Telegram — широкие.",
      slots: cats.map((c) => ({ slot: `cat.${c.slug}`, title: c.title, hint: c.slug === "steam" || c.slug === "telegram" ? "16:9" : "1:1" })),
    },
    {
      id: "cover", title: "Обложки лотов", note: "Фон лота без фото продавца, карточка хита на главной и значки категории. Примерно 4:3.",
      slots: cats.map((c) => ({ slot: `cover.${c.slug}`, title: c.title, hint: "4:3" })),
    },
  ];
  const g = groups.find((x) => x.id === tab)!;
  const filled = (gr: typeof groups[number]) => gr.slots.filter((s) => items?.[s.slot]).length;

  const pick = (slot: string) => { target.current = slot; haptic("light"); input.current?.click(); };
  const onFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    const slot = target.current;
    if (!file || !slot) return;
    setBusy(slot);
    try {
      const p = await prepare(file);
      if (p.bytes > 1_500_000) throw new Error("Картинка слишком большая даже после сжатия");
      const r = await api<{ slot: string; url: string }>(`/admin/media/${slot}`, { method: "PUT", body: { data: p.data, width: p.width, height: p.height } });
      setMediaSlot(r.slot, r.url);
      setItems((m) => ({ ...(m ?? {}), [slot]: { slot, url: r.url, bytes: p.bytes, width: p.width, height: p.height, updated_at: new Date().toISOString() } }));
      haptic("success"); toast("Картинка сохранена");
    } catch (x) {
      haptic("error"); toast(x instanceof ApiError || x instanceof Error ? x.message : "Не удалось загрузить", "err");
    } finally { setBusy(null); }
  };
  const remove = async (slot: string) => {
    setBusy(slot);
    try {
      await api(`/admin/media/${slot}`, { method: "DELETE" });
      setMediaSlot(slot, null);
      setItems((m) => { const n = { ...(m ?? {}) }; delete n[slot]; return n; });
      toast("Картинка убрана");
    } catch (x) { toast((x as Error).message, "err"); } finally { setBusy(null); }
  };

  return (
    <div className="band media-admin">
      <input ref={input} type="file" accept="image/*" hidden onChange={onFile} />
      <div className="chips scroll media-tabs">
        {groups.map((gr) => (
          <button key={gr.id} className={gr.id === tab ? "chip on" : "chip"} onClick={() => setTab(gr.id)}>
            {gr.title} <span className="muted">{items ? `${filled(gr)}/${gr.slots.length}` : ""}</span>
          </button>
        ))}
      </div>
      <p className="muted small">{g.note} Картинка сжимается автоматически, у покупателей меняется сразу.</p>
      {err && <p className="neg small">{err}</p>}
      <div className="media-grid">
        {g.slots.map((s) => {
          const it = items?.[s.slot];
          const b = busy === s.slot;
          return (
            <div key={s.slot} className={`media-slot ${it ? "has" : ""}`}>
              <button className="media-prev" onClick={() => pick(s.slot)} disabled={b} aria-label={`Загрузить: ${s.title}`}>
                {it ? <img src={it.url} alt="" loading="lazy" /> : <span className="media-empty">＋<i>{s.hint}</i></span>}
                {b && <span className="media-busy">Загрузка…</span>}
              </button>
              <div className="media-info">
                <b>{s.title}</b>
                <span className="muted small">{it ? `${it.width ?? "?"}×${it.height ?? "?"} · ${Math.round(it.bytes / 1024)} КБ` : "Нет картинки"}</span>
              </div>
              <div className="media-act">
                <button className="btn small" disabled={b} onClick={() => pick(s.slot)}>{it ? "Заменить" : "Загрузить"}</button>
                {it && <button className="btn small ghost" disabled={b} onClick={() => remove(s.slot)}>Убрать</button>}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
