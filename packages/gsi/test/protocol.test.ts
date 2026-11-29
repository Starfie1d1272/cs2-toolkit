import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  MAX_GSI_DIAGNOSTICS,
  isLocalPlayer,
  parseGsiPayload,
  sanitizeGsiPayload,
  toPlayerView,
} from '../src/index.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const fixture = (name: string): unknown =>
  JSON.parse(readFileSync(join(__dirname, 'fixtures', name), 'utf8'));

describe('parseGsiPayload & Golden Fixtures', () => {
  it('parses spectator-full fixture with all blocks present', () => {
    const res = parseGsiPayload(fixture('spectator-full.json'));
    expect(res.ok).toBe(true);
    expect(res.truncated).toBe(false);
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
    expect(res.payload?.player?.state?.round_totaldmg).toBe(185);
    expect(res.payload?.map?.team_ct?.timeouts_remaining).toBe(2);
    expect(res.payload?.map?.team_ct?.timeouts_used).toBe(1);
    expect(res.payload?.added).toBe(true);
    expect(res.payload?.previously).toEqual({ bomb: { countdown: '31.9' } });
  });

  it('accepts short numeric bot string IDs such as "309"', () => {
    const res = parseGsiPayload(fixture('bot-short-id.json'));
    expect(res.ok).toBe(true);
    expect(res.diagnostics).toEqual([]);
    expect(res.payload?.player?.steamid).toBe('309');
    expect(res.payload?.player?.state?.defusekit).toBe(true);
    expect(res.payload?.allplayers?.['309']?.name).toBe('BOT Albert');
    expect(isLocalPlayer(res.payload!)).toBe(false);
  });

  it('preserves health_c4_preview: 0 as a valid numeric value', () => {
    const res = parseGsiPayload(fixture('health-c4-preview-zero.json'));
    expect(res.ok).toBe(true);
    expect(res.diagnostics).toEqual([]);
    expect(res.payload?.player?.state?.health_c4_preview).toBe(0);
    expect(isLocalPlayer(res.payload!)).toBe(true);
  });

  it('parses main-menu empty object with all blocks absent', () => {
    const res = parseGsiPayload(fixture('main-menu-empty.json'));
    expect(res.ok).toBe(true);
    expect(res.payload).toEqual({});
    expect(res.diagnostics).toEqual([]);
    expect(res.coverage.provider).toBe('absent');
    expect(res.coverage.map).toBe('absent');
    expect(res.coverage.player).toBe('absent');
  });

  it('degrades damaged blocks/fields locally while preserving valid blocks and fields', () => {
    const res = parseGsiPayload(fixture('degraded-fields.json'));
    expect(res.ok).toBe(true);
    expect(res.coverage.provider).toBe('degraded');
    expect(res.coverage.map).toBe('degraded');
    expect(res.coverage.round).toBe('degraded');
    expect(res.coverage.player).toBe('degraded');
    expect(res.coverage.bomb).toBe('present');

    expect(res.payload?.provider?.name).toBeUndefined();
    expect(res.payload?.provider?.appid).toBe(730);
    expect(res.payload?.map?.phase).toBeUndefined();
    expect(res.payload?.map?.name).toBe('de_inferno');
    expect(res.payload?.round?.win_team).toBeUndefined();
    expect(res.payload?.round?.phase).toBe('live');
    expect(res.payload?.player?.state?.health).toBeUndefined();
    expect(res.payload?.player?.state?.armor).toBe(100);
    expect(res.payload?.bomb?.state).toBe('planted');

    expect(res.diagnostics).toEqual([
      { code: 'invalid_field', path: 'provider.name' },
      { code: 'unknown_enum', path: 'map.phase' },
      { code: 'unknown_enum', path: 'round.win_team' },
      { code: 'invalid_field', path: 'player.state.health' },
    ]);
  });

  it('caps diagnostics at 64, sets truncated: true, and still marks later damaged blocks degraded', () => {
    const res = parseGsiPayload(fixture('over-64-diagnostics.json'));
    expect(res.ok).toBe(true);
    expect(res.diagnostics.length).toBe(MAX_GSI_DIAGNOSTICS);
    expect(res.truncated).toBe(true);
    expect(res.coverage.provider).toBe('present');
    expect(res.coverage.allplayers).toBe('degraded');
    expect(res.coverage.grenades).toBe('degraded');
    expect(res.coverage.previously).toBe('degraded');
  });

  it('parses normal player-view fixture cleanly', () => {
    const res = parseGsiPayload(fixture('player-view.json'));
    expect(res.ok).toBe(true);
    expect(res.diagnostics).toEqual([]);
    expect(res.coverage.player).toBe('present');
    expect(res.coverage.bomb).toBe('absent');
    expect(isLocalPlayer(res.payload!)).toBe(true);
  });

  it('faithfully preserves rc25-holstered-c4 bomb.state === "dropped"', () => {
    const res = parseGsiPayload(fixture('rc25-holstered-c4.json'));
    expect(res.ok).toBe(true);
    expect(res.diagnostics).toEqual([]);
    expect(res.payload?.bomb?.state).toBe('dropped');
    expect(res.payload?.allplayers?.['76561198000000001']?.weapons?.weapon_2?.state).toBe(
      'holstered',
    );
  });

  it('rejects non-plain-object roots with invalid_root', () => {
    for (const bad of [null, undefined, [], [1, 2], 'hello', 42, true]) {
      const res = parseGsiPayload(bad);
      expect(res.ok).toBe(false);
      expect(res.payload).toBeUndefined();
      expect(res.diagnostics).toEqual([{ code: 'invalid_root', path: '' }]);
      expect(res.truncated).toBe(false);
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
    const view = toPlayerView(parsed.payload!);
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
