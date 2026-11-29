import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildIndexAndEmbeddedOutputs,
  buildSingleSnapshotFiles,
} from '../../../scripts/generate-game-data.mjs';
import { sha256Hex } from '../../../scripts/lib/canonical.mjs';
import {
  getItem,
  getLatestSnapshot,
  getLossBonus,
  getMap,
  resolveItemId,
  resolveMapId,
  worldToNormalized,
} from '../src/index.js';
import { resolveSnapshotWithRegistry, type SnapshotRegistry } from '../src/resolve.js';
import type { GameDataIndex, GameDataSnapshot } from '../src/types.js';

function createSyntheticSnapshot(opts: {
  revision: string;
  build: string;
  akPrice: number;
  akShortAlias: string;
  miragePosX: number;
  mirageAlias: string;
  lossBonusTable: number[];
}): GameDataSnapshot {
  const base = structuredClone(getLatestSnapshot()) as unknown as {
    manifest: { revision: string; gameBuilds: string[]; contentSha256: string };
    items: { items: { weapon_ak47: { price: number; aliases: { short: string[] } } } };
    maps: { maps: { de_mirage: { calibration: { posX: number }; aliases: string[] } } };
    competitive: { constants: { lossBonusTable: number[] } };
  };
  base.manifest.revision = opts.revision;
  base.manifest.gameBuilds = [opts.build];

  base.items.items.weapon_ak47.price = opts.akPrice;
  base.items.items.weapon_ak47.aliases.short = [opts.akShortAlias];

  base.maps.maps.de_mirage.calibration.posX = opts.miragePosX;
  base.maps.maps.de_mirage.aliases = [opts.mirageAlias];

  base.competitive.constants.lossBonusTable = opts.lossBonusTable;
  base.manifest.contentSha256 = sha256Hex({
    maps: base.maps,
    items: base.items,
    competitive: base.competitive,
  });
  return base as unknown as GameDataSnapshot;
}

describe('multi-snapshot isolation and corrective buildMap takeover', () => {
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
    build: '1000001',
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
          contentSha256: snapA.manifest.contentSha256,
        },
        {
          revision: 'synth-rev-b',
          gameBuilds: ['1000001'],
          patchVersions: ['1.0.0.1'],
          clientVersions: ['1000001'],
          effectiveFrom: null,
          contentSha256: snapB.manifest.contentSha256,
        },
      ],
      buildMap: {
        '1000001': 'synth-rev-b',
        '1000002': 'synth-rev-b',
      },
    },
    snapshots: {
      'synth-rev-a': snapA,
      'synth-rev-b': snapB,
    },
  };

  it('alternates between two snapshots with zero cross-version leakage', () => {
    const resA = resolveSnapshotWithRegistry(
      { mode: 'historical', revision: 'synth-rev-a' },
      registry,
    );
    const resB = resolveSnapshotWithRegistry(
      { mode: 'historical', gameBuild: '1000001' },
      registry,
    );
    const resB2 = resolveSnapshotWithRegistry(
      { mode: 'historical', gameBuild: '1000002' },
      registry,
    );

    expect(resA.status).toBe('exact');
    expect(resB.status).toBe('exact');
    expect(resB2.status).toBe('exact');
    if (resA.status !== 'exact' || resB.status !== 'exact' || resB2.status !== 'exact') return;

    expect(resA.revision).toBe('synth-rev-a');
    expect(resB.revision).toBe('synth-rev-b');
    expect(resB2.revision).toBe('synth-rev-b');

    expect(getItem(resA.snapshot, 'ak_alpha', 'short')?.price).toBe(2700);
    expect(getItem(resB.snapshot, 'ak_beta', 'short')?.price).toBe(3100);
    expect(resolveItemId(resA.snapshot, 'ak_beta', 'short')).toBeNull();
    expect(resolveItemId(resB.snapshot, 'ak_alpha', 'short')).toBeNull();

    expect(resolveMapId(resA.snapshot, 'mirage_alpha')).toBe('de_mirage');
    expect(resolveMapId(resB.snapshot, 'mirage_beta')).toBe('de_mirage');
    expect(resolveMapId(resA.snapshot, 'mirage_beta')).toBeNull();
    expect(resolveMapId(resB.snapshot, 'mirage_alpha')).toBeNull();

    const mapA = getMap(resA.snapshot, 'de_mirage')!;
    const mapB = getMap(resB.snapshot, 'de_mirage')!;
    expect(worldToNormalized({ x: -3230, y: 1713 }, mapA.calibration).x).toBe(0);
    expect(worldToNormalized({ x: -4000, y: 1713 }, mapB.calibration).x).toBe(0);

    expect(getLossBonus(resA.snapshot, 0)).toBe(1400);
    expect(getLossBonus(resB.snapshot, 0)).toBe(1500);
  });

  it('runs end-to-end two-step generator pipeline with valid contentSha256 and resolves both snapshots', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs2-toolkit-e2e-'));
    try {
      const snapshotsDir = path.join(tmpDir, 'data', 'snapshots');

      const files1 = await buildSingleSnapshotFiles({ revision: '2026-11-23-build-26879581' });
      const files2 = await buildSingleSnapshotFiles({ revision: '2026-11-24-build-26879581-r2' });

      for (const [relPath, content] of Object.entries({ ...files1, ...files2 })) {
        const abs = path.join(tmpDir, relPath);
        fs.mkdirSync(path.dirname(abs), { recursive: true });
        fs.writeFileSync(abs, content, 'utf8');
      }

      // Mutate r2 snapshot and recompute its manifest.contentSha256 to keep it valid
      const r2Dir = path.join(snapshotsDir, '2026-11-24-build-26879581-r2');
      const r2Manifest = JSON.parse(fs.readFileSync(path.join(r2Dir, 'manifest.json'), 'utf8'));
      const r2Maps = JSON.parse(fs.readFileSync(path.join(r2Dir, 'maps.json'), 'utf8'));
      const r2Items = JSON.parse(fs.readFileSync(path.join(r2Dir, 'items.json'), 'utf8'));
      const r2Comp = JSON.parse(fs.readFileSync(path.join(r2Dir, 'competitive.json'), 'utf8'));
      r2Items.items.weapon_ak47.price = 2850;
      r2Manifest.contentSha256 = sha256Hex({ maps: r2Maps, items: r2Items, competitive: r2Comp });
      fs.writeFileSync(path.join(r2Dir, 'items.json'), JSON.stringify(r2Items, null, 2));
      fs.writeFileSync(path.join(r2Dir, 'manifest.json'), JSON.stringify(r2Manifest, null, 2));

      const indexOutputs = await buildIndexAndEmbeddedOutputs({
        snapshotsDir,
        indexPath: path.join(tmpDir, 'data', 'index.json'),
        buildMap: { '26879581': '2026-11-24-build-26879581-r2' },
        latestRevision: '2026-11-24-build-26879581-r2',
      });

      const generatedIndex = JSON.parse(indexOutputs['data/index.json']) as GameDataIndex;
      expect(generatedIndex.revisions.map((r) => r.revision)).toEqual([
        '2026-11-23-build-26879581',
        '2026-11-24-build-26879581-r2',
      ]);
      expect(generatedIndex.revisions[0]!.contentSha256).not.toBe(
        generatedIndex.revisions[1]!.contentSha256,
      );

      // Load both snapshots from disk alongside generated index into resolveSnapshotWithRegistry
      const loadSnap = (rev: string): GameDataSnapshot => {
        const d = path.join(snapshotsDir, rev);
        return {
          manifest: JSON.parse(fs.readFileSync(path.join(d, 'manifest.json'), 'utf8')),
          maps: JSON.parse(fs.readFileSync(path.join(d, 'maps.json'), 'utf8')),
          items: JSON.parse(fs.readFileSync(path.join(d, 'items.json'), 'utf8')),
          competitive: JSON.parse(fs.readFileSync(path.join(d, 'competitive.json'), 'utf8')),
        };
      };
      const e2eRegistry: SnapshotRegistry = {
        index: generatedIndex,
        snapshots: {
          '2026-11-23-build-26879581': loadSnap('2026-11-23-build-26879581'),
          '2026-11-24-build-26879581-r2': loadSnap('2026-11-24-build-26879581-r2'),
        },
      };

      const r1 = resolveSnapshotWithRegistry(
        { mode: 'historical', revision: '2026-11-23-build-26879581' },
        e2eRegistry,
      );
      const r2 = resolveSnapshotWithRegistry(
        { mode: 'historical', gameBuild: '26879581' },
        e2eRegistry,
      );
      expect(r1.status).toBe('exact');
      expect(r2.status).toBe('exact');
      if (r1.status !== 'exact' || r2.status !== 'exact') return;
      expect(getItem(r1.snapshot, 'weapon_ak47')?.price).toBe(2700);
      expect(getItem(r2.snapshot, 'weapon_ak47')?.price).toBe(2850);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
