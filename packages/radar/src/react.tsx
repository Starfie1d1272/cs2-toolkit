'use client';

import { useEffect, useRef } from 'react';
import type { RadarAssetProvider } from './assets.js';
import { createRadarRenderer, type RadarRenderer } from './renderer.js';
import type { RadarTheme, RadarThemeInput } from './theme.js';
import type { RadarDiagnostic, RadarRenderState, RadarStatus } from './types.js';

export interface RadarRenderSource {
  getState(now: number): RadarRenderState | null;
  subscribe?(listener: () => void): () => void;
}

export interface RadarViewProps {
  readonly state?: RadarRenderState | null;
  readonly source?: RadarRenderSource | null;
  readonly assetProvider?: RadarAssetProvider | null;
  readonly theme?: RadarTheme | RadarThemeInput | null;
  readonly paused?: boolean;
  readonly reducedMotion?: boolean;
  readonly staticFrame?: boolean;
  readonly className?: string;
  readonly ariaLabel?: string;
  readonly onStatusChange?: (status: RadarStatus) => void;
  readonly onDiagnostic?: (diagnostic: RadarDiagnostic) => void;
}

/**
 * Lightweight React canvas wrapper around createRadarRenderer().
 * Syncs props/source/theme and disposes the WebGL 2 renderer on unmount.
 */
export function RadarView({
  state,
  source,
  assetProvider = null,
  theme = null,
  paused = false,
  reducedMotion = false,
  staticFrame = false,
  className,
  ariaLabel = 'Radar',
  onStatusChange,
  onDiagnostic,
}: RadarViewProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const rendererRef = useRef<RadarRenderer | null>(null);
  const scheduleRef = useRef<(() => void) | null>(null);
  const latestProps = useRef({
    state,
    source,
    paused,
    reducedMotion,
    staticFrame,
    onStatusChange,
    onDiagnostic,
  });
  latestProps.current = {
    state,
    source,
    paused,
    reducedMotion,
    staticFrame,
    onStatusChange,
    onDiagnostic,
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
      theme,
      onStatusChange: (s) => latestProps.current.onStatusChange?.(s),
      onDiagnostic: (d) => latestProps.current.onDiagnostic?.(d),
      onNeedsRender: scheduleFrame,
    });
    rendererRef.current = renderer;

    function draw() {
      if (disposed) return;
      rafId = 0;
      const props = latestProps.current;
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      const nextState = props.source ? props.source.getState(now) : (props.state ?? null);
      if (nextState) {
        renderer.render(nextState);
        if (
          !props.staticFrame &&
          !props.paused &&
          !props.reducedMotion &&
          isVisible() &&
          nextState.activeMotion
        ) {
          scheduleFrame();
        }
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

    const unsubscribe = source?.subscribe?.(scheduleFrame);
    scheduleFrame();

    return () => {
      disposed = true;
      scheduleRef.current = null;
      rendererRef.current = null;
      if (rafId !== 0) cancelAnimationFrame(rafId);
      unsubscribe?.();
      resizeObserver?.disconnect();
      if (typeof window !== 'undefined') window.removeEventListener('resize', handleResize);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibility);
      }
      renderer.dispose();
    };
  }, [source]);

  useEffect(() => {
    rendererRef.current?.setAssetProvider(assetProvider);
    scheduleRef.current?.();
  }, [assetProvider]);

  useEffect(() => {
    if (theme) {
      rendererRef.current?.setTheme(theme);
      scheduleRef.current?.();
    }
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
