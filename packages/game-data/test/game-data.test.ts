import { describe, expect, it } from 'vitest';
import {
  SnapshotConflictError,
  classifyMapLayer,
  getCompetitiveRules,
  getItem,
  getLatestSnapshot,
  getLossBonus,
  getMap,
  getMapPools,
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

  it('exposes Build 26879581 as latest snapshot with schemaVersion 1', () => {
    expect(index.schemaVersion).toBe(1);
    expect(latest.manifest.schemaVersion).toBe(1);
    expect(latest.manifest.gameBuilds).toContain('26879581');
    expect(latest.manifest.patchVersions).toContain('1.42.0.1');
    expect(latest.manifest.clientVersions).toContain('2000950');
    expect(latest.manifest.effectiveFrom).toBeNull();
  });

  describe('maps, calibrations, and layer classification', () => {
    const coreMaps = [
      'de_ancient',
      'de_anubis',
      'de_cache',
      'de_dust2',
      'de_inferno',
      'de_mirage',
      'de_nuke',
      'de_overpass',
      'de_train',
      'de_vertigo',
    ];

    it('includes all 10 core maps and de_cbble', () => {
      for (const mapId of [...coreMaps, 'de_cbble']) {
        const map = getMap(latest, mapId);
        expect(map, `Expected map ${mapId}`).not.toBeNull();
        expect(map?.calibration.referenceSize).toBe(1024);
      }
      expect(getMapPools(latest).coreMaps).toEqual(coreMaps);
    });

    it('keeps local mg_active separate from Season Five Premier pool', () => {
      const pools = getMapPools(latest);
      expect(pools.localActiveDuty.maps).toContain('de_vertigo');
      expect(pools.localActiveDuty.maps).not.toContain('de_cache');
      expect(pools.premierSeasonFive.maps).toContain('de_cache');
      expect(pools.premierSeasonFive.maps).toContain('de_anubis');
    });

    it('distinguishes calibration referenceSize (1024) from 2048 radar assets', () => {
      const debris = getMap(latest, 'de_debris');
      expect(debris?.calibration.referenceSize).toBe(1024);
      expect(debris?.radarAssets?.default?.width).toBe(2048);
      expect(debris?.radarAssets?.default?.height).toBe(2048);
    });

    it('resolves map aliases case-insensitively and returns null for unknown maps', () => {
      expect(resolveMapId(latest, 'Mirage')).toBe('de_mirage');
      expect(resolveMapId(latest, 'cobblestone')).toBe('de_cbble');
      expect(resolveMapId(latest, 'd2')).toBe('de_dust2');
      expect(resolveMapId(latest, 'de_nonexistent_xyz')).toBeNull();
    });

    it('projects world coordinates to unclamped 0-1 normalized and reference pixels', () => {
      const dust2 = getMap(latest, 'de_dust2')!;
      // Origin (posX, posY) -> (0, 0)
      expect(
        worldToNormalized({ x: dust2.calibration.posX, y: dust2.calibration.posY }, dust2),
      ).toEqual({
        x: 0,
        y: 0,
      });

      // Center (512, 512) in reference pixels
      const centerWorld = {
        x: dust2.calibration.posX + dust2.calibration.scale * 512,
        y: dust2.calibration.posY - dust2.calibration.scale * 512,
      };
      const norm = worldToNormalized(centerWorld, dust2);
      expect(norm.x).toBeCloseTo(0.5, 10);
      expect(norm.y).toBeCloseTo(0.5, 10);
      expect(normalizedToReferencePixel(norm, dust2)).toEqual({ x: 512, y: 512 });

      // Out-of-bounds is NOT clamped
      const oob = worldToNormalized(
        {
          x: dust2.calibration.posX - dust2.calibration.scale * 100,
          y: dust2.calibration.posY - dust2.calibration.scale * 1200,
        },
        dust2,
      );
      expect(oob.x).toBeLessThan(0);
      expect(oob.y).toBeGreaterThan(1);
    });

    it('classifies dual-layer, single-layer, and unknown Z coordinates', () => {
      const nuke = getMap(latest, 'de_nuke')!;
      const train = getMap(latest, 'de_train')!;
      const vertigo = getMap(latest, 'de_vertigo')!;
      const dust2 = getMap(latest, 'de_dust2')!;

      expect(nuke.calibration.splitZ).toBe(-495);
      expect(train.calibration.splitZ).toBe(-50);
      expect(vertigo.calibration.splitZ).toBe(11700);

      expect(classifyMapLayer(-495, nuke)).toBe('default');
      expect(classifyMapLayer(-496, nuke)).toBe('lower');
      expect(classifyMapLayer(100, dust2)).toBe('single');
      expect(classifyMapLayer(null, nuke)).toBe('unknown');
      expect(classifyMapLayer(undefined, dust2)).toBe('unknown');
      expect(classifyMapLayer(Number.NaN, nuke)).toBe('unknown');
    });

    it('checks radar compatibility by content hash rather than global revision', () => {
      const mirageA = getMap(latest, 'de_mirage')!;
      const mirageB = structuredClone(mirageA);
      expect(isMapRadarCompatible(mirageA, mirageB)).toBe(true);
      mirageB.compatibilitySha256 = '0'.repeat(64);
      expect(isMapRadarCompatible(mirageA, mirageB)).toBe(false);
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

    it('strictly distinguishes 0 vs null for special items', () => {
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
      expect(twinblade.killAward).toBe(1500);

      const knifegg = getItem(latest, 'weapon_knifegg')!;
      expect(knifegg.itemDefinitionId).toBe(41);
      expect(knifegg.buyable).toBe(false);
      expect(knifegg.price).toBeNull();
      expect(knifegg.killAward).toBeNull();
    });

    it('resolves items across valve, gsi, demo, short, and itemDefinitionId without false aliases', () => {
      expect(resolveItemId(latest, 7, 'itemDefinitionId')).toBe('weapon_ak47');
      expect(resolveItemId(latest, 'weapon_m4a1_silencer', 'gsi')).toBe('weapon_m4a1_silencer');
      expect(resolveItemId(latest, 'm4a1_silencer_off', 'demo')).toBe('weapon_m4a1_silencer');
      expect(resolveItemId(latest, 'zeus', 'short')).toBe('weapon_taser');
      expect(resolveItemId(latest, 'ak')).toBe('weapon_ak47');

      // Never conflate fire entity 'inferno' or 'planted_c4' or unknown strings
      expect(resolveItemId(latest, 'inferno')).toBeNull();
      expect(resolveItemId(latest, 'planted_c4')).toBeNull();
      expect(resolveItemId(latest, 'nonexistent_weapon_999')).toBeNull();
    });

    it('encodes grenade limits and mutual exclusions', () => {
      expect(getItem(latest, 'weapon_flashbang')?.carryLimit).toBe(2);
      expect(getItem(latest, 'weapon_hegrenade')?.carryLimit).toBe(1);
      expect(getItem(latest, 'weapon_incgrenade')?.mutuallyExclusiveWith).toEqual([
        'weapon_molotov',
      ]);
      expect(getItem(latest, 'weapon_molotov')?.mutuallyExclusiveWith).toEqual([
        'weapon_incgrenade',
      ]);
      expect(getItem(latest, 'item_kevlar')?.mutuallyExclusiveWith).toEqual(['item_assaultsuit']);
    });
  });

  describe('competitive constants and getLossBonus', () => {
    it('returns objective constants and pure loss bonus lookup', () => {
      const rules = getCompetitiveRules(latest);
      expect(rules.constants.startMoney).toBe(800);
      expect(rules.constants.maxMoney).toBe(16000);
      expect(rules.constants.teamPerDeadEnemy).toBe(50);
      expect(rules.constants.grenadeLimitDefault).toBe(1);
      expect(rules.constants.helmetUpgradeCostWithFullArmor).toBe(350);

      expect(getLossBonus(latest, -1)).toBe(1400);
      expect(getLossBonus(latest, 0)).toBe(1400);
      expect(getLossBonus(latest, 1)).toBe(1900);
      expect(getLossBonus(latest, 2)).toBe(2400);
      expect(getLossBonus(latest, 3)).toBe(2900);
      expect(getLossBonus(latest, 4)).toBe(3400);
      expect(getLossBonus(latest, 10)).toBe(3400);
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

    it('throws SnapshotConflictError when revision and gameBuild conflict', () => {
      expect(() =>
        resolveSnapshot({
          mode: 'realtime',
          revision: index.latestRevision,
          gameBuild: '99999999',
        }),
      ).toThrow(SnapshotConflictError);
    });

    it('returns known-build-missing in historical mode or when fallback is disabled', () => {
      const hist = resolveSnapshot({ mode: 'historical', gameBuild: '99999999' });
      expect(hist).toEqual({
        status: 'known-build-missing',
        revision: null,
        snapshot: null,
        requestedBuild: '99999999',
      });

      const rtNoFallback = resolveSnapshot({
        mode: 'realtime',
        gameBuild: '99999999',
        allowRealtimeFallback: false,
      });
      expect(rtNoFallback.status).toBe('known-build-missing');
      expect(rtNoFallback.snapshot).toBeNull();
    });

    it('returns realtime-fallback in realtime mode when build is missing or omitted', () => {
      const missingBuild = resolveSnapshot({ mode: 'realtime', gameBuild: '99999999' });
      expect(missingBuild.status).toBe('realtime-fallback');
      if (missingBuild.status === 'realtime-fallback') {
        expect(missingBuild.reason).toBe('known-build-missing');
        expect(missingBuild.requestedBuild).toBe('99999999');
        expect(missingBuild.snapshot).toBe(latest);
      }

      const missingVer = resolveSnapshot({ mode: 'realtime' });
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
