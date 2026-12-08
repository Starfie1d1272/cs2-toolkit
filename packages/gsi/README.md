# @cs2-toolkit/gsi

[![npm version](https://img.shields.io/npm/v/@cs2-toolkit/gsi)](https://www.npmjs.com/package/@cs2-toolkit/gsi)
[![license](https://img.shields.io/badge/license-MIT%20OR%20Apache--2.0-blue.svg)](https://github.com/Starfie1d1272/cs2-toolkit/blob/main/LICENSE-MIT)
[![node](https://img.shields.io/badge/node-%3E%3D22.0.0-brightgreen.svg)](https://nodejs.org/)
[![dependencies](https://img.shields.io/badge/dependencies-0-brightgreen.svg)](https://www.npmjs.com/package/@cs2-toolkit/gsi)

Zero-dependency Counter-Strike 2 Game State Integration (GSI) protocol parser, player-view filter, Valve VDF CFG generator, and Node.js HTTP receiver.

## Installation

```bash
npm install @cs2-toolkit/gsi
```

```bash
pnpm add @cs2-toolkit/gsi
```

- **Root entry (`@cs2-toolkit/gsi`)**: Universal pure ESM for modern browsers and Node.js `>=22.0.0` (zero `node:*` imports).
- **Node entry (`@cs2-toolkit/gsi/node`)**: Requires Node.js `>=22.0.0`.

## Quick Start

Generate a shared token, start the local HTTP receiver, and render a matching CS2 CFG using the bound address and token:

```ts
import { PLAYER_COMPONENTS, isLocalPlayer, renderGsiCfg, toPlayerView } from '@cs2-toolkit/gsi';
import { createGsiReceiver, generateGsiToken } from '@cs2-toolkit/gsi/node';

const token = generateGsiToken();
const receiver = createGsiReceiver({
  auth: { token },
  onFrame: ({ seq, result, rawPayload, receivedAt, receivedMonotonicNs }) => {
    if (!result.ok) return;

    // `toPlayerView` projects player-safe fields only; combine with `isLocalPlayer`
    // to confirm the active player is the local client (not a spectated teammate).
    if (isLocalPlayer(result.payload)) {
      const playerView = toPlayerView(result.payload);
      console.log({
        seq,
        coverage: result.coverage,
        money: playerView.player?.state?.money,
        c4Preview: playerView.player?.state?.health_c4_preview,
        receivedAt,
        receivedMonotonicNs,
        rawKeys: Object.keys(rawPayload),
      });
    }
  },
});

const { host, port } = await receiver.listen();
const cfg = renderGsiCfg({
  uri: `http://${host}:${port}/gsi`,
  token,
  components: PLAYER_COMPONENTS,
});

console.log(`Listening on http://${host}:${port}/gsi`);
console.log(cfg);
```

Save the rendered CFG to CS2's config directory as `game/csgo/cfg/gamestate_integration_<name>.cfg` (for example, `gamestate_integration_myapp.cfg`). For long-lived apps, pass an explicit `port` and reuse a persisted `token` so the CFG does not need to be regenerated on restart.

## Entry Points & API

- `@cs2-toolkit/gsi` — Universal pure JavaScript / TypeScript (zero `node:*` imports):
  - `parseGsiPayload(raw)` — Field-level fault-tolerant parser returning Valve `snake_case` types, 3-state block `coverage` (`'present' | 'absent' | 'degraded'`), and bounded `diagnostics` (capped at `MAX_GSI_DIAGNOSTICS = 64` with `suppressedCount`).
  - `parseGsiVector(value)` & `parseGsiDecimal(value)` — Pure parsers for Valve `"x, y, z"` vector strings and decimal strings.
  - `sanitizeGsiPayload(raw)` — Shallow copy stripping top-level `auth`.
  - `toPlayerView(payload)` & `isLocalPlayer(payload)` — Whitelist-based player perspective projection and `provider.steamid === player.steamid` verification.
  - `renderGsiCfg(options)`, `PLAYER_COMPONENTS`, `OBSERVER_COMPONENTS` — BOM-free Valve VDF CFG generator with strict input validation and default `timeout: 1.1`.
- `@cs2-toolkit/gsi/node` — Node.js 22+ runtime helpers:
  - `createGsiReceiver(options)` — Native `node:http` receiver with loopback default (`127.0.0.1`), explicit `auth` (`{ token }` or `{ mode: 'none' }`), body size limit (`65536` bytes), request timeout (`5000` ms), `POST /` & `POST /gsi` routes (overridable via `path`; other POST paths return `404`), `GET /health`, ingress `auth` sanitization, callback error isolation (both synchronous throws and rejected Promises) via `onError`, and HTTP `204` on L2 degraded payloads.
  - `generateGsiToken(bytes?)` & `verifyGsiToken(provided, expected)` — Constant-time SHA-256 + `timingSafeEqual` verification.
  - `captureGsiTimestamps()` — Dual-clock timestamps returning wall-clock ISO-8601 `receivedAt` and monotonic `receivedMonotonicNs: bigint`.

## Usage & Behavior

- **`toPlayerView` vs. `isLocalPlayer`**: `toPlayerView(payload)` only strips observer-only fields and reuses validated nested sub-objects without deep-cloning (treat the result as read-only). Because CS2 emits teammate data while spectating after death, player-economy consumers must also check `isLocalPlayer(payload)` to ensure the active player is the local user.
- **`rawPayload` vs. `result.payload`**: `createGsiReceiver` delivers both `rawPayload` (sanitized raw JSON without `auth`, suitable for lossless NDJSON recording of unknown Valve fields) and `result.payload` (validated typed fields for application consumption).
- **Partial Degradation (`'degraded'`) & Diagnostics**: When a block has `coverage.<block> === 'degraded'`, invalid fields within that block are omitted (while unrecognized enum strings yield `'unknown'` with an `unknown_enum` diagnostic). Diagnostics are capped at 64 entries and excess counts are reported in `suppressedCount`. Do not treat a degraded block (for example, `coverage.player === 'degraded'`) as a complete inventory or state snapshot.
- **Receiver Callbacks & Error Isolation**: `onFrame` and `onReject` in `createGsiReceiver` are fire-and-forget local callbacks invoked after the HTTP response is sent. Both synchronous throws and rejected Promises returned by async callbacks are caught and routed to `onError` (or `console.error` by default) so a failing consumer never crashes the receiver or stalls subsequent frames.
- **Dual-Clock Timestamps**: `receivedAt` provides wall-clock ISO-8601 time for logging/recording, while `receivedMonotonicNs` (`process.hrtime.bigint()`) provides a monotonic clock for interval and latency calculations.

## Scope & Compatibility

- **Dependencies**: Zero runtime dependencies (`sideEffects: false`, ESM-only); independent of `@cs2-toolkit/game-data`, `@cs2-toolkit/assets`, and `@cs2-toolkit/radar`.
- **Protocol fidelity**: Preserves Valve `snake_case` field shapes without inventing a custom domain wrapper.
- **Non-goals**: Does not manage Steam installation discovery, CFG file installation on disk, frame deduplication, or product-specific recording pipelines.

## License

Dual-licensed under [MIT](https://github.com/Starfie1d1272/cs2-toolkit/blob/main/LICENSE-MIT) OR [Apache-2.0](https://github.com/Starfie1d1272/cs2-toolkit/blob/main/LICENSE-APACHE).
