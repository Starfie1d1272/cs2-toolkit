'use client';

import { useEffect, useRef } from 'react';
import type { RadarAssetProvider, RadarVerifiedMapAssets } from './assets.js';
import { createRadarRenderer, type RadarRenderer } from './renderer.js';
import { cleanTheme, type RadarTheme, type RadarThemeInput } from './theme.js';
import type {
  RadarDiagnostic,
  RadarFrameRenderedInfo,
  RadarRenderState,
  RadarStatus,
} from './types.js';

export interface RadarRenderSource {
  getState(now: number, options?: { readonly reducedMotion?: boolean }): RadarRenderState | null;
  subscribe?(listener: () => void): () => void;
}

export interface RadarViewProps {
  readonly state?: RadarRenderState | null;
  readonly source?: RadarRenderSource | null;
  readonly assetProvider?: RadarAssetProvider | null;
  readonly verifiedAssets?: RadarVerifiedMapAssets | null;
  readonly theme?: RadarTheme | RadarThemeInput | null;
  readonly paused?: boolean;
  readonly reducedMotion?: boolean;
  readonly staticFrame?: boolean;
  readonly className?: string;
  readonly ariaLabel?: string;
  readonly onStatusChange?: (status: RadarStatus) => void;
  readonly onDiagnostic?: (diagnostic: RadarDiagnostic) => void;
  readonly onFrameRendered?: (info: RadarFrameRenderedInfo) => void;
}

/**
 * Lightweight React canvas wrapper around createRadarRenderer().
 * Syncs props/source/theme and disposes the WebGL 2 renderer only on unmount.
 *
 * Note: `paused` freezes presentation time (`frozenAt`) and continuous rAF
 * scheduling; business data staleness/freezing remains owned by the host.
 */
export function RadarView({
  state,
  source,
  assetProvider = null,
  verifiedAssets = null,
  theme = null,
  paused = false,
  reducedMotion = false,
  staticFrame = false,
  className,
  ariaLabel = 'Radar',
  onStatusChange,
  onDiagnostic,
  onFrameRendered,
}: RadarViewProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const rendererRef = useRef<RadarRenderer | null>(null);
  const scheduleRef = useRef<(() => void) | null>(null);
  const frozenAtRef = useRef<number | null>(null);
  const latestProps = useRef({
    state,
    source,
    paused,
    reducedMotion,
    staticFrame,
    onStatusChange,
    onDiagnostic,
    onFrameRendered,
  });
  latestProps.current = {
    state,
    source,
    paused,
    reducedMotion,
    staticFrame,
    onStatusChange,
    onDiagnostic,
    onFrameRendered,
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    let disposed = false;
    let rafId = 0;

    const isVisible = () =>
      typeof document === 'undefined' || document.visibilityState === 'visible';

    const scheduleFrame = () => {
      if (disposed || rafId !== 0) return;
      rafId = requestAnimationFrame(draw);
    };
    scheduleRef.current = scheduleFrame;

    const renderer = createRadarRenderer(canvas, {
      assetProvider,
      verifiedAssets,
      theme,
      onStatusChange: (s) => latestProps.current.onStatusChange?.(s),
      onDiagnostic: (d) => latestProps.current.onDiagnostic?.(d),
      onFrameRendered: (info) => latestProps.current.onFrameRendered?.(info),
      onNeedsRender: scheduleFrame,
    });
    rendererRef.current = renderer;

    function draw() {
      if (disposed) return;
      rafId = 0;
      const props = latestProps.current;
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      if (props.paused || props.staticFrame) {
        frozenAtRef.current ??= now;
      } else {
        frozenAtRef.current = null;
      }
      const effectiveNow = frozenAtRef.current ?? now;
      const nextState = props.source
        ? props.source.getState(effectiveNow, { reducedMotion: props.reducedMotion })
        : (props.state ?? null);

      if (nextState) {
        renderer.render(nextState);
        if (
          renderer.getStatus() === 'ready' &&
          !props.staticFrame &&
          !props.paused &&
          !props.reducedMotion &&
          isVisible() &&
          nextState.activeMotion
        ) {
          scheduleFrame();
        }
      } else {
        renderer.clear();
      }
    }

    const handleResize = () => {
      renderer.resize();
      scheduleFrame();
    };

    const handleVisibility = () => {
      if (isVisible()) {
        scheduleFrame();
      } else if (rafId !== 0) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
    };

    const resizeObserver =
      typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(handleResize);
    resizeObserver?.observe(canvas);
    if (typeof window !== 'undefined') window.addEventListener('resize', handleResize);
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibility);
    }

    scheduleFrame();

    return () => {
      disposed = true;
      scheduleRef.current = null;
      rendererRef.current = null;
      if (rafId !== 0) cancelAnimationFrame(rafId);
      resizeObserver?.disconnect();
      if (typeof window !== 'undefined') window.removeEventListener('resize', handleResize);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibility);
      }
      renderer.dispose();
    };
  }, []);

  useEffect(() => {
    frozenAtRef.current = null;
    const schedule = scheduleRef.current;
    if (!schedule) return;
    const unsubscribe = source?.subscribe?.(schedule);
    schedule();
    return () => {
      unsubscribe?.();
    };
  }, [source]);

  useEffect(() => {
    rendererRef.current?.setMapResources(assetProvider, verifiedAssets);
    scheduleRef.current?.();
  }, [assetProvider, verifiedAssets]);

  useEffect(() => {
    rendererRef.current?.setTheme(theme ?? cleanTheme);
    scheduleRef.current?.();
  }, [theme]);

  useEffect(() => {
    scheduleRef.current?.();
  }, [state, paused, reducedMotion, staticFrame]);

  return (
    <canvas
      ref={canvasRef}
      aria-label={ariaLabel}
      className={className}
      data-radar-paused={paused}
      data-radar-static={staticFrame}
    />
  );
}
