import { GAME_DATA_INDEX, GAME_DATA_SNAPSHOTS } from './generated-data.js';
import type { GameDataIndex, GameDataSnapshot } from './types.js';

export interface SnapshotRegistry {
  readonly index: GameDataIndex;
  readonly snapshots: Readonly<Record<string, GameDataSnapshot>>;
}

export interface ResolveSnapshotContext {
  readonly mode: 'realtime' | 'historical';
  readonly revision?: string;
  readonly gameBuild?: string;
  /**
   * Retained as pass-through metadata only.
   * Snapshot matching is performed strictly by `revision` and `gameBuild`.
   */
  readonly patchVersion?: string;
  /**
   * Whether realtime mode may fall back to the latest snapshot when `gameBuild`
   * is missing or omitted. Defaults to `false`.
   */
  readonly allowRealtimeFallback?: boolean;
}

export type ResolveSnapshotResult =
  | {
      readonly status: 'exact';
      readonly matchedBy: 'revision' | 'gameBuild';
      readonly revision: string;
      readonly snapshot: GameDataSnapshot;
      readonly requestedBuild?: string;
      readonly requestedPatchVersion?: string;
    }
  | {
      readonly status: 'known-build-missing';
      readonly revision: null;
      readonly snapshot: null;
      readonly requestedBuild: string;
      readonly requestedPatchVersion?: string;
    }
  | {
      readonly status: 'realtime-fallback';
      readonly reason: 'known-build-missing' | 'missing-version';
      readonly revision: string;
      readonly snapshot: GameDataSnapshot;
      readonly requestedBuild: string | null;
      readonly requestedPatchVersion?: string;
    }
  | {
      readonly status: 'unknown';
      readonly reason: 'missing-version' | 'patch-version-only';
      readonly revision: null;
      readonly snapshot: null;
      readonly requestedPatchVersion?: string;
    };

export class SnapshotConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotConflictError';
  }
}

export class SnapshotNotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotNotFoundError';
  }
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value)) {
      deepFreeze((value as Record<string, unknown>)[key]);
    }
  }
  return value;
}

const DEFAULT_REGISTRY: SnapshotRegistry = deepFreeze({
  index: GAME_DATA_INDEX,
  snapshots: GAME_DATA_SNAPSHOTS,
});

function getLatestFromRegistry(registry: SnapshotRegistry): GameDataSnapshot {
  const latestRev = registry.index.latestRevision;
  if (!Object.hasOwn(registry.snapshots, latestRev)) {
    throw new SnapshotNotFoundError(`Latest snapshot "${latestRev}" is missing from registry`);
  }
  return registry.snapshots[latestRev]!;
}

export function resolveSnapshotWithRegistry(
  context: ResolveSnapshotContext,
  registry: SnapshotRegistry,
): ResolveSnapshotResult {
  const { mode, revision, gameBuild, patchVersion, allowRealtimeFallback = false } = context;

  if (revision !== undefined && !Object.hasOwn(registry.snapshots, revision)) {
    throw new SnapshotNotFoundError(`Unknown snapshot revision "${revision}"`);
  }

  if (revision !== undefined && gameBuild !== undefined) {
    const mappedRevision = Object.hasOwn(registry.index.buildMap, gameBuild)
      ? registry.index.buildMap[gameBuild]
      : undefined;
    if (mappedRevision !== revision) {
      throw new SnapshotConflictError(
        `Conflicting snapshot selectors: revision "${revision}" does not match gameBuild "${gameBuild}" (mapped to ${mappedRevision ?? 'none'}).`,
      );
    }
  }

  if (revision !== undefined) {
    return {
      status: 'exact',
      matchedBy: 'revision',
      revision,
      snapshot: registry.snapshots[revision]!,
      ...(gameBuild !== undefined ? { requestedBuild: gameBuild } : {}),
      ...(patchVersion !== undefined ? { requestedPatchVersion: patchVersion } : {}),
    };
  }

  if (gameBuild !== undefined) {
    const mappedRevision = Object.hasOwn(registry.index.buildMap, gameBuild)
      ? registry.index.buildMap[gameBuild]
      : undefined;
    if (mappedRevision !== undefined && Object.hasOwn(registry.snapshots, mappedRevision)) {
      return {
        status: 'exact',
        matchedBy: 'gameBuild',
        revision: mappedRevision,
        snapshot: registry.snapshots[mappedRevision]!,
        requestedBuild: gameBuild,
        ...(patchVersion !== undefined ? { requestedPatchVersion: patchVersion } : {}),
      };
    }

    if (mode === 'realtime' && allowRealtimeFallback) {
      return {
        status: 'realtime-fallback',
        reason: 'known-build-missing',
        revision: registry.index.latestRevision,
        snapshot: getLatestFromRegistry(registry),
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

  if (mode === 'realtime' && allowRealtimeFallback) {
    return {
      status: 'realtime-fallback',
      reason: 'missing-version',
      revision: registry.index.latestRevision,
      snapshot: getLatestFromRegistry(registry),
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

export function getLatestSnapshot(): GameDataSnapshot {
  return getLatestFromRegistry(DEFAULT_REGISTRY);
}

export function getSnapshotIndex(): GameDataIndex {
  return DEFAULT_REGISTRY.index;
}

export function resolveSnapshot(context: ResolveSnapshotContext): ResolveSnapshotResult {
  return resolveSnapshotWithRegistry(context, DEFAULT_REGISTRY);
}
