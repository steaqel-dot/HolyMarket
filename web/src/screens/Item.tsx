import { useCallback, useEffect, useState } from "react";
import type { Nav } from "../App";
import { api, ApiError, type ItemDetail, newKey, type Order } from "../api";
import { gradientOf } from "../format";
import { money } from "../money";
import { haptic } from "../tg";
import { Notice, Sheet, toast } from "../ui/kit";
import { lotBg } from "../categoryBg";
import { rememberViewed } from "../recent";
import { FavButton } from "../ui/FavButton";
import { Holi } from "../ui/HoliLazy";

const IMAGE_TYPE_LABELS: Record<string, string> = {
  skins: "Скины", pickaxes: "Кирки", dances: "Эмоции", gliders: "Дельтапланы",
  weapons: "Оружие", agents: "Агенты", buddies: "Брелоки",
};

type Stage = "idle" | "confirm" | "paying";

export function ItemScreen({ id, nav }: { id: number; nav: Nav; active: boolean }) {
  const [item, setItem] = useState<ItemDetail | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [stage, setStage] = useState<Stage>("idle");
  const [price, setPrice] = useState<number | null>(null);
  const [key, setKey] = useState("");
  const [buyError, setBuyError] = useState<string | null>(null);
  const [showDesc, setShowDesc] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      const r = await api<{ item: ItemDetail }>(`/accounts/items/${id}`);
      setItem(r.item); setPrice(r.item.price);
      if (r.item.available) rememberViewed(r.item);
    } catch (e) { setError(e as ApiError); }
  }, [id]);
  useEffect(() => { load(); }, [load]);

  const balance = nav.me?.balance ?? 0;
  const enough = price != null && balance >= price;

  const openConfirm = () => {
    haptic("light");
    setKey(newKey()); // one key per purchase attempt: repeats of it never charge twice
    setBuyError(null);
    setStage("confirm");
  };

  const pay = async () => {
    if (!item || price == null || stage === "paying") return;
    if (!enough) { setBuyError("Недостаточно средств на балансе"); haptic("error"); return; }
    setStage("paying"); setBuyError(null);
    try {
      const r = await api<{ order: Order }>("/accounts/purchase", { method: "POST", body: { itemId: item.id, expectedPrice: price, idempotencyKey: key } });
      await nav.refreshMe();
      setStage("idle");
      if (r.order.status === "completed") toast("Аккаунт куплен");
      else if (r.order.status === "refunded") { toast(r.order.error ?? "Покупка не состоялась, деньги вернулись", "err"); load(); return; }
      nav.push({ name: "order", id: r.order.id });
    } catch (e) {
      const err = e as ApiError;
      haptic("error");
      if (err.code === "price_changed" && typeof err.data.price === "number") {
        setPrice(err.data.price); setKey(newKey()); setStage("confirm");
        setBuyError(`Цена изменилась: теперь ${money(err.data.price)}. Подтвердите покупку ещё раз.`);
      } else if (err.code === "network") {
        // Unknown whether the request reached us: the same key is safe to resend.
        setStage("confirm"); setBuyError("Нет связи. Нажмите «Оплатить» ещё раз — повторного списания не будет.");
      } else {
        setStage("confirm"); setBuyError(err.message);
        if (["unavailable", "item_busy", "not_found"].includes(err.code)) load();
      }
    }
  };

  // The glass buy bar lives in the page, so Telegram's MainButton is not used.
  const fallback = true;

  if (error) return <Notice title={error.status === 404 ? "Лот недоступен" : "Не удалось загрузить лот"} text={error.message} action="Повторить" onAction={load} />;
  if (!item) return <ItemSkeleton />;

  return (
    <article className="item">
      <div className="art-hero band">
        <div className="art-bg" style={{ background: gradientOf(item.category, item.mark) }}>
          {item.images[0] ? <img src={item.images[0]} alt="" /> : <ItemBg category={item.category} id={item.id} mark={item.mark} />}
        </div>
        <div className="item-head">
          <p className="eyebrow"><span>{item.categoryTitle}</span><span>Лот № {item.id}</span></p>
          <h1>{item.title}</h1>
          <div className="item-price-row"><p className="item-price">{price != null ? money(price) : ""}</p><FavButton it={item} className="fav-big" /></div>
          <div className="item-status">
            {item.available ? <span className="pill ok">● В наличии</span> : <span className="pill bad">Недоступен</span>}
            {item.guarantee && <span className="pill">Гарантия {item.guarantee}</span>}
            {item.email && <span className="pill">С почтой</span>}
            <span className="pill hot">Выдача сразу</span>
          </div>
        </div>
      </div>

      {!item.available && <div className="band"><div className="alert">{item.unavailableReason}</div></div>}

      <div className="band">
        <dl className="facts">
          <div><dt>Выдача</dt><dd>Сразу после оплаты</dd></div>
          <div><dt>Гарантия</dt><dd>{item.guarantee ?? "Проверка при покупке"}</dd></div>
          <div><dt>Почта</dt><dd>{item.email ? "В комплекте" : "Без почты"}</dd></div>
        </dl>
      </div>

      <section className="band">
        <div className="seller">
          <span className="seller-ava" aria-hidden="true">H</span>
          <span className="seller-t">
            <b>Продаёт HolyMarket</b>
            <span>Оплата, проверка лота и гарантия — на стороне магазина</span>
          </span>
        </div>
      </section>

      <section className="band">
        <h2>В комплекте</h2>
        <ul className="includes">{item.includes.map((x) => <li key={x}>{x}</li>)}</ul>
      </section>

      {item.characteristics.length > 0 && (
        <section className="band">
          <h2>Характеристики</h2>
          <dl className="specs">
            {item.characteristics.map((c) => <div key={c.label}><dt>{c.label}</dt><dd>{c.value}</dd></div>)}
          </dl>
        </section>
      )}

      {item.imageTypes.length > 0 && <Gallery id={item.id} types={item.imageTypes} />}

      {item.description && (
        <section className="band">
          <h2>Описание</h2>
          <p className={`desc ${showDesc ? "" : "clamp"}`}>{item.description}</p>
          {item.description.length > 280 && <button className="link" onClick={() => setShowDesc(!showDesc)}>{showDesc ? "Свернуть" : "Читать полностью"}</button>}
        </section>
      )}

      <div className="band">
        <div className="holi-tip">
          <Holi size={52} emotion="curious" />
          <p>Перед оплатой я ещё раз проверю цену и наличие лота. Если покупка не пройдёт — деньги сразу вернутся на баланс.</p>
        </div>
      </div>

      {fallback && item.available && (
        <div className="band">
          <div className="buybar">
            <span className="bb-price"><span className="small muted">Цена</span><b>{price != null ? money(price) : ""}</b></span>
            <button className="btn" onClick={openConfirm}>Купить</button>
          </div>
        </div>
      )}

      <Sheet open={stage !== "idle"} onClose={() => stage !== "paying" && setStage("idle")} title="Подтверждение покупки"
        footer={fallback ? <button className="btn wide" disabled={stage === "paying" || !enough} onClick={pay}>{stage === "paying" ? "Покупаем…" : `Оплатить ${price != null ? money(price) : ""}`}</button> : undefined}>
        <div className="confirm">
          <p className="confirm-title">{item.title}</p>
          <dl className="specs">
            <div><dt>Цена</dt><dd>{price != null ? money(price) : ""}</dd></div>
            <div><dt>Ваш баланс</dt><dd>{money(balance)}</dd></div>
            <div><dt>После покупки</dt><dd className={enough ? "" : "neg"}>{price != null ? money(balance - price) : ""}</dd></div>
          </dl>
          {!enough && <div className="alert">Не хватает {price != null ? money(price - balance) : ""}. Пополните баланс и вернитесь к лоту.</div>}
          {buyError && <div className="alert">{buyError}</div>}
          {stage === "paying" && <p className="small muted">Оформляем покупку. Обычно это занимает несколько секунд — не закрывайте приложение.</p>}
        </div>
      </Sheet>
    </article>
  );
}

function Gallery({ id, types }: { id: number; types: string[] }) {
  const [type, setType] = useState<string | null>(null);
  const [src, setSrc] = useState<Record<string, string | null>>({});
  const [loading, setLoading] = useState(false);
  const pick = async (t: string) => {
    setType(t);
    if (t in src) return;
    setLoading(true);
    try {
      const r = await api<{ src: string | null }>(`/accounts/items/${id}/image?type=${t}`);
      setSrc((p) => ({ ...p, [t]: r.src }));
    } catch {
      setSrc((p) => ({ ...p, [t]: null }));
    } finally { setLoading(false); }
  };
  return (
    <section className="band">
      <h2>Инвентарь</h2>
      <div className="chips scroll">
        {types.map((t) => <button key={t} className={t === type ? "chip on" : "chip"} onClick={() => pick(t)}>{IMAGE_TYPE_LABELS[t] ?? t}</button>)}
      </div>
      {type && (loading ? <p className="small muted">Загружаем изображение…</p>
        : src[type] ? <img className="inventory" src={src[type]!} alt={IMAGE_TYPE_LABELS[type]} />
        : <p className="small muted">Изображение для этого раздела недоступно.</p>)}
    </section>
  );
}

function ItemSkeleton() {
  return (
    <div className="band" aria-busy="true">
      <div className="mark sk" style={{ width: 88, height: 88 }} />
      <div className="sk line w70" style={{ marginTop: 20, height: 24 }} />
      <div className="sk line w40" style={{ marginTop: 12, height: 28 }} />
      {Array.from({ length: 6 }, (_, i) => <div key={i} className="sk line" style={{ marginTop: 18 }} />)}
    </div>
  );
}

/** Category picture behind a lot without seller photos; the letter mark only if none loads. */
function ItemBg({ category, id, mark }: { category: string | null; id: number; mark: string }) {
  const [broken, setBroken] = useState(false);
  const bg = lotBg(category, id);
  if (!bg || broken) return <span className="hit-art" aria-hidden="true">{mark}</span>;
  return <img className={`item-bg ${bg.crop ? "crop" : ""}`} src={bg.src} style={bg.pos ? { objectPosition: bg.pos } : undefined} alt="" onError={() => setBroken(true)} />;
}
