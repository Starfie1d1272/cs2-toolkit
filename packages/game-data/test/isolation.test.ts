import { describe, expect, it } from 'vitest';
import {
  getItem,
  getLatestSnapshot,
  getLossBonus,
  getMap,
  resolveItemId,
  resolveMapId,
  resolveSnapshot,
  worldToNormalized,
  type GameDataSnapshot,
  type SnapshotRegistry,
} from '../src/index.js';

function createSyntheticSnapshot(opts: {
  revision: string;
  build: string;
  akPrice: number;
  akShortAlias: string;
  miragePosX: number;
  mirageAlias: string;
  lossBonusTable: number[];
}): GameDataSnapshot {
  const base = structuredClone(getLatestSnapshot());
  base.manifest.revision = opts.revision;
  base.manifest.gameBuilds = [opts.build];

  base.items.items.weapon_ak47!.price = opts.akPrice;
  base.items.items.weapon_ak47!.aliases.short = [opts.akShortAlias];

  base.maps.maps.de_mirage!.calibration.posX = opts.miragePosX;
  base.maps.maps.de_mirage!.aliases = [opts.mirageAlias];

  base.competitive.constants.lossBonusTable = opts.lossBonusTable;
  return base;
}

describe('dual synthetic snapshot isolation (zero global state pollution)', () => {
  const snapA = createSyntheticSnapshot({
    revision: 'synth-rev-a',
    build: '1000001',
    akPrice: 2700,
    akShortAlias: 'ak_alpha',
    miragePosX: -3230,
    mirageAlias: 'mirage_alpha',
    lossBonusTable: [1400, 1900, 2400, 2900, 3400],
  });

  const snapB = createSyntheticSnapshot({
    revision: 'synth-rev-b',
    build: '1000002',
    akPrice: 3100,
    akShortAlias: 'ak_beta',
    miragePosX: -4000,
    mirageAlias: 'mirage_beta',
    lossBonusTable: [1500, 2000, 2500, 3000, 3500],
  });

  const registry: SnapshotRegistry = {
    index: {
      schemaVersion: 1,
      latestRevision: 'synth-rev-b',
      revisions: [
        {
          revision: 'synth-rev-a',
          gameBuilds: ['1000001'],
          patchVersions: ['1.0.0.1'],
          clientVersions: ['1000001'],
          effectiveFrom: null,
          contentSha256: 'a'.repeat(64),
        },
        {
          revision: 'synth-rev-b',
          gameBuilds: ['1000002'],
          patchVersions: ['1.0.0.2'],
          clientVersions: ['1000002'],
          effectiveFrom: null,
          contentSha256: 'b'.repeat(64),
        },
      ],
      buildMap: {
        '1000001': 'synth-rev-a',
        '1000002': 'synth-rev-b',
      },
    },
    snapshots: {
      'synth-rev-a': snapA,
      'synth-rev-b': snapB,
    },
  };

  it('alternates between two snapshots with zero cross-version leakage', () => {
    const resA = resolveSnapshot({ mode: 'historical', gameBuild: '1000001' }, registry);
    const resB = resolveSnapshot({ mode: 'historical', gameBuild: '1000002' }, registry);
    expect(resA.status).toBe('exact');
    expect(resB.status).toBe('exact');
    if (resA.status !== 'exact' || resB.status !== 'exact') return;

    // Alternating item price and alias lookups
    expect(getItem(resA.snapshot, 'ak_alpha', 'short')?.price).toBe(2700);
    expect(getItem(resB.snapshot, 'ak_beta', 'short')?.price).toBe(3100);
    expect(resolveItemId(resA.snapshot, 'ak_beta', 'short')).toBeNull();
    expect(resolveItemId(resB.snapshot, 'ak_alpha', 'short')).toBeNull();

    // Alternating map alias and calibration lookups
    expect(resolveMapId(resA.snapshot, 'mirage_alpha')).toBe('de_mirage');
    expect(resolveMapId(resB.snapshot, 'mirage_beta')).toBe('de_mirage');
    expect(resolveMapId(resA.snapshot, 'mirage_beta')).toBeNull();
    expect(resolveMapId(resB.snapshot, 'mirage_alpha')).toBeNull();

    const mapA = getMap(resA.snapshot, 'de_mirage')!;
    const mapB = getMap(resB.snapshot, 'de_mirage')!;
    expect(worldToNormalized({ x: -3230, y: 1713 }, mapA).x).toBe(0);
    expect(worldToNormalized({ x: -4000, y: 1713 }, mapB).x).toBe(0);
    expect(worldToNormalized({ x: -3230, y: 1713 }, mapB).x).not.toBe(0);

    // Alternating loss bonus table lookups
    expect(getLossBonus(resA.snapshot, 0)).toBe(1400);
    expect(getLossBonus(resB.snapshot, 0)).toBe(1500);
    expect(getLossBonus(resA.snapshot, 4)).toBe(3400);
    expect(getLossBonus(resB.snapshot, 4)).toBe(3500);
  });
});
