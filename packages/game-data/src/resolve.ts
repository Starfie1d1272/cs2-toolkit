import { GAME_DATA_INDEX, GAME_DATA_SNAPSHOTS } from './generated-data.js';
import type { GameDataSnapshot, SnapshotRegistry } from './types.js';

export interface ResolveSnapshotContext {
  mode: 'realtime' | 'historical';
  revision?: string;
  gameBuild?: string;
  patchVersion?: string;
  allowRealtimeFallback?: boolean;
}

export type ResolveSnapshotResult =
  | {
      status: 'exact';
      matchedBy: 'revision' | 'gameBuild';
      revision: string;
      snapshot: GameDataSnapshot;
      requestedBuild?: string;
      requestedPatchVersion?: string;
    }
  | {
      status: 'known-build-missing';
      revision: null;
      snapshot: null;
      requestedBuild: string;
      requestedPatchVersion?: string;
    }
  | {
      status: 'realtime-fallback';
      reason: 'known-build-missing' | 'missing-version' | 'revision-not-found';
      revision: string;
      snapshot: GameDataSnapshot;
      requestedBuild: string | null;
      requestedPatchVersion?: string;
    }
  | {
      status: 'unknown';
      reason: 'missing-version' | 'revision-not-found' | 'patch-version-only';
      revision: null;
      snapshot: null;
      requestedPatchVersion?: string;
    };

export class SnapshotConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotConflictError';
  }
}

const DEFAULT_REGISTRY: SnapshotRegistry = {
  index: GAME_DATA_INDEX,
  snapshots: GAME_DATA_SNAPSHOTS,
};

export function getLatestSnapshot(registry: SnapshotRegistry = DEFAULT_REGISTRY): GameDataSnapshot {
  const snap = registry.snapshots[registry.index.latestRevision];
  if (!snap) {
    throw new Error(`Latest snapshot "${registry.index.latestRevision}" is missing from registry`);
  }
  return snap;
}

export function getSnapshotIndex(registry: SnapshotRegistry = DEFAULT_REGISTRY) {
  return registry.index;
}

export function resolveSnapshot(
  context: ResolveSnapshotContext,
  registry: SnapshotRegistry = DEFAULT_REGISTRY,
): ResolveSnapshotResult {
  const { mode, revision, gameBuild, patchVersion, allowRealtimeFallback = true } = context;

  // Reject conflicting revision & gameBuild selectors explicitly
  if (revision !== undefined && gameBuild !== undefined) {
    const mappedRevision = registry.index.buildMap[gameBuild];
    if (mappedRevision !== revision) {
      throw new SnapshotConflictError(
        `Conflicting snapshot selectors: revision "${revision}" does not match gameBuild "${gameBuild}" (mapped to ${mappedRevision ?? 'none'}).`,
      );
    }
  }

  if (revision !== undefined) {
    const snap = registry.snapshots[revision];
    if (snap) {
      return {
        status: 'exact',
        matchedBy: 'revision',
        revision,
        snapshot: snap,
        ...(gameBuild !== undefined ? { requestedBuild: gameBuild } : {}),
        ...(patchVersion !== undefined ? { requestedPatchVersion: patchVersion } : {}),
      };
    }
    if (mode === 'realtime' && allowRealtimeFallback) {
      return {
        status: 'realtime-fallback',
        reason: 'revision-not-found',
        revision: registry.index.latestRevision,
        snapshot: getLatestSnapshot(registry),
        requestedBuild: gameBuild ?? null,
        ...(patchVersion !== undefined ? { requestedPatchVersion: patchVersion } : {}),
      };
    }
    return {
      status: 'unknown',
      reason: 'revision-not-found',
      revision: null,
      snapshot: null,
      ...(patchVersion !== undefined ? { requestedPatchVersion: patchVersion } : {}),
    };
  }

  if (gameBuild !== undefined) {
    const mappedRevision = registry.index.buildMap[gameBuild];
    if (mappedRevision) {
      const snap = registry.snapshots[mappedRevision];
      if (snap) {
        return {
          status: 'exact',
          matchedBy: 'gameBuild',
          revision: mappedRevision,
          snapshot: snap,
          requestedBuild: gameBuild,
          ...(patchVersion !== undefined ? { requestedPatchVersion: patchVersion } : {}),
        };
      }
    }

    if (mode === 'realtime' && allowRealtimeFallback) {
      return {
        status: 'realtime-fallback',
        reason: 'known-build-missing',
        revision: registry.index.latestRevision,
        snapshot: getLatestSnapshot(registry),
        requestedBuild: gameBuild,
        ...(patchVersion !== undefined ? { requestedPatchVersion: patchVersion } : {}),
      };
    }

    return {
      status: 'known-build-missing',
      revision: null,
      snapshot: null,
      requestedBuild: gameBuild,
      ...(patchVersion !== undefined ? { requestedPatchVersion: patchVersion } : {}),
    };
  }

  // Neither revision nor gameBuild was provided
  if (mode === 'realtime' && allowRealtimeFallback) {
    return {
      status: 'realtime-fallback',
      reason: 'missing-version',
      revision: registry.index.latestRevision,
      snapshot: getLatestSnapshot(registry),
      requestedBuild: null,
      ...(patchVersion !== undefined ? { requestedPatchVersion: patchVersion } : {}),
    };
  }

  return {
    status: 'unknown',
    reason: patchVersion !== undefined ? 'patch-version-only' : 'missing-version',
    revision: null,
    snapshot: null,
    ...(patchVersion !== undefined ? { requestedPatchVersion: patchVersion } : {}),
  };
}
