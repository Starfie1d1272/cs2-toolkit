import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  MAX_GSI_DIAGNOSTICS,
  isLocalPlayer,
  parseGsiDecimal,
  parseGsiPayload,
  parseGsiVector,
  sanitizeGsiPayload,
  toPlayerView,
} from '../src/index.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const fixture = (name: string): unknown =>
  JSON.parse(readFileSync(join(__dirname, 'fixtures', name), 'utf8'));

describe('parseGsiVector & parseGsiDecimal', () => {
  it.each([
    ['-1657.2, 419.6, -24.0', { x: -1657.2, y: 419.6, z: -24 }],
    ['0,0,0', { x: 0, y: 0, z: 0 }],
    ['1.5, -2.25, .5', { x: 1.5, y: -2.25, z: 0.5 }],
  ])('parseGsiVector parses valid vector %s', (input, expected) => {
    expect(parseGsiVector(input)).toEqual(expected);
  });

  it.each([
    'hello',
    '1, 2',
    '1, 2, 3, 4',
    '1, NaN, 3',
    '1, Infinity, 3',
    '1, , 3',
    '1, 2px, 3',
    123,
    null,
  ])('parseGsiVector rejects invalid input %p', (input) => {
    expect(parseGsiVector(input)).toBeUndefined();
  });

  it.each([
    ['31.4', 31.4],
    ['0', 0],
    ['-0.25', -0.25],
    ['.5', 0.5],
    [' 12.5 ', 12.5],
  ])('parseGsiDecimal parses valid decimal %s', (input, expected) => {
    expect(parseGsiDecimal(input)).toBe(expected);
  });

  it.each(['', 'abc', '1e3', '0x10', 'NaN', 'Infinity', 31.4, null])(
    'parseGsiDecimal rejects invalid input %p',
    (input) => {
      expect(parseGsiDecimal(input)).toBeUndefined();
    },
  );
});

describe('parseGsiPayload & Golden Fixtures', () => {
  it('parses spectator-full fixture with all blocks present', () => {
    const res = parseGsiPayload(fixture('spectator-full.json'));
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.suppressedCount).toBe(0);
    expect(res.diagnostics).toEqual([]);
    expect(res.coverage).toEqual({
      provider: 'present',
      map: 'present',
      round: 'present',
      player: 'present',
      bomb: 'present',
      phase_countdowns: 'present',
      allplayers: 'present',
      grenades: 'present',
      previously: 'present',
      added: 'present',
    });
    expect(res.payload.player?.state?.round_totaldmg).toBe(185);
    expect(res.payload.map?.team_ct?.timeouts_remaining).toBe(2);
    expect(res.payload.map?.team_ct?.timeouts_used).toBe(1);
    expect(res.payload.added).toBe(true);
    expect(res.payload.previously).toEqual({ bomb: { countdown: '31.9' } });
  });

  it('accepts short numeric bot string IDs such as "309"', () => {
    const res = parseGsiPayload(fixture('bot-short-id.json'));
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.diagnostics).toEqual([]);
    expect(res.payload.player?.steamid).toBe('309');
    expect(res.payload.player?.state?.defusekit).toBe(true);
    expect(res.payload.allplayers?.['309']?.name).toBe('BOT Albert');
    expect(isLocalPlayer(res.payload)).toBe(false);
  });

  it('preserves health_c4_preview: 0 and rejects float values', () => {
    const res = parseGsiPayload(fixture('health-c4-preview-zero.json'));
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.diagnostics).toEqual([]);
    expect(res.payload.player?.state?.health_c4_preview).toBe(0);
    expect(isLocalPlayer(res.payload)).toBe(true);

    const floatRes = parseGsiPayload({
      player: { state: { health_c4_preview: 12.5, health: 100 } },
    });
    expect(floatRes.ok).toBe(true);
    if (!floatRes.ok) return;
    expect(floatRes.coverage.player).toBe('degraded');
    expect(floatRes.payload.player?.state?.health_c4_preview).toBeUndefined();
    expect(floatRes.payload.player?.state?.health).toBe(100);
    expect(floatRes.diagnostics).toEqual([
      { code: 'invalid_field', path: 'player.state.health_c4_preview' },
    ]);
  });

  it('parses main-menu empty object with all blocks absent', () => {
    const res = parseGsiPayload(fixture('main-menu-empty.json'));
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.payload).toEqual({});
    expect(res.diagnostics).toEqual([]);
    expect(res.coverage.provider).toBe('absent');
    expect(res.coverage.map).toBe('absent');
    expect(res.coverage.player).toBe('absent');
  });

  it('degrades damaged blocks/fields locally while preserving valid blocks and fields', () => {
    const res = parseGsiPayload(fixture('degraded-fields.json'));
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.coverage.provider).toBe('degraded');
    expect(res.coverage.map).toBe('degraded');
    expect(res.coverage.round).toBe('degraded');
    expect(res.coverage.player).toBe('degraded');
    expect(res.coverage.bomb).toBe('present');

    expect(res.payload.provider?.name).toBeUndefined();
    expect(res.payload.provider?.appid).toBe(730);
    expect(res.payload.map?.phase).toBe('unknown');
    expect(res.payload.map?.name).toBe('de_inferno');
    expect(res.payload.round?.win_team).toBe('unknown');
    expect(res.payload.round?.phase).toBe('live');
    expect(res.payload.player?.state?.health).toBeUndefined();
    expect(res.payload.player?.state?.armor).toBe(100);
    expect(res.payload.bomb?.state).toBe('planted');

    expect(res.diagnostics).toEqual([
      { code: 'invalid_field', path: 'provider.name' },
      { code: 'unknown_enum', path: 'map.phase' },
      { code: 'unknown_enum', path: 'round.win_team' },
      { code: 'invalid_field', path: 'player.state.health' },
    ]);
  });

  it('caps diagnostics at 64, accumulates exact suppressedCount, and still marks later damaged blocks degraded', () => {
    const res = parseGsiPayload(fixture('over-64-diagnostics.json'));
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.diagnostics.length).toBe(MAX_GSI_DIAGNOSTICS);
    expect(res.suppressedCount).toBe(8);
    expect(res.coverage.provider).toBe('present');
    expect(res.coverage.allplayers).toBe('degraded');
    expect(res.coverage.grenades).toBe('degraded');
    expect(res.coverage.previously).toBe('degraded');
  });

  it('truncates abnormally long diagnostic paths to 64 characters', () => {
    const longKey = 'k'.repeat(120);
    const res = parseGsiPayload({
      allplayers: { [longKey]: { name: 123 } },
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.diagnostics).toHaveLength(1);
    expect(res.diagnostics[0]!.path.length).toBe(64);
  });

  it('parses normal player-view fixture cleanly', () => {
    const res = parseGsiPayload(fixture('player-view.json'));
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.diagnostics).toEqual([]);
    expect(res.coverage.player).toBe('present');
    expect(res.coverage.bomb).toBe('absent');
    expect(isLocalPlayer(res.payload)).toBe(true);
  });

  it('faithfully preserves rc25-holstered-c4 bomb.state === "dropped"', () => {
    const res = parseGsiPayload(fixture('rc25-holstered-c4.json'));
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.diagnostics).toEqual([]);
    expect(res.payload.bomb?.state).toBe('dropped');
    expect(res.payload.allplayers?.['76561198000000001']?.weapons?.weapon_2?.state).toBe(
      'holstered',
    );
  });

  it.each([
    { phase: 'live', bomb: 'exploding', win_team: null },
    { phase: 'live', bomb: 'dropped', win_team: null },
    { phase: 'freezetime', bomb: null, win_team: null },
  ])('accepts round.bomb=%s and round.win_team=null without diagnostics', (round) => {
    const res = parseGsiPayload({ round });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.coverage.round).toBe('present');
    expect(res.diagnostics).toEqual([]);
    expect(res.payload.round).toEqual(round);
  });

  it('degrades invalid vector and decimal fields in bomb, phase_countdowns, and flames', () => {
    const res = parseGsiPayload({
      bomb: { state: 'planted', position: 'bad-vec', countdown: 'not-a-num' },
      phase_countdowns: { phase: 'bomb', phase_ends_in: 'NaN' },
      grenades: {
        g1: {
          type: 'inferno',
          flames: {
            f1: '1.0, 2.0, 3.0',
            f2: '1.0, 2.0',
          },
        },
      },
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.coverage.bomb).toBe('degraded');
    expect(res.coverage.phase_countdowns).toBe('degraded');
    expect(res.coverage.grenades).toBe('degraded');
    expect(res.payload.bomb).toEqual({ state: 'planted' });
    expect(res.payload.phase_countdowns).toEqual({ phase: 'bomb' });
    expect(res.payload.grenades?.g1?.flames?.f1).toBe('1.0, 2.0, 3.0');
    expect(res.payload.grenades?.g1?.flames?.f2).toBeUndefined();
    expect(res.diagnostics).toEqual([
      { code: 'invalid_field', path: 'bomb.position' },
      { code: 'invalid_field', path: 'bomb.countdown' },
      { code: 'invalid_field', path: 'phase_countdowns.phase_ends_in' },
      { code: 'invalid_field', path: 'grenades.g1.flames.f2' },
    ]);
  });

  it('distinguishes missing (undefined), wrong-type (undefined + invalid_field), and unknown enum ("unknown" + unknown_enum)', () => {
    const res = parseGsiPayload({
      map: { round: 1 },
      round: { phase: 42 },
      bomb: { state: 'future_state' },
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.payload.map?.phase).toBeUndefined();
    expect(res.payload.round?.phase).toBeUndefined();
    expect(res.payload.bomb?.state).toBe('unknown');
    expect(res.diagnostics).toEqual([
      { code: 'invalid_field', path: 'round.phase' },
      { code: 'unknown_enum', path: 'bomb.state' },
    ]);
  });

  it('rejects non-safe-integer keys in map.round_wins', () => {
    const res = parseGsiPayload({
      map: {
        round_wins: {
          '1': 'ct_win_elimination',
          '9007199254740992': 't_win_bomb',
        },
      },
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.coverage.map).toBe('degraded');
    expect(res.payload.map?.round_wins?.['1']).toBe('ct_win_elimination');
    expect(res.payload.map?.round_wins?.['9007199254740992']).toBeUndefined();
    expect(res.diagnostics).toEqual([
      { code: 'invalid_field', path: 'map.round_wins.9007199254740992' },
    ]);
  });

  it('preserves unknown round_wins string while emitting unknown_enum, and stores __proto__ safely', () => {
    const malicious = JSON.parse(
      '{"map":{"round_wins":{"1":"t_win_custom"}},"allplayers":{"__proto__":{"name":"Evil"}}}',
    ) as unknown;
    const res = parseGsiPayload(malicious);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.coverage.map).toBe('degraded');
    expect(res.payload.map?.round_wins?.['1']).toBe('t_win_custom');
    expect(res.diagnostics).toEqual([{ code: 'unknown_enum', path: 'map.round_wins.1' }]);
    expect(({} as Record<string, unknown>).name).toBeUndefined();
    expect(Object.getPrototypeOf(res.payload.allplayers)).toBeNull();
    expect(res.payload.allplayers?.['__proto__']?.name).toBe('Evil');
  });

  it('rejects non-plain-object roots with invalid_root', () => {
    for (const bad of [null, undefined, [], [1, 2], 'hello', 42, true]) {
      const res = parseGsiPayload(bad);
      expect(res.ok).toBe(false);
      expect('payload' in res).toBe(false);
      expect(res.diagnostics).toEqual([{ code: 'invalid_root', path: '' }]);
      expect(res.suppressedCount).toBe(0);
    }
  });
});

describe('sanitizeGsiPayload, toPlayerView & isLocalPlayer', () => {
  it('sanitizeGsiPayload removes auth without mutating input', () => {
    const raw = { auth: { token: 'secret' }, provider: { appid: 730 } };
    const clean = sanitizeGsiPayload(raw);
    expect('auth' in clean).toBe(false);
    expect(clean.provider).toEqual({ appid: 730 });
    expect(raw.auth).toEqual({ token: 'secret' });
  });

  it('toPlayerView strips spectator-only blocks and fields via whitelist', () => {
    const parsed = parseGsiPayload(fixture('spectator-full.json'));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const view = toPlayerView(parsed.payload);
    expect(view.provider?.appid).toBe(730);
    expect(view.map?.name).toBe('de_mirage');
    expect(view.round?.bomb).toBe('planted');
    expect(view.player?.name).toBe('EntryFragger');
    expect(view.player?.state?.health).toBe(84);

    const rawView = view as Record<string, unknown>;
    expect('bomb' in rawView).toBe(false);
    expect('phase_countdowns' in rawView).toBe(false);
    expect('allplayers' in rawView).toBe(false);
    expect('grenades' in rawView).toBe(false);
    expect('previously' in rawView).toBe(false);
    expect('added' in rawView).toBe(false);

    const rawPlayer = view.player as Record<string, unknown>;
    expect('position' in rawPlayer).toBe(false);
    expect('forward' in rawPlayer).toBe(false);
    expect('spectarget' in rawPlayer).toBe(false);
  });

  it('isLocalPlayer checks non-empty equality of provider.steamid and player.steamid', () => {
    expect(isLocalPlayer({ provider: { steamid: '123' }, player: { steamid: '123' } })).toBe(true);
    expect(isLocalPlayer({ provider: { steamid: '123' }, player: { steamid: '456' } })).toBe(false);
    expect(isLocalPlayer({ provider: { steamid: '' }, player: { steamid: '' } })).toBe(false);
    expect(isLocalPlayer({ provider: {}, player: { steamid: '123' } })).toBe(false);
  });
});
