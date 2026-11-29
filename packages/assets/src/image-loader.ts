import type { ImageLoadFunction, RadarImageSource } from './types.js';

const DEFAULT_MAX_CACHE_SIZE = 64;
const DEFAULT_TIMEOUT_MS = 15_000;

function createAbortError(reason?: unknown): Error {
  if (reason instanceof Error) {
    return reason;
  }
  if (typeof DOMException !== 'undefined') {
    return new DOMException(
      typeof reason === 'string' && reason.length > 0 ? reason : 'The operation was aborted.',
      'AbortError',
    );
  }
  const err = new Error(
    typeof reason === 'string' && reason.length > 0 ? reason : 'The operation was aborted.',
  );
  err.name = 'AbortError';
  return err;
}

export function defaultBrowserImageLoader(url: string): Promise<RadarImageSource> {
  if (typeof Image === 'undefined') {
    return Promise.reject(
      new Error(
        `HTMLImageElement is not available in this environment; provide options.imageLoader to load "${url}".`,
      ),
    );
  }

  return new Promise<RadarImageSource>((resolve, reject) => {
    const img = new Image();
    try {
      if (typeof globalThis.location?.href === 'string') {
        const resolved = new URL(url, globalThis.location.href);
        if (resolved.origin !== globalThis.location.origin) {
          img.crossOrigin = 'anonymous';
        }
      }
    } catch {
      // Ignore URL parse errors for relative or custom scheme URLs
    }

    const cleanup = () => {
      img.onload = null;
      img.onerror = null;
    };

    img.onload = () => {
      cleanup();
      if (typeof img.decode === 'function') {
        img.decode().then(
          () => resolve(img),
          () => resolve(img),
        );
      } else {
        resolve(img);
      }
    };

    img.onerror = () => {
      cleanup();
      reject(new Error(`Failed to load image: ${url}`));
    };

    img.src = url;
  });
}

function withCallerAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) {
    return promise;
  }
  if (signal.aborted) {
    return Promise.reject(createAbortError(signal.reason));
  }

  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      signal.removeEventListener('abort', onAbort);
      reject(createAbortError(signal.reason));
    };

    signal.addEventListener('abort', onAbort, { once: true });

    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        if (signal.aborted) {
          reject(createAbortError(signal.reason));
        } else {
          resolve(value);
        }
      },
      (err) => {
        signal.removeEventListener('abort', onAbort);
        if (signal.aborted) {
          reject(createAbortError(signal.reason));
        } else {
          reject(err);
        }
      },
    );
  });
}

function withTimeout<T>(promise: Promise<T>, url: string, timeoutMs: number): Promise<T> {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    return promise;
  }
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`Image load timed out after ${timeoutMs}ms: ${url}`));
    }, timeoutMs);

    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

/**
 * 归属于单个 Provider 实例的共享图像加载器：
 * - 有界 LRU 缓存（默认上限 64）；
 * - 并发 in-flight 请求去重；
 * - 可配置请求超时（默认 15000ms），失败/超时后清理 in-flight 记录以允许后续重试；
 * - 单个消费者触发 AbortSignal 仅取消其自身的等待 Promise，绝不中止其他消费者共享的底层下载；
 * - 返回的图像资源由 Provider 缓存所有，Renderer 只借用绘制，绝不可销毁。
 */
export class SharedImageLoader {
  private readonly maxCacheSize: number;
  private readonly timeoutMs: number;
  private readonly loader: ImageLoadFunction;
  private readonly cache = new Map<string, RadarImageSource>();
  private readonly inFlight = new Map<string, Promise<RadarImageSource>>();

  constructor(options?: {
    maxCacheSize?: number;
    timeoutMs?: number;
    imageLoader?: ImageLoadFunction;
  }) {
    const max = options?.maxCacheSize ?? DEFAULT_MAX_CACHE_SIZE;
    this.maxCacheSize = Number.isInteger(max) && max >= 0 ? max : DEFAULT_MAX_CACHE_SIZE;
    const timeout = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.timeoutMs = Number.isFinite(timeout) && timeout >= 0 ? timeout : DEFAULT_TIMEOUT_MS;
    this.loader = options?.imageLoader ?? defaultBrowserImageLoader;
  }

  load(url: string, signal?: AbortSignal): Promise<RadarImageSource> {
    if (signal?.aborted) {
      return Promise.reject(createAbortError(signal.reason));
    }

    const cached = this.cache.get(url);
    if (cached !== undefined) {
      // Refresh LRU position
      this.cache.delete(url);
      this.cache.set(url, cached);
      return Promise.resolve(cached);
    }

    let sharedPromise = this.inFlight.get(url);
    if (!sharedPromise) {
      // Never pass any single caller's AbortSignal to the underlying shared download.
      let rawPromise: Promise<RadarImageSource>;
      try {
        rawPromise = Promise.resolve(this.loader(url));
      } catch (err) {
        rawPromise = Promise.reject(err);
      }

      sharedPromise = withTimeout(rawPromise, url, this.timeoutMs).then(
        (image) => {
          this.inFlight.delete(url);
          this.putCache(url, image);
          return image;
        },
        (err) => {
          this.inFlight.delete(url);
          throw err;
        },
      );
      this.inFlight.set(url, sharedPromise);
    }

    return withCallerAbort(sharedPromise, signal);
  }

  hasCached(url: string): boolean {
    return this.cache.has(url);
  }

  get cacheSize(): number {
    return this.cache.size;
  }

  clear(): void {
    this.cache.clear();
  }

  private putCache(url: string, image: RadarImageSource): void {
    if (this.maxCacheSize === 0) {
      return;
    }
    if (this.cache.has(url)) {
      this.cache.delete(url);
    } else if (this.cache.size >= this.maxCacheSize) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey !== undefined) {
        this.cache.delete(oldestKey);
      }
    }
    this.cache.set(url, image);
  }
}
