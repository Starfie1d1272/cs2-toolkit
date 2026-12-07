import type { RadarCustomPlacements, RadarLayoutPreset } from './geometry.js';

export type RadarEntityFloorEmphasis = 'active' | 'equal';
export type RadarDefuseKitStyle = 'none' | 'text' | 'icon';
export type RadarSmokeTimerStyle = 'ring' | 'seconds' | 'both';
export type RadarBombStyle = 'icon' | 'badge';
export type RadarProjectileOutlineStyle = 'none' | 'subtle' | 'medium';

export interface RadarThemePresentation {
  readonly playerScale: number;
  readonly entityFloorEmphasis: RadarEntityFloorEmphasis;
  readonly defuseKitStyle: RadarDefuseKitStyle;
  readonly smokeTimerStyle: RadarSmokeTimerStyle;
  readonly bombStyle: RadarBombStyle;
  readonly projectileOutline: RadarProjectileOutlineStyle;
}

export interface RadarThemeColors {
  readonly ct: string;
  readonly t: string;
  readonly unknownSide: string;
  readonly bombCarrier: string;
  readonly bombPlanted: string;
  readonly bombDefused: string;
  readonly bombExploded: string;
  readonly bombExploding: string;
  readonly bombDropped: string;
  readonly defuseKitBg: string;
  readonly defuseKitText: string;
  readonly defuseKitStroke: string;
  readonly observedRing: string;
  readonly playerOutline: string;
  readonly playerStroke: string;
  readonly labelDark: string;
  readonly labelFlash: string;
  readonly damageArc: string;
  readonly muzzleFlash: string;
  readonly flashOverlay: string;
  readonly flameGlow: string;
  readonly flameMid: string;
  readonly flameCore: string;
  readonly smokeStroke: string;
  readonly siteBadgeBg: string;
  readonly siteBadgeText: string;
  readonly fallbackProjectile: string;
}

export interface RadarThemeTypography {
  readonly playerFont: string;
  readonly siteBadgeFont: string;
}

export interface RadarThemeArtwork {
  readonly filter: 'clean' | 'broadcast' | 'none';
  readonly singleAlpha: number;
  readonly activeFloorAlpha: number;
  readonly inactiveFloorAlpha: number;
  readonly unknownFloorAlpha: number;
}

export interface RadarTheme {
  readonly id: string;
  readonly layout: RadarLayoutPreset;
  readonly customPlacements?: RadarCustomPlacements;
  readonly siteBadges: boolean;
  readonly colors: RadarThemeColors;
  readonly typography: RadarThemeTypography;
  readonly artwork: RadarThemeArtwork;
  readonly presentation: RadarThemePresentation;
}

export interface RadarThemeInput {
  readonly id?: string;
  readonly layout?: RadarLayoutPreset;
  readonly customPlacements?: RadarCustomPlacements;
  readonly siteBadges?: boolean;
  readonly colors?: Partial<RadarThemeColors>;
  readonly typography?: Partial<RadarThemeTypography>;
  readonly artwork?: Partial<RadarThemeArtwork>;
  readonly presentation?: Partial<RadarThemePresentation>;
}

const DEFAULT_COLORS: RadarThemeColors = Object.freeze({
  ct: '#6aa8ff',
  t: '#f2bd4f',
  unknownSide: '#aab4c0',
  bombCarrier: '#f06f6f',
  bombPlanted: '#ff2d20',
  bombDefused: '#16a34a',
  bombExploded: '#4b5563',
  bombExploding: '#ea580c',
  bombDropped: '#d97706',
  defuseKitBg: '#0b1622',
  defuseKitText: '#7dd3fc',
  defuseKitStroke: '#38bdf8',
  observedRing: '#ffffff',
  playerOutline: '#f3f6fa',
  playerStroke: '#0b1119',
  labelDark: '#0b1119',
  labelFlash: '#5d6670',
  damageArc: '#ff6c69',
  muzzleFlash: '#fff4b0',
  flashOverlay: '#ffffff',
  flameGlow: '#e85f2f',
  flameMid: '#f49b3d',
  flameCore: '#ffd16a',
  smokeStroke: '#f7f8f8',
  siteBadgeBg: '#f3ce22',
  siteBadgeText: '#0b1119',
  fallbackProjectile: '#ecedef',
});

const DEFAULT_TYPOGRAPHY: RadarThemeTypography = Object.freeze({
  playerFont: '800 56px Inter, sans-serif',
  siteBadgeFont: '900 64px Inter, sans-serif',
});

const DEFAULT_PRESENTATION: RadarThemePresentation = Object.freeze({
  playerScale: 1,
  entityFloorEmphasis: 'active',
  defuseKitStyle: 'none',
  smokeTimerStyle: 'ring',
  bombStyle: 'icon',
  projectileOutline: 'none',
});

export const cleanTheme: RadarTheme = Object.freeze({
  id: 'clean',
  layout: 'clean',
  siteBadges: true,
  colors: DEFAULT_COLORS,
  typography: DEFAULT_TYPOGRAPHY,
  artwork: Object.freeze({
    filter: 'clean',
    singleAlpha: 0.84,
    activeFloorAlpha: 0.86,
    inactiveFloorAlpha: 0.5,
    unknownFloorAlpha: 0.72,
  }),
  presentation: DEFAULT_PRESENTATION,
});

export const broadcastTheme: RadarTheme = Object.freeze({
  id: 'broadcast',
  layout: 'broadcast',
  siteBadges: true,
  colors: DEFAULT_COLORS,
  typography: DEFAULT_TYPOGRAPHY,
  artwork: Object.freeze({
    filter: 'broadcast',
    singleAlpha: 0.84,
    activeFloorAlpha: 0.86,
    inactiveFloorAlpha: 0.5,
    unknownFloorAlpha: 0.72,
  }),
  presentation: DEFAULT_PRESENTATION,
});

export function resolveTheme(
  input?: RadarTheme | RadarThemeInput | null,
  base: RadarTheme = cleanTheme,
): RadarTheme {
  if (!input) return base;
  const rawScale = input.presentation?.playerScale;
  const normalizedScale =
    rawScale !== undefined && Number.isFinite(rawScale) && rawScale > 0
      ? Math.max(0.25, rawScale)
      : base.presentation.playerScale;
  return {
    id: input.id ?? base.id,
    layout: input.layout ?? base.layout,
    customPlacements: input.customPlacements ?? base.customPlacements,
    siteBadges: input.siteBadges ?? base.siteBadges,
    colors: input.colors ? { ...base.colors, ...input.colors } : base.colors,
    typography: input.typography ? { ...base.typography, ...input.typography } : base.typography,
    artwork: input.artwork ? { ...base.artwork, ...input.artwork } : base.artwork,
    presentation: input.presentation
      ? { ...base.presentation, ...input.presentation, playerScale: normalizedScale }
      : base.presentation,
  };
}
