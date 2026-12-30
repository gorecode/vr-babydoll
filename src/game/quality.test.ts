import { describe, expect, it } from 'vitest';
import { resolveQuality } from './quality';
import { BOOT_STAGES, bootLabel, bootProgress, bootText, clamp01 } from './boot';

const desktop = { touchMode: false, coarsePointer: false, smallViewport: false };

describe('quality · automatic light mode for mobile', () => {
  it('honours an explicit URL override over any device hints', () => {
    expect(resolveQuality('high', { touchMode: true, coarsePointer: true, smallViewport: true, deviceMemory: 2 })).toEqual({
      mode: 'high',
      reason: 'url',
    });
    expect(resolveQuality('low', desktop)).toEqual({ mode: 'low', reason: 'url' });
  });

  it('defaults touch, coarse pointer, small viewport and low-memory devices to low', () => {
    expect(resolveQuality(null, { ...desktop, touchMode: true })).toEqual({ mode: 'low', reason: 'mobile' });
    expect(resolveQuality(null, { ...desktop, coarsePointer: true })).toEqual({ mode: 'low', reason: 'mobile' });
    expect(resolveQuality(null, { ...desktop, smallViewport: true })).toEqual({ mode: 'low', reason: 'mobile' });
    expect(resolveQuality(null, { ...desktop, deviceMemory: 4 })).toEqual({ mode: 'low', reason: 'mobile' });
    expect(resolveQuality(null, { ...desktop, deviceMemory: 8 })).toEqual({ mode: 'high', reason: 'default' });
    expect(resolveQuality(null, desktop)).toEqual({ mode: 'high', reason: 'default' });
    expect(resolveQuality('weird', desktop)).toEqual({ mode: 'high', reason: 'default' });
  });
});

describe('boot · loading progress across the three models', () => {
  it('clamps fractions and keeps stage progress inside the stage range', () => {
    expect(clamp01(Number.NaN)).toBe(0);
    expect(clamp01(-1)).toBe(0);
    expect(clamp01(2)).toBe(1);
    for (const stage of Object.keys(BOOT_STAGES) as Array<keyof typeof BOOT_STAGES>) {
      const def = BOOT_STAGES[stage];
      expect(bootProgress(stage, 0)).toBeCloseTo(def.start, 6);
      expect(bootProgress(stage, 1)).toBeCloseTo(def.end, 6);
      expect(bootProgress(stage, 0.5)).toBeGreaterThan(def.start);
      expect(bootProgress(stage, 0.5)).toBeLessThan(def.end);
      expect(bootLabel(stage)).toContain('…');
    }
  });

  it('formats percent text monotonically from basement to finish', () => {
    expect(bootText('basement', 0)).toContain('Подвал');
    expect(bootText('pups', 0.5)).toContain('Пупс');
    expect(bootText('hands', 1)).toContain('Руки');
    const values = [bootProgress('basement', 0), bootProgress('basement', 1), bootProgress('pups', 1), bootProgress('hands', 1), bootProgress('finish', 1)];
    for (let i = 1; i < values.length; i += 1) expect(values[i]).toBeGreaterThanOrEqual(values[i - 1]);
    expect(bootProgress('finish', 1)).toBeLessThan(1);
  });
});
