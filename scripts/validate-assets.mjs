#!/usr/bin/env node
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { buildExpectedAssetsOutputs } from './generate-assets.mjs';
import { REPO_ROOT } from './lib/canonical.mjs';

function readJson(relPath) {
  return JSON.parse(fs.readFileSync(path.join(REPO_ROOT, relPath), 'utf8'));
}

function assert(cond, msg) {
  if (!cond) {
    throw new Error(`Assets validation failed: ${msg}`);
  }
}

function listFilesRelative(dir, prefix = '') {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...listFilesRelative(full, rel));
    } else if (entry.isFile()) {
      out.push(rel);
    }
  }
  return out.sort();
}

const constants = readJson('packages/assets/constants.json');
const schema = readJson('schemas/assets-manifest.schema.json');
const manifest = readJson(`assets/cs2/build-${constants.buildId}/assets-manifest.json`);
const dataIndex = readJson('data/index.json');
const revision = dataIndex.buildMap[constants.buildId];
assert(
  revision,
  `data/index.json buildMap has no snapshot revision for build ${constants.buildId}`,
);
const mapsSnap = readJson(`data/snapshots/${revision}/maps.json`);
const itemsSnap = readJson(`data/snapshots/${revision}/items.json`);

const ajv = new Ajv2020({ allErrors: true, strict: false });
addFormats(ajv);
const validate = ajv.compile(schema);

if (!validate(manifest)) {
  const details = (validate.errors ?? [])
    .slice(0, 10)
    .map((e) => `${e.instancePath || '/'} ${e.message}`)
    .join('; ');
  throw new Error(`Schema validation failed for assets-manifest.json: ${details}`);
}

assert(manifest.coveredByToolkitCodeLicense === false, 'coveredByToolkitCodeLicense must be false');

const seenPaths = new Set();
for (const entry of manifest.assets) {
  assert(entry.buildId === manifest.buildId, `buildId mismatch on ${entry.outputPath}`);
  assert(!seenPaths.has(entry.outputPath), `Duplicate outputPath: ${entry.outputPath}`);
  seenPaths.add(entry.outputPath);

  const absPath = path.join(REPO_ROOT, entry.outputPath);
  assert(fs.existsSync(absPath), `Missing asset file: ${entry.outputPath}`);
  const bytes = fs.readFileSync(absPath);
  const actualSha = crypto.createHash('sha256').update(bytes).digest('hex');
  assert(
    actualSha === entry.outputSha256,
    `SHA-256 mismatch for ${entry.outputPath}: expected ${entry.outputSha256}, got ${actualSha}`,
  );

  if (entry.kind === 'radar') {
    assert(
      entry.geometricTransform === 'none',
      `Expected geometricTransform: "none" on ${entry.outputPath}`,
    );
  }
}

// Verify the competitive map set and its main layers align 100% with the bound build snapshot
const competitiveMaps = [
  ...new Set([...mapsSnap.pools.localActiveDuty.maps, ...mapsSnap.pools.premier.maps]),
].sort();
assert(competitiveMaps.length > 0, 'Expected a non-empty competitive map set from snapshot pools');

let expectedLayerCount = 0;
for (const mapId of competitiveMaps) {
  const gdMap = mapsSnap.maps[mapId];
  assert(gdMap, `Missing competitive map in game-data: ${mapId}`);
  expectedLayerCount += gdMap.calibration.splitZ !== null ? 2 : 1;
}

let competitiveLayerCount = 0;
for (const mapId of competitiveMaps) {
  const gdMap = mapsSnap.maps[mapId];
  assert(gdMap, `Missing competitive map in game-data: ${mapId}`);
  const requiredFloors = gdMap.calibration.splitZ !== null ? ['default', 'lower'] : ['default'];

  for (const floor of requiredFloors) {
    competitiveLayerCount += 1;
    const gdFloor = gdMap.radarAssets?.[floor];
    assert(gdFloor, `Missing game-data radarAssets.${floor} for ${mapId}`);

    const matches = manifest.assets.filter(
      (a) => a.kind === 'radar' && a.role === 'main' && a.id === mapId && a.floor === floor,
    );
    assert(
      matches.length === 1,
      `Expected exactly 1 role="main" radar entry for ${mapId}/${floor}, found ${matches.length}`,
    );
    const asset = matches[0];
    assert(
      asset.width === 1024 && asset.height === 1024,
      `Expected 1024x1024 for ${mapId}/${floor}`,
    );
    assert(
      asset.source.sha256 === gdFloor.vtexSha256,
      `vtexSha256 mismatch for ${mapId}/${floor}: manifest ${asset.source.sha256} vs game-data ${gdFloor.vtexSha256}`,
    );
    assert(
      asset.calibrationSha256 === gdMap.calibration.calibrationSha256,
      `calibrationSha256 mismatch for ${mapId}/${floor}`,
    );
  }
}
assert(
  competitiveLayerCount === expectedLayerCount,
  `Expected ${expectedLayerCount} competitive main layers, got ${competitiveLayerCount}`,
);

// Verify exact set equality of RADAR_CORE_ICON_IDS between constants.json and types.ts
const typesTs = fs.readFileSync(
  path.join(REPO_ROOT, 'packages', 'assets', 'src', 'types.ts'),
  'utf8',
);
const coreTupleMatch = /export const RADAR_CORE_ICON_IDS = \[([\s\S]*?)\] as const;/.exec(typesTs);
assert(
  coreTupleMatch,
  'Could not locate RADAR_CORE_ICON_IDS tuple in packages/assets/src/types.ts',
);
const typesCoreIcons = [...coreTupleMatch[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
assert(
  JSON.stringify(typesCoreIcons) === JSON.stringify(constants.radarCoreIconIds),
  `RADAR_CORE_ICON_IDS in types.ts (${typesCoreIcons.join(', ')}) does not match constants.json (${constants.radarCoreIconIds.join(', ')})`,
);
for (const iconId of constants.radarCoreIconIds) {
  assert(
    Object.hasOwn(itemsSnap.items, iconId),
    `Core icon missing from game-data items: ${iconId}`,
  );
  const match = manifest.assets.find((a) => a.kind === 'icons' && a.id === iconId);
  assert(match, `Core icon missing from assets-manifest: ${iconId}`);
}

// Item #6: Deterministic generation consistency check (archive -> packages/assets/files & src/manifest.ts)
const expected = await buildExpectedAssetsOutputs();
const filesDir = path.join(REPO_ROOT, 'packages', 'assets', 'files');

const actualManifestJson = fs.readFileSync(path.join(filesDir, 'manifest.json'), 'utf8');
assert(
  actualManifestJson === expected.manifestJsonText,
  'packages/assets/files/manifest.json drifted from deterministic generator output; run pnpm assets:generate.',
);

const actualManifestTs = fs.readFileSync(
  path.join(REPO_ROOT, 'packages', 'assets', 'src', 'manifest.ts'),
  'utf8',
);
assert(
  actualManifestTs === expected.manifestTsText,
  'packages/assets/src/manifest.ts drifted from deterministic generator output; run pnpm assets:generate.',
);

const actualNotice = fs.readFileSync(path.join(filesDir, 'ASSETS-NOTICE.md'));
const rootNotice = fs.readFileSync(path.join(REPO_ROOT, 'ASSETS-NOTICE.md'));
assert(
  actualNotice.equals(rootNotice),
  'packages/assets/files/ASSETS-NOTICE.md differs from root ASSETS-NOTICE.md; run pnpm assets:generate.',
);

const expectedRelFiles = [
  'ASSETS-NOTICE.md',
  'manifest.json',
  ...expected.copies.map((c) => c.destRelPath),
].sort();
const actualRelFiles = listFilesRelative(filesDir);
assert(
  JSON.stringify(actualRelFiles) === JSON.stringify(expectedRelFiles),
  'packages/assets/files/ file set drifted from deterministic generator output; run pnpm assets:generate.',
);

for (const copy of expected.copies) {
  const actualHash = crypto
    .createHash('sha256')
    .update(fs.readFileSync(path.join(filesDir, copy.destRelPath)))
    .digest('hex');
  assert(
    actualHash === copy.outputSha256,
    `Copied file hash mismatch in packages/assets/files/${copy.destRelPath}`,
  );
}

console.log(
  `Assets validation passed: ${manifest.assets.length} archive entries verified, ${competitiveMaps.length} competitive maps (${competitiveLayerCount} main layers) 100% aligned with game-data, deterministic packages/assets outputs verified.`,
);
