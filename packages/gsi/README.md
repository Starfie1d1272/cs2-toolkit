# @cs2-toolkit/gsi

[![npm version](https://img.shields.io/npm/v/@cs2-toolkit/gsi)](https://www.npmjs.com/package/@cs2-toolkit/gsi)
[![license](https://img.shields.io/badge/license-MIT%20OR%20Apache--2.0-blue.svg)](https://github.com/Starfie1d1272/cs2-toolkit/blob/main/LICENSE-MIT)
[![dependencies](https://img.shields.io/badge/dependencies-0-brightgreen.svg)](https://www.npmjs.com/package/@cs2-toolkit/gsi)

Zero-dependency Counter-Strike 2 Game State Integration (GSI) protocol parser, player-view filter, Valve VDF CFG generator, and Node.js HTTP receiver.

## Installation

```bash
npm install @cs2-toolkit/gsi
```

```bash
pnpm add @cs2-toolkit/gsi
```

## Entry Points

- `@cs2-toolkit/gsi` — Pure JavaScript / TypeScript (browser & Node.js universal, zero `node:*` imports):
  - `parseGsiPayload(raw)` — Field-level fault-tolerant parser returning Valve `snake_case` types, 3-state block `coverage` (`'present' | 'absent' | 'degraded'`), and bounded `diagnostics` (capped at 64 entries with `suppressedCount`).
  - `parseGsiVector(value)` & `parseGsiDecimal(value)` — Pure parsers for Valve `"x, y, z"` vector strings and decimal strings.
  - `sanitizeGsiPayload(raw)` — Shallow copy stripping top-level `auth`.
  - `toPlayerView(payload)` & `isLocalPlayer(payload)` — Whitelist-based player perspective isolation and `provider.steamid === player.steamid` check.
  - `renderGsiCfg(options)`, `PLAYER_COMPONENTS`, `OBSERVER_COMPONENTS` — BOM-free Valve VDF CFG generator with strict input validation and default `timeout: 1.1`.
- `@cs2-toolkit/gsi/node` — Node.js 24+ runtime helpers:
  - `createGsiReceiver(options)` — Native `node:http` receiver with loopback default (`127.0.0.1`), explicit `auth` (`{ token }` or `{ mode: 'none' }`), body size limit (`65536` bytes), request timeout (`5000` ms), `POST /` & `POST /gsi` routes (override via `path`, other POST paths get `404`), `GET /health`, ingress `auth` sanitization, synchronous callback isolation via `onError`, and L2 degraded `204` handling.
  - `generateGsiToken(bytes?)` & `verifyGsiToken(provided, expected)` — Constant-time SHA-256 + `timingSafeEqual` verification.
  - `captureGsiTimestamps()` — Wall-clock ISO-8601 + monotonic `process.hrtime.bigint()`.

## Usage Notes

- **`rawPayload` vs `result.payload`**: `createGsiReceiver` delivers both `rawPayload` (sanitized raw JSON without `auth`, suitable for lossless NDJSON recording of unknown Valve fields) and `result.payload` (validated typed fields for application consumption).
- **Partial Degradation (`'degraded'`)**: When a block has `coverage.<block> === 'degraded'`, invalid fields within that block are omitted (while unrecognized enum strings yield `'unknown'` + `unknown_enum`). Downstream consumers must not treat a degraded block (for example, `coverage.player === 'degraded'`) as a complete inventory or state snapshot.
- **`toPlayerView` Read-Only Shared Objects**: `toPlayerView` expects a payload validated by `parseGsiPayload` and reuses validated nested sub-objects without deep-cloning. Treat the returned object as read-only and do not mutate it in place.
- **Synchronous Receiver Callbacks**: `onFrame` and `onReject` in `createGsiReceiver` are short, synchronous local callbacks. Synchronous throws are routed to `onError` (or `console.error` by default) so a failing consumer never stalls subsequent frames.

## Quick Start

```ts
import { PLAYER_COMPONENTS, parseGsiPayload, renderGsiCfg, toPlayerView } from '@cs2-toolkit/gsi';

const cfg = renderGsiCfg({
  uri: 'http://127.0.0.1:3000/gsi',
  token: 'replace-with-random-token',
  components: PLAYER_COMPONENTS,
});

const parsed = parseGsiPayload(rawJson);
if (parsed.ok) {
  const playerView = toPlayerView(parsed.payload);
  console.log(playerView.player?.state?.health_c4_preview);
}
```

```ts
import { createGsiReceiver, generateGsiToken } from '@cs2-toolkit/gsi/node';

const token = generateGsiToken();
const receiver = createGsiReceiver({
  auth: { token },
  onFrame: ({ seq, result, rawPayload, receivedAt, receivedMonotonicNs }) => {
    console.log(seq, result.coverage, Object.keys(rawPayload), receivedAt, receivedMonotonicNs);
  },
});

const { host, port } = await receiver.listen();
console.log(`Listening on http://${host}:${port}`);
```
