#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { REPO_ROOT, formatWithRootPrettier, sha256Hex } from './lib/canonical.mjs';

const DEFAULT_REVISION = '2026-11-23-build-26879581';

// Maps excluded from first official snapshot (kept in docs/evidence/ pending calibration/asset verification):
// - workshop_preview (internal editor template)
// - de_debris, de_eldorado (2048x2048 community maps pending calibration verification)
// - rush_001 (incomplete room-level Volumes)
// - de_ancient_v1, de_ancient_v2, de_dust, de_inferno_s2, de_overpass_2v2 (no matching radar PNGs)
const EXCLUDED_FROM_OFFICIAL_SNAPSHOT = new Set([
  'workshop_preview',
  'de_debris',
  'de_eldorado',
  'rush_001',
  'de_ancient_v1',
  'de_ancient_v2',
  'de_dust',
  'de_inferno_s2',
  'de_overpass_2v2',
]);

const MAP_SOURCE_REFS = {
  ar_pool_day: 'valve-map-vpk-ar-pool-day',
  de_poseidon: 'community-addon-vpk-de-poseidon',
};

const MAP_CURATION = {
  ar_baggage: { name: 'Baggage', mode: 'arms-race', aliases: ['baggage', 'ar_baggage'] },
  ar_pool_day: {
    name: 'Pool Day',
    mode: 'arms-race',
    aliases: ['pool_day', 'poolday', 'ar_pool_day'],
  },
  ar_shoots: { name: 'Shoots', mode: 'arms-race', aliases: ['shoots', 'ar_shoots'] },
  ar_shoots_night: {
    name: 'Shoots (Night)',
    mode: 'arms-race',
    aliases: ['shoots_night', 'ar_shoots_night'],
  },
  cs_italy: { name: 'Italy', mode: 'hostage', aliases: ['italy', 'cs_italy'] },
  cs_office: { name: 'Office', mode: 'hostage', aliases: ['office', 'cs_office'] },
  de_ancient: { name: 'Ancient', mode: 'defusal', aliases: ['ancient', 'de_ancient'] },
  de_ancient_night: {
    name: 'Ancient (Night)',
    mode: 'defusal',
    aliases: ['ancient_night', 'de_ancient_night'],
  },
  de_anubis: { name: 'Anubis', mode: 'defusal', aliases: ['anubis', 'de_anubis'] },
  de_cache: { name: 'Cache', mode: 'defusal', aliases: ['cache', 'de_cache'] },
  de_cbble: {
    name: 'Cobblestone',
    mode: 'defusal',
    aliases: ['cbble', 'cobble', 'cobblestone', 'de_cbble'],
  },
  de_dust2: { name: 'Dust II', mode: 'defusal', aliases: ['dust2', 'dust 2', 'd2', 'de_dust2'] },
  de_inferno: { name: 'Inferno', mode: 'defusal', aliases: ['inferno', 'de_inferno'] },
  de_mirage: { name: 'Mirage', mode: 'defusal', aliases: ['mirage', 'de_mirage'] },
  de_nuke: { name: 'Nuke', mode: 'defusal', aliases: ['nuke', 'de_nuke'] },
  de_overpass: { name: 'Overpass', mode: 'defusal', aliases: ['overpass', 'de_overpass'] },
  de_poseidon: { name: 'Poseidon', mode: 'defusal', aliases: ['poseidon', 'de_poseidon'] },
  de_train: { name: 'Train', mode: 'defusal', aliases: ['train', 'de_train'] },
  de_vertigo: { name: 'Vertigo', mode: 'defusal', aliases: ['vertigo', 'de_vertigo'] },
};

const WEAPON_TYPE_TO_CATEGORY = {
  WEAPONTYPE_PISTOL: 'pistol',
  WEAPONTYPE_SUBMACHINEGUN: 'smg',
  WEAPONTYPE_SHOTGUN: 'shotgun',
  WEAPONTYPE_MACHINEGUN: 'machinegun',
  WEAPONTYPE_RIFLE: 'rifle',
  WEAPONTYPE_SNIPER_RIFLE: 'sniper_rifle',
  WEAPONTYPE_GRENADE: 'grenade',
  WEAPONTYPE_EQUIPMENT: 'equipment',
  WEAPONTYPE_KNIFE: 'knife',
  WEAPONTYPE_TASER: 'taser',
  WEAPONTYPE_C4: 'c4',
  WEAPONTYPE_STACKABLEITEM: 'stackable',
};

const NON_BUYABLE_IN_COMPETITIVE = new Set([
  'weapon_c4',
  'weapon_healthshot',
  'item_cutters',
  'item_heavyassaultsuit',
  'item_nvg',
]);

const ITEM_ALIAS_OVERRIDES = {
  item_assaultsuit: {
    demo: ['assaultsuit', 'vesthelm', 'item_assaultsuit'],
    short: ['vesthelm', 'armor+helmet', 'helm'],
  },
  item_cutters: { demo: ['cutters', 'item_cutters'], short: ['cutters'] },
  item_defuser: { demo: ['defuser', 'item_defuser'], short: ['defuser', 'kit', 'defuse'] },
  item_heavyassaultsuit: {
    demo: ['heavyassaultsuit', 'item_heavyassaultsuit'],
    short: ['heavyarmor'],
  },
  item_kevlar: { demo: ['kevlar', 'vest', 'item_kevlar'], short: ['kevlar', 'vest', 'armor'] },
  item_nvg: { demo: ['nvg', 'item_nvg'], short: ['nvg'] },
  weapon_ak47: { demo: ['ak47', 'weapon_ak47'], short: ['ak47', 'ak'] },
  weapon_aug: { demo: ['aug', 'weapon_aug'], short: ['aug'] },
  weapon_awp: { demo: ['awp', 'weapon_awp'], short: ['awp'] },
  weapon_bizon: { demo: ['bizon', 'weapon_bizon'], short: ['bizon', 'pp-bizon'] },
  weapon_c4: { demo: ['c4', 'weapon_c4'], short: ['c4', 'bomb'] },
  weapon_cz75a: { demo: ['cz75a', 'cz75_auto', 'weapon_cz75a'], short: ['cz75', 'cz'] },
  weapon_deagle: { demo: ['deagle', 'weapon_deagle'], short: ['deagle', 'deag'] },
  weapon_decoy: { demo: ['decoy', 'weapon_decoy'], short: ['decoy'] },
  weapon_elite: { demo: ['elite', 'weapon_elite'], short: ['elite', 'dualies', 'duals'] },
  weapon_famas: { demo: ['famas', 'weapon_famas'], short: ['famas'] },
  weapon_fiveseven: { demo: ['fiveseven', 'weapon_fiveseven'], short: ['fiveseven', 'five-seven'] },
  weapon_flashbang: { demo: ['flashbang', 'weapon_flashbang'], short: ['flashbang', 'flash'] },
  weapon_g3sg1: { demo: ['g3sg1', 'weapon_g3sg1'], short: ['g3sg1', 'g3'] },
  weapon_galilar: { demo: ['galilar', 'weapon_galilar'], short: ['galilar', 'galil'] },
  weapon_glock: { demo: ['glock', 'weapon_glock'], short: ['glock'] },
  weapon_healthshot: {
    demo: ['healthshot', 'weapon_healthshot'],
    short: ['healthshot', 'medi-shot'],
  },
  weapon_hegrenade: { demo: ['hegrenade', 'weapon_hegrenade'], short: ['hegrenade', 'he'] },
  weapon_hkp2000: {
    gsi: ['weapon_hkp2000', 'weapon_p2000'],
    demo: ['hkp2000', 'p2000', 'weapon_hkp2000'],
    short: ['p2000', 'p2k'],
  },
  weapon_incgrenade: {
    demo: ['incgrenade', 'weapon_incgrenade'],
    short: ['incgrenade', 'inc', 'incendiary'],
  },
  weapon_m249: { demo: ['m249', 'weapon_m249'], short: ['m249'] },
  weapon_m4a1: { demo: ['m4a1', 'm4a4', 'weapon_m4a1'], short: ['m4a4', 'm4'] },
  weapon_m4a1_silencer: {
    gsi: ['weapon_m4a1_silencer', 'weapon_m4a1_silencer_off'],
    demo: ['m4a1_silencer', 'm4a1_silencer_off', 'weapon_m4a1_silencer'],
    short: ['m4a1s', 'm4a1-s'],
  },
  weapon_mac10: { demo: ['mac10', 'weapon_mac10'], short: ['mac10', 'mac-10'] },
  weapon_mag7: { demo: ['mag7', 'weapon_mag7'], short: ['mag7', 'mag-7'] },
  weapon_molotov: { demo: ['molotov', 'weapon_molotov'], short: ['molotov', 'molly'] },
  weapon_mp5sd: { demo: ['mp5sd', 'weapon_mp5sd'], short: ['mp5sd', 'mp5', 'mp5-sd'] },
  weapon_mp7: { demo: ['mp7', 'weapon_mp7'], short: ['mp7'] },
  weapon_mp9: { demo: ['mp9', 'weapon_mp9'], short: ['mp9'] },
  weapon_negev: { demo: ['negev', 'weapon_negev'], short: ['negev'] },
  weapon_nova: { demo: ['nova', 'weapon_nova'], short: ['nova'] },
  weapon_p250: { demo: ['p250', 'weapon_p250'], short: ['p250'] },
  weapon_p90: { demo: ['p90', 'weapon_p90'], short: ['p90'] },
  weapon_revolver: { demo: ['revolver', 'weapon_revolver'], short: ['revolver', 'r8'] },
  weapon_sawedoff: { demo: ['sawedoff', 'weapon_sawedoff'], short: ['sawedoff', 'sawed-off'] },
  weapon_scar20: { demo: ['scar20', 'weapon_scar20'], short: ['scar20', 'scar'] },
  weapon_sg556: { demo: ['sg556', 'weapon_sg556'], short: ['sg556', 'sg553', 'krieg'] },
  weapon_smokegrenade: {
    demo: ['smokegrenade', 'weapon_smokegrenade'],
    short: ['smokegrenade', 'smoke'],
  },
  weapon_ssg08: { demo: ['ssg08', 'weapon_ssg08'], short: ['ssg08', 'scout'] },
  weapon_taser: { demo: ['taser', 'weapon_taser'], short: ['taser', 'zeus'] },
  weapon_tec9: { demo: ['tec9', 'weapon_tec9'], short: ['tec9', 'tec-9'] },
  weapon_ump45: { demo: ['ump45', 'weapon_ump45'], short: ['ump45', 'ump'] },
  weapon_usp_silencer: {
    demo: ['usp_silencer', 'usp_silencer_off', 'weapon_usp_silencer'],
    short: ['usp', 'usps', 'usp-s'],
  },
  weapon_xm1014: { demo: ['xm1014', 'weapon_xm1014'], short: ['xm1014', 'xm'] },
};

function readJson(absPath) {
  return JSON.parse(fs.readFileSync(absPath, 'utf8'));
}

export function hasCompleteRadarAssets(calibration, radarAssets) {
  if (!radarAssets || !radarAssets.default) return false;
  if (calibration.splitZ !== null && !radarAssets.lower) return false;
  return true;
}

/**
 * Step 1: Generate a single snapshot directory's 4 JSON files from extracted build evidence.
 */
export async function buildSingleSnapshotFiles({
  revision = DEFAULT_REVISION,
  evidenceDir = path.join(REPO_ROOT, 'docs', 'evidence', 'build-26879581'),
  assetsManifestPath = path.join(
    REPO_ROOT,
    'assets',
    'cs2',
    'build-26879581',
    'assets-manifest.json',
  ),
} = {}) {
  const extManifest = readJson(path.join(evidenceDir, 'extraction-manifest.json'));
  const mapsExt = readJson(path.join(evidenceDir, 'parsed', 'maps.extracted.json'));
  const itemsExt = readJson(path.join(evidenceDir, 'parsed', 'items.extracted.json'));
  const compExt = readJson(path.join(evidenceDir, 'parsed', 'competitive.extracted.json'));
  const assetsMan = readJson(assetsManifestPath);

  const mainRadars = new Map();
  for (const asset of assetsMan.assets) {
    if (asset.kind === 'radar' && asset.role === 'main') {
      if (!mainRadars.has(asset.id)) mainRadars.set(asset.id, {});
      mainRadars.get(asset.id)[asset.floor || 'default'] = {
        width: asset.width,
        height: asset.height,
        pngSha256: asset.outputSha256,
        vtexSha256: asset.source?.sha256 ?? null,
      };
    }
  }

  const maps = {};
  for (const mapId of Object.keys(mapsExt.maps).sort()) {
    if (EXCLUDED_FROM_OFFICIAL_SNAPSHOT.has(mapId)) continue;
    const raw = mapsExt.maps[mapId];
    const curation = MAP_CURATION[mapId];
    if (!curation) {
      throw new Error(`Missing MAP_CURATION entry for ${mapId}`);
    }

    const vsec = raw.verticalsections
      ? {
          default: {
            altitudeMin: raw.verticalsections.default.AltitudeMin,
            altitudeMax: raw.verticalsections.default.AltitudeMax,
          },
          ...(raw.verticalsections.lower
            ? {
                lower: {
                  altitudeMin: raw.verticalsections.lower.AltitudeMin,
                  altitudeMax: raw.verticalsections.lower.AltitudeMax,
                },
              }
            : {}),
        }
      : null;

    const splitZ = vsec?.lower ? vsec.default.altitudeMin : null;

    const calBase = {
      posX: raw.pos_x,
      posY: raw.pos_y,
      scale: raw.scale,
      referenceSize: 1024,
      splitZ,
      verticalSections: vsec,
    };
    const calibrationSha256 = sha256Hex(calBase);

    const rad = mainRadars.get(mapId);
    const radarAssets = rad
      ? {
          default: rad.default ?? null,
          lower: rad.lower ?? null,
        }
      : null;

    const compatibilitySha256 = hasCompleteRadarAssets(calBase, radarAssets)
      ? sha256Hex({ calibrationSha256, radarAssets })
      : null;

    maps[mapId] = {
      id: mapId,
      name: curation.name,
      aliases: [...curation.aliases],
      mode: curation.mode,
      calibration: {
        ...calBase,
        calibrationSha256,
      },
      radarAssets,
      compatibilitySha256,
      sourceRef: MAP_SOURCE_REFS[mapId] ?? 'valve-vpk-overviews',
      fieldSources: {
        name: 'community-aliases',
        aliases: 'community-aliases',
        mode: 'community-aliases',
        radarAssets: 'assets-manifest',
      },
    };
  }

  const mapsJson = {
    schemaVersion: 1,
    pools: {
      localActiveDuty: {
        sourceRef: 'valve-vpk-gamemodes',
        keyPath: mapsExt.activeDuty.keyPath,
        maps: [...mapsExt.activeDuty.maps],
      },
      premier: {
        season: 5,
        sourceRef: 'valve-patch-notes',
        status: 'inferred-from-patch-notes',
        asOf: mapsExt.premierActiveDutyFromPatchNotes.asOf,
        maps: [...mapsExt.premierActiveDutyFromPatchNotes.maps],
      },
    },
    maps,
  };

  const items = {};
  for (const itemId of Object.keys(itemsExt.items).sort()) {
    const raw = itemsExt.items[itemId];
    if (raw.isBaseClass) continue;

    const rawWeaponType = raw.vdataFields?.m_WeaponType?.value ?? null;
    const category = raw.isKnife ? 'knife' : (WEAPON_TYPE_TO_CATEGORY[rawWeaponType] ?? null);
    if (!category) {
      throw new Error(`Unable to determine category for ${itemId} (${rawWeaponType})`);
    }

    const gearSlot = raw.vdataFields?.m_GearSlot?.value ?? null;
    const buyable = category !== 'knife' && !NON_BUYABLE_IN_COMPETITIVE.has(itemId);

    const rawPrice = raw.vdataFields?.m_nPrice?.value ?? null;
    const price = buyable ? rawPrice : null;

    let killAward = raw.vdataFields?.m_nKillAward?.value ?? null;
    const fieldSources = {};
    if (raw.itemDefinitionId !== null) {
      fieldSources.itemDefinitionId = 'valve-vpk-items-game';
    }

    // Only buyable items carry buyTeams; non-buyable items leave buyTeams empty
    // while retaining raw used_by_classes in docs/evidence/.
    const classes = raw.itemsGameFields?.resolvedFields?.used_by_classes ?? null;
    const buyTeams = [];
    if (buyable && classes) {
      if (classes['counter-terrorists'] === '1') buyTeams.push('CT');
      if (classes['terrorists'] === '1') buyTeams.push('T');
      fieldSources.buyTeams = 'valve-vpk-items-game';
    } else if (!buyable) {
      fieldSources.buyTeams = 'verified-mechanic';
    }

    if (itemId === 'weapon_knife_twinblade') {
      killAward = null;
      fieldSources.killAward = 'unverified-twinblade-economy';
    } else if (category === 'equipment' || category === 'stackable') {
      killAward = null;
      fieldSources.killAward = 'verified-mechanic';
    } else if (itemId === 'weapon_c4') {
      killAward = 0;
      fieldSources.killAward = 'verified-mechanic';
    }

    fieldSources.buyable = 'verified-mechanic';
    if (!buyable && rawPrice !== null) {
      fieldSources.price = 'verified-mechanic';
    }

    let carryLimit = null;
    if (itemId === 'weapon_flashbang') {
      carryLimit = compExt.convars.ammo_grenade_limit_flashbang;
      fieldSources.carryLimit = 'valve-cfg-competitive';
    } else if (category === 'grenade') {
      carryLimit = compExt.engineDefaultCorroboration.values.ammo_grenade_limit_default;
      fieldSources.carryLimit = 'valve-convars-dump';
    } else if (
      itemId === 'item_kevlar' ||
      itemId === 'item_assaultsuit' ||
      itemId === 'item_defuser' ||
      itemId === 'weapon_c4' ||
      itemId === 'weapon_taser'
    ) {
      carryLimit = 1;
      fieldSources.carryLimit = 'verified-mechanic';
    }

    let mutuallyExclusiveWith = [];
    if (itemId === 'weapon_incgrenade') {
      mutuallyExclusiveWith = ['weapon_molotov'];
      fieldSources.mutuallyExclusiveWith = 'verified-mechanic';
    } else if (itemId === 'weapon_molotov') {
      mutuallyExclusiveWith = ['weapon_incgrenade'];
      fieldSources.mutuallyExclusiveWith = 'verified-mechanic';
    }

    const aliasOverride = ITEM_ALIAS_OVERRIDES[itemId];
    const shortFallback = itemId.replace(/^(weapon|item)_/, '');
    const aliases = {
      gsi: aliasOverride?.gsi ?? [itemId],
      demo: aliasOverride?.demo ?? [shortFallback, itemId],
      short: aliasOverride?.short ?? [shortFallback],
    };
    fieldSources.aliases = 'community-aliases';

    const baseSourceRef =
      itemId === 'weapon_knifegg' ? 'valve-vpk-items-game' : 'valve-vpk-weapons-vdata';

    items[itemId] = {
      id: itemId,
      itemDefinitionId: raw.itemDefinitionId ?? null,
      category,
      rawWeaponType,
      gearSlot,
      buyable,
      price,
      killAward,
      buyTeams,
      carryLimit,
      mutuallyExclusiveWith,
      aliases,
      sourceRef: baseSourceRef,
      fieldSources,
    };
  }

  const itemsJson = {
    schemaVersion: 1,
    items,
  };

  const cv = compExt.convars;
  const loserBase = cv.cash_team_loser_bonus;
  const loserStep = cv.cash_team_loser_bonus_consecutive_rounds;
  const lossBonusTable = [0, 1, 2, 3, 4].map((n) => loserBase + n * loserStep);

  const competitiveJson = {
    schemaVersion: 1,
    mode: 'competitive',
    scope: compExt.scope,
    sourceRef: 'valve-cfg-competitive',
    fieldSources: {
      teamPerDeadEnemy: 'valve-convars-dump',
      grenadeLimitDefault: 'valve-convars-dump',
    },
    constants: {
      startMoney: cv.mp_startmoney,
      maxMoney: cv.mp_maxmoney,
      afterRoundMoney: cv.mp_afterroundmoney,
      teamEliminationBombMap: cv.cash_team_elimination_bomb_map,
      teamWinByTimeRunningOutBomb: cv.cash_team_win_by_time_running_out_bomb,
      teamWinByDefusingBomb: cv.cash_team_win_by_defusing_bomb,
      teamTerroristWinBomb: cv.cash_team_terrorist_win_bomb,
      startingLosses: cv.mp_starting_losses,
      lossBonusTable,
      teamPlantedBombButDefused: cv.cash_team_planted_bomb_but_defused,
      playerBombPlanted: cv.cash_player_bomb_planted,
      playerBombDefused: cv.cash_player_bomb_defused,
      playerKilledTeammate: cv.cash_player_killed_teammate,
      teamBonusShorthanded: cv.cash_team_bonus_shorthanded,
      teamPerDeadEnemy: compExt.engineDefaultCorroboration.values.cash_team_per_dead_enemy,
      grenadeLimitTotal: cv.ammo_grenade_limit_total,
      grenadeLimitFlashbang: cv.ammo_grenade_limit_flashbang,
      grenadeLimitDefault: compExt.engineDefaultCorroboration.values.ammo_grenade_limit_default,
    },
  };

  const contentSha256 = sha256Hex({
    maps: mapsJson,
    items: itemsJson,
    competitive: competitiveJson,
  });

  const manifestJson = {
    schemaVersion: 1,
    revision,
    gameBuilds: [extManifest.buildId],
    patchVersions: [extManifest.steamInf.PatchVersion],
    clientVersions: [extManifest.steamInf.ClientVersion],
    effectiveFrom: null,
    provenance: {
      extractedOn: extManifest.extractedOn,
      platform: extManifest.platform,
      appid: extManifest.appid,
      gameTracking: {
        repository: extManifest.gameTracking.repository,
        commit: extManifest.gameTracking.commit,
        url: extManifest.gameTracking.url,
      },
      sources: {
        'valve-vpk-overviews': {
          tier: 'valve-extracted',
          description: 'Extracted from CS2 resource/overviews/*.txt in pak01_dir.vpk.',
          vpkPath: 'game/csgo/pak01_dir.vpk',
        },
        'valve-map-vpk-ar-pool-day': {
          tier: 'valve-extracted',
          description: 'Extracted from ar_pool_day map VPK overview.',
          vpkPath: mapsExt.maps.ar_pool_day.source.vpkPath,
          path: mapsExt.maps.ar_pool_day.source.path,
          sha256: mapsExt.maps.ar_pool_day.source.sha256,
        },
        'community-addon-vpk-de-poseidon': {
          tier: 'valve-extracted',
          description: 'Extracted from de_poseidon Steam community map VPK overview.',
          vpkPath: mapsExt.maps.de_poseidon.source.vpkPath,
          path: mapsExt.maps.de_poseidon.source.path,
          sha256: mapsExt.maps.de_poseidon.source.sha256,
        },
        'assets-manifest': {
          tier: 'valve-extracted',
          description:
            'Radar PNG & VTex SHA-256 hashes recorded in assets/cs2/build-26879581/assets-manifest.json.',
          path: 'assets/cs2/build-26879581/assets-manifest.json',
        },
        'valve-vpk-gamemodes': {
          tier: 'valve-extracted',
          description: 'Extracted from gamemodes.txt (mapgroups.mg_active.maps).',
          vpkPath: 'game/csgo/pak01_dir.vpk',
          path: mapsExt.activeDuty.source.path,
          sha256: mapsExt.activeDuty.source.sha256,
        },
        'valve-vpk-items-game': {
          tier: 'valve-extracted',
          description:
            'Extracted from items_game.txt (itemDefinitionId, used_by_classes, prefabs).',
          vpkPath: 'game/csgo/pak01_dir.vpk',
          path: 'scripts/items/items_game.txt',
        },
        'valve-vpk-weapons-vdata': {
          tier: 'valve-extracted',
          description:
            'Decoded from weapons.vdata_c (m_nPrice, m_nKillAward, m_WeaponType, m_GearSlot).',
          vpkPath: 'game/csgo/pak01_dir.vpk',
          path: 'weapons.vdata_c',
        },
        'valve-cfg-competitive': {
          tier: 'valve-extracted',
          description: 'Extracted from local stock gamemode_competitive.cfg.',
          path: compExt.sources[0].path,
          sha256: compExt.sources[0].sha256,
        },
        'valve-convars-dump': {
          tier: 'valve-extracted',
          description:
            'Corroborated against GameTracking DumpSource2/convars.txt for Build 26879581.',
          url: compExt.engineDefaultCorroboration.url,
        },
        'valve-patch-notes': {
          tier: 'verified-mechanic',
          description:
            'Inferred from official Valve CS2 Season Five Premier / Active Duty patch notes.',
          url: mapsExt.premierActiveDutyFromPatchNotes.sources.seasonFive,
        },
        'verified-mechanic': {
          tier: 'verified-mechanic',
          description:
            'Verified Competitive/Premier gameplay mechanics (buyability, equipment limits, C4 kill award 0, incendiary mutual exclusion).',
        },
        'unverified-twinblade-economy': {
          tier: 'verified-mechanic',
          description:
            'weapon_knife_twinblade deployment and competitive economy attributes are unverified in Build 26879581 (see docs/evidence/build-26879581/REPORT.md); killAward kept null.',
        },
        'community-aliases': {
          tier: 'community-maintained',
          description:
            'Canonical display names and GSI/Demo/short aliases (including Mizar GSI compatibility aliases weapon_m4a1_silencer_off and weapon_p2000).',
        },
      },
    },
    contentSha256,
  };

  const baseRel = path.posix.join('data', 'snapshots', revision);
  const rawFiles = {
    [path.posix.join(baseRel, 'manifest.json')]: JSON.stringify(manifestJson, null, 2) + '\n',
    [path.posix.join(baseRel, 'maps.json')]: JSON.stringify(mapsJson, null, 2) + '\n',
    [path.posix.join(baseRel, 'items.json')]: JSON.stringify(itemsJson, null, 2) + '\n',
    [path.posix.join(baseRel, 'competitive.json')]: JSON.stringify(competitiveJson, null, 2) + '\n',
  };

  const formatted = {};
  for (const [relPath, content] of Object.entries(rawFiles)) {
    formatted[relPath] = await formatWithRootPrettier(relPath, content);
  }
  return formatted;
}

/**
 * Step 2: Scan all snapshots under snapshotsDir and combine with explicit buildMap
 * and explicit latestRevision to generate data/index.json and generated-data.ts.
 */
export async function buildIndexAndEmbeddedOutputs({
  snapshotsDir = path.join(REPO_ROOT, 'data', 'snapshots'),
  indexPath = path.join(REPO_ROOT, 'data', 'index.json'),
  buildMap,
  latestRevision,
} = {}) {
  const revDirs = fs
    .readdirSync(snapshotsDir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();

  if (revDirs.length === 0) {
    throw new Error(`No snapshot directories found in ${snapshotsDir}`);
  }

  const revisions = [];
  const snapshotsObj = {};

  for (const rev of revDirs) {
    const dir = path.join(snapshotsDir, rev);
    const manifest = readJson(path.join(dir, 'manifest.json'));
    const maps = readJson(path.join(dir, 'maps.json'));
    const items = readJson(path.join(dir, 'items.json'));
    const competitive = readJson(path.join(dir, 'competitive.json'));

    revisions.push({
      revision: manifest.revision,
      gameBuilds: manifest.gameBuilds,
      patchVersions: manifest.patchVersions,
      clientVersions: manifest.clientVersions,
      effectiveFrom: manifest.effectiveFrom,
      contentSha256: manifest.contentSha256,
    });

    snapshotsObj[manifest.revision] = { manifest, maps, items, competitive };
  }

  const existingIndex = fs.existsSync(indexPath) ? readJson(indexPath) : null;

  let resolvedLatest = latestRevision;
  if (!resolvedLatest) {
    if (existingIndex?.latestRevision) {
      resolvedLatest = existingIndex.latestRevision;
    } else if (revisions.length === 1) {
      resolvedLatest = revisions[0].revision;
    } else {
      throw new Error(
        'Cannot infer latestRevision with multiple snapshots when data/index.json does not specify one. Pass --latest-revision explicitly.',
      );
    }
  }

  let resolvedBuildMap = buildMap;
  if (!resolvedBuildMap) {
    if (existingIndex?.buildMap) {
      resolvedBuildMap = existingIndex.buildMap;
    } else {
      resolvedBuildMap = {};
      for (const r of revisions) {
        for (const b of r.gameBuilds) {
          resolvedBuildMap[b] = r.revision;
        }
      }
    }
  }

  const indexJson = {
    schemaVersion: 1,
    latestRevision: resolvedLatest,
    revisions,
    buildMap: Object.fromEntries(
      Object.entries(resolvedBuildMap).sort(([a], [b]) => a.localeCompare(b)),
    ),
  };

  const rawFiles = {
    'data/index.json': JSON.stringify(indexJson, null, 2) + '\n',
    'packages/game-data/src/generated-data.ts':
      '// AUTO-GENERATED BY scripts/generate-game-data.mjs — DO NOT EDIT MANUALLY.\n' +
      "import type { GameDataIndex, GameDataSnapshot } from './types.js';\n\n" +
      `export const GAME_DATA_INDEX: GameDataIndex = ${JSON.stringify(indexJson, null, 2)};\n\n` +
      `export const GAME_DATA_SNAPSHOTS: Readonly<Record<string, GameDataSnapshot>> = ${JSON.stringify(snapshotsObj, null, 2)};\n`,
  };

  const formatted = {};
  for (const [relPath, content] of Object.entries(rawFiles)) {
    formatted[relPath] = await formatWithRootPrettier(relPath, content);
  }
  return formatted;
}

if (path.resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const onlyIndex = args.includes('--index-only');
  const latestIdx = args.indexOf('--latest-revision');
  const latestArg = latestIdx !== -1 ? args[latestIdx + 1] : undefined;

  if (!onlyIndex) {
    const snapFiles = await buildSingleSnapshotFiles();
    for (const [relPath, content] of Object.entries(snapFiles)) {
      const absPath = path.join(REPO_ROOT, relPath);
      fs.mkdirSync(path.dirname(absPath), { recursive: true });
      fs.writeFileSync(absPath, content, 'utf8');
      console.log(`Generated ${relPath}`);
    }
  }

  const indexFiles = await buildIndexAndEmbeddedOutputs({
    ...(latestArg ? { latestRevision: latestArg } : {}),
  });
  for (const [relPath, content] of Object.entries(indexFiles)) {
    const absPath = path.join(REPO_ROOT, relPath);
    fs.mkdirSync(path.dirname(absPath), { recursive: true });
    fs.writeFileSync(absPath, content, 'utf8');
    console.log(`Generated ${relPath}`);
  }
}
