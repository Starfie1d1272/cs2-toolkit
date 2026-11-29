import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_FILES_ROOT = path.resolve(__dirname, '..', 'files');
const CONSTANTS = JSON.parse(
  fs.readFileSync(path.resolve(__dirname, '..', 'constants.json'), 'utf8'),
);
export const RADAR_CORE_ICON_IDS = new Set(CONSTANTS.radarCoreIconIds);

function sha256File(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function resolveInside(baseDir, relPath, label) {
  if (
    typeof relPath !== 'string' ||
    relPath.length === 0 ||
    path.isAbsolute(relPath) ||
    relPath.includes('\\') ||
    relPath.split('/').includes('..')
  ) {
    throw new Error(`Invalid ${label} path: "${String(relPath)}"`);
  }
  const resolved = path.resolve(baseDir, relPath);
  const prefix = baseDir.endsWith(path.sep) ? baseDir : baseDir + path.sep;
  if (!resolved.startsWith(prefix)) {
    throw new Error(`Path traversal detected in ${label}: "${relPath}"`);
  }
  return resolved;
}

export function syncAssets({
  profile,
  target,
  source = DEFAULT_FILES_ROOT,
  clean = false,
  manifestOut,
  filesRoot,
}) {
  if (profile !== 'radar' && profile !== 'competitive') {
    throw new Error(
      `Invalid sync profile "${String(profile)}". Expected "radar" or "competitive".`,
    );
  }
  if (!target || typeof target !== 'string') {
    throw new Error('Sync requires a non-empty --target directory.');
  }

  const resolvedSource = path.resolve(filesRoot ?? source);
  const resolvedTarget = path.resolve(target);

  // Step 1: Reject self-sync / self-delete and validate manifest structure & paths
  if (resolvedSource === resolvedTarget) {
    throw new Error('Sync --source and --target cannot point to the same directory.');
  }

  const manifestPath = path.join(resolvedSource, 'manifest.json');
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`Source runtime manifest not found: ${manifestPath}`);
  }

  const sourceManifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  if (!Array.isArray(sourceManifest.maps) || !Array.isArray(sourceManifest.icons)) {
    throw new Error('Invalid source manifest.json: expected maps and icons arrays.');
  }

  if (sourceManifest.profile === 'radar' && profile === 'competitive') {
    throw new Error(
      'Cannot upgrade a "radar" source manifest to "--profile competitive"; only competitive -> radar or same-profile sync is allowed.',
    );
  }

  const availableIcons = sourceManifest.icons;
  const selectedIcons =
    profile === 'radar'
      ? availableIcons.filter((icon) => RADAR_CORE_ICON_IDS.has(icon.id))
      : availableIcons;
  const selectedMaps = sourceManifest.maps;

  // Step 2: Validate all paths and verify all source files & SHA-256 hashes BEFORE any --clean or write
  const copyPlan = [];
  for (const entry of [...selectedMaps, ...selectedIcons]) {
    const src = resolveInside(resolvedSource, entry.filePath, 'source');
    const dest = resolveInside(resolvedTarget, entry.filePath, 'target');
    if (!fs.existsSync(src)) {
      throw new Error(`Missing source asset file: ${src}`);
    }
    const actualSha = sha256File(src);
    if (actualSha !== entry.outputSha256) {
      throw new Error(
        `Source asset SHA-256 mismatch for ${entry.filePath}: expected ${entry.outputSha256}, got ${actualSha}`,
      );
    }
    copyPlan.push({ src, dest });
  }

  // Step 3: All validations passed — now execute --clean and write files
  if (clean) {
    fs.rmSync(path.join(resolvedTarget, 'maps'), { recursive: true, force: true });
    fs.rmSync(path.join(resolvedTarget, 'icons'), { recursive: true, force: true });
  }
  fs.mkdirSync(resolvedTarget, { recursive: true });

  let totalBytes = 0;
  for (const { src, dest } of copyPlan) {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest);
    totalBytes += fs.statSync(dest).size;
  }

  const noticeSrc = path.join(resolvedSource, 'ASSETS-NOTICE.md');
  if (fs.existsSync(noticeSrc)) {
    fs.copyFileSync(noticeSrc, path.join(resolvedTarget, 'ASSETS-NOTICE.md'));
  }

  const syncedManifest = {
    ...sourceManifest,
    profile,
    maps: selectedMaps,
    icons: selectedIcons,
  };

  const outManifestPath = manifestOut
    ? path.resolve(manifestOut)
    : path.join(resolvedTarget, 'manifest.json');
  fs.mkdirSync(path.dirname(outManifestPath), { recursive: true });
  fs.writeFileSync(outManifestPath, JSON.stringify(syncedManifest, null, 2) + '\n');

  return {
    profile,
    buildId: sourceManifest.buildId,
    source: resolvedSource,
    target: resolvedTarget,
    manifestPath: outManifestPath,
    mapsCount: selectedMaps.length,
    iconsCount: selectedIcons.length,
    totalBytes,
  };
}
