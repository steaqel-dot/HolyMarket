// Game categories of LZT.Market exposed in the «Аккаунты» section.
// Slugs, ids, search parameters and item fields come from the official
// Market OpenAPI schema (v1.1.85). Nothing here is sample data: this is the
// mapping between LZT fields and what the Mini App shows.

export type FieldKind = "number" | "money" | "date" | "bool" | "text" | "percent" | "rubles";

export interface FieldSpec {
  key: string;
  label: string;
  kind: FieldKind;
}

export type FilterSpec =
  | { id: string; label: string; type: "range"; min: string; max: string; unit?: string; rub?: boolean } // rub: LZT expects RUB, the buyer types USD
  | { id: string; label: string; type: "toggle"; param: string; value: string }
  | { id: string; label: string; type: "games" };

export interface CategorySpec {
  slug: string;          // LZT path, e.g. GET /steam
  id: number;            // LZT category_id
  title: string;
  mark: string;          // short monogram for the UI
  hasGames: boolean;     // GET /{slug}/games is available
  filters: FilterSpec[];
  fields: FieldSpec[];   // characteristics shown on the item card
  summary: string[];     // up to 3 field keys shown in the list row
  imageTypes?: string[]; // GET /{item_id}/image?type=… is supported
  group?: "games" | "social"; // section in «Аккаунты»; games by default
  // For categories whose LZT category_id is not confirmed yet: id is negative
  // (never matches) and items are recognised by their field prefix instead.
  prefix?: string;
}

const lastActivity = (p: string): FieldSpec => ({ key: `${p}_last_activity`, label: "Последняя активность", kind: "date" });

export const CATEGORIES: CategorySpec[] = [
  {
    slug: "steam", id: 1, title: "Steam", mark: "ST", hasGames: true,
    filters: [
      { id: "games", label: "Игры на аккаунте", type: "games" },
      { id: "level", label: "Уровень Steam", type: "range", min: "lmin", max: "lmax" },
      { id: "gcount", label: "Количество игр", type: "range", min: "gmin", max: "gmax" },
      { id: "inv", label: "Инвентарь, $", type: "range", min: "inv_min", max: "inv_max", rub: true },
      { id: "novac", label: "Без VAC-банов", type: "toggle", param: "no_vac", value: "1" },
      { id: "mafile", label: "С .maFile", type: "toggle", param: "mafile", value: "yes" },
    ],
    fields: [
      { key: "steam_level", label: "Уровень Steam", kind: "number" },
      { key: "steam_game_count", label: "Игр на аккаунте", kind: "number" },
      { key: "steam_inv_value", label: "Стоимость инвентаря", kind: "rubles" },
      { key: "steam_balance", label: "Баланс Steam", kind: "text" },
      { key: "steam_country", label: "Страна", kind: "text" },
      { key: "steam_register_date", label: "Дата регистрации", kind: "date" },
      lastActivity("steam"),
      { key: "steam_hours_played_recently", label: "Часов за 2 недели", kind: "number" },
      { key: "steam_friend_count", label: "Друзей", kind: "number" },
      { key: "steam_cs2_profile_rank", label: "Ранг профиля CS2", kind: "number" },
      { key: "steam_cs2_premier_elo", label: "CS2 Premier ELO", kind: "number" },
      { key: "steam_faceit_level", label: "Уровень FACEIT", kind: "number" },
      { key: "steam_dota2_solo_mmr", label: "Dota 2 MMR", kind: "number" },
      { key: "steam_mfa", label: "Steam Guard (.maFile)", kind: "bool" },
      { key: "steam_is_limited", label: "Ограничение 5$", kind: "bool" },
      { key: "steam_community_ban", label: "Бан сообщества", kind: "bool" },
    ],
    summary: ["steam_game_count", "steam_level", "steam_inv_value"],
  },
  {
    // GET /telegram, category_id 24. Filter params and item fields are taken
    // from the official Market OpenAPI schema (v1.1.85).
    slug: "telegram", id: 24, title: "Telegram", mark: "TG", hasGames: false, group: "social",
    filters: [
      { id: "premium", label: "С Telegram Premium", type: "toggle", param: "premium", value: "yes" },
      { id: "nospam", label: "Без спам-блока", type: "toggle", param: "spam", value: "no" },
      { id: "nopass", label: "Без облачного пароля", type: "toggle", param: "password", value: "no" },
      { id: "channels", label: "Каналов", type: "range", min: "min_channels", max: "max_channels" },
      { id: "chats", label: "Групп", type: "range", min: "min_chats", max: "max_chats" },
      { id: "contacts", label: "Контактов", type: "range", min: "min_contacts", max: "max_contacts" },
      { id: "admin", label: "Админ в каналах", type: "range", min: "min_admin", max: "max_admin" },
      { id: "stars", label: "Telegram Stars", type: "range", min: "min_stars", max: "max_stars" },
      { id: "digits", label: "Цифр в ID", type: "range", min: "dig_min", max: "dig_max" },
    ],
    fields: [
      { key: "telegram_country", label: "Страна номера", kind: "text" },
      { key: "telegram_premium", label: "Telegram Premium", kind: "bool" },
      { key: "telegram_premium_expires", label: "Premium до", kind: "date" },
      { key: "telegram_stars_count", label: "Telegram Stars", kind: "number" },
      { key: "telegram_spam_block", label: "Спам-блок", kind: "bool" },
      { key: "telegram_password", label: "Облачный пароль", kind: "bool" },
      { key: "telegram_channels_count", label: "Каналов", kind: "number" },
      { key: "telegram_chats_count", label: "Групп", kind: "number" },
      { key: "telegram_conversations_count", label: "Личных диалогов", kind: "number" },
      { key: "telegram_contacts_count", label: "Контактов", kind: "number" },
      { key: "telegram_admin_count", label: "Админ в каналах", kind: "number" },
      { key: "telegram_admin_subs_count", label: "Подписчиков в своих каналах", kind: "number" },
      { key: "telegram_id_count", label: "Цифр в ID", kind: "number" },
      { key: "telegram_last_seen", label: "Последний онлайн", kind: "date" },
    ],
    summary: ["telegram_country", "telegram_contacts_count", "telegram_channels_count"],
  },
  {
    // GET /discord. Search params from the Market API reference; item fields
    // as LZT returns them for this category.
    slug: "discord", id: -22, prefix: "discord_", title: "Discord", mark: "DC", hasGames: false, group: "social",
    filters: [
      { id: "nitro", label: "С Discord Nitro", type: "toggle", param: "nitro", value: "yes" },
      { id: "billing", label: "С привязанной оплатой", type: "toggle", param: "billing", value: "yes" },
      { id: "tel", label: "С привязанным номером", type: "toggle", param: "tel", value: "yes" },
      { id: "boosts", label: "Бустов доступно", type: "range", min: "boosts_min", max: "boosts_max" },
      { id: "servers", label: "Серверов", type: "range", min: "min_servers", max: "max_servers" },
    ],
    fields: [
      { key: "discord_nitro_type", label: "Discord Nitro", kind: "text" },
      { key: "discord_available_boosts", label: "Бустов доступно", kind: "number" },
      { key: "discord_server_count", label: "Серверов", kind: "number" },
      { key: "discord_friend_count", label: "Друзей", kind: "number" },
      { key: "discord_billing", label: "Привязанная оплата", kind: "bool" },
      { key: "discord_verified", label: "Почта подтверждена", kind: "bool" },
      { key: "discord_register_date", label: "Дата регистрации", kind: "date" },
    ],
    summary: ["discord_nitro_type", "discord_server_count", "discord_friend_count"],
  },
  {
    // GET /tiktok.
    slug: "tiktok", id: -20, prefix: "tiktok_", title: "TikTok", mark: "TT", hasGames: false, group: "social",
    filters: [
      { id: "followers", label: "Подписчиков", type: "range", min: "followers_min", max: "followers_max" },
      { id: "likes", label: "Лайков", type: "range", min: "like_min", max: "like_max" },
      { id: "posts", label: "Видео", type: "range", min: "post_min", max: "post_max" },
      { id: "coins", label: "Монет", type: "range", min: "coins_min", max: "coins_max" },
      { id: "verified", label: "Подтверждённый", type: "toggle", param: "verified", value: "yes" },
      { id: "tel", label: "С привязанным номером", type: "toggle", param: "tel", value: "yes" },
    ],
    fields: [
      { key: "tiktok_followers", label: "Подписчиков", kind: "number" },
      { key: "tiktok_likes", label: "Лайков", kind: "number" },
      { key: "tiktok_videos", label: "Видео", kind: "number" },
      { key: "tiktok_coins", label: "Монет", kind: "number" },
      { key: "tiktok_verified", label: "Подтверждённый", kind: "bool" },
      { key: "tiktok_has_live_permission", label: "Доступ к эфирам", kind: "bool" },
      { key: "tiktok_has_mobile", label: "Привязан номер", kind: "bool" },
      { key: "tiktok_has_email", label: "Привязана почта", kind: "bool" },
      { key: "tiktok_create_time", label: "Дата регистрации", kind: "date" },
    ],
    summary: ["tiktok_followers", "tiktok_likes", "tiktok_videos"],
  },
  {
    // GET /instagram.
    slug: "instagram", id: -10, prefix: "instagram_", title: "Instagram", mark: "IG", hasGames: false, group: "social",
    filters: [
      { id: "followers", label: "Подписчиков", type: "range", min: "followers_min", max: "followers_max" },
      { id: "posts", label: "Публикаций", type: "range", min: "post_min", max: "post_max" },
      { id: "tel", label: "С привязанным номером", type: "toggle", param: "tel", value: "yes" },
    ],
    fields: [
      { key: "instagram_follower_count", label: "Подписчиков", kind: "number" },
      { key: "instagram_follow_count", label: "Подписок", kind: "number" },
      { key: "instagram_post_count", label: "Публикаций", kind: "number" },
      { key: "instagram_mobile", label: "Привязан номер", kind: "bool" },
      { key: "instagram_register_date", label: "Дата регистрации", kind: "date" },
    ],
    summary: ["instagram_follower_count", "instagram_post_count", "instagram_follow_count"],
  },
  {
    // GET /chatgpt.
    slug: "chatgpt", id: -27, prefix: "chatgpt_", title: "ChatGPT", mark: "AI", hasGames: false, group: "social",
    filters: [
      { id: "autorenewal", label: "С автопродлением", type: "toggle", param: "autorenewal", value: "yes" },
      { id: "tel", label: "С привязанным номером", type: "toggle", param: "tel", value: "yes" },
    ],
    fields: [],
    summary: [],
  },
  {
    // GET /gifts: paid subscriptions sold as accounts.
    slug: "gifts", id: -30, prefix: "gifts_", title: "Подписки", mark: "SB", hasGames: false, group: "social",
    filters: [],
    fields: [],
    summary: [],
  },
  {
    // GET /vpn.
    slug: "vpn", id: -19, prefix: "vpn_", title: "VPN", mark: "VP", hasGames: false, group: "social",
    filters: [
      { id: "autorenewal", label: "С автопродлением", type: "toggle", param: "autorenewal", value: "yes" },
    ],
    fields: [],
    summary: [],
  },
  {
    slug: "fortnite", id: 9, title: "Fortnite", mark: "FN", hasGames: false,
    filters: [
      { id: "skins", label: "Скинов", type: "range", min: "smin", max: "smax" },
      { id: "vb", label: "V-Bucks", type: "range", min: "vbmin", max: "vbmax" },
      { id: "lvl", label: "Уровень", type: "range", min: "lmin", max: "lmax" },
    ],
    fields: [
      { key: "fortnite_skin_count", label: "Скинов", kind: "number" },
      { key: "fortnite_pickaxe_count", label: "Кирок", kind: "number" },
      { key: "fortnite_dance_count", label: "Эмоций", kind: "number" },
      { key: "fortnite_glider_count", label: "Дельтапланов", kind: "number" },
      { key: "fortnite_balance", label: "V-Bucks", kind: "number" },
      { key: "fortnite_level", label: "Уровень", kind: "number" },
      { key: "fortnite_lifetime_wins", label: "Побед", kind: "number" },
      { key: "fortnite_platform", label: "Платформа", kind: "text" },
      { key: "fortnite_register_date", label: "Дата регистрации", kind: "date" },
      lastActivity("fortnite"),
      { key: "fortnite_change_email", label: "Можно сменить почту", kind: "bool" },
    ],
    summary: ["fortnite_skin_count", "fortnite_balance", "fortnite_level"],
    imageTypes: ["skins", "pickaxes", "dances", "gliders"],
  },
  {
    slug: "riot", id: 13, title: "Valorant · LoL", mark: "RT", hasGames: false,
    filters: [
      { id: "vlvl", label: "Уровень Valorant", type: "range", min: "valorant_level_min", max: "valorant_level_max" },
      { id: "vinv", label: "Инвентарь Valorant, VP", type: "range", min: "inv_min", max: "inv_max" },
      { id: "llvl", label: "Уровень LoL", type: "range", min: "lol_level_min", max: "lol_level_max" },
      { id: "champ", label: "Чемпионов LoL", type: "range", min: "champion_min", max: "champion_max" },
    ],
    fields: [
      { key: "riot_valorant_level", label: "Уровень Valorant", kind: "number" },
      { key: "valorantRankTitle", label: "Ранг Valorant", kind: "text" },
      { key: "riot_valorant_skin_count", label: "Скинов Valorant", kind: "number" },
      { key: "riot_valorant_agent_count", label: "Агентов", kind: "number" },
      { key: "riot_valorant_inventory_value", label: "Инвентарь Valorant, VP", kind: "number" },
      { key: "riot_valorant_wallet_vp", label: "Valorant Points", kind: "number" },
      { key: "valorantRegionPhrase", label: "Регион Valorant", kind: "text" },
      { key: "riot_lol_level", label: "Уровень LoL", kind: "number" },
      { key: "riot_lol_champion_count", label: "Чемпионов LoL", kind: "number" },
      { key: "riot_lol_skin_count", label: "Скинов LoL", kind: "number" },
      { key: "lolRegionPhrase", label: "Регион LoL", kind: "text" },
      { key: "riot_country", label: "Страна", kind: "text" },
      lastActivity("riot"),
      { key: "riot_email_verified", label: "Почта подтверждена", kind: "bool" },
    ],
    summary: ["riot_valorant_level", "riot_valorant_skin_count", "riot_lol_level"],
    imageTypes: ["weapons", "agents", "buddies"],
  },
  {
    slug: "mihoyo", id: 17, title: "Genshin · HSR · ZZZ", mark: "HY", hasGames: false,
    filters: [
      { id: "glvl", label: "Ранг приключений Genshin", type: "range", min: "genshin_level_min", max: "genshin_level_max" },
      { id: "gleg", label: "Легендарных персонажей Genshin", type: "range", min: "genshin_legendary_min", max: "genshin_legendary_max" },
      { id: "hlvl", label: "Уровень освоения HSR", type: "range", min: "honkai_level_min", max: "honkai_level_max" },
    ],
    fields: [
      { key: "mihoyoRegionPhrase", label: "Регион", kind: "text" },
      { key: "mihoyo_genshin_level", label: "Genshin: ранг приключений", kind: "number" },
      { key: "mihoyo_genshin_character_count", label: "Genshin: персонажей", kind: "number" },
      { key: "mihoyo_genshin_legendary_characters_count", label: "Genshin: легендарных", kind: "number" },
      { key: "mihoyo_genshin_currency", label: "Genshin: примогемы", kind: "number" },
      { key: "mihoyo_honkai_level", label: "HSR: уровень освоения", kind: "number" },
      { key: "mihoyo_honkai_character_count", label: "HSR: персонажей", kind: "number" },
      { key: "mihoyo_honkai_legendary_characters_count", label: "HSR: легендарных", kind: "number" },
      { key: "mihoyo_zenless_level", label: "ZZZ: уровень", kind: "number" },
      { key: "mihoyo_zenless_character_count", label: "ZZZ: агентов", kind: "number" },
      lastActivity("mihoyo"),
    ],
    summary: ["mihoyo_genshin_level", "mihoyo_genshin_legendary_characters_count", "mihoyo_honkai_level"],
  },
  {
    slug: "supercell", id: 15, title: "Supercell", mark: "SC", hasGames: false,
    filters: [
      { id: "bcup", label: "Кубки Brawl Stars", type: "range", min: "brawl_cup_min", max: "brawl_cup_max" },
      { id: "rcup", label: "Кубки Clash Royale", type: "range", min: "royale_cup_min", max: "royale_cup_max" },
      { id: "clvl", label: "Уровень Clash of Clans", type: "range", min: "clash_level_min", max: "clash_level_max" },
    ],
    fields: [
      { key: "supercell_laser_trophies", label: "Brawl Stars: кубки", kind: "number" },
      { key: "supercell_brawler_count", label: "Brawl Stars: бойцов", kind: "number" },
      { key: "supercell_legendary_brawler_count", label: "Brawl Stars: легендарных", kind: "number" },
      { key: "supercell_scroll_trophies", label: "Clash Royale: кубки", kind: "number" },
      { key: "supercell_king_level", label: "Clash Royale: уровень короля", kind: "number" },
      { key: "supercell_town_hall_level", label: "Clash of Clans: ратуша", kind: "number" },
      { key: "supercell_magic_trophies", label: "Clash of Clans: кубки", kind: "number" },
      lastActivity("supercell"),
      { key: "supercell_phone", label: "Привязан телефон", kind: "bool" },
    ],
    summary: ["supercell_laser_trophies", "supercell_brawler_count", "supercell_scroll_trophies"],
  },
  {
    slug: "epicgames", id: 12, title: "Epic Games", mark: "EG", hasGames: true,
    filters: [
      { id: "games", label: "Игры на аккаунте", type: "games" },
      { id: "gcount", label: "Количество игр", type: "range", min: "gmin", max: "gmax" },
    ],
    fields: [
      { key: "eg_game_count", label: "Игр на аккаунте", kind: "number" },
      { key: "eg_balance", label: "Баланс", kind: "text" },
      { key: "eg_rewards_balance", label: "Epic Rewards", kind: "text" },
      { key: "eg_country", label: "Страна", kind: "text" },
      lastActivity("eg"),
      { key: "eg_change_email", label: "Можно сменить почту", kind: "bool" },
    ],
    summary: ["eg_game_count", "eg_country"],
  },
  {
    slug: "battlenet", id: 11, title: "Battle.net", mark: "BN", hasGames: true,
    filters: [
      { id: "games", label: "Игры на аккаунте", type: "games" },
      { id: "nobans", label: "Без банов", type: "toggle", param: "no_bans", value: "1" },
    ],
    fields: [
      { key: "battlenet_balance", label: "Баланс", kind: "text" },
      { key: "battlenet_country", label: "Страна", kind: "text" },
      lastActivity("battlenet"),
      { key: "battlenet_can_change_tag", label: "Можно сменить BattleTag", kind: "bool" },
      { key: "battlenet_mobile", label: "Привязан телефон", kind: "bool" },
    ],
    summary: ["battlenet_country"],
  },
  {
    slug: "ea", id: 3, title: "EA App", mark: "EA", hasGames: true,
    filters: [{ id: "games", label: "Игры на аккаунте", type: "games" }],
    fields: [
      { key: "ea_game_count", label: "Игр на аккаунте", kind: "number" },
      { key: "ea_al_level", label: "Apex: уровень", kind: "number" },
      { key: "ea_subscription", label: "Подписка", kind: "text" },
      { key: "ea_country", label: "Страна", kind: "text" },
      lastActivity("ea"),
      { key: "ea_has_ban", label: "Есть бан", kind: "bool" },
    ],
    summary: ["ea_game_count", "ea_al_level"],
  },
  {
    slug: "uplay", id: 5, title: "Ubisoft Connect", mark: "UB", hasGames: true,
    filters: [{ id: "games", label: "Игры на аккаунте", type: "games" }],
    fields: [
      { key: "uplay_game_count", label: "Игр на аккаунте", kind: "number" },
      { key: "uplay_r6_level", label: "R6: уровень", kind: "number" },
      { key: "uplay_r6_operators_count", label: "R6: оперативников", kind: "number" },
      { key: "uplay_r6_skins_count", label: "R6: скинов", kind: "number" },
      { key: "uplay_country", label: "Страна", kind: "text" },
      lastActivity("uplay"),
    ],
    summary: ["uplay_game_count", "uplay_r6_level"],
  },
  {
    slug: "roblox", id: 31, title: "Roblox", mark: "RB", hasGames: false,
    filters: [
      { id: "robux", label: "Robux", type: "range", min: "robux_min", max: "robux_max" },
      { id: "friends", label: "Друзей", type: "range", min: "friends_min", max: "friends_max" },
    ],
    fields: [
      { key: "roblox_robux", label: "Robux", kind: "number" },
      { key: "roblox_inventory_price", label: "Стоимость инвентаря, R$", kind: "number" },
      { key: "roblox_friends", label: "Друзей", kind: "number" },
      { key: "roblox_followers", label: "Подписчиков", kind: "number" },
      { key: "roblox_country", label: "Страна", kind: "text" },
      { key: "roblox_register_date", label: "Дата регистрации", kind: "date" },
      { key: "roblox_verified", label: "Верифицирован", kind: "bool" },
      { key: "roblox_email_verified", label: "Почта подтверждена", kind: "bool" },
    ],
    summary: ["roblox_robux", "roblox_friends"],
  },
  {
    slug: "minecraft", id: 28, title: "Minecraft", mark: "MC", hasGames: false,
    filters: [
      { id: "java", label: "Java Edition", type: "toggle", param: "java", value: "1" },
      { id: "bedrock", label: "Bedrock Edition", type: "toggle", param: "bedrock", value: "1" },
      { id: "capes", label: "Плащей", type: "range", min: "capes_min", max: "capes_max" },
    ],
    fields: [
      { key: "minecraft_nickname", label: "Никнейм", kind: "text" },
      { key: "minecraft_java", label: "Java Edition", kind: "bool" },
      { key: "minecraft_bedrock", label: "Bedrock Edition", kind: "bool" },
      { key: "minecraft_dungeons", label: "Minecraft Dungeons", kind: "bool" },
      { key: "minecraft_capes_count", label: "Плащей", kind: "number" },
      { key: "minecraft_hypixel_rank", label: "Ранг Hypixel", kind: "text" },
      { key: "minecraft_hypixel_level", label: "Уровень Hypixel", kind: "number" },
      { key: "minecraft_can_change_nickname", label: "Можно сменить ник", kind: "bool" },
      { key: "minecraft_country", label: "Страна", kind: "text" },
    ],
    summary: ["minecraft_nickname", "minecraft_capes_count"],
  },
  {
    slug: "world-of-tanks", id: 14, title: "World of Tanks", mark: "WT", hasGames: false,
    filters: [],
    fields: [
      { key: "wotRegionPhrase", label: "Регион", kind: "text" },
      { key: "wot_battle_count", label: "Боёв", kind: "number" },
      { key: "wot_win_count_percents", label: "Процент побед", kind: "percent" },
      { key: "wotTankCount", label: "Танков", kind: "number" },
      { key: "wotPremiumTankCount", label: "Премиум-танков", kind: "number" },
      { key: "wot_top_tanks", label: "Танков 10 уровня", kind: "number" },
      { key: "wot_gold", label: "Золото", kind: "number" },
      { key: "wot_credits", label: "Кредиты", kind: "number" },
      { key: "wot_premium", label: "Премиум-аккаунт", kind: "bool" },
      lastActivity("wot"),
    ],
    summary: ["wot_battle_count", "wotTankCount", "wot_win_count_percents"],
  },
  {
    slug: "wot-blitz", id: 16, title: "WoT Blitz", mark: "WB", hasGames: false,
    filters: [],
    fields: [
      { key: "wotRegionPhrase", label: "Регион", kind: "text" },
      { key: "wot_battle_count", label: "Боёв", kind: "number" },
      { key: "wot_win_count_percents", label: "Процент побед", kind: "percent" },
      { key: "wotTankCount", label: "Танков", kind: "number" },
      { key: "wot_gold", label: "Золото", kind: "number" },
      { key: "wot_credits", label: "Кредиты", kind: "number" },
      lastActivity("wot"),
    ],
    summary: ["wot_battle_count", "wotTankCount"],
  },
  {
    slug: "escape-from-tarkov", id: 18, title: "Escape from Tarkov", mark: "EF", hasGames: false,
    filters: [],
    fields: [
      { key: "tarkovGameVersionPhrase", label: "Издание", kind: "text" },
      { key: "tarkov_level", label: "Уровень", kind: "number" },
      { key: "tarkov_side", label: "Фракция", kind: "text" },
      { key: "tarkov_rubles", label: "Рубли в игре", kind: "number" },
      { key: "tarkov_kd", label: "K/D", kind: "text" },
      { key: "tarkovRegionPhrase", label: "Регион", kind: "text" },
      lastActivity("tarkov"),
    ],
    summary: ["tarkovGameVersionPhrase", "tarkov_level"],
  },
  {
    slug: "socialclub", id: 7, title: "Rockstar Social Club", mark: "RS", hasGames: false,
    filters: [],
    fields: [
      { key: "socialclub_has_gtav", label: "GTA V", kind: "bool" },
      { key: "socialclub_has_rdr2", label: "Red Dead Redemption 2", kind: "bool" },
      { key: "socialclub_level", label: "Уровень GTA Online", kind: "number" },
      { key: "socialclub_cash", label: "Наличные GTA Online", kind: "number" },
      { key: "socialclub_bank_cash", label: "Банк GTA Online", kind: "number" },
      lastActivity("socialclub"),
    ],
    summary: ["socialclub_level", "socialclub_cash"],
  },
  {
    slug: "warface", id: 4, title: "Warface", mark: "WF", hasGames: false,
    filters: [],
    fields: [
      { key: "wf_rank", label: "Ранг", kind: "number" },
      { key: "wf_bonus_rank", label: "Бонусный ранг", kind: "number" },
      { key: "wf_mobile", label: "Привязан телефон", kind: "bool" },
      { key: "wf_last_game_date", label: "Последняя игра", kind: "date" },
    ],
    summary: ["wf_rank"],
  },
];

export const CATEGORY_BY_SLUG = new Map(CATEGORIES.map((c) => [c.slug, c]));
export const CATEGORY_BY_ID = new Map(CATEGORIES.map((c) => [c.id, c]));

// Sort options supported by LZT `order_by`. LZT has no popularity sort; see README.
export const SORTS: Record<string, string> = {
  newest: "pdate_to_down",
  oldest: "pdate_to_up",
  cheap: "price_to_up",
  expensive: "price_to_down",
};

// Public description of a category for the client (no internal details).
export function publicCategory(c: CategorySpec) {
  return {
    slug: c.slug,
    title: c.title,
    mark: c.mark,
    hasGames: c.hasGames,
    filters: c.filters,
    group: c.group ?? "games",
  };
}
