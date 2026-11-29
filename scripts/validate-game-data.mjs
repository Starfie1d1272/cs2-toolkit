#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { buildSnapshotOutputs } from './generate-game-data.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

function sortKeysDeep(val) {
  if (Array.isArray(val)) return val.map(sortKeysDeep);
  if (val !== null && typeof val === 'object') {
    const out = {};
    for (const k of Object.keys(val).sort()) {
      out[k] = sortKeysDeep(val[k]);
    }
    return out;
  }
  return val;
}

function sha256Hex(val) {
  const input = typeof val === 'string' ? val : JSON.stringify(sortKeysDeep(val));
  return crypto.createHash('sha256').update(input, 'utf8').digest('hex');
}

function readJson(relPath) {
  return JSON.parse(fs.readFileSync(path.join(ROOT, relPath), 'utf8'));
}

function assert(cond, msg) {
  if (!cond) {
    throw new Error(`Validation failed: ${msg}`);
  }
}

// 1. Determinism check
const expectedFiles = await buildSnapshotOutputs();
for (const [relPath, expectedContent] of Object.entries(expectedFiles)) {
  const absPath = path.join(ROOT, relPath);
  assert(fs.existsSync(absPath), `Missing generated file: ${relPath}`);
  const actualContent = fs.readFileSync(absPath, 'utf8');
  assert(
    actualContent === expectedContent,
    `Generated file out of date (run node scripts/generate-game-data.mjs): ${relPath}`,
  );
}
console.log(`[ok] Determinism check passed (${Object.keys(expectedFiles).length} files)`);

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

// 3. Referential integrity & hash verification
const revisionMap = new Map();
for (const rev of indexData.revisions) {
  assert(!revisionMap.has(rev.revision), `Duplicate revision in index.json: ${rev.revision}`);
  revisionMap.set(rev.revision, rev);
}
assert(
  revisionMap.has(indexData.latestRevision),
  `latestRevision "${indexData.latestRevision}" not found in revisions[]`,
);

for (const [buildId, revId] of Object.entries(indexData.buildMap)) {
  const rev = revisionMap.get(revId);
  assert(rev, `buildMap[${buildId}] points to missing revision ${revId}`);
  assert(
    rev.gameBuilds.includes(buildId),
    `buildMap[${buildId}] -> ${revId}, but ${revId}.gameBuilds does not include ${buildId}`,
  );
}

for (const rev of indexData.revisions) {
  for (const buildId of rev.gameBuilds) {
    assert(
      indexData.buildMap[buildId] === rev.revision,
      `buildMap missing unambiguous entry for ${buildId} -> ${rev.revision}`,
    );
  }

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
  checkSourceRef(
    maps.pools.premierSeasonFive.sourceRef,
    `${baseDir}/maps.json pools.premierSeasonFive`,
  );
  for (const mapId of [
    ...maps.pools.coreMaps,
    ...maps.pools.localActiveDuty.maps,
    ...maps.pools.premierSeasonFive.maps,
  ]) {
    assert(maps.maps[mapId], `Pool references missing map "${mapId}" in ${baseDir}`);
  }

  for (const [mapId, m] of Object.entries(maps.maps)) {
    assert(m.id === mapId, `Map key/id mismatch: ${mapId} vs ${m.id}`);
    checkSourceRef(m.sourceRef, `${baseDir}/maps.json ${mapId}`);
    for (const [f, ref] of Object.entries(m.fieldSources ?? {})) {
      checkSourceRef(ref, `${baseDir}/maps.json ${mapId}.fieldSources.${f}`);
    }
    const { calibrationSha256, ...calRest } = m.calibration;
    assert(sha256Hex(calRest) === calibrationSha256, `calibrationSha256 mismatch for ${mapId}`);
    assert(
      sha256Hex({ calibrationSha256, radarAssets: m.radarAssets }) === m.compatibilitySha256,
      `compatibilitySha256 mismatch for ${mapId}`,
    );
  }

  // Items integrity
  const seenDefIds = new Set();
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
      assert(items.items[ex], `mutuallyExclusiveWith references missing item "${ex}" on ${itemId}`);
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

// 4. Frozen snapshot immutability check against main
function tryGit(args) {
  try {
    return execFileSync('git', args, {
      cwd: ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return null;
  }
}

const baseRef =
  tryGit(['merge-base', 'HEAD', 'main']) ?? tryGit(['merge-base', 'HEAD', 'origin/main']);
if (baseRef) {
  const frozenFilesRaw = tryGit(['ls-tree', '-r', '--name-only', baseRef, 'data/snapshots']);
  const frozenFiles = frozenFilesRaw ? frozenFilesRaw.split('\n').filter(Boolean) : [];
  if (frozenFiles.length > 0) {
    const changedRaw =
      tryGit(['diff', '--name-only', baseRef, 'HEAD', '--', 'data/snapshots']) ?? '';
    const changedSet = new Set(changedRaw.split('\n').filter(Boolean));
    const violations = frozenFiles.filter((f) => changedSet.has(f));
    assert(
      violations.length === 0,
      `Frozen snapshot files from main were modified or deleted: ${violations.join(', ')}`,
    );
    console.log(
      `[ok] Frozen snapshot immutability check passed (${frozenFiles.length} frozen files untouched)`,
    );
  } else {
    console.log('[ok] Frozen snapshot immutability check passed (no prior snapshots on main)');
  }
} else {
  console.log(
    '[warn] Could not resolve main merge-base; skipped frozen snapshot immutability check',
  );
}
