// «Накрутка»: types shared by the buyer screen, purchases and the admin.
import { api } from "./api";

export type SmmPlatform =
  | "telegram" | "instagram" | "tiktok" | "youtube" | "facebook" | "x" | "threads" | "vk" | "max" | "whatsapp"
  | "twitch" | "kick" | "spotify" | "soundcloud" | "rutube" | "linkedin" | "reddit" | "pinterest" | "web";
export const SMM_PLATFORMS: SmmPlatform[] = [
  "telegram", "instagram", "tiktok", "youtube", "facebook", "x", "threads", "vk", "max", "whatsapp",
  "twitch", "kick", "spotify", "soundcloud", "rutube", "linkedin", "reddit", "pinterest", "web",
];
export const SMM_TITLE: Record<SmmPlatform, string> = {
  telegram: "Telegram", instagram: "Instagram", tiktok: "TikTok", youtube: "YouTube", facebook: "Facebook", x: "X (Twitter)",
  threads: "Threads", vk: "ВКонтакте", max: "MAX", whatsapp: "WhatsApp", twitch: "Twitch", kick: "Kick",
  spotify: "Spotify", soundcloud: "SoundCloud", rutube: "Rutube", linkedin: "LinkedIn", reddit: "Reddit",
  pinterest: "Pinterest", web: "Сайты",
};
/** Own glyphs (no brand logos) and tile colours per platform. */
export const SMM_GLYPH: Record<SmmPlatform, string> = {
  telegram: "✈", instagram: "◎", tiktok: "♪", youtube: "▶", facebook: "f", x: "𝕏", threads: "@", vk: "в", max: "M",
  whatsapp: "✆", twitch: "◩", kick: "K", spotify: "≋", soundcloud: "☁", rutube: "R", linkedin: "in", reddit: "◉",
  pinterest: "P", web: "🌐",
};
export const SMM_COLOR: Record<SmmPlatform, [string, string]> = {
  telegram: ["#3aa9f5", "#1d7fd8"], instagram: ["#8b5cf6", "#d62f8a"], tiktok: ["#22d3ee", "#f43f5e"], youtube: ["#ef4444", "#991b1b"],
  facebook: ["#4f8cff", "#1b4fd1"], x: ["#5b5b66", "#18181c"], threads: ["#6b6b74", "#202024"], vk: ["#4a90f0", "#2560c9"],
  max: ["#8b7bff", "#4b33e0"], whatsapp: ["#3ddc84", "#139c55"], twitch: ["#a970ff", "#6b2fd6"], kick: ["#6cf04a", "#2fae14"],
  spotify: ["#40e07a", "#14a045"], soundcloud: ["#52525b", "#18181b"], rutube: ["#3d5bff", "#101a5c"], linkedin: ["#3b9ae6", "#0a5fae"],
  reddit: ["#3f3f46", "#111113"], pinterest: ["#f0475b", "#b3102a"], web: ["#7dd3fc", "#2563eb"],
};
export const SMM_HINT: Record<SmmPlatform, string> = {
  telegram: "https://t.me/канал или @канал",
  instagram: "https://instagram.com/профиль или ссылка на пост",
  tiktok: "https://tiktok.com/@профиль или ссылка на видео",
  youtube: "https://youtube.com/@канал или ссылка на видео",
  facebook: "https://facebook.com/страница или ссылка на пост",
  x: "https://x.com/профиль или ссылка на пост",
  threads: "https://threads.net/@профиль или ссылка на пост",
  vk: "https://vk.com/сообщество или ссылка на пост",
  max: "https://max.ru/канал",
  whatsapp: "https://whatsapp.com/channel/… — ссылка на канал",
  twitch: "https://twitch.tv/канал",
  kick: "https://kick.com/канал",
  spotify: "https://open.spotify.com/… — трек, альбом или артист",
  soundcloud: "https://soundcloud.com/артист/трек",
  rutube: "https://rutube.ru/channel/… или ссылка на видео",
  linkedin: "https://linkedin.com/in/профиль или ссылка на пост",
  reddit: "https://reddit.com/r/…/comments/… — ссылка на пост",
  pinterest: "https://pinterest.com/профиль или ссылка на пин",
  web: "https://ваш-сайт.ru",
};

export interface SmmMeta { enabled: boolean; platforms: { id: SmmPlatform; title: string; count: number }[] }
export interface SmmService {
  id: number; name: string; description: string | null; category: string; platform: SmmPlatform;
  min: number; max: number; per1000: number; minPrice: number; refill: boolean; cancel: boolean;
}
export interface SmmOrder {
  id: string; service: string; serviceId: number; platform: SmmPlatform; link: string; quantity: number;
  price: number; refunded: number; status: string; statusLabel: string;
  progress: { delivered: number; remains: number | null } | null; startCount: number | null;
  error: string | null; createdAt: string; completedAt: string | null;
}

export const SMM_CLASS: Record<string, string> = {
  reserved: "warn", sending: "warn", placed: "warn", review: "warn",
  completed: "ok", partial: "ok", canceled: "neg", refunded: "neg",
};

let metaP: Promise<SmmMeta> | null = null;
export function smmMeta(): Promise<SmmMeta> {
  metaP ??= api<SmmMeta>("/smm/meta").catch((e) => { metaP = null; throw e; });
  return metaP;
}

/** Same rounding as the server: up to the cent, not below the minimum order price. */
export function smmPrice(s: Pick<SmmService, "per1000" | "minPrice">, qty: number): number {
  return Math.max(Math.ceil(Math.round(s.per1000 * qty / 1000 * 1e6) / 1e4) / 100, s.minPrice);
}

export const fmtQty = (n: number) => n.toLocaleString("ru-RU");

// ---------------------------------------------------------------- picker
// The supplier catalogue is long and in English ("Premium Members Telegram +
// Views | 7 Days Refill | Max 30K"). Buyers pick by goal first, then compare
// short Russian cards built from what the name says.

export type SmmKind =
  | "subs" | "views" | "likes" | "reactions" | "comments" | "shares" | "votes"
  | "bot" | "boost" | "live" | "traffic" | "packages" | "other";

export const SMM_KIND: Record<SmmKind, { title: string; icon: string; hint: string }> = {
  subs: { title: "Подписчики", icon: "👥", hint: "на канал или профиль" },
  views: { title: "Просмотры", icon: "👁", hint: "постов, видео и историй" },
  likes: { title: "Лайки", icon: "❤️", hint: "на посты и видео" },
  reactions: { title: "Реакции", icon: "🔥", hint: "на посты в канале" },
  comments: { title: "Комментарии", icon: "💬", hint: "и лайки на них" },
  shares: { title: "Репосты", icon: "🔁", hint: "репосты и сохранения" },
  votes: { title: "Голоса", icon: "📊", hint: "в опросах" },
  bot: { title: "Запуски бота", icon: "🤖", hint: "/start в вашем боте" },
  boost: { title: "Бусты", icon: "🚀", hint: "уровень канала" },
  live: { title: "Эфиры", icon: "🔴", hint: "зрители трансляции" },
  traffic: { title: "Трафик", icon: "🌐", hint: "переходы на сайт" },
  packages: { title: "Пакеты", icon: "📦", hint: "всё сразу" },
  other: { title: "Другое", icon: "✨", hint: "остальные услуги" },
};
export const SMM_KIND_ORDER: SmmKind[] = ["subs", "views", "reactions", "likes", "comments", "shares", "votes", "bot", "boost", "live", "traffic", "packages", "other"];

export interface SmmCard {
  s: SmmService;
  kind: SmmKind;
  title: string;
  /** Cleaned supplier name, to tell similar offers apart. */
  sub: string;
  tags: string[];
  guarantee: boolean;
  fast: boolean;
  premium: boolean;
  region: string | null;
}

const decode = (t: string) => t.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#0?39;/g, "'");

function kindOf(name: string): SmmKind {
  const n = name.toLowerCase();
  if (/traffic/.test(n)) return "traffic";
  if (/bot start|start bot|\bbot\b/.test(n)) return "bot";
  if (/boost/.test(n)) return "boost";
  if (/engagement for|engagement package|package|\bplan\b|ig-plan/.test(n)) return "packages";
  if (/comment/.test(n)) return "comments";
  if (/vote|poll/.test(n)) return "votes";
  if (/reaction|react\b/.test(n)) return "reactions";
  if (/member|subscriber|follower|\bjoin/.test(n)) return "subs";
  if (/like/.test(n)) return "likes";
  if (/share|repost|save|retweet/.test(n)) return "shares";
  if (/\blive/.test(n)) return "live";
  if (/view|watch|impression|reach|story|plays/.test(n)) return "views";
  return "other";
}

const REGION_WORDS: [RegExp, string][] = [
  [/\brussia|\bru\b|рус/i, "Россия"], [/\bcis\b|снг/i, "СНГ"], [/\busa\b|\bus\b|united states/i, "США"],
  [/\buk\b|britain|england/i, "Великобритания"], [/europe|\beu\b/i, "Европа"], [/brazil/i, "Бразилия"],
  [/india/i, "Индия"], [/arab/i, "Арабские страны"], [/turkey|turkish/i, "Турция"], [/germany|german/i, "Германия"],
  [/china|chinese/i, "Китай"], [/uzbek/i, "Узбекистан"], [/israel/i, "Израиль"], [/iran|persian/i, "Иран"],
  [/kazakh/i, "Казахстан"], [/ukrain/i, "Украина"], [/worldwide|mix country|global/i, "Весь мир"],
];
const REGION_FLAG: Record<string, string> = {
  "Россия": "🇷🇺", "СНГ": "🇷🇺", "США": "🇺🇸", "Великобритания": "🇬🇧", "Европа": "🇪🇺", "Бразилия": "🇧🇷", "Индия": "🇮🇳",
  "Арабские страны": "🇸🇦", "Турция": "🇹🇷", "Германия": "🇩🇪", "Китай": "🇨🇳", "Узбекистан": "🇺🇿", "Израиль": "🇮🇱",
  "Иран": "🇮🇷", "Казахстан": "🇰🇿", "Украина": "🇺🇦", "Весь мир": "🌍",
};
let regionNames: Intl.DisplayNames | null = null;
try { regionNames = new Intl.DisplayNames(["ru"], { type: "region" }); } catch { regionNames = null; }

function regionOf(name: string): string | null {
  const flag = name.match(/[\u{1F1E6}-\u{1F1FF}]{2}/u)?.[0];
  if (flag) {
    const code = [...flag].map((c) => String.fromCharCode(c.codePointAt(0)! - 0x1f1e6 + 65)).join("");
    const label = code === "EU" ? "Европа" : regionNames?.of(code) ?? code;
    return `${flag} ${label}`;
  }
  for (const [re, label] of REGION_WORDS) if (re.test(name)) return `${REGION_FLAG[label] ?? ""} ${label}`.trim();
  return null;
}

const num = (t: string) => {
  const m = t.trim().toLowerCase().match(/^([\d.,]+)\s*(k|m)?$/);
  if (!m) return null;
  const v = Number(m[1].replace(",", ".")) * (m[2] === "k" ? 1e3 : m[2] === "m" ? 1e6 : 1);
  return Number.isFinite(v) ? v : null;
};
const short = (v: number) => v >= 1e6 ? `${+(v / 1e6).toFixed(1)}M` : v >= 1e3 ? `${+(v / 1e3).toFixed(1)}K` : String(v);

function tagsOf(name: string, s: SmmService) {
  const n = name.toLowerCase();
  const tags: string[] = [];
  let guarantee = false;
  const refill = n.match(/(\d+)\s*days?\s*(?:auto\s*)?refill|refill[:\s]*(\d+)\s*days?|\br(\d{2,3})\b|♻\s*ʀ\s*(\d+)|(\d+)\s*days?\s*guarantee/);
  if (/no\s*refill|norefill/.test(n)) { /* none */ }
  else if (/lifetime\s*(?:auto\s*)?refill|refill[:\s\]]*lifetime/.test(n)) { tags.push("Гарантия навсегда"); guarantee = true; }
  else if (refill) { tags.push(`Гарантия ${refill[1] ?? refill[2] ?? refill[3] ?? refill[4] ?? refill[5]} дн`); guarantee = true; }
  else if (s.refill || /refill available|auto\s*refill/.test(n)) { tags.push("Есть докрутка"); guarantee = true; }

  const nd = n.match(/(\d+)(?:\s*-\s*(\d+))?\s*days?\s*non[\s-]*drop|non[\s-]*drop\s*(\d+)\s*days?/);
  if (nd) tags.push(`Без отписок ${nd[2] ?? nd[1] ?? nd[3]} дн`);
  else if (/lifetime\s*non[\s-]*drop|non[\s-]*drop/.test(n)) tags.push("Без отписок");
  else if (/low\s*drop/.test(n)) tags.push("Мало отписок");

  let fast = false;
  const start = n.match(/start[:\s[]*(\d+)\s*-\s*(\d+)\s*(min|h|hour)/);
  if (/instant/.test(n) || (start && start[3] === "min" && Number(start[2]) <= 30)) { tags.push("Старт сразу"); fast = true; }
  else if (start) tags.push(`Старт до ${start[2]} ${start[3] === "min" ? "мин" : "ч"}`);

  const sp = n.match(/([\d.,]+\s*[km]?)\s*(?:-\s*([\d.,]+\s*[km]?))?\s*\/\s*day/);
  const speed = sp ? num(sp[2] ?? sp[1]) : null;
  if (speed) tags.push(`до ${short(speed)} в день`);
  else if (/speed[:\s📍]*(?:ultra|extreme|super)?\s*fast|fast delivery|\bfast\b/.test(n)) { tags.push("Быстро"); fast = true; }
  else if (/slow/.test(n)) tags.push("Плавно");

  const premium = /premium|\bvip\b|\bhq\b|super real|\breal\b/.test(n);
  return { tags, guarantee, fast, premium };
}

function titleOf(kind: SmmKind, name: string): string {
  const n = name.toLowerCase();
  const q: string[] = [];
  let base: string = SMM_KIND[kind].title;
  if (kind === "views") {
    if (/story/.test(n)) base = "Просмотры историй";
    else if (/reel/.test(n)) base = "Просмотры Reels";
    else if (/last\s*(\d+)?\s*post|\d+\s*last\s*post/.test(n)) base = "Просмотры последних постов";
    else if (/watch\s*time|watchtime/.test(n)) base = "Время просмотра";
  }
  if (kind === "likes" && /reel/.test(n)) base = "Лайки на Reels";
  if (kind === "comments") base = /like|upvote/.test(n) ? "Лайки на комментарии" : /\bai\b/.test(n) ? "Комментарии от ИИ" : /random/.test(n) ? "Случайные комментарии" : "Комментарии";
  if (kind === "shares") base = /save/.test(n) ? "Сохранения" : "Репосты";
  if (kind === "subs" && /channel members/.test(n)) base = "Участники канала";
  if (kind === "bot" && /referral/.test(n)) base = "Запуски бота по рефссылке";
  if (kind === "boost") { const d = n.match(/(\d+)\s*days?\s*boost/); if (d) base = `Бусты на ${d[1]} дн`; }
  if (kind === "live") base = /concurrent|viewers/.test(n) ? "Зрители эфира" : "Просмотры эфира";
  if (kind === "packages") base = "Пакет активности";
  if (kind === "reactions") {
    const uniq = [...new Set(emojis(name))].filter((e) => !/^(♻|⚡|✅|⛔|📍|💧|🏷)/u.test(e)).slice(0, 6);
    base = /negative/.test(n) ? "Негативные реакции" : /positive/.test(n) ? "Позитивные реакции" : /random|mix/.test(n) ? "Случайные реакции"
      : /premium/.test(n) ? "Премиум-реакции" : /partypopper/.test(n) ? "Реакции 🎉" : "Реакции";
    if (uniq.length) base += ` ${uniq.join("")}`;
  }
  if (kind === "other") return clean(name).split("|")[0].trim() || "Услуга";
  if (/premium/.test(n) && kind !== "reactions") q.push("премиум");
  else if (/\bvip\b/.test(n)) q.push("VIP");
  if (/online/.test(n)) q.push("онлайн");
  if (/female/.test(n)) q.push("женские");
  else if (/\bmale\b/.test(n)) q.push("мужские");
  if (/android/.test(n)) q.push("Android");
  if (/\bios\b/.test(n)) q.push("iOS");
  if (/\+\s*views?|\+\s*view\b|\|\s*view\b/.test(n) && kind !== "views") q.push("+ просмотры");
  if (/from search/.test(n)) q.push("из поиска");
  return q.length ? `${base} · ${q.join(", ")}` : base;
}

type Segmenter = { segment(t: string): Iterable<{ segment: string }> };
let graphemes: Segmenter | null = null;
try {
  const S = (Intl as unknown as { Segmenter?: new (l: string, o: { granularity: string }) => Segmenter }).Segmenter;
  graphemes = S ? new S("ru", { granularity: "grapheme" }) : null;
} catch { graphemes = null; }
function emojis(t: string): string[] {
  const parts = graphemes ? [...graphemes.segment(t)].map((x) => x.segment) : t.match(/\p{Extended_Pictographic}\uFE0F?/gu) ?? [];
  return parts.filter((g) => /\p{Extended_Pictographic}/u.test(g) && !/[\u{1F1E6}-\u{1F1FF}]/u.test(g));
}

function clean(name: string): string {
  return decode(name)
    .replace(/ᴛɢ\s*/g, "")
    .replace(/♻\s*ʀ\s*\d+/g, "")
    .replace(/\[|\]|⟮|⟯/g, " ")
    .replace(/\b(max|min)\s*:?\s*[\d.,]+\s*[km]?\b/gi, "")
    .replace(/[|]\s*(?=[|]|$)/g, "")
    .replace(/\s{2,}/g, " ")
    .replace(/^[\s|·-]+|[\s|·-]+$/g, "")
    .trim();
}

export function smmCards(list: SmmService[]): SmmCard[] {
  return list.map((s) => {
    const name = decode(s.name);
    const kind = kindOf(name);
    const t = tagsOf(name, s);
    return { s, kind, title: titleOf(kind, name), sub: clean(name), tags: t.tags, guarantee: t.guarantee, fast: t.fast, premium: t.premium, region: regionOf(name) };
  });
}

/** Where the buyer finds the link for this kind of service. */
export function smmLinkHint(kind: SmmKind, p: SmmPlatform): string {
  const POST: Partial<Record<SmmPlatform, string>> = {
    telegram: "https://t.me/канал/123 — ссылка на пост", instagram: "https://instagram.com/p/… — ссылка на пост",
    tiktok: "https://tiktok.com/@профиль/video/… — ссылка на видео", youtube: "https://youtube.com/watch?v=… — ссылка на видео",
    facebook: "https://facebook.com/… — ссылка на пост", x: "https://x.com/…/status/… — ссылка на пост",
    threads: "https://threads.net/@…/post/… — ссылка на пост", vk: "https://vk.com/wall… — ссылка на пост",
    rutube: "https://rutube.ru/video/… — ссылка на видео", linkedin: "https://linkedin.com/posts/… — ссылка на пост",
  };
  const post = POST[p] ?? SMM_HINT[p];
  if (kind === "views" || kind === "likes" || kind === "reactions" || kind === "comments" || kind === "shares" || kind === "votes" || kind === "live") return post;
  if (kind === "bot") return "https://t.me/ваш_бот или ссылка с рефкодом";
  return SMM_HINT[p];
}
