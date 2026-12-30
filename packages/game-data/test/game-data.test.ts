import { describe, expect, it } from 'vitest';
import {
  SnapshotConflictError,
  SnapshotNotFoundError,
  classifyMapLayer,
  getCompetitiveRules,
  getItem,
  getItemDisplayName,
  getLatestSnapshot,
  getLossBonus,
  getMap,
  getMapDisplayName,
  getMapPools,
  type DisplayLocale,
  getSnapshotIndex,
  isMapRadarCompatible,
  normalizedToReferencePixel,
  resolveItemId,
  resolveMapId,
  resolveSnapshot,
  worldToNormalized,
} from '../src/index.js';

describe('@cs2-toolkit/game-data', () => {
  const index = getSnapshotIndex();
  const latest = getLatestSnapshot();

  it('exposes Build 26879581 as latest snapshot and enforces deep Object.freeze immutability', () => {
    expect(index.schemaVersion).toBe(1);
    expect(latest.manifest.schemaVersion).toBe(1);
    expect(latest.manifest.gameBuilds).toContain('26879581');
    expect(latest.manifest.patchVersions).toContain('1.42.0.1');
    expect(latest.manifest.clientVersions).toContain('2000950');
    expect(latest.manifest.effectiveFrom).toBeNull();

    expect(Object.isFrozen(index)).toBe(true);
    expect(Object.isFrozen(latest)).toBe(true);
    expect(Object.isFrozen(latest.maps.maps.de_nuke!.calibration)).toBe(true);
    expect(Object.isFrozen(latest.items.items.weapon_ak47!.aliases.short)).toBe(true);
    expect(Object.isFrozen(latest.competitive.constants.lossBonusTable)).toBe(true);

    expect(() => {
      (latest.items.items.weapon_ak47 as { price: number | null }).price = 100;
    }).toThrow(TypeError);
    expect(() => {
      (latest.competitive.constants.lossBonusTable as number[]).push(9999);
    }).toThrow(TypeError);
  });

  describe('10 core maps golden fixtures, calibrations, and layer boundaries', () => {
    const coreFixtures: Array<{
      id: string;
      posX: number;
      posY: number;
      scale: number;
      splitZ: number | null;
      sampleWorld: { x: number; y: number };
      expectedNorm: { x: number; y: number };
    }> = [
      {
        id: 'de_ancient',
        posX: -2953,
        posY: 2164,
        scale: 5,
        splitZ: null,
        sampleWorld: { x: -393, y: -396 },
        expectedNorm: { x: 0.5, y: 0.5 },
      },
      {
        id: 'de_anubis',
        posX: -2796,
        posY: 3328,
        scale: 5.22,
        splitZ: null,
        sampleWorld: { x: -123.36, y: 655.36 },
        expectedNorm: { x: 0.5, y: 0.5 },
      },
      {
        id: 'de_cache',
        posX: -2000,
        posY: 3250,
        scale: 5.5,
        splitZ: null,
        sampleWorld: { x: 816, y: 434 },
        expectedNorm: { x: 0.5, y: 0.5 },
      },
      {
        id: 'de_dust2',
        posX: -2476,
        posY: 3239,
        scale: 4.4,
        splitZ: null,
        sampleWorld: { x: -223.2, y: 986.2 },
        expectedNorm: { x: 0.5, y: 0.5 },
      },
      {
        id: 'de_inferno',
        posX: -2087,
        posY: 3870,
        scale: 4.9,
        splitZ: null,
        sampleWorld: { x: 421.8, y: 1361.2 },
        expectedNorm: { x: 0.5, y: 0.5 },
      },
      {
        id: 'de_mirage',
        posX: -3230,
        posY: 1713,
        scale: 5,
        splitZ: null,
        sampleWorld: { x: -670, y: -847 },
        expectedNorm: { x: 0.5, y: 0.5 },
      },
      {
        id: 'de_nuke',
        posX: -3453,
        posY: 2887,
        scale: 7,
        splitZ: -495,
        sampleWorld: { x: 131, y: -697 },
        expectedNorm: { x: 0.5, y: 0.5 },
      },
      {
        id: 'de_overpass',
        posX: -4831,
        posY: 1781,
        scale: 5.2,
        splitZ: null,
        sampleWorld: { x: -2168.6, y: -881.4 },
        expectedNorm: { x: 0.5, y: 0.5 },
      },
      {
        id: 'de_train',
        posX: -2308,
        posY: 2078,
        scale: 4.082077,
        splitZ: -50,
        sampleWorld: { x: -217.976576, y: -12.023424 },
        expectedNorm: { x: 0.5, y: 0.5 },
      },
      {
        id: 'de_vertigo',
        posX: -3168,
        posY: 1762,
        scale: 4,
        splitZ: 11700,
        sampleWorld: { x: -1120, y: -286 },
        expectedNorm: { x: 0.5, y: 0.5 },
      },
    ];

    it('verifies all 10 core maps calibrations, real projections, and de_cbble', () => {
      for (const fx of coreFixtures) {
        const map = getMap(latest, fx.id)!;
        expect(map, `Expected ${fx.id}`).not.toBeNull();
        expect(map.calibration.posX).toBe(fx.posX);
        expect(map.calibration.posY).toBe(fx.posY);
        expect(map.calibration.scale).toBe(fx.scale);
        expect(map.calibration.referenceSize).toBe(1024);
        expect(map.calibration.splitZ).toBe(fx.splitZ);

        const norm = worldToNormalized(fx.sampleWorld, map.calibration);
        expect(norm.x).toBeCloseTo(fx.expectedNorm.x, 6);
        expect(norm.y).toBeCloseTo(fx.expectedNorm.y, 6);
        expect(normalizedToReferencePixel(norm, map.calibration).x).toBeCloseTo(512, 4);
        expect(normalizedToReferencePixel(norm, map.calibration).y).toBeCloseTo(512, 4);
      }

      const cbble = getMap(latest, 'de_cbble')!;
      expect(cbble.calibration.posX).toBe(-3615);
      expect(cbble.calibration.posY).toBe(2712);
      expect(cbble.calibration.scale).toBe(4.724792);
      expect(Object.keys(latest.maps.maps).length).toBe(19);
    });

    it('keeps local mg_active separate from premier Season 5 pool', () => {
      const pools = getMapPools(latest);
      expect(pools.localActiveDuty.maps).toContain('de_vertigo');
      expect(pools.localActiveDuty.maps).not.toContain('de_cache');
      expect(pools.premier.season).toBe(5);
      expect(pools.premier.maps).toContain('de_cache');
      expect(pools.premier.maps).toContain('de_anubis');
    });

    it('resolves map aliases case-insensitively and handles prototype keys safely', () => {
      expect(resolveMapId(latest, 'Mirage')).toBe('de_mirage');
      expect(resolveMapId(latest, 'cobblestone')).toBe('de_cbble');
      expect(resolveMapId(latest, 'd2')).toBe('de_dust2');
      expect(resolveMapId(latest, 'de_nonexistent_xyz')).toBeNull();
      expect(resolveMapId(latest, 'constructor')).toBeNull();
      expect(resolveMapId(latest, 'toString')).toBeNull();
    });

    it('resolves en and zh-CN display names across all 19 maps, aliases, and null contracts', () => {
      for (const rev of index.revisions) {
        const res = resolveSnapshot({ mode: 'historical', revision: rev.revision });
        expect(res.status).toBe('exact');
        if (res.status !== 'exact') continue;
        for (const map of Object.values(res.snapshot.maps.maps)) {
          expect(getMapDisplayName(res.snapshot, map.id)).toBe(map.name);
          const zhName = getMapDisplayName(res.snapshot, map.id, 'zh-CN');
          expect(zhName, `Missing zh-CN map name for ${map.id} in ${rev.revision}`).toBeTruthy();
          expect(zhName).not.toBe(map.id);
        }
      }
      expect(getMapDisplayName(latest, 'Mirage')).toBe('Mirage');
      expect(getMapDisplayName(latest, 'Mirage', 'zh-CN')).toBe('荒漠迷城');
      expect(getMapDisplayName(latest, 'd2')).toBe('Dust II');
      expect(getMapDisplayName(latest, 'd2', 'zh-CN')).toBe('炙热沙城 II');
      expect(getMapDisplayName(latest, 'cobblestone', 'zh-CN')).toBe('古堡激战');
      expect(getMapDisplayName(latest, 'de_ancient_night')).toBe('Ancient (Night)');
      expect(getMapDisplayName(latest, 'de_ancient_night', 'zh-CN')).toBe('远古雨迹');
      expect(getMapDisplayName(latest, 'ar_shoots_night', 'zh-CN')).toBe('山林夜寨');
      expect(getMapDisplayName(latest, 'de_unknown_map')).toBeNull();
      expect(getMapDisplayName(latest, 'de_unknown_map', 'zh-CN')).toBeNull();
      expect(getMapDisplayName(latest, 'de_mirage', 'fr' as DisplayLocale)).toBeNull();
    });

    it('does not clamp out-of-bounds world coordinates', () => {
      const dust2 = getMap(latest, 'de_dust2')!;
      const oob = worldToNormalized(
        {
          x: dust2.calibration.posX - dust2.calibration.scale * 100,
          y: dust2.calibration.posY - dust2.calibration.scale * 1200,
        },
        dust2.calibration,
      );
      expect(oob.x).toBeLessThan(0);
      expect(oob.y).toBeGreaterThan(1);
    });

    it('classifies all 4 dual-layer maps boundaries, single-layer, and unknown Z', () => {
      const dualMaps: Array<[string, number]> = [
        ['de_nuke', -495],
        ['de_train', -50],
        ['de_vertigo', 11700],
        ['ar_baggage', -5],
      ];
      for (const [id, splitZ] of dualMaps) {
        const m = getMap(latest, id)!;
        expect(m.calibration.splitZ).toBe(splitZ);
        expect(classifyMapLayer(splitZ, m.calibration)).toBe('default');
        expect(classifyMapLayer(splitZ - 1, m.calibration)).toBe('lower');
        expect(classifyMapLayer(null, m.calibration)).toBe('unknown');
      }

      const dust2 = getMap(latest, 'de_dust2')!;
      expect(classifyMapLayer(100, dust2.calibration)).toBe('single');
      expect(classifyMapLayer(undefined, dust2.calibration)).toBe('unknown');
      expect(classifyMapLayer(Number.NaN, dust2.calibration)).toBe('unknown');
    });

    it('accepts minimal calibration inputs without constructing a full MapDefinition', () => {
      const norm = worldToNormalized(
        { x: -670, y: -847 },
        { posX: -3230, posY: 1713, scale: 5, referenceSize: 1024 },
      );
      expect(norm.x).toBeCloseTo(0.5, 6);
      expect(norm.y).toBeCloseTo(0.5, 6);

      const px = normalizedToReferencePixel(norm, { referenceSize: 1024 });
      expect(px.x).toBeCloseTo(512, 4);
      expect(px.y).toBeCloseTo(512, 4);

      expect(classifyMapLayer(-500, { splitZ: -495 })).toBe('lower');
      expect(classifyMapLayer(-495, { splitZ: -495 })).toBe('default');
      expect(classifyMapLayer(0, { splitZ: null })).toBe('single');
    });

    it('requires complete radar assets and non-null matching hash for isMapRadarCompatible', () => {
      const nukeA = getMap(latest, 'de_nuke')!;
      const nukeB = structuredClone(nukeA);
      expect(isMapRadarCompatible(nukeA, nukeB)).toBe(true);

      // Missing lower radar asset on dual-layer map -> incompatible
      const nukeNoLower = {
        ...nukeA,
        radarAssets: { default: nukeA.radarAssets!.default, lower: null },
      };
      expect(isMapRadarCompatible(nukeA, nukeNoLower)).toBe(false);

      // Missing radarAssets altogether / null compatibilitySha256 -> incompatible
      const nukeNull = {
        ...nukeA,
        radarAssets: null,
        compatibilitySha256: null,
      };
      expect(isMapRadarCompatible(nukeNull, nukeNull)).toBe(false);
    });
  });

  describe('items, aliases, buyability, and null vs 0 distinction', () => {
    it('contains 73 concrete items and excludes internal base classes', () => {
      expect(Object.keys(latest.items.items).length).toBe(73);
      expect(getItem(latest, 'weapon_cs_base')).toBeNull();
      expect(getItem(latest, 'weapon_base')).toBeNull();
      expect(getItem(latest, 'melee')).toBeNull();
    });

    it('matches Build 26879581 verified prices and kill awards', () => {
      const expected: Array<[string, number, number]> = [
        ['weapon_ak47', 2700, 300],
        ['weapon_m4a1', 2900, 300],
        ['weapon_m4a1_silencer', 2900, 300],
        ['weapon_famas', 1950, 300],
        ['weapon_galilar', 1800, 300],
        ['weapon_awp', 4750, 100],
        ['weapon_mp9', 1250, 600],
        ['weapon_incgrenade', 500, 300],
        ['weapon_molotov', 400, 300],
        ['weapon_flashbang', 200, 300],
        ['weapon_smokegrenade', 300, 300],
        ['weapon_hegrenade', 300, 300],
        ['weapon_decoy', 50, 300],
        ['weapon_taser', 200, 100],
      ];
      for (const [id, price, killAward] of expected) {
        const item = getItem(latest, id)!;
        expect(item.buyable).toBe(true);
        expect(item.price).toBe(price);
        expect(item.killAward).toBe(killAward);
      }
    });

    it('strictly distinguishes 0 vs null for special items including weapon_knife_twinblade', () => {
      const c4 = getItem(latest, 'weapon_c4')!;
      expect(c4.buyable).toBe(false);
      expect(c4.price).toBeNull();
      expect(c4.killAward).toBe(0);

      const healthshot = getItem(latest, 'weapon_healthshot')!;
      expect(healthshot.buyable).toBe(false);
      expect(healthshot.price).toBeNull();
      expect(healthshot.killAward).toBeNull();

      const twinblade = getItem(latest, 'weapon_knife_twinblade')!;
      expect(twinblade.itemDefinitionId).toBeNull();
      expect(twinblade.buyable).toBe(false);
      expect(twinblade.price).toBeNull();
      expect(twinblade.killAward).toBeNull();
      expect(twinblade.carryLimit).toBeNull();

      const knifegg = getItem(latest, 'weapon_knifegg')!;
      expect(knifegg.itemDefinitionId).toBe(41);
      expect(knifegg.buyable).toBe(false);
      expect(knifegg.price).toBeNull();
      expect(knifegg.killAward).toBeNull();
    });

    it('resolves numeric string "57" and 57 consistently as itemDefinitionId and supports Mizar GSI aliases', () => {
      expect(resolveItemId(latest, 57)).toBe('weapon_healthshot');
      expect(resolveItemId(latest, '57')).toBe('weapon_healthshot');
      expect(resolveItemId(latest, '57', 'short')).toBeNull();

      expect(resolveItemId(latest, 7, 'itemDefinitionId')).toBe('weapon_ak47');
      expect(resolveItemId(latest, 'weapon_m4a1_silencer_off', 'gsi')).toBe('weapon_m4a1_silencer');
      expect(resolveItemId(latest, 'weapon_p2000', 'gsi')).toBe('weapon_hkp2000');
      expect(resolveItemId(latest, 'm4a1_silencer_off', 'demo')).toBe('weapon_m4a1_silencer');
      expect(resolveItemId(latest, 'zeus', 'short')).toBe('weapon_taser');
      expect(resolveItemId(latest, 'ak')).toBe('weapon_ak47');

      expect(resolveItemId(latest, 'deserteagle', 'demo')).toBe('weapon_deagle');
      // Exact observed 5E kill aliases: corroborated by same-tick damage rows.
      expect(resolveItemId(latest, '5e_smlz_ak47', 'demo')).toBe('weapon_ak47');
      expect(resolveItemId(latest, '5e_smlz_awp', 'demo')).toBe('weapon_awp');
      expect(resolveItemId(latest, '5e_smlz_deagle', 'demo')).toBe('weapon_deagle');
      expect(resolveItemId(latest, '5e_smlz_p90', 'demo')).toBe('weapon_p90');
      expect(resolveItemId(latest, '5e_smlz_ak47', 'gsi')).toBeNull();
      expect(resolveItemId(latest, '5e_smlz_m4a1', 'demo')).toBeNull();

      // Prototype keys & non-items never match
      expect(resolveItemId(latest, 'inferno')).toBeNull();
      expect(resolveItemId(latest, 'planted_c4')).toBeNull();
      expect(resolveItemId(latest, 'constructor')).toBeNull();
      expect(resolveItemId(latest, 'nonexistent_weapon_999')).toBeNull();
    });

    it('resolves canonical en and zh-CN display names across all bundled snapshots, aliases, and null contracts', () => {
      for (const rev of index.revisions) {
        const res = resolveSnapshot({ mode: 'historical', revision: rev.revision });
        expect(res.status).toBe('exact');
        if (res.status !== 'exact') continue;
        for (const item of Object.values(res.snapshot.items.items)) {
          const enName = getItemDisplayName(res.snapshot, item.id);
          expect(enName, `Missing en display name for ${item.id} in ${rev.revision}`).toBeTruthy();
          expect(enName).not.toBe(item.id);
          const zhName = getItemDisplayName(res.snapshot, item.id, 'auto', 'zh-CN');
          expect(
            zhName,
            `Missing zh-CN display name for ${item.id} in ${rev.revision}`,
          ).toBeTruthy();
          expect(zhName).not.toBe(item.id);
        }
      }
      expect(getItemDisplayName(latest, 'ak47')).toBe('AK-47');
      expect(getItemDisplayName(latest, 'm4a4')).toBe('M4A4');
      expect(getItemDisplayName(latest, 'm4a1')).toBe('M4A4');
      expect(getItemDisplayName(latest, 'm4a1_silencer')).toBe('M4A1-S');
      expect(getItemDisplayName(latest, 'sg553')).toBe('SG 553');
      expect(getItemDisplayName(latest, 'galil')).toBe('Galil AR');
      expect(getItemDisplayName(latest, 'deserteagle')).toBe('Desert Eagle');
      expect(getItemDisplayName(latest, 'deserteagle', 'demo')).toBe('Desert Eagle');
      expect(getItemDisplayName(latest, 'usp')).toBe('USP-S');
      expect(getItemDisplayName(latest, 'p2000')).toBe('P2000');
      expect(getItemDisplayName(latest, 'cz75')).toBe('CZ75-Auto');
      expect(getItemDisplayName(latest, 'elite')).toBe('Dual Berettas');
      expect(getItemDisplayName(latest, 'zeus')).toBe('Zeus x27');
      expect(getItemDisplayName(latest, 'hegrenade')).toBe('HE Grenade');
      expect(getItemDisplayName(latest, 'c4')).toBe('C4');
      expect(getItemDisplayName(latest, 'item_assaultsuit')).toBe('Kevlar & Helmet');
      expect(getItemDisplayName(latest, 'weapon_knifegg')).toBe('Gold Knife');
      expect(getItemDisplayName(latest, 7, 'itemDefinitionId')).toBe('AK-47');
      expect(getItemDisplayName(latest, 'unknown_weapon')).toBeNull();

      // Official Valve Simplified Chinese (zh-CN) checks
      expect(getItemDisplayName(latest, 'deagle', 'auto', 'zh-CN')).toBe('沙漠之鹰');
      expect(getItemDisplayName(latest, 'm4a1_silencer', 'auto', 'zh-CN')).toBe('M4A1消音版');
      expect(getItemDisplayName(latest, 'usp', 'auto', 'zh-CN')).toBe('USP消音版');
      expect(getItemDisplayName(latest, 'famas', 'auto', 'zh-CN')).toBe('法玛斯');
      expect(getItemDisplayName(latest, 'galil', 'auto', 'zh-CN')).toBe('加利尔AR');
      expect(getItemDisplayName(latest, 'glock', 'auto', 'zh-CN')).toBe('格洛克18型');
      expect(getItemDisplayName(latest, 'fiveseven', 'auto', 'zh-CN')).toBe('FN57');
      expect(getItemDisplayName(latest, 'elite', 'auto', 'zh-CN')).toBe('双持贝瑞塔');
      expect(getItemDisplayName(latest, 'hegrenade', 'auto', 'zh-CN')).toBe('高爆手雷');
      expect(getItemDisplayName(latest, 'flashbang', 'auto', 'zh-CN')).toBe('闪光震撼弹');
      expect(getItemDisplayName(latest, 'smokegrenade', 'auto', 'zh-CN')).toBe('烟雾弹');
      expect(getItemDisplayName(latest, 'molotov', 'auto', 'zh-CN')).toBe('燃烧瓶');
      expect(getItemDisplayName(latest, 'incgrenade', 'auto', 'zh-CN')).toBe('燃烧弹');
      expect(getItemDisplayName(latest, 'decoy', 'auto', 'zh-CN')).toBe('诱饵弹');
      expect(getItemDisplayName(latest, 'c4', 'auto', 'zh-CN')).toBe('C4 炸弹');
      expect(getItemDisplayName(latest, 'zeus', 'auto', 'zh-CN')).toBe('宙斯x27电击枪');
      expect(getItemDisplayName(latest, 'item_assaultsuit', 'auto', 'zh-CN')).toBe(
        '防弹背心 & 头盔',
      );
      expect(getItemDisplayName(latest, 'item_defuser', 'auto', 'zh-CN')).toBe('拆弹器');
      expect(getItemDisplayName(latest, 'weapon_knifegg', 'auto', 'zh-CN')).toBe('黄金匕首');
      expect(getItemDisplayName(latest, 'weapon_knife_css', 'valve', 'zh-CN')).toBe('海豹短刀');
      expect(getItemDisplayName(latest, 'weapon_knife_karambit', 'valve', 'zh-CN')).toBe('爪子刀');
      expect(getItemDisplayName(latest, 'item_nvg', 'valve', 'zh-CN')).toBe('夜视仪');
      expect(getItemDisplayName(latest, 'weapon_knife_twinblade', 'valve', 'zh-CN')).toBe('双刃刀');

      // Target-existence check for extra demo alias & null contract for unmaintained item IDs
      const withoutDeagle = {
        ...latest,
        items: {
          ...latest.items,
          items: {
            ...Object.fromEntries(
              Object.entries(latest.items.items).filter(([k]) => k !== 'weapon_deagle'),
            ),
            weapon_custom_unmaintained: {
              ...latest.items.items.weapon_ak47!,
              id: 'weapon_custom_unmaintained',
            },
          },
        },
      };
      expect(resolveItemId(withoutDeagle, 'deserteagle', 'demo')).toBeNull();
      expect(getItemDisplayName(withoutDeagle, 'weapon_custom_unmaintained')).toBeNull();
      expect(
        getItemDisplayName(withoutDeagle, 'weapon_custom_unmaintained', 'auto', 'zh-CN'),
      ).toBeNull();
      expect(getItemDisplayName(latest, 'unknown_weapon', 'auto', 'zh-CN')).toBeNull();
      expect(getItemDisplayName(latest, 'ak47', 'auto', 'fr' as DisplayLocale)).toBeNull();
    });

    it('uses buyTeams and limits mutuallyExclusiveWith to verified incendiary pair', () => {
      expect(getItem(latest, 'weapon_ak47')?.buyTeams).toEqual(['T']);
      expect(getItem(latest, 'weapon_m4a1')?.buyTeams).toEqual(['CT']);
      expect(getItem(latest, 'weapon_c4')?.buyTeams).toEqual([]);
      expect(getItem(latest, 'weapon_healthshot')?.buyTeams).toEqual([]);
      expect(getItem(latest, 'weapon_knife')?.buyTeams).toEqual([]);
      expect(getItem(latest, 'item_cutters')?.buyTeams).toEqual([]);

      // Specific provenance sourceRef checks
      expect(getMap(latest, 'ar_pool_day')?.sourceRef).toBe('valve-map-vpk-ar-pool-day');
      expect(getMap(latest, 'de_poseidon')?.sourceRef).toBe('community-addon-vpk-de-poseidon');
      expect(getItem(latest, 'weapon_knife_twinblade')?.fieldSources?.killAward).toBe(
        'unverified-twinblade-economy',
      );
      expect(getItem(latest, 'weapon_flashbang')?.carryLimit).toBe(2);
      expect(getItem(latest, 'weapon_hegrenade')?.carryLimit).toBe(1);
      expect(getItem(latest, 'weapon_incgrenade')?.mutuallyExclusiveWith).toEqual([
        'weapon_molotov',
      ]);
      expect(getItem(latest, 'weapon_molotov')?.mutuallyExclusiveWith).toEqual([
        'weapon_incgrenade',
      ]);
      expect(getItem(latest, 'item_kevlar')?.mutuallyExclusiveWith).toEqual([]);
    });
  });

  describe('competitive constants and getLossBonus', () => {
    it('returns objective constants and validates integer consecutiveLosses', () => {
      const rules = getCompetitiveRules(latest);
      expect(rules.constants.startMoney).toBe(800);
      expect(rules.constants.maxMoney).toBe(16000);
      expect(rules.constants.teamPerDeadEnemy).toBe(50);
      expect(rules.constants.grenadeLimitDefault).toBe(1);
      expect(rules.constants.lossBonusTable).toEqual([1400, 1900, 2400, 2900, 3400]);

      expect(() => getLossBonus(latest, -1)).toThrow(RangeError);
      expect(getLossBonus(latest, 0)).toBe(1400);
      expect(getLossBonus(latest, 1)).toBe(1900);
      expect(getLossBonus(latest, 2)).toBe(2400);
      expect(getLossBonus(latest, 3)).toBe(2900);
      expect(getLossBonus(latest, 4)).toBe(3400);
      expect(getLossBonus(latest, 10)).toBe(3400);
      expect(() => getLossBonus(latest, 1.5)).toThrow(RangeError);
      expect(() => getLossBonus(latest, Number.NaN)).toThrow(RangeError);
    });
  });

  describe('4-state resolveSnapshot state machine', () => {
    it('returns exact with matchedBy when revision or gameBuild matches', () => {
      const byBuild = resolveSnapshot({ mode: 'historical', gameBuild: '26879581' });
      expect(byBuild.status).toBe('exact');
      if (byBuild.status === 'exact') {
        expect(byBuild.matchedBy).toBe('gameBuild');
        expect(byBuild.revision).toBe(index.latestRevision);
      }

      const byRev = resolveSnapshot({ mode: 'historical', revision: index.latestRevision });
      expect(byRev.status).toBe('exact');
      if (byRev.status === 'exact') {
        expect(byRev.matchedBy).toBe('revision');
      }
    });

    it('resolves verified December builds to the frozen snapshot without guessing later builds', () => {
      for (const gameBuild of ['27045800', '27215354', '27425232', '27459479']) {
        const result = resolveSnapshot({ mode: 'historical', gameBuild });
        expect(result.status).toBe('exact');
        if (result.status === 'exact') {
          expect(result.snapshot).toBe(latest);
          expect(result.revision).toBe('2026-11-23-build-26879581');
        }
      }
      expect(resolveSnapshot({ mode: 'historical', gameBuild: '27459480' }).status).toBe(
        'known-build-missing',
      );
    });

    it('throws SnapshotNotFoundError when explicit revision does not exist', () => {
      expect(() => resolveSnapshot({ mode: 'historical', revision: 'nonexistent-rev' })).toThrow(
        SnapshotNotFoundError,
      );
      expect(() =>
        resolveSnapshot({
          mode: 'realtime',
          revision: 'nonexistent-rev',
          allowRealtimeFallback: true,
        }),
      ).toThrow(SnapshotNotFoundError);
    });

    it('throws SnapshotConflictError when revision and gameBuild conflict', () => {
      expect(() =>
        resolveSnapshot({
          mode: 'realtime',
          revision: index.latestRevision,
          gameBuild: '99999999',
        }),
      ).toThrow(SnapshotConflictError);
    });

    it('defaults allowRealtimeFallback to false in realtime mode', () => {
      const missingBuild = resolveSnapshot({ mode: 'realtime', gameBuild: '99999999' });
      expect(missingBuild).toEqual({
        status: 'known-build-missing',
        revision: null,
        snapshot: null,
        requestedBuild: '99999999',
      });

      const missingVer = resolveSnapshot({ mode: 'realtime' });
      expect(missingVer).toEqual({
        status: 'unknown',
        reason: 'missing-version',
        revision: null,
        snapshot: null,
      });
    });

    it('returns realtime-fallback only when allowRealtimeFallback is explicitly true', () => {
      const missingBuild = resolveSnapshot({
        mode: 'realtime',
        gameBuild: '99999999',
        allowRealtimeFallback: true,
      });
      expect(missingBuild.status).toBe('realtime-fallback');
      if (missingBuild.status === 'realtime-fallback') {
        expect(missingBuild.reason).toBe('known-build-missing');
        expect(missingBuild.requestedBuild).toBe('99999999');
        expect(missingBuild.snapshot).toBe(latest);
      }

      const missingVer = resolveSnapshot({ mode: 'realtime', allowRealtimeFallback: true });
      expect(missingVer.status).toBe('realtime-fallback');
      if (missingVer.status === 'realtime-fallback') {
        expect(missingVer.reason).toBe('missing-version');
        expect(missingVer.requestedBuild).toBeNull();
      }
    });

    it('returns unknown in historical mode when version is missing or only patchVersion is provided', () => {
      const noVer = resolveSnapshot({ mode: 'historical' });
      expect(noVer).toEqual({
        status: 'unknown',
        reason: 'missing-version',
        revision: null,
        snapshot: null,
      });

      const patchOnly = resolveSnapshot({ mode: 'historical', patchVersion: '1.42.0.1' });
      expect(patchOnly).toEqual({
        status: 'unknown',
        reason: 'patch-version-only',
        revision: null,
        snapshot: null,
        requestedPatchVersion: '1.42.0.1',
      });
    });
  });
});
