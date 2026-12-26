#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import {
  buildCatalogOutput,
  buildIndexAndEmbeddedOutputs,
  buildSingleSnapshotFiles,
  hasCompleteRadarAssets,
  readVerifiedBuildAliases,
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

function runGit(args) {
  return execFileSync('git', args, {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

function refExists(ref) {
  try {
    execFileSync('git', ['rev-parse', '--verify', '--quiet', ref], {
      cwd: REPO_ROOT,
      stdio: 'ignore',
    });
    return true;
  } catch {
    return false;
  }
}

function resolveBaselineCommit() {
  const isCI = process.env.CI === 'true' || process.env.GITHUB_ACTIONS === 'true';

  if (isCI) {
    if (process.env.GITHUB_EVENT_NAME === 'pull_request' && process.env.GITHUB_BASE_REF) {
      const target = `origin/${process.env.GITHUB_BASE_REF}`;
      return runGit(['merge-base', 'HEAD', target]);
    }
    if (process.env.GITHUB_EVENT_NAME === 'push') {
      const before = process.env.GITHUB_EVENT_BEFORE;
      if (before && !/^0+$/.test(before) && refExists(before)) {
        return before;
      }
      if (refExists('HEAD^')) {
        return runGit(['rev-parse', 'HEAD^']);
      }
    }
    throw new Error('CI baseline resolution failed: unable to determine trusted base commit.');
  }

  for (const ref of ['main', 'origin/main']) {
    if (refExists(ref)) {
      return runGit(['merge-base', 'HEAD', ref]);
    }
  }
  return null;
}

// 1. Resolve baseline commit & frozen snapshots
const baseCommit = resolveBaselineCommit();
const frozenSnapshots = new Set();
const frozenFiles = [];

if (baseCommit) {
  const lsOut = runGit(['ls-tree', '-r', '--name-only', baseCommit, 'data/snapshots']);
  for (const file of lsOut ? lsOut.split('\n').filter(Boolean) : []) {
    frozenFiles.push(file);
    const parts = file.split('/');
    if (parts.length >= 3 && parts[2]) {
      frozenSnapshots.add(parts[2]);
    }
  }

  if (frozenFiles.length > 0) {
    const committedDiff = runGit([
      'diff',
      '--name-only',
      baseCommit,
      'HEAD',
      '--',
      'data/snapshots',
    ]);
    const workingDiff = runGit(['diff', '--name-only', 'HEAD', '--', 'data/snapshots']);
    const statusOut = runGit(['status', '--porcelain', '--', 'data/snapshots']);
    const porcelainPaths = statusOut
      ? statusOut
          .split('\n')
          .filter(Boolean)
          .map((line) => line.slice(3).trim())
      : [];

    const changedSet = new Set([
      ...(committedDiff ? committedDiff.split('\n').filter(Boolean) : []),
      ...(workingDiff ? workingDiff.split('\n').filter(Boolean) : []),
      ...porcelainPaths,
    ]);
    const violations = frozenFiles.filter((f) => changedSet.has(f));
    assert(
      violations.length === 0,
      `Frozen snapshot files from baseline were modified or deleted: ${violations.join(', ')}`,
    );
    console.log(
      `[ok] Frozen snapshot immutability check passed (${frozenSnapshots.size} snapshot(s), ${frozenFiles.length} file(s))`,
    );
  } else {
    console.log('[ok] Frozen snapshot immutability check passed (no prior snapshots on baseline)');
  }
} else {
  console.log(
    '[warn] Local main/origin/main not found; skipped frozen snapshot immutability check',
  );
}

// 2. Determinism check:
// - Candidate snapshots (not yet frozen on main) are verified against Step 1 generator
// - Index & embedded TS (Step 2) are always verified against data/snapshots/*
const indexData = readJson('data/index.json');
const candidateRevisions = indexData.revisions
  .map((r) => r.revision)
  .filter((rev) => !frozenSnapshots.has(rev));

if (candidateRevisions.includes('2026-11-23-build-26879581')) {
  const expectedSnapFiles = await buildSingleSnapshotFiles({
    revision: '2026-11-23-build-26879581',
  });
  for (const [relPath, expectedContent] of Object.entries(expectedSnapFiles)) {
    const absPath = path.join(REPO_ROOT, relPath);
    assert(fs.existsSync(absPath), `Missing candidate snapshot file: ${relPath}`);
    assert(
      fs.readFileSync(absPath, 'utf8') === expectedContent,
      `Candidate snapshot out of date (run pnpm game-data:generate): ${relPath}`,
    );
  }
}

const expectedIndexFiles = await buildIndexAndEmbeddedOutputs();
for (const [relPath, expectedContent] of Object.entries(expectedIndexFiles)) {
  const absPath = path.join(REPO_ROOT, relPath);
  assert(fs.existsSync(absPath), `Missing generated file: ${relPath}`);
  assert(
    fs.readFileSync(absPath, 'utf8') === expectedContent,
    `Generated index/embedded file out of date (run pnpm game-data:generate -- --index-only): ${relPath}`,
  );
}
console.log(
  `[ok] Determinism check passed (${candidateRevisions.length} candidate snapshot(s), ${frozenSnapshots.size} frozen snapshot(s))`,
);

// 2b. SDK-level display catalog: structure completeness + deterministic generation
const catalog = readJson('data/catalog.json');
assert(catalog.schemaVersion === 1, 'data/catalog.json must declare schemaVersion 1');
assert(
  JSON.stringify(Object.keys(catalog).sort()) ===
    JSON.stringify(['extraDemoAliases', 'itemDisplayNames', 'mapDisplayNames', 'schemaVersion']),
  `data/catalog.json must declare exactly schemaVersion, mapDisplayNames, itemDisplayNames and extraDemoAliases, got: ${Object.keys(catalog).join(', ')}`,
);

function assertPlainObject(value, label) {
  assert(
    typeof value === 'object' && value !== null && !Array.isArray(value),
    `${label} must be a JSON object`,
  );
}

function assertStringMap(value, label) {
  assertPlainObject(value, label);
  const entries = Object.entries(value);
  assert(entries.length > 0, `${label} must not be empty`);
  for (const [key, text] of entries) {
    assert(key.length > 0, `${label} contains an empty key`);
    assert(
      typeof text === 'string' && text.length > 0,
      `${label}.${key} must be a non-empty string`,
    );
  }
}

assertPlainObject(catalog.mapDisplayNames, 'data/catalog.json mapDisplayNames');
assertPlainObject(catalog.itemDisplayNames, 'data/catalog.json itemDisplayNames');
assert(
  JSON.stringify(Object.keys(catalog.mapDisplayNames).sort()) === JSON.stringify(['zh-CN']),
  'data/catalog.json mapDisplayNames must declare exactly the "zh-CN" locale',
);
assert(
  JSON.stringify(Object.keys(catalog.itemDisplayNames).sort()) === JSON.stringify(['en', 'zh-CN']),
  'data/catalog.json itemDisplayNames must declare exactly the "en" and "zh-CN" locales',
);
assertStringMap(catalog.mapDisplayNames['zh-CN'], 'data/catalog.json mapDisplayNames.zh-CN');
assertStringMap(catalog.itemDisplayNames.en, 'data/catalog.json itemDisplayNames.en');
assertStringMap(catalog.itemDisplayNames['zh-CN'], 'data/catalog.json itemDisplayNames.zh-CN');
assertStringMap(catalog.extraDemoAliases, 'data/catalog.json extraDemoAliases');

const expectedCatalogFiles = await buildCatalogOutput();
for (const [relPath, expectedContent] of Object.entries(expectedCatalogFiles)) {
  const absPath = path.join(REPO_ROOT, relPath);
  assert(fs.existsSync(absPath), `Missing generated file: ${relPath}`);
  assert(
    fs.readFileSync(absPath, 'utf8') === expectedContent,
    `Generated display catalog out of date (run pnpm game-data:generate): ${relPath}`,
  );
}
console.log('[ok] Display catalog structure and deterministic generation check passed');

// 3. JSON Schema validation & referential integrity for ALL snapshots (frozen + candidate)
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

checkSchema(validateIndex, indexData, 'data/index.json');

const revisionMap = new Map();
for (const rev of indexData.revisions) {
  assert(!revisionMap.has(rev.revision), `Duplicate revision in index.json: ${rev.revision}`);
  revisionMap.set(rev.revision, rev);
}
assert(
  revisionMap.has(indexData.latestRevision),
  `latestRevision "${indexData.latestRevision}" not found in revisions[]`,
);

// Validate buildMap format and verified evidence backing
const verifiedAliases = readVerifiedBuildAliases();
for (const [buildId, revId] of Object.entries(indexData.buildMap)) {
  assert(/^[0-9]+$/.test(buildId), `Invalid gameBuild key "${buildId}" in buildMap`);
  const targetRev = revisionMap.get(revId);
  assert(targetRev, `buildMap[${buildId}] points to missing revision "${revId}"`);
  assert(
    targetRev.gameBuilds.includes(buildId) || verifiedAliases.get(buildId) === revId,
    `buildMap[${buildId}] -> "${revId}" lacks extraction or compatibility evidence`,
  );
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
  assert(
    JSON.stringify(manifest.gameBuilds) === JSON.stringify(rev.gameBuilds),
    `index vs manifest gameBuilds mismatch in ${baseDir}`,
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

  checkSourceRef(competitive.sourceRef, `${baseDir}/competitive.json`);
  for (const [f, ref] of Object.entries(competitive.fieldSources ?? {})) {
    checkSourceRef(ref, `${baseDir}/competitive.json fieldSources.${f}`);
  }
}
console.log(
  `[ok] Schema, referential integrity, and hash checks passed (${indexData.revisions.length} snapshot(s))`,
);
