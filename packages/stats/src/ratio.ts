import type { RatioSample } from './types.js';

export function ratioSample(numerator: number, denominator: number): RatioSample {
  return {
    numerator,
    denominator,
    value: denominator === 0 ? null : numerator / denominator,
  };
}
