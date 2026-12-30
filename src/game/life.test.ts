import { describe, expect, it } from 'vitest';
import {
  computeCarrySway,
  computeGazeAngles,
  LAMP_REACT_COOLDOWN,
  LifeReactions,
  MURMUR_FIRST_DELAY,
  reactionEnvelope,
  TUCK_SECONDS,
  TuckRitual,
  YAWN_FIRST_DELAY,
} from './logic';

const baseCtx = {
  asleep: false,
  carried: false,
  inCradle: false,
  lullabyProgress: 0,
  lampBrightness: 1,
};

function step(model: LifeReactions, seconds: number, ctx: Parameters<LifeReactions['update']>[1], dt = 1 / 30): string[] {
  const out: string[] = [];
  const frames = Math.round(seconds / dt);
  for (let i = 0; i < frames; i += 1) {
    const r = model.update(dt, ctx);
    if (r) out.push(r);
  }
  return out;
}

describe('computeGazeAngles', () => {
  it('turns the face toward the camera on the doll side axes', () => {
    const lookRight = computeGazeAngles(1, 0.8, 0);
    expect(lookRight.z).toBeLessThan(0);
    expect(lookRight.x).toBeCloseTo(0, 5);
    const lookDownBody = computeGazeAngles(0, 0.8, 1);
    expect(lookDownBody.x).toBeGreaterThan(0);
    const lookBack = computeGazeAngles(0, 0.8, -1);
    expect(lookBack.x).toBeLessThan(0);
    expect(computeGazeAngles(0, 0, 0)).toEqual({ x: 0, y: 0, z: 0 });
  });

  it('clamps angles to subtle natural limits', () => {
    const g = computeGazeAngles(10, 0.01, 0);
    expect(Math.abs(g.z)).toBeLessThanOrEqual(0.42 + 1e-6);
    expect(Math.abs(g.y)).toBeLessThanOrEqual(0.12 + 1e-6);
    const g2 = computeGazeAngles(0, 0.01, 10);
    expect(Math.abs(g2.x)).toBeLessThanOrEqual(0.34 + 1e-6);
  });
});

describe('computeCarrySway', () => {
  it('is zero when stationary and alternates limbs while walking', () => {
    expect(computeCarrySway(1.2, 0)).toEqual({ bounce: 0, torso: 0, armL: 0, armR: 0, legL: 0, legR: 0 });
    const a = computeCarrySway(Math.PI / 2, 1);
    expect(a.armL).toBeGreaterThan(0);
    expect(a.armR).toBeLessThan(0);
    expect(a.legL).toBeLessThan(0);
    expect(a.legR).toBeGreaterThan(0);
    expect(a.bounce).toBeLessThanOrEqual(0);
    const b = computeCarrySway((Math.PI * 3) / 2, 1);
    expect(b.armL).toBeCloseTo(-a.armL, 5);
    const soft = computeCarrySway(Math.PI / 2, 0.25);
    expect(Math.abs(soft.armL)).toBeLessThan(Math.abs(a.armL));
  });

  it('writes into an output object without allocating a new shape', () => {
    const out = { bounce: 0, torso: 0, armL: 0, armR: 0, legL: 0, legR: 0 };
    expect(computeCarrySway(0.4, 1, out)).toBe(out);
    expect(out.armL).not.toBe(0);
  });
});

describe('reactionEnvelope', () => {
  it('rises then falls smoothly to zero at both ends', () => {
    expect(reactionEnvelope(0, 1.9)).toBe(0);
    expect(reactionEnvelope(1.9, 1.9)).toBe(0);
    expect(reactionEnvelope(0.95, 1.9)).toBeGreaterThan(0.95);
    expect(reactionEnvelope(0.2, 1.9)).toBeGreaterThan(0);
  });
});

describe('LifeReactions', () => {
  it('yawns sparsely only while carried or in the cradle', () => {
    const model = new LifeReactions();
    expect(step(model, 20, baseCtx)).toEqual([]);
    const carried = { ...baseCtx, carried: true };
    expect(step(model, YAWN_FIRST_DELAY - 0.5, carried)).toEqual([]);
    const events = step(model, 1, carried);
    expect(events).toEqual(['yawn']);
    expect(model.yawnCount).toBe(1);
    // Cooldown / gap keeps it non-spammy.
    expect(step(model, 5, carried)).toEqual([]);
  });

  it('murmurs softly in the cradle while settling to sleep', () => {
    const model = new LifeReactions();
    const cradle = { ...baseCtx, inCradle: true, lullabyProgress: 0.3 };
    expect(step(model, MURMUR_FIRST_DELAY - 0.5, cradle)).toEqual([]);
    const events = step(model, 1, cradle);
    expect(events).toEqual(['murmur']);
    expect(model.murmurCount).toBe(1);
  });

  it('reacts to a sudden lamp dip with cooldown and ignores changes while asleep', () => {
    const model = new LifeReactions();
    expect(step(model, 1, baseCtx)).toEqual([]);
    const dip = model.update(1 / 30, { ...baseCtx, lampBrightness: 0.6 });
    expect(dip).toBe('lamp');
    expect(model.lampCount).toBe(1);
    // Immediate dip again is suppressed by cooldown.
    expect(model.update(1 / 30, { ...baseCtx, lampBrightness: 0.9 })).toBeNull();
    expect(model.update(1 / 30, { ...baseCtx, lampBrightness: 0.55 })).toBeNull();
    // After cooldown a fresh dip can react again, but not while asleep.
    expect(step(model, LAMP_REACT_COOLDOWN + 0.2, baseCtx)).toEqual([]);
    expect(step(model, 2, { ...baseCtx, asleep: true, lampBrightness: 1 })).toEqual([]);
    expect(model.update(1 / 30, { ...baseCtx, asleep: true, lampBrightness: 0.5 })).toBeNull();
    // Waking up with the lamp restored, then another dip reacts again.
    expect(model.update(1 / 30, { ...baseCtx, lampBrightness: 1 })).toBeNull();
    expect(model.update(1 / 30, { ...baseCtx, lampBrightness: 0.5 })).toBe('lamp');
  });

  it('resets counters and timers cleanly', () => {
    const model = new LifeReactions();
    step(model, YAWN_FIRST_DELAY + 0.2, { ...baseCtx, carried: true });
    expect(model.yawnCount).toBeGreaterThan(0);
    model.reset();
    expect(model.yawnCount).toBe(0);
    expect(model.murmurCount).toBe(0);
    expect(model.lampCount).toBe(0);
    expect(step(model, 2, { ...baseCtx, carried: true })).toEqual([]);
  });
});

describe('TuckRitual', () => {
  it('only allows tucking asleep in the cradle', () => {
    const ritual = new TuckRitual();
    expect(ritual.request(false, true)).toBe(false);
    expect(ritual.request(true, false)).toBe(false);
    expect(ritual.request(true, true)).toBe(true);
    expect(ritual.covered).toBe(true);
    expect(ritual.count).toBe(1);
  });

  it('settles over time and is repeatable without extra reward state', () => {
    const ritual = new TuckRitual();
    ritual.request(true, true);
    const frames = Math.ceil(TUCK_SECONDS / 2 / (1 / 30));
    for (let i = 0; i < frames; i += 1) ritual.update(1 / 30, true);
    expect(ritual.progress).toBeGreaterThan(0.4);
    expect(ritual.progress).toBeLessThan(1);
    for (let i = 0; i < 90; i += 1) ritual.update(1 / 30, true);
    expect(ritual.progress).toBe(1);
    expect(ritual.pulse).toBe(0);
    // Repeat tuck in epilogue restarts the gentle settle pulse only.
    expect(ritual.request(true, true)).toBe(true);
    expect(ritual.count).toBe(2);
    expect(ritual.progress).toBe(1);
    expect(ritual.pulse).toBe(1);
    for (let i = 0; i < 60; i += 1) ritual.update(1 / 30, true);
    expect(ritual.pulse).toBeLessThan(0.1);
  });

  it('resets on wake/restart', () => {
    const ritual = new TuckRitual();
    ritual.request(true, true);
    ritual.update(TUCK_SECONDS, true);
    ritual.update(0.1, false);
    expect(ritual.covered).toBe(false);
    expect(ritual.progress).toBe(0);
    expect(ritual.count).toBe(0);
  });
});
