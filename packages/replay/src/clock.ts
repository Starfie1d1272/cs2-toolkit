import type { ReplayGrid } from './contract.js';

export function tickToTimeMs(tick: number, startTick: number, tickrate: number): number {
  return ((tick - startTick) / tickrate) * 1000;
}
export function timeMsToTick(timeMs: number, startTick: number, tickrate: number): number {
  return startTick + (timeMs / 1000) * tickrate;
}

/** Explicit legacy playback fallback. Never used to impute a source observation. */
export function replayTickrate(tickrate: number | null | undefined): number {
  return tickrate != null && Number.isFinite(tickrate) && tickrate > 0 ? tickrate : 64;
}

export function replayEndTick(round: ReplayGrid): number {
  const end = round.targetEndTick ?? round.officialEndTick;
  const last = round.startTick + Math.max(0, round.frameCount - 1) * round.tickStep;
  return Math.max(round.startTick, end != null && Number.isFinite(end) ? end : last);
}

/** Hold the last observed sample during the round tail without creating a synthetic frame. */
export function replayFrameIndex(round: ReplayGrid, tick: number): number | null {
  if (
    !Number.isFinite(tick) ||
    tick < round.startTick ||
    round.frameCount < 1 ||
    round.tickStep <= 0
  )
    return null;
  return Math.min(Math.floor((tick - round.startTick) / round.tickStep), round.frameCount - 1);
}

type PlaybackState = { tick: number; playing: boolean; speed: number };

export class ReplayPlaybackClock {
  timeMs = 0;
  private previousFrameMs = 0;
  private lastUiSyncMs = 0;
  private lastEmittedTick: number | null = null;
  private state: PlaybackState | null = null;

  constructor(
    private readonly startTick: number,
    private readonly endTimeMs: number,
    private readonly tickrate: number,
  ) {
    if (
      !Number.isFinite(startTick) ||
      !Number.isFinite(endTimeMs) ||
      endTimeMs < 0 ||
      !Number.isFinite(tickrate) ||
      tickrate <= 0
    )
      throw new RangeError('Invalid clock bounds');
  }

  sync(state: PlaybackState, now: number): void {
    if (!Number.isFinite(state.speed) || state.speed <= 0)
      throw new RangeError('Invalid playback speed');
    if (!this.state || (state.tick !== this.state.tick && state.tick !== this.lastEmittedTick)) {
      this.seek(state.tick, now);
    } else if (state.playing !== this.state.playing || state.speed !== this.state.speed) {
      this.previousFrameMs = now;
      if (state.playing !== this.state.playing) this.lastUiSyncMs = now;
    }
    this.state = state;
  }

  seek(tick: number, now: number): void {
    if (!Number.isFinite(tick) || !Number.isFinite(now)) throw new RangeError('Invalid seek');
    this.timeMs = Math.max(
      0,
      Math.min(this.endTimeMs, tickToTimeMs(tick, this.startTick, this.tickrate)),
    );
    this.previousFrameMs = now;
    this.lastUiSyncMs = now;
    this.lastEmittedTick = null;
  }

  advance(now: number): Pick<PlaybackState, 'tick' | 'playing'> | null {
    if (!this.state?.playing) return null;
    if (!Number.isFinite(now) || now < this.previousFrameMs) return null;
    const deltaMs = now - this.previousFrameMs;
    this.previousFrameMs = now;
    this.timeMs = Math.min(this.endTimeMs, this.timeMs + deltaMs * this.state.speed);
    const playing = this.timeMs < this.endTimeMs;
    if (playing && now - this.lastUiSyncMs < 100) return null;

    this.lastUiSyncMs = now;
    const tick = Math.round(timeMsToTick(this.timeMs, this.startTick, this.tickrate));
    this.lastEmittedTick = tick;
    if (!playing) this.state = { ...this.state, playing: false };
    return { tick, playing };
  }
}

export type ReplayClockMode = 'cursor' | 'event';
export type ReplayClockPhase = 'freeze' | 'round' | 'bomb' | 'round-end';
export interface ReplayClockRound {
  freezeEndTick: number;
  officialEndTick?: number;
  targetEndTick?: number;
  bomb: { plantTick: number; defuseTick: number | null; explodeTick: number | null } | null;
}

export interface ReplayClockState {
  phase: ReplayClockPhase;
  secondsRemaining: number | null;
  durationSource: 'standard' | 'observed' | null;
  nextRound: boolean;
}

/** The cursor enters the new phase at the boundary. Events retain their decisive tick. */
export function deriveReplayClock(
  round: ReplayClockRound,
  tick: number,
  tickrate: number,
  standard: { roundSeconds: number; bombSeconds: number },
  mode: ReplayClockMode = 'cursor',
): ReplayClockState {
  const rate = replayTickrate(tickrate);
  if (tick < round.freezeEndTick)
    return { phase: 'freeze', secondsRemaining: null, durationSource: null, nextRound: false };
  const bomb = round.bomb;
  const past = (end: number) => (mode === 'event' ? tick > end : tick >= end);
  const valid = (end: number | null | undefined): end is number =>
    end != null && Number.isFinite(end);
  const explosion =
    bomb && valid(bomb.explodeTick) && bomb.explodeTick >= bomb.plantTick ? bomb.explodeTick : null;
  const defuse =
    bomb && valid(bomb.defuseTick) && bomb.defuseTick >= bomb.plantTick ? bomb.defuseTick : null;
  const resolution = Math.min(explosion ?? Infinity, defuse ?? Infinity);
  const end = valid(round.officialEndTick) ? round.officialEndTick : resolution;
  if (past(end) || past(resolution)) {
    const target = round.targetEndTick;
    const nextRound = past(end) && valid(target) && target > end;
    return {
      phase: 'round-end',
      secondsRemaining: nextRound ? Math.max(0, (target - tick) / rate) : 0,
      durationSource: 'observed',
      nextRound,
    };
  }
  if (bomb && tick >= bomb.plantTick) {
    // Early defusal does not measure fuse duration.
    const duration =
      explosion === null ? standard.bombSeconds : (explosion - bomb.plantTick) / rate;
    return {
      phase: 'bomb',
      secondsRemaining: Math.max(0, duration - (tick - bomb.plantTick) / rate),
      durationSource: explosion === null ? 'standard' : 'observed',
      nextRound: false,
    };
  }
  return {
    phase: 'round',
    secondsRemaining: Math.max(0, standard.roundSeconds - (tick - round.freezeEndTick) / rate),
    durationSource: 'standard',
    nextRound: false,
  };
}
