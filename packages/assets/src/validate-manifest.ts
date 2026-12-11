import type { AssetsManifest } from './types.js';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function validateAssetsManifest(raw: unknown): AssetsManifest {
  if (!isRecord(raw)) {
    throw new Error('Invalid assets manifest: expected a JSON object.');
  }
  if (raw.schemaVersion !== 1) {
    throw new Error(
      `Invalid assets manifest: unsupported schemaVersion "${String(raw.schemaVersion)}".`,
    );
  }
  if (raw.profile !== 'competitive' && raw.profile !== 'radar') {
    throw new Error(`Invalid assets manifest: unsupported profile "${String(raw.profile)}".`);
  }
  if (typeof raw.buildId !== 'string' || raw.buildId.length === 0 || raw.buildId === 'latest') {
    throw new Error(`Invalid assets manifest: invalid buildId "${String(raw.buildId)}".`);
  }
  if (raw.sourceTier !== 'valve-extracted') {
    throw new Error(`Invalid assets manifest: unsupported sourceTier "${String(raw.sourceTier)}".`);
  }
  if (typeof raw.rightsHolder !== 'string' || raw.rightsHolder.length === 0) {
    throw new Error('Invalid assets manifest: missing rightsHolder.');
  }
  if (raw.coveredByToolkitCodeLicense !== false) {
    throw new Error('Invalid assets manifest: coveredByToolkitCodeLicense must be false.');
  }
  if (!Array.isArray(raw.maps) || !Array.isArray(raw.icons)) {
    throw new Error('Invalid assets manifest: maps and icons must be arrays.');
  }

  for (const entry of raw.maps) {
    if (
      !isRecord(entry) ||
      entry.kind !== 'radar' ||
      typeof entry.role !== 'string' ||
      typeof entry.id !== 'string' ||
      entry.id.length === 0 ||
      (entry.floor !== 'default' && entry.floor !== 'lower') ||
      typeof entry.filePath !== 'string' ||
      entry.filePath.length === 0 ||
      typeof entry.width !== 'number' ||
      !Number.isFinite(entry.width) ||
      entry.width <= 0 ||
      typeof entry.height !== 'number' ||
      !Number.isFinite(entry.height) ||
      entry.height <= 0 ||
      entry.geometricTransform !== 'none' ||
      (entry.calibrationSha256 !== null && typeof entry.calibrationSha256 !== 'string') ||
      typeof entry.outputSha256 !== 'string' ||
      !isRecord(entry.source) ||
      typeof entry.source.sha256 !== 'string'
    ) {
      throw new Error('Invalid assets manifest: malformed radar map entry.');
    }
  }

  for (const entry of raw.icons) {
    if (
      !isRecord(entry) ||
      entry.kind !== 'icons' ||
      typeof entry.id !== 'string' ||
      entry.id.length === 0 ||
      typeof entry.filePath !== 'string' ||
      entry.filePath.length === 0 ||
      typeof entry.outputSha256 !== 'string'
    ) {
      throw new Error('Invalid assets manifest: malformed icon entry.');
    }
  }

  return raw as unknown as AssetsManifest;
}
