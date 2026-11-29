#!/usr/bin/env node
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { REPO_ROOT } from './lib/canonical.mjs';

function readJson(relPath) {
  return JSON.parse(fs.readFileSync(path.join(REPO_ROOT, relPath), 'utf8'));
}

function assert(cond, msg) {
  if (!cond) {
    throw new Error(`Assets validation failed: ${msg}`);
  }
}

const schema = readJson('schemas/assets-manifest.schema.json');
const manifest = readJson('assets/cs2/build-26879581/assets-manifest.json');
const mapsSnap = readJson('data/snapshots/2026-11-23-build-26879581/maps.json');
const itemsSnap = readJson('data/snapshots/2026-11-23-build-26879581/items.json');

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

// Verify 10 competitive maps (13 main layers) align 100% with game-data@0.1.1 maps.json
const competitiveMaps = [
  ...new Set([...mapsSnap.pools.localActiveDuty.maps, ...mapsSnap.pools.premier.maps]),
].sort();
assert(
  competitiveMaps.length === 10,
  `Expected 10 competitive maps, got ${competitiveMaps.length}`,
);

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
  competitiveLayerCount === 13,
  `Expected 13 competitive main layers, got ${competitiveLayerCount}`,
);

// Verify all 7 RADAR_CORE_ICON_IDS exist in manifest & game-data items
const coreIcons = [
  'weapon_smokegrenade',
  'weapon_flashbang',
  'weapon_hegrenade',
  'weapon_decoy',
  'weapon_molotov',
  'weapon_incgrenade',
  'weapon_c4',
];
for (const iconId of coreIcons) {
  assert(
    Object.hasOwn(itemsSnap.items, iconId),
    `Core icon missing from game-data items: ${iconId}`,
  );
  const match = manifest.assets.find((a) => a.kind === 'icons' && a.id === iconId);
  assert(match, `Core icon missing from assets-manifest: ${iconId}`);
}

console.log(
  `Assets validation passed: ${manifest.assets.length} archive entries verified, ${competitiveMaps.length} competitive maps (${competitiveLayerCount} main layers) 100% aligned with game-data.`,
);
