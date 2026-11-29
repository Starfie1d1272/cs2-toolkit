import type { GsiPayload, GsiPlayerPayload, GsiPlayerView } from './types.js';

function projectPlayerView(player: GsiPlayerView): GsiPlayerView {
  const out: GsiPlayerView = {};
  if (player.steamid !== undefined) out.steamid = player.steamid;
  if (player.name !== undefined) out.name = player.name;
  if (player.observer_slot !== undefined) out.observer_slot = player.observer_slot;
  if (player.team !== undefined) out.team = player.team;
  if (player.clan !== undefined) out.clan = player.clan;
  if (player.activity !== undefined) out.activity = player.activity;
  if (player.state !== undefined) out.state = player.state;
  if (player.weapons !== undefined) out.weapons = player.weapons;
  if (player.match_stats !== undefined) out.match_stats = player.match_stats;
  return out;
}

/**
 * Project a validated `GsiPayload` (from `parseGsiPayload`) into a normal-player view.
 *
 * Reuses already-validated nested sub-objects (`provider`, `map`, `round`, and
 * `player.state` / `player.weapons` / `player.match_stats`) without deep-cloning.
 * Consumers must treat the returned object as read-only and must not mutate it in place.
 */
export function toPlayerView(payload: GsiPayload): GsiPlayerPayload {
  const out: GsiPlayerPayload = {};
  if (payload.provider !== undefined) out.provider = payload.provider;
  if (payload.map !== undefined) out.map = payload.map;
  if (payload.round !== undefined) out.round = payload.round;
  if (payload.player !== undefined) out.player = projectPlayerView(payload.player);
  return out;
}

export function isLocalPlayer(payload: Pick<GsiPayload, 'provider' | 'player'>): boolean {
  const providerId = payload.provider?.steamid;
  const playerId = payload.player?.steamid;
  return (
    typeof providerId === 'string' &&
    providerId.length > 0 &&
    typeof playerId === 'string' &&
    providerId === playerId
  );
}
