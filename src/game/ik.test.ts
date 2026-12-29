import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { clampReach, solveTwoBone } from './ik';

describe('two-bone IK math', () => {
  const origin = new Vector3(0, 0, 0);

  it('clamps targets beyond and inside the reachable annulus', () => {
    const far = clampReach(origin, new Vector3(0, 5, 0), 0.2, 0.2);
    expect(far.reachable).toBe(false);
    expect(far.distance).toBeCloseTo(0.4, 4);
    expect(far.point.y).toBeCloseTo(0.4, 4);

    const near = clampReach(origin, new Vector3(0.01, 0, 0), 0.25, 0.15);
    expect(near.reachable).toBe(false);
    expect(near.distance).toBeGreaterThan(0.09);
    expect(near.point.length()).toBeCloseTo(near.distance, 4);
  });

  it('reaches an interior target with preserved bone lengths', () => {
    const target = new Vector3(0.15, 0.1, 0.05);
    const sol = solveTwoBone(origin, target, 0.2, 0.2, new Vector3(0, 1, 0));
    expect(sol.reachable).toBe(true);
    expect(sol.end.distanceTo(target)).toBeLessThan(1e-6);
    expect(sol.elbow.distanceTo(origin)).toBeCloseTo(0.2, 5);
    expect(sol.elbow.distanceTo(sol.end)).toBeCloseTo(0.2, 5);
  });

  it('places the elbow on the pole side and bends toward it', () => {
    const target = new Vector3(0.3, 0, 0);
    const pole = new Vector3(0, 1, 0);
    const sol = solveTwoBone(origin, target, 0.2, 0.2, pole);
    expect(sol.elbow.y).toBeGreaterThan(0.1);
    expect(sol.elbow.x).toBeCloseTo(0.15, 5);
    expect(sol.end.x).toBeCloseTo(0.3, 5);
  });

  it('handles a target lying on the origin and collinear pole', () => {
    const sol = solveTwoBone(origin, new Vector3(0, 0, 0), 0.2, 0.2, new Vector3(0, 1, 0));
    expect(Number.isFinite(sol.elbow.x)).toBe(true);
    expect(sol.elbow.length()).toBeCloseTo(0.2, 5);
    expect(sol.end.length()).toBeGreaterThan(0);
  });
});
