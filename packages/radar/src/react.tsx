'use client';

import { useEffect, useRef } from 'react';
import type { RadarAssetProvider, RadarVerifiedMapAssets } from './assets.js';
import {
  RealtimePresenter,
  type RadarMapResolver,
  type RealtimePresenterEventAuthority,
} from './realtime-presenter.js';
import { createRadarRenderer, type RadarRenderer } from './renderer.js';
import { cleanTheme, type RadarTheme, type RadarThemeInput } from './theme.js';
import type {
  RadarDiagnostic,
  RadarFrameRenderedInfo,
  RadarRenderState,
  RadarStatus,
  RadarViewFrame,
  RadarViewSource,
} from './types.js';

export interface RadarRenderSource {
  getState(now: number, options?: { readonly reducedMotion?: boolean }): RadarRenderState | null;
  subscribe?(listener: () => void): () => void;
}

export interface UseRealtimeRadarSourceOptions {
  /** Optional host RadarViewSource (getSnapshot + subscribe). */
  readonly source?: RadarViewSource | null;
  /** Optional direct frame input when not using a RadarViewSource. */
  readonly frame?: RadarViewFrame | null;
  /** Enable automatic viewport zoom in RealtimePresenter (default: false). */
  readonly autoZoom?: boolean;
  /** Freeze presentation time while paused (default: false). */
  readonly paused?: boolean;
  /** Changing revision resets RealtimePresenter history and re-ingests current snapshot if present. */
  readonly revision?: string | number | null;
  readonly eventAuthority?: RealtimePresenterEventAuthority;
  readonly resolveMap?: RadarMapResolver;
  /** Optional clock function for frame ingestion timestamps (defaults to performance.now / Date.now). */
  readonly now?: () => number;
}

function defaultNow(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

/**
 * Bridges a host RadarViewSource (or direct RadarViewFrame) through a component-scoped
 * RealtimePresenter into a stable RadarRenderSource consumable by <RadarView source={...} />.
 */
export function useRealtimeRadarSource(
  options: UseRealtimeRadarSourceOptions = {},
): RadarRenderSource {
  const presenterRef = useRef<RealtimePresenter | null>(null);
  if (!presenterRef.current) {
    presenterRef.current = new RealtimePresenter({
      eventAuthority: options.eventAuthority,
      resolveMap: options.resolveMap,
    });
  }

  const listenersRef = useRef<Set<() => void> | null>(null);
  if (!listenersRef.current) {
    listenersRef.current = new Set();
  }

  const optionsRef = useRef(options);
  optionsRef.current = options;

  const frozenAtRef = useRef<number | null>(null);
  const prevRevisionRef = useRef(options.revision);
  const prevPausedRef = useRef(options.paused);

  const notify = () => {
    const listeners = listenersRef.current;
    if (!listeners) return;
    for (const listener of listeners) {
      listener();
    }
  };

  const renderSourceRef = useRef<RadarRenderSource | null>(null);
  if (!renderSourceRef.current) {
    renderSourceRef.current = {
      getState(
        now: number,
        stateOptions?: { readonly reducedMotion?: boolean },
      ): RadarRenderState | null {
        const presenter = presenterRef.current;
        if (!presenter || (!presenter.snapshot && !presenter.diagnostic)) {
          return null;
        }
        const currentOptions = optionsRef.current;
        const paused = currentOptions.paused ?? false;
        const autoZoom = currentOptions.autoZoom ?? false;
        const reducedMotion = stateOptions?.reducedMotion ?? false;
        if (paused) {
          frozenAtRef.current ??= now;
        } else {
          frozenAtRef.current = null;
        }
        const effectiveNow = frozenAtRef.current ?? now;
        presenter.tick(effectiveNow, autoZoom, reducedMotion);
        return presenter.getRenderState(effectiveNow, reducedMotion);
      },
      subscribe(listener: () => void): () => void {
        const listeners = listenersRef.current!;
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
    };
  }

  useEffect(() => {
    if (prevRevisionRef.current !== options.revision) {
      prevRevisionRef.current = options.revision;
      frozenAtRef.current = null;
      presenterRef.current?.reset(null);
      const currentOptions = optionsRef.current;
      const snap =
        currentOptions.frame !== undefined
          ? currentOptions.frame
          : (currentOptions.source?.getSnapshot() ?? null);
      if (snap) {
        const now = (currentOptions.now ?? defaultNow)();
        presenterRef.current?.accept(snap, now, true);
      }
      notify();
    }
  }, [options.revision]);

  useEffect(() => {
    if (prevPausedRef.current !== options.paused) {
      prevPausedRef.current = options.paused;
      if (!options.paused) {
        frozenAtRef.current = null;
      }
      notify();
    }
  }, [options.paused]);

  useEffect(() => {
    const source = options.source;
    if (!source) return;
    const ingest = (reconnect = false) => {
      const now = (optionsRef.current.now ?? defaultNow)();
      presenterRef.current?.accept(source.getSnapshot(), now, reconnect);
      notify();
    };
    ingest(false);
    const unsubscribe = source.subscribe(() => ingest(false));
    return () => {
      unsubscribe();
    };
  }, [options.source]);

  useEffect(() => {
    if (options.source || options.frame === undefined) return;
    const now = (optionsRef.current.now ?? defaultNow)();
    presenterRef.current?.accept(options.frame, now, false);
    notify();
  }, [options.source, options.frame]);

  useEffect(() => {
    return () => {
      frozenAtRef.current = null;
      presenterRef.current?.reset(null);
      listenersRef.current?.clear();
    };
  }, []);

  return renderSourceRef.current;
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
