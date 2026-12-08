import type {
  GameDataSnapshot,
  ItemAliasSource,
  ItemDefinition,
  ItemDisplayLocale,
} from './types.js';

const EXTRA_DEMO_ALIASES: Readonly<Record<string, string>> = Object.freeze({
  deserteagle: 'weapon_deagle',
});

/**
 * Canonical English display names keyed by Valve item ID.
 *
 * Verified against Valve `items_game.txt` and `csgo_english.txt` from
 * GameTracking-CS2 commit `10495120218488f938b2ad7b574b314f87b6e10c`
 * (Steam Build 26879581, ClientVersion 2000950).
 * - `HE Grenade` and `C4` use official Valve abbreviated tokens.
 * - `Gold Knife` uses the dedicated Arms Race HUD token (`SFUI_WPNHUD_Knife_GG`).
 * - `Night Vision Goggles` and `Twinblade` are descriptive fallback names
 *   because the corresponding item definitions lack English localization tokens.
 *
 * Maintained as an SDK-level catalog rather than part of historical snapshot
 * `contentSha256`; snapshot lookup still governs item existence and identity.
 */
const ITEM_DISPLAY_NAMES: Readonly<Record<string, string>> = Object.freeze({
  // Rifles
  weapon_ak47: 'AK-47',
  weapon_m4a1: 'M4A4',
  weapon_m4a1_silencer: 'M4A1-S',
  weapon_aug: 'AUG',
  weapon_sg556: 'SG 553',
  weapon_famas: 'FAMAS',
  weapon_galilar: 'Galil AR',
  // Snipers
  weapon_awp: 'AWP',
  weapon_ssg08: 'SSG 08',
  weapon_scar20: 'SCAR-20',
  weapon_g3sg1: 'G3SG1',
  // Pistols
  weapon_deagle: 'Desert Eagle',
  weapon_revolver: 'R8 Revolver',
  weapon_glock: 'Glock-18',
  weapon_usp_silencer: 'USP-S',
  weapon_hkp2000: 'P2000',
  weapon_p250: 'P250',
  weapon_fiveseven: 'Five-SeveN',
  weapon_tec9: 'Tec-9',
  weapon_cz75a: 'CZ75-Auto',
  weapon_elite: 'Dual Berettas',
  // SMGs
  weapon_mp9: 'MP9',
  weapon_mp7: 'MP7',
  weapon_mp5sd: 'MP5-SD',
  weapon_ump45: 'UMP-45',
  weapon_p90: 'P90',
  weapon_bizon: 'PP-Bizon',
  weapon_mac10: 'MAC-10',
  // Shotguns & machineguns
  weapon_nova: 'Nova',
  weapon_xm1014: 'XM1014',
  weapon_mag7: 'MAG-7',
  weapon_sawedoff: 'Sawed-Off',
  weapon_m249: 'M249',
  weapon_negev: 'Negev',
  // Grenades
  weapon_hegrenade: 'HE Grenade',
  weapon_flashbang: 'Flashbang',
  weapon_smokegrenade: 'Smoke Grenade',
  weapon_molotov: 'Molotov',
  weapon_incgrenade: 'Incendiary Grenade',
  weapon_decoy: 'Decoy Grenade',
  // Equipment, taser, C4 & stackables
  weapon_taser: 'Zeus x27',
  weapon_c4: 'C4',
  weapon_healthshot: 'Medi-Shot',
  item_kevlar: 'Kevlar Vest',
  item_assaultsuit: 'Kevlar & Helmet',
  item_heavyassaultsuit: 'Heavy Assault Suit',
  item_defuser: 'Defuse Kit',
  item_cutters: 'Rescue Kit',
  item_nvg: 'Night Vision Goggles',
  // Knives
  weapon_knife: 'Knife',
  weapon_knife_t: 'Knife',
  weapon_knifegg: 'Gold Knife',
  weapon_bayonet: 'Bayonet',
  weapon_knife_butterfly: 'Butterfly Knife',
  weapon_knife_canis: 'Survival Knife',
  weapon_knife_cord: 'Paracord Knife',
  weapon_knife_css: 'Classic Knife',
  weapon_knife_falchion: 'Falchion Knife',
  weapon_knife_flip: 'Flip Knife',
  weapon_knife_gut: 'Gut Knife',
  weapon_knife_gypsy_jackknife: 'Navaja Knife',
  weapon_knife_karambit: 'Karambit',
  weapon_knife_kukri: 'Kukri Knife',
  weapon_knife_m9_bayonet: 'M9 Bayonet',
  weapon_knife_outdoor: 'Nomad Knife',
  weapon_knife_push: 'Shadow Daggers',
  weapon_knife_skeleton: 'Skeleton Knife',
  weapon_knife_stiletto: 'Stiletto Knife',
  weapon_knife_survival_bowie: 'Bowie Knife',
  weapon_knife_tactical: 'Huntsman Knife',
  weapon_knife_twinblade: 'Twinblade',
  weapon_knife_ursus: 'Ursus Knife',
  weapon_knife_widowmaker: 'Talon Knife',
});

/**
 * Official Valve Simplified Chinese (`zh-CN`) display names keyed by Valve item ID.
 *
 * Sourced from Valve CS2 `csgo_schinese` localization tokens (`SFUI_WPNHUD_*`,
 * cross-checked against `ByMykel/counter-strike-file-tracker` commit
 * `ff2af5f3773cecd50fb9d222c1a97df96b018720` and `csgo_schinese_pw.json`).
 * - `item_nvg` (`夜视仪`) and `weapon_knife_twinblade` (`双刃刀`) are descriptive
 *   fallback names because the corresponding item definitions lack dedicated
 *   `SFUI_WPNHUD_*` localization tokens.
 *
 * Maintained as an SDK-level catalog rather than part of historical snapshot
 * `contentSha256`; snapshot lookup still governs item existence and identity.
 */
const ITEM_DISPLAY_NAMES_ZH_CN: Readonly<Record<string, string>> = Object.freeze({
  // Rifles
  weapon_ak47: 'AK-47',
  weapon_m4a1: 'M4A4',
  weapon_m4a1_silencer: 'M4A1消音版',
  weapon_aug: 'AUG',
  weapon_sg556: 'SG 553',
  weapon_famas: '法玛斯',
  weapon_galilar: '加利尔AR',
  // Snipers
  weapon_awp: 'AWP',
  weapon_ssg08: 'SSG 08',
  weapon_scar20: 'SCAR-20',
  weapon_g3sg1: 'G3SG1',
  // Pistols
  weapon_deagle: '沙漠之鹰',
  weapon_revolver: 'R8左轮手枪',
  weapon_glock: '格洛克18型',
  weapon_usp_silencer: 'USP消音版',
  weapon_hkp2000: 'P2000',
  weapon_p250: 'P250',
  weapon_fiveseven: 'FN57',
  weapon_tec9: 'Tec-9',
  weapon_cz75a: 'CZ75自动型',
  weapon_elite: '双持贝瑞塔',
  // SMGs
  weapon_mp9: 'MP9',
  weapon_mp7: 'MP7',
  weapon_mp5sd: 'MP5-SD',
  weapon_ump45: 'UMP-45',
  weapon_p90: 'P90',
  weapon_bizon: 'PP-野牛',
  weapon_mac10: 'MAC-10',
  // Shotguns & machineguns
  weapon_nova: '新星',
  weapon_xm1014: 'XM1014',
  weapon_mag7: 'MAG-7',
  weapon_sawedoff: '截短霰弹枪',
  weapon_m249: 'M249',
  weapon_negev: '内格夫',
  // Grenades
  weapon_hegrenade: '高爆手雷',
  weapon_flashbang: '闪光震撼弹',
  weapon_smokegrenade: '烟雾弹',
  weapon_molotov: '燃烧瓶',
  weapon_incgrenade: '燃烧弹',
  weapon_decoy: '诱饵弹',
  // Equipment, taser, C4 & stackables
  weapon_taser: '宙斯x27电击枪',
  weapon_c4: 'C4 炸弹',
  weapon_healthshot: '医疗针',
  item_kevlar: '防弹背心',
  item_assaultsuit: '防弹背心 & 头盔',
  item_heavyassaultsuit: '重型护甲',
  item_defuser: '拆弹器',
  item_cutters: '营救工具包',
  item_nvg: '夜视仪',
  // Knives
  weapon_knife: '匕首',
  weapon_knife_t: '匕首',
  weapon_knifegg: '黄金匕首',
  weapon_bayonet: '刺刀',
  weapon_knife_butterfly: '蝴蝶刀',
  weapon_knife_canis: '求生匕首',
  weapon_knife_cord: '系绳匕首',
  weapon_knife_css: '海豹短刀',
  weapon_knife_falchion: '弯刀',
  weapon_knife_flip: '折叠刀',
  weapon_knife_gut: '穿肠刀',
  weapon_knife_gypsy_jackknife: '折刀',
  weapon_knife_karambit: '爪子刀',
  weapon_knife_kukri: '廓尔喀刀',
  weapon_knife_m9_bayonet: 'M9 刺刀',
  weapon_knife_outdoor: '流浪者匕首',
  weapon_knife_push: '暗影双匕',
  weapon_knife_skeleton: '骷髅匕首',
  weapon_knife_stiletto: '短剑',
  weapon_knife_survival_bowie: '鲍伊猎刀',
  weapon_knife_tactical: '猎杀者匕首',
  weapon_knife_twinblade: '双刃刀',
  weapon_knife_ursus: '熊刀',
  weapon_knife_widowmaker: '锯齿爪刀',
});

const ITEM_DISPLAY_NAMES_BY_LOCALE: Readonly<
  Record<ItemDisplayLocale, Readonly<Record<string, string>>>
> = Object.freeze({
  en: ITEM_DISPLAY_NAMES,
  'zh-CN': ITEM_DISPLAY_NAMES_ZH_CN,
});

export function resolveItemId(
  snapshot: GameDataSnapshot,
  id: string | number,
  source: ItemAliasSource = 'auto',
): string | null {
  const items = snapshot.items.items;

  if (typeof id === 'number') {
    if (source !== 'auto' && source !== 'itemDefinitionId') {
      return null;
    }
    if (!Number.isInteger(id)) return null;
    for (const item of Object.values(items)) {
      if (item.itemDefinitionId === id) return item.id;
    }
    return null;
  }

  const trimmed = id.trim();
  if (!trimmed) return null;

  // In 'auto' mode, pure-digit strings resolve strictly as numeric itemDefinitionId
  if ((source === 'auto' || source === 'itemDefinitionId') && /^[0-9]+$/.test(trimmed)) {
    const num = Number(trimmed);
    for (const item of Object.values(items)) {
      if (item.itemDefinitionId === num) return item.id;
    }
    return null;
  }

  const lower = trimmed.toLowerCase();

  if (source === 'valve' || source === 'auto') {
    if (Object.hasOwn(items, trimmed)) return trimmed;
    if (Object.hasOwn(items, lower)) return lower;
    if (source === 'valve') return null;
  }

  if (source === 'gsi' || source === 'auto') {
    for (const item of Object.values(items)) {
      if (item.aliases.gsi.some((a) => a.toLowerCase() === lower)) {
        return item.id;
      }
    }
    if (source === 'gsi') return null;
  }

  if (source === 'demo' || source === 'auto') {
    for (const item of Object.values(items)) {
      if (item.aliases.demo.some((a) => a.toLowerCase() === lower)) {
        return item.id;
      }
    }
    if (Object.hasOwn(EXTRA_DEMO_ALIASES, lower)) {
      const target = EXTRA_DEMO_ALIASES[lower]!;
      if (Object.hasOwn(items, target)) return target;
    }
    if (source === 'demo') return null;
  }

  if (source === 'short' || source === 'auto') {
    for (const item of Object.values(items)) {
      if (item.aliases.short.some((a) => a.toLowerCase() === lower)) {
        return item.id;
      }
    }
    if (source === 'short') return null;
  }

  return null;
}

export function getItem(
  snapshot: GameDataSnapshot,
  id: string | number,
  source: ItemAliasSource = 'auto',
): ItemDefinition | null {
  const itemId = resolveItemId(snapshot, id, source);
  if (!itemId || !Object.hasOwn(snapshot.items.items, itemId)) return null;
  return snapshot.items.items[itemId]!;
}

/**
 * Resolve a weapon or item identifier to its canonical display name in the
 * requested locale (`'en'` by default, or `'zh-CN'` for Valve Simplified Chinese).
 *
 * Snapshot lookup governs item existence and alias resolution; display name
 * catalogs are maintained at the SDK level (not covered by snapshot `contentSha256`).
 * Returns `null` when the identifier does not resolve to an item in the snapshot
 * or has no maintained display name for the requested locale.
 */
export function getItemDisplayName(
  snapshot: GameDataSnapshot,
  id: string | number,
  source: ItemAliasSource = 'auto',
  locale: ItemDisplayLocale = 'en',
): string | null {
  const itemId = resolveItemId(snapshot, id, source);
  if (!itemId || !Object.hasOwn(snapshot.items.items, itemId)) return null;
  const catalog = Object.hasOwn(ITEM_DISPLAY_NAMES_BY_LOCALE, locale)
    ? ITEM_DISPLAY_NAMES_BY_LOCALE[locale]
    : undefined;
  if (!catalog) return null;
  return Object.hasOwn(catalog, itemId) ? catalog[itemId]! : null;
}
