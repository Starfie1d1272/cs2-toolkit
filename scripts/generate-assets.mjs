#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { REPO_ROOT, formatWithRootPrettier } from './lib/canonical.mjs';

const CONSTANTS_PATH = path.join(REPO_ROOT, 'packages', 'assets', 'constants.json');
const CONSTANTS = JSON.parse(fs.readFileSync(CONSTANTS_PATH, 'utf8'));
const BUILD_ID = CONSTANTS.buildId;
const DATA_INDEX = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'data', 'index.json'), 'utf8'));
const REVISION = DATA_INDEX.buildMap[BUILD_ID];
if (!REVISION) {
  throw new Error(`data/index.json buildMap has no snapshot revision for build ${BUILD_ID}.`);
}
const SNAPSHOT_DIR = path.join(REPO_ROOT, 'data', 'snapshots', REVISION);
const ARCHIVE_MANIFEST_PATH = path.join(
  REPO_ROOT,
  'assets',
  'cs2',
  `build-${BUILD_ID}`,
  'assets-manifest.json',
);
const PKG_DIR = path.join(REPO_ROOT, 'packages', 'assets');
const FILES_DIR = path.join(PKG_DIR, 'files');

export async function buildExpectedAssetsOutputs() {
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

  const manifestJsonText = await formatWithRootPrettier(
    'packages/assets/files/manifest.json',
    JSON.stringify(competitiveManifest, null, 2) + '\n',
  );

  const manifestTsRaw = `import type { AssetsManifest } from './types.js';

export const BUILD_ID = ${JSON.stringify(BUILD_ID)} as const;

export const COMPETITIVE_MAP_IDS = ${JSON.stringify(competitiveMapIds)} as const;

export const COMPETITIVE_ICON_IDS = ${JSON.stringify(iconEntries.map((i) => i.id))} as const;

export const COMPETITIVE_ASSETS_MANIFEST: AssetsManifest = ${JSON.stringify(competitiveManifest, null, 2)};
`;

  const manifestTsText = await formatWithRootPrettier(
    'packages/assets/src/manifest.ts',
    manifestTsRaw,
  );

  return {
    competitiveManifest,
    manifestJsonText,
    manifestTsText,
    copies: [...radarEntries, ...iconEntries].map((e) => ({
      srcRelPath: e._srcOutputPath,
      destRelPath: e.filePath,
      outputSha256: e.outputSha256,
    })),
  };
}

async function main() {
  const { competitiveManifest, manifestJsonText, manifestTsText, copies } =
    await buildExpectedAssetsOutputs();

  fs.rmSync(FILES_DIR, { recursive: true, force: true });
  fs.mkdirSync(FILES_DIR, { recursive: true });

  for (const item of copies) {
    const srcPath = path.join(REPO_ROOT, item.srcRelPath);
    const destPath = path.join(FILES_DIR, item.destRelPath);
    fs.mkdirSync(path.dirname(destPath), { recursive: true });
    fs.copyFileSync(srcPath, destPath);
  }

  fs.writeFileSync(path.join(FILES_DIR, 'manifest.json'), manifestJsonText);
  fs.copyFileSync(
    path.join(REPO_ROOT, 'ASSETS-NOTICE.md'),
    path.join(FILES_DIR, 'ASSETS-NOTICE.md'),
  );
  fs.writeFileSync(path.join(PKG_DIR, 'src', 'manifest.ts'), manifestTsText);

  console.log(
    `Generated packages/assets/files and src/manifest.ts: ${competitiveManifest.maps.length} radar PNGs, ${competitiveManifest.icons.length} item SVGs (build ${BUILD_ID}).`,
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
