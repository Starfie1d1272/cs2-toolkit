#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { REPO_ROOT, formatWithRootPrettier } from './lib/canonical.mjs';

const BUILD_ID = '26879581';
const SNAPSHOT_DIR = path.join(REPO_ROOT, 'data', 'snapshots', `2026-11-23-build-${BUILD_ID}`);
const ARCHIVE_MANIFEST_PATH = path.join(
  REPO_ROOT,
  'assets',
  'cs2',
  `build-${BUILD_ID}`,
  'assets-manifest.json',
);
const PKG_DIR = path.join(REPO_ROOT, 'packages', 'assets');
const FILES_DIR = path.join(PKG_DIR, 'files');

const archiveManifest = JSON.parse(fs.readFileSync(ARCHIVE_MANIFEST_PATH, 'utf8'));
const mapsSnap = JSON.parse(fs.readFileSync(path.join(SNAPSHOT_DIR, 'maps.json'), 'utf8'));
const itemsSnap = JSON.parse(fs.readFileSync(path.join(SNAPSHOT_DIR, 'items.json'), 'utf8'));

const competitiveMapIds = [
  ...new Set([...mapsSnap.pools.localActiveDuty.maps, ...mapsSnap.pools.premier.maps]),
].sort();

const competitiveMapSet = new Set(competitiveMapIds);

const radarEntries = archiveManifest.assets
  .filter((a) => a.kind === 'radar' && a.role === 'main' && competitiveMapSet.has(a.id))
  .sort((a, b) => a.id.localeCompare(b.id) || String(a.floor).localeCompare(String(b.floor)))
  .map((entry) => {
    const hash12 = entry.outputSha256.slice(0, 12);
    const filePath = `maps/${entry.id}/${entry.floor}.${hash12}.png`;
    return {
      buildId: entry.buildId,
      kind: 'radar',
      id: entry.id,
      role: 'main',
      floor: entry.floor,
      width: entry.width,
      height: entry.height,
      source: entry.source,
      filePath,
      outputSha256: entry.outputSha256,
      geometricTransform: entry.geometricTransform ?? 'none',
      calibrationSha256: entry.calibrationSha256,
      _srcOutputPath: entry.outputPath,
    };
  });

const iconEntries = archiveManifest.assets
  .filter((a) => a.kind === 'icons' && Object.hasOwn(itemsSnap.items, a.id))
  .sort((a, b) => a.id.localeCompare(b.id))
  .map((entry) => {
    const hash12 = entry.outputSha256.slice(0, 12);
    const filePath = `icons/${entry.id}.${hash12}.svg`;
    return {
      buildId: entry.buildId,
      kind: 'icons',
      id: entry.id,
      source: entry.source,
      filePath,
      outputSha256: entry.outputSha256,
      _srcOutputPath: entry.outputPath,
    };
  });

// Rebuild packages/assets/files cleanly
fs.rmSync(FILES_DIR, { recursive: true, force: true });
fs.mkdirSync(FILES_DIR, { recursive: true });

for (const entry of [...radarEntries, ...iconEntries]) {
  const srcPath = path.join(REPO_ROOT, entry._srcOutputPath);
  const destPath = path.join(FILES_DIR, entry.filePath);
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  fs.copyFileSync(srcPath, destPath);
}

const stripInternal = ({ _srcOutputPath, ...rest }) => rest;

const competitiveManifest = {
  schemaVersion: 1,
  profile: 'competitive',
  buildId: BUILD_ID,
  sourceTier: archiveManifest.sourceTier,
  rightsHolder: archiveManifest.rightsHolder,
  coveredByToolkitCodeLicense: archiveManifest.coveredByToolkitCodeLicense,
  maps: radarEntries.map(stripInternal),
  icons: iconEntries.map(stripInternal),
};

fs.writeFileSync(
  path.join(FILES_DIR, 'manifest.json'),
  JSON.stringify(competitiveManifest, null, 2) + '\n',
);
fs.copyFileSync(path.join(REPO_ROOT, 'ASSETS-NOTICE.md'), path.join(FILES_DIR, 'ASSETS-NOTICE.md'));

const manifestTsRaw = `import type { AssetsManifest } from './types.js';

export const BUILD_ID = ${JSON.stringify(BUILD_ID)} as const;

export const COMPETITIVE_MAP_IDS = ${JSON.stringify(competitiveMapIds)} as const;

export const COMPETITIVE_ICON_IDS = ${JSON.stringify(iconEntries.map((i) => i.id))} as const;

export const COMPETITIVE_ASSETS_MANIFEST: AssetsManifest = ${JSON.stringify(competitiveManifest, null, 2)};
`;

const formattedManifestTs = await formatWithRootPrettier(
  'packages/assets/src/manifest.ts',
  manifestTsRaw,
);
fs.writeFileSync(path.join(PKG_DIR, 'src', 'manifest.ts'), formattedManifestTs);

console.log(
  `Generated packages/assets/files and src/manifest.ts: ${competitiveManifest.maps.length} radar PNGs, ${competitiveManifest.icons.length} item SVGs (build ${BUILD_ID}).`,
);
