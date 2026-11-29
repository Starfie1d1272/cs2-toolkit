#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import {
  buildIndexAndEmbeddedOutputs,
  buildSingleSnapshotFiles,
  hasCompleteRadarAssets,
} from './generate-game-data.mjs';
import { REPO_ROOT, sha256Hex } from './lib/canonical.mjs';

function readJson(relPath) {
  return JSON.parse(fs.readFileSync(path.join(REPO_ROOT, relPath), 'utf8'));
}

function assert(cond, msg) {
  if (!cond) {
    throw new Error(`Validation failed: ${msg}`);
  }
}

// 1. Determinism check (Step 1: Build 26879581 snapshot; Step 2: index & embedded TS)
const expectedSnapFiles = await buildSingleSnapshotFiles();
const expectedIndexFiles = await buildIndexAndEmbeddedOutputs();
const allExpected = { ...expectedSnapFiles, ...expectedIndexFiles };

for (const [relPath, expectedContent] of Object.entries(allExpected)) {
  const absPath = path.join(REPO_ROOT, relPath);
  assert(fs.existsSync(absPath), `Missing generated file: ${relPath}`);
  const actualContent = fs.readFileSync(absPath, 'utf8');
  assert(
    actualContent === expectedContent,
    `Generated file out of date (run pnpm game-data:generate): ${relPath}`,
  );
}
console.log(`[ok] Determinism check passed (${Object.keys(allExpected).length} files)`);

// 2. JSON Schema validation
const ajv = new Ajv2020({ allErrors: true, strict: true });
addFormats(ajv);

const validateIndex = ajv.compile(readJson('schemas/index.schema.json'));
const validateManifest = ajv.compile(readJson('schemas/manifest.schema.json'));
const validateMaps = ajv.compile(readJson('schemas/maps.schema.json'));
const validateItems = ajv.compile(readJson('schemas/items.schema.json'));
const validateCompetitive = ajv.compile(readJson('schemas/competitive.schema.json'));

function checkSchema(validate, data, label) {
  if (!validate(data)) {
    const errors = (validate.errors ?? [])
      .map((e) => `${e.instancePath || '/'} ${e.message}`)
      .join('; ');
    throw new Error(`Schema validation failed for ${label}: ${errors}`);
  }
}

const indexData = readJson('data/index.json');
checkSchema(validateIndex, indexData, 'data/index.json');

// 3. Referential integrity, buildMap history-correction support, and unambiguity checks
const revisionMap = new Map();
for (const rev of indexData.revisions) {
  assert(!revisionMap.has(rev.revision), `Duplicate revision in index.json: ${rev.revision}`);
  revisionMap.set(rev.revision, rev);
}
assert(
  revisionMap.has(indexData.latestRevision),
  `latestRevision "${indexData.latestRevision}" not found in revisions[]`,
);

// Every buildMap entry must point to a valid revision in index.revisions
// (Corrective revisions may take over buildMap while older revisions remain accessible by explicit revision;
// new builds with identical facts may also append to buildMap pointing to an existing revision.)
for (const [buildId, revId] of Object.entries(indexData.buildMap)) {
  assert(revisionMap.has(revId), `buildMap[${buildId}] points to missing revision "${revId}"`);
}

for (const rev of indexData.revisions) {
  const baseDir = path.posix.join('data', 'snapshots', rev.revision);
  const manifest = readJson(path.posix.join(baseDir, 'manifest.json'));
  const maps = readJson(path.posix.join(baseDir, 'maps.json'));
  const items = readJson(path.posix.join(baseDir, 'items.json'));
  const competitive = readJson(path.posix.join(baseDir, 'competitive.json'));

  checkSchema(validateManifest, manifest, `${baseDir}/manifest.json`);
  checkSchema(validateMaps, maps, `${baseDir}/maps.json`);
  checkSchema(validateItems, items, `${baseDir}/items.json`);
  checkSchema(validateCompetitive, competitive, `${baseDir}/competitive.json`);

  assert(manifest.revision === rev.revision, `manifest.revision mismatch in ${baseDir}`);
  assert(
    manifest.contentSha256 === rev.contentSha256,
    `index vs manifest contentSha256 mismatch in ${baseDir}`,
  );

  const computedContentSha = sha256Hex({ maps, items, competitive });
  assert(
    computedContentSha === manifest.contentSha256,
    `contentSha256 mismatch in ${baseDir}: expected ${computedContentSha}, got ${manifest.contentSha256}`,
  );

  const validSources = new Set(Object.keys(manifest.provenance.sources));
  const checkSourceRef = (ref, ctx) => {
    assert(validSources.has(ref), `Unknown sourceRef "${ref}" at ${ctx}`);
  };

  // Maps integrity
  checkSourceRef(
    maps.pools.localActiveDuty.sourceRef,
    `${baseDir}/maps.json pools.localActiveDuty`,
  );
  checkSourceRef(maps.pools.premier.sourceRef, `${baseDir}/maps.json pools.premier`);
  for (const mapId of [...maps.pools.localActiveDuty.maps, ...maps.pools.premier.maps]) {
    assert(Object.hasOwn(maps.maps, mapId), `Pool references missing map "${mapId}" in ${baseDir}`);
  }

  for (const [mapId, m] of Object.entries(maps.maps)) {
    assert(m.id === mapId, `Map key/id mismatch: ${mapId} vs ${m.id}`);
    checkSourceRef(m.sourceRef, `${baseDir}/maps.json ${mapId}`);
    for (const [f, ref] of Object.entries(m.fieldSources ?? {})) {
      checkSourceRef(ref, `${baseDir}/maps.json ${mapId}.fieldSources.${f}`);
    }
    const { calibrationSha256, ...calRest } = m.calibration;
    assert(sha256Hex(calRest) === calibrationSha256, `calibrationSha256 mismatch for ${mapId}`);

    const expectedCompatSha = hasCompleteRadarAssets(m.calibration, m.radarAssets)
      ? sha256Hex({ calibrationSha256, radarAssets: m.radarAssets })
      : null;
    assert(
      m.compatibilitySha256 === expectedCompatSha,
      `compatibilitySha256 mismatch for ${mapId}: expected ${expectedCompatSha}, got ${m.compatibilitySha256}`,
    );
  }

  // Items integrity & global unambiguity
  const seenDefIds = new Set();
  const seenGsi = new Map();
  const seenDemo = new Map();
  const seenShort = new Map();

  for (const [itemId, it] of Object.entries(items.items)) {
    assert(it.id === itemId, `Item key/id mismatch: ${itemId} vs ${it.id}`);
    checkSourceRef(it.sourceRef, `${baseDir}/items.json ${itemId}`);
    for (const [f, ref] of Object.entries(it.fieldSources ?? {})) {
      checkSourceRef(ref, `${baseDir}/items.json ${itemId}.fieldSources.${f}`);
    }
    if (it.itemDefinitionId !== null) {
      assert(
        !seenDefIds.has(it.itemDefinitionId),
        `Duplicate itemDefinitionId ${it.itemDefinitionId}`,
      );
      seenDefIds.add(it.itemDefinitionId);
    }
    for (const ex of it.mutuallyExclusiveWith) {
      assert(
        Object.hasOwn(items.items, ex),
        `mutuallyExclusiveWith references missing item "${ex}" on ${itemId}`,
      );
    }
    for (const alias of it.aliases.gsi) {
      const k = alias.toLowerCase();
      assert(!seenGsi.has(k), `Duplicate GSI alias "${alias}" on ${itemId} and ${seenGsi.get(k)}`);
      assert(!/^[0-9]+$/.test(k), `Numeric GSI alias "${alias}" is disallowed on ${itemId}`);
      seenGsi.set(k, itemId);
    }
    for (const alias of it.aliases.demo) {
      const k = alias.toLowerCase();
      assert(
        !seenDemo.has(k),
        `Duplicate Demo alias "${alias}" on ${itemId} and ${seenDemo.get(k)}`,
      );
      assert(!/^[0-9]+$/.test(k), `Numeric Demo alias "${alias}" is disallowed on ${itemId}`);
      seenDemo.set(k, itemId);
    }
    for (const alias of it.aliases.short) {
      const k = alias.toLowerCase();
      assert(
        !seenShort.has(k),
        `Duplicate Short alias "${alias}" on ${itemId} and ${seenShort.get(k)}`,
      );
      assert(!/^[0-9]+$/.test(k), `Numeric Short alias "${alias}" is disallowed on ${itemId}`);
      seenShort.set(k, itemId);
    }
  }

  // Competitive integrity
  checkSourceRef(competitive.sourceRef, `${baseDir}/competitive.json`);
  for (const [f, ref] of Object.entries(competitive.fieldSources ?? {})) {
    checkSourceRef(ref, `${baseDir}/competitive.json fieldSources.${f}`);
  }
}
console.log(
  `[ok] Schema, referential integrity, and hash checks passed (${indexData.revisions.length} snapshot(s))`,
);

// 4. Strict Git immutability check against main / PR base ref
function tryGit(args) {
  try {
    return execFileSync('git', args, {
      cwd: REPO_ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return null;
  }
}

const isCI = process.env.CI === 'true' || process.env.GITHUB_ACTIONS === 'true';
const candidateBaseRefs = [
  ...(process.env.GITHUB_BASE_REF
    ? [`origin/${process.env.GITHUB_BASE_REF}`, process.env.GITHUB_BASE_REF]
    : []),
  'main',
  'origin/main',
];

let baseRef = null;
for (const ref of candidateBaseRefs) {
  const mb = tryGit(['merge-base', 'HEAD', ref]);
  if (mb) {
    baseRef = mb;
    break;
  }
}

if (!baseRef) {
  if (isCI) {
    throw new Error(
      'CI frozen snapshot immutability check failed: unable to resolve PR base ref merge-base.',
    );
  }
  console.log(
    '[warn] Could not resolve main merge-base locally; skipped frozen snapshot immutability check',
  );
} else {
  const frozenFilesRaw = tryGit(['ls-tree', '-r', '--name-only', baseRef, 'data/snapshots']);
  const frozenFiles = frozenFilesRaw ? frozenFilesRaw.split('\n').filter(Boolean) : [];
  if (frozenFiles.length > 0) {
    const committedDiffRaw =
      tryGit(['diff', '--name-only', baseRef, 'HEAD', '--', 'data/snapshots']) ?? '';
    const workingDiffRaw = tryGit(['diff', '--name-only', 'HEAD', '--', 'data/snapshots']) ?? '';
    const untrackedOrStagedRaw = tryGit(['status', '--porcelain', '--', 'data/snapshots']) ?? '';
    const porcelainPaths = untrackedOrStagedRaw
      .split('\n')
      .filter(Boolean)
      .map((line) => line.slice(3).trim());

    const changedSet = new Set([
      ...committedDiffRaw.split('\n').filter(Boolean),
      ...workingDiffRaw.split('\n').filter(Boolean),
      ...porcelainPaths,
    ]);
    const violations = frozenFiles.filter((f) => changedSet.has(f));
    assert(
      violations.length === 0,
      `Frozen snapshot files from base ref were modified or deleted: ${violations.join(', ')}`,
    );
    console.log(
      `[ok] Frozen snapshot immutability check passed (${frozenFiles.length} frozen files untouched)`,
    );
  } else {
    console.log('[ok] Frozen snapshot immutability check passed (no prior snapshots on base ref)');
  }
}
