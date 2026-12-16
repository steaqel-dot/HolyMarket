// Editorial identity per category: a deep base tone and a light accent.
// The picture itself is the owner's upload (admin → «Картинки», slot cat.<slug>);
// without it the card is set in type on this tone — no stand-in artwork.
const TONE: Record<string, [string, string]> = {
  steam: ["#10192A", "#66C0F4"],
  telegram: ["#0B3A5C", "#5AC8FA"],
  fortnite: ["#24104F", "#B79CFF"],
  riot: ["#2A0D14", "#FF5A64"],
  mihoyo: ["#16183A", "#E9C77B"],
  supercell: ["#3A2A00", "#FFC93C"],
  epicgames: ["#151517", "#D9D9DE"],
  battlenet: ["#061E33", "#4FB3FF"],
  ea: ["#2A1206", "#FF8A4C"],
  uplay: ["#0D1638", "#7E9BFF"],
  roblox: ["#1B1C1F", "#E6E6E9"],
  minecraft: ["#13250F", "#7BD35A"],
  "world-of-tanks": ["#1E2410", "#C8D86A"],
  "wot-blitz": ["#2B1C06", "#F0B44A"],
  "escape-from-tarkov": ["#1C1A17", "#CFC6B2"],
  socialclub: ["#241C05", "#F7C948"],
  warface: ["#2A1407", "#FF9A55"],
  discord: ["#191B46", "#8C96FF"],
  tiktok: ["#0E0E10", "#2EE6F0"],
  instagram: ["#3A0D27", "#FF7AB8"],
  chatgpt: ["#0A2A20", "#5BE0AE"],
  gifts: ["#2E1405", "#FFB25A"],
  vpn: ["#082B29", "#5EEAD4"],
};

export function toneOf(slug: string | null | undefined): [string, string] {
  if (slug && TONE[slug]) return TONE[slug];
  let h = 0;
  for (const ch of slug ?? "x") h = (h * 31 + ch.charCodeAt(0)) % 360;
  return [`hsl(${h} 45% 14%)`, `hsl(${h} 85% 72%)`];
}

export const TAGLINE: Record<string, string> = {
  telegram: "Premium, старые аккаунты, ники",
  steam: "Библиотеки игр, Prime, инвентарь",
  fortnite: "Скины, V-Bucks, боевой пропуск",
  riot: "Ранги Valorant и League of Legends",
  mihoyo: "Genshin, Star Rail, ZZZ",
  supercell: "Brawl Stars, Clash Royale, CoC",
  epicgames: "Игры из библиотеки Epic",
  battlenet: "Overwatch, Diablo, WoW",
  ea: "EA FC, Apex, Battlefield",
  uplay: "Rainbow Six, Far Cry, AC",
  roblox: "Robux, лимитки, старые аккаунты",
  minecraft: "Лицензия Java и Bedrock",
  "world-of-tanks": "Премиум-техника и золото",
  "wot-blitz": "Мобильные танки, X уровень",
  "escape-from-tarkov": "Издания, уровни, рубли",
  socialclub: "GTA V и RDR 2",
  warface: "Донат-оружие и ранги",
  discord: "Nitro, бусты, старые аккаунты",
  tiktok: "Подписчики, монеты, эфиры",
  instagram: "Подписчики, старые аккаунты",
  chatgpt: "Plus, Pro, автопродление",
  gifts: "Музыка, кино и другие подписки",
  vpn: "Оплаченные VPN-подписки",
};
