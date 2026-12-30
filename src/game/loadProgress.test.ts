import { describe, expect, it } from 'vitest';
import { progressFraction } from './loadProgress';

describe('loadProgress · GLTF byte progress', () => {
  it('clamps valid byte fractions to 0..1', () => {
    expect(progressFraction(0, 100)).toBe(0);
    expect(progressFraction(50, 100)).toBe(0.5);
    expect(progressFraction(100, 100)).toBe(1);
    expect(progressFraction(150, 100)).toBe(1);
  });

  it('reports 0 when total is unknown or invalid', () => {
    expect(progressFraction(50, 0)).toBe(0);
    expect(progressFraction(50, -1)).toBe(0);
    expect(progressFraction(Number.NaN, 100)).toBe(0);
    expect(progressFraction(50, Number.POSITIVE_INFINITY)).toBe(0);
  });
});
