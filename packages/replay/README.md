# @cs2-toolkit/replay

Convert one decoded round into a radar timeline in a Worker or on the main thread. The package depends only on `@cs2-toolkit/game-data` and `@cs2-toolkit/radar`. No ZIP reader, React, map images, analytics engine or storage is required.

## Candidate integration

Run `pnpm --filter @cs2-toolkit/replay... build && pnpm replay:smoke` at the repository root. Install the verified `dist/cs2-toolkit-replay-0.1.0.tgz` in the consumer. Keep only the selected round and release the old timeline on switch.

```ts
import { createReplaySampler, tickToTimeMs, type TimelineInput } from '@cs2-toolkit/replay';

export function openRound(input: TimelineInput) {
  const sampler = createReplaySampler(input);
  return (tick: number) =>
    sampler.sample(tickToTimeMs(tick, input.round.startTick, input.tickrate));
}
```

Resolve the map definition from the intended game-data snapshot before calling. Pass the host's asset-bound `mapInfo` to narrow available floors. An unknown historical revision should disable the map. A mismatched source, map, calibration or tickrate is rejected. Supply a unique `sourceId` per demo, ideally its digest. Optional team colors and labels belong to the host.

Use `buildRadarReplayTimeline` instead to transfer a plain timeline to another thread. Optional observations (posture, helmet, ammo, fire points, ground weapons, abort events) stay on the round. Missing or null means unknown. An observed empty collection does not authorize a loadout fallback. A weapon's previous owner does not identify a picker.

The structural `ReplayRound` input uses absolute ticks, world coordinates, yaw in degrees, and an ordered sample grid. The adapter keeps exactly the observed frames. It scopes events and interpolation to the demo and round. Grenade effects use recorded end ticks or visual duration estimates when absent. Fire points represent an observed footprint, without individual flame timing. Unknown heights retain the unknown layer. Ground kit intervals are upstream inferences and use [start, end). C4 changes between samples, including the final tail, use Radar 1.1 timed transitions. A pickup names its carrier only when the event identifies a roster player. A paired defuse start/abort or completion by the same actor spans the recorded interval. An unpaired start (including legacy sources without aborts) only establishes the action at the observed tick. Smoke, fire and decoy effects start at the recorded event time, even when both ends fall between two player observations.

`replayFrameIndex` holds the last real observation in the tail, `replayEndTick` controls the playback horizon. `ReplayPlaybackClock` takes a monotonic millisecond clock from the host. Call `sync` on state changes, `advance` per frame, and **seek explicitly even for the same UI tick**. Sample continuously at `timeMs`. UI emissions are throttled. `deriveReplayClock` preserves decisive events at an end tick in event mode. A cursor enters the next phase at that tick. Supply the host’s standard durations as the fourth argument (e.g. `{ roundSeconds: 115, bombSeconds: 40 }`) and the mode as the fifth. Estimates are labeled separately from observations. A defusal cannot measure fuse length. `replayTickrate` is a 64 Hz fallback only for legacy presentation.

## Using an official demo model

Read the archive in the host or its worker. Select the data you need with the official
`cs2-demo-format/parser`; use `cs2-demo-format/model` directly if you already have validated
streams. The renderer-facing adapter receives only a selected `ReplayRound` and the chosen map
calibration. Toolkit does not need either format entry point installed.

- Build the grid from `model.replayRound(n)` and the playback boundaries from
  `model.eventWindow(n)`: the result tick is `officialEndTick`, the next round's start (if
  present) is `targetEndTick`.
- Use `model.replayTrack(n, playerIndex)` for columns, `frameTick(grid, i)` for absolute sample
  ticks, `model.playerRound(n, playerIndex)` for side, and
  `model.replayObservation(flags)` for version-aware frame observations.
- Use `model.roundEvents(n, key)` for source event rows, `model.projectile(n, index)` for decoded
  projectile paths, and `selectRoundBombLifecycle` for the recorded plant and outcome. Keep raw
  event times and the archive's order for ties. Preserve loaded-empty streams as empty and absent
  optional observations as null.

The host owns this projection, including richer product fields such as trade classifications and
inferred ground kits. Resolve authoritative historical geometry from the source metadata; selecting
a current map as a reference is a separate host decision.

## Heatmaps

Import `damageHeatmapPoints(round, 'attacker' | 'victim')` and `HeatmapRenderer` from `@cs2-toolkit/replay/heatmap`. Missing damage observations return null, an observed empty set returns []. Only positive enemy HP loss contributes. Supply already capped health damage. Missing endpoints are skipped. Project world positions using the same calibration and filter by floor. In a browser, construct the renderer with a canvas, set gradient and radius, then call `draw([[x, y, healthDamage / 100]], stampAlpha, finalAlpha)`. Omitting the optional weight draws unit events. The renderer uses the canvas's owner document only on construction and drawing. See [third-party notices](./THIRD-PARTY-NOTICES.md).
