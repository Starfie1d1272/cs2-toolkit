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

function realpathWithNearestAncestor(dirPath) {
  const abs = path.resolve(dirPath);
  const missingSegments = [];
  let probe = abs;
  while (!fs.existsSync(probe)) {
    const parent = path.dirname(probe);
    if (parent === probe) break;
    missingSegments.unshift(path.basename(probe));
    probe = parent;
  }
  const realBase = fs.existsSync(probe) ? fs.realpathSync(probe) : probe;
  return path.join(realBase, ...missingSegments);
}

function isSameOrInside(candidate, parent) {
  const rel = path.relative(parent, candidate);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function resolveInside(baseDir, relPath, expectedSubdir, label) {
  if (
    typeof relPath !== 'string' ||
    relPath.length === 0 ||
    path.isAbsolute(relPath) ||
    relPath.includes('\\') ||
    relPath.split('/').includes('..')
  ) {
    throw new Error(`Invalid ${label} path: "${String(relPath)}"`);
  }
  if (!relPath.startsWith(`${expectedSubdir}/`)) {
    throw new Error(`Invalid ${label} path "${relPath}": must reside under "${expectedSubdir}/".`);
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

  // Step 1: Reject equal or nested/overlapping directories and validate manifest
  const canonicalSource = realpathWithNearestAncestor(resolvedSource);
  const canonicalTarget = realpathWithNearestAncestor(resolvedTarget);
  if (
    isSameOrInside(canonicalSource, canonicalTarget) ||
    isSameOrInside(canonicalTarget, canonicalSource)
  ) {
    throw new Error(
      'Sync --source and --target cannot be the same directory or nested inside each other.',
    );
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

  // Step 2: Validate all paths, reject escaping symlinks, and verify SHA-256 BEFORE --clean or writes
  const copyPlan = [];
  const entriesWithSubdir = [
    ...selectedMaps.map((entry) => ({ entry, subdir: 'maps' })),
    ...selectedIcons.map((entry) => ({ entry, subdir: 'icons' })),
  ];

  for (const { entry, subdir } of entriesWithSubdir) {
    const src = resolveInside(resolvedSource, entry.filePath, subdir, 'source');
    const dest = resolveInside(resolvedTarget, entry.filePath, subdir, 'target');
    if (!fs.existsSync(src)) {
      throw new Error(`Missing source asset file: ${src}`);
    }
    const realSrcFile = fs.realpathSync(src);
    if (!isSameOrInside(realSrcFile, canonicalSource)) {
      throw new Error(`Resolved source file escapes source directory: ${entry.filePath}`);
    }
    const realDestFile = realpathWithNearestAncestor(dest);
    if (!isSameOrInside(realDestFile, canonicalTarget)) {
      throw new Error(`Resolved target file escapes target directory: ${entry.filePath}`);
    }
    const actualSha = sha256File(src);
    if (actualSha !== entry.outputSha256) {
      throw new Error(
        `Source asset SHA-256 mismatch for ${entry.filePath}: expected ${entry.outputSha256}, got ${actualSha}`,
      );
    }
    copyPlan.push({ src, dest });
  }

  const assertTargetInside = (destPath, label) => {
    const realDest = realpathWithNearestAncestor(destPath);
    if (!isSameOrInside(realDest, canonicalTarget)) {
      throw new Error(`Resolved ${label} escapes target directory: ${destPath}`);
    }
  };
  const noticeSrc = path.join(resolvedSource, 'ASSETS-NOTICE.md');
  const noticeDest = path.join(resolvedTarget, 'ASSETS-NOTICE.md');
  if (fs.existsSync(noticeSrc)) {
    assertTargetInside(noticeDest, 'ASSETS-NOTICE.md');
  }
  const defaultManifestPath = path.join(resolvedTarget, 'manifest.json');
  if (!manifestOut) {
    assertTargetInside(defaultManifestPath, 'manifest.json');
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

  if (fs.existsSync(noticeSrc)) {
    fs.copyFileSync(noticeSrc, noticeDest);
  }

  const syncedManifest = {
    ...sourceManifest,
    profile,
    maps: selectedMaps,
    icons: selectedIcons,
  };

  const outManifestPath = manifestOut ? path.resolve(manifestOut) : defaultManifestPath;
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
