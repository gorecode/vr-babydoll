import { describe, expect, it } from 'vitest';
import {
  applyLookDelta,
  isAtExitDoor,
  LOOK_PITCH_MAX,
  LOOK_PITCH_MIN,
  MOUSE_LOOK_SENSITIVITY,
  rayHitsDoorPlane,
  TOUCH_LOOK_SENSITIVITY,
} from './navigation';
import { DOOR } from './world';

describe('navigation · epilogue exit door', () => {
  const centerX = DOOR.hingeX + DOOR.width / 2;

  it('only treats the doorway zone as exit during an awake epilogue', () => {
    expect(isAtExitDoor(centerX, -3.05, true, true)).toBe(true);
    expect(isAtExitDoor(centerX + DOOR.width * 0.71, -3.05, true, true)).toBe(true);
    expect(isAtExitDoor(centerX - DOOR.width * 0.71, -3.05, true, true)).toBe(true);
  });

  it('rejects outside, early or non-asleep states', () => {
    expect(isAtExitDoor(centerX + DOOR.width * 0.8, -3.05, true, true)).toBe(false);
    expect(isAtExitDoor(centerX, -2.85, true, true)).toBe(false);
    expect(isAtExitDoor(centerX, -3.05, false, true)).toBe(false);
    expect(isAtExitDoor(centerX, -3.05, true, false)).toBe(false);
  });

  it('detects rays aimed at the door plane and rejects misses', () => {
    const origin = { x: centerX, y: 1.62, z: 0 };
    const straight = rayHitsDoorPlane(origin, { x: 0, y: -0.15, z: -1 });
    expect(straight).toBe(true);

    // Too far left of the frame / too high.
    expect(rayHitsDoorPlane(origin, { x: -0.8, y: 0, z: -1 })).toBe(false);
    expect(rayHitsDoorPlane(origin, { x: 0, y: 2.5, z: -1 })).toBe(false);
    // Parallel to the door plane or pointing away.
    expect(rayHitsDoorPlane(origin, { x: 1, y: 0, z: 0 })).toBe(false);
    expect(rayHitsDoorPlane(origin, { x: 0, y: 0, z: 1 })).toBe(false);
  });

  it('respects the maximum interaction distance', () => {
    const farOrigin = { x: centerX, y: 1.3, z: 8 };
    expect(rayHitsDoorPlane(farOrigin, { x: 0, y: 0, z: -1 }, DOOR, 4.5)).toBe(false);
  });
});

describe('navigation · camera look deltas', () => {
  it('applies mouse and touch sensitivity in the expected directions', () => {
    const mouse = applyLookDelta(0, 0, 100, 50, MOUSE_LOOK_SENSITIVITY);
    expect(mouse.yaw).toBeCloseTo(-0.32, 5);
    expect(mouse.pitch).toBeCloseTo(-0.144, 5);

    const touch = applyLookDelta(1, 0.2, -60, -40, TOUCH_LOOK_SENSITIVITY);
    expect(touch.yaw).toBeCloseTo(1 + 60 * TOUCH_LOOK_SENSITIVITY, 5);
    expect(touch.pitch).toBeCloseTo(0.2 + 40 * TOUCH_LOOK_SENSITIVITY * 0.9, 5);
  });

  it('clamps pitch while allowing unbounded yaw', () => {
    const up = applyLookDelta(0, 0, 0, -10_000, MOUSE_LOOK_SENSITIVITY);
    expect(up.pitch).toBe(LOOK_PITCH_MAX);
    const down = applyLookDelta(0, 0, 0, 10_000, MOUSE_LOOK_SENSITIVITY);
    expect(down.pitch).toBe(LOOK_PITCH_MIN);
    expect(applyLookDelta(0, 0, 5000, 0, MOUSE_LOOK_SENSITIVITY).yaw).toBeCloseTo(-16, 5);
  });
});
