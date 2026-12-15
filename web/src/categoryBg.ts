// Owner-supplied category backgrounds (public/category-backgrounds), shared by
// lot covers and the «Аккаунты» category cards. `pos` is the focus point used
// with object-fit: cover.
export const CATEGORY_BG: Record<string, { file: string; pos: string }> = {
  steam: { file: "steam.jpg", pos: "46% 50%" },
  telegram: { file: "telegram.jpg", pos: "64% 50%" },
  fortnite: { file: "fortnite.jpg", pos: "22% 50%" },
  riot: { file: "valorant-lol.jpg", pos: "22% 50%" },
  mihoyo: { file: "genshin-hsr-zzz.jpg", pos: "68% 50%" },
  supercell: { file: "supercell.jpg", pos: "45% 50%" },
};

export function categoryBg(slug: string | null | undefined): { src: string; pos: string } | null {
  const own = slug ? CATEGORY_BG[slug] : undefined;
  return own ? { src: `${import.meta.env.BASE_URL}category-backgrounds/${own.file}`, pos: own.pos } : null;
}

// Owner card images (public/category-cards) for the categories without a background
// above. They carry a caption at the bottom, so lot covers show only their upper part.
const CARD_ONLY: Record<string, string> = {
  epicgames: "epicgames.jpg", battlenet: "battlenet.jpg", ea: "ea.jpg", uplay: "ubisoft.jpg", socialclub: "rockstar.jpg",
  roblox: "roblox.jpg", minecraft: "minecraft.jpg", "world-of-tanks": "world-of-tanks.jpg", "wot-blitz": "wot-blitz.jpg",
  "escape-from-tarkov": "escape-from-tarkov.jpg", warface: "warface.jpg",
};
export function cardOnlyBg(slug: string | null | undefined): string | null {
  const f = slug ? CARD_ONLY[slug] : undefined;
  return f ? `${import.meta.env.BASE_URL}category-cards/${f}` : null;
}
