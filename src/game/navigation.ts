import { DOOR } from './world';

export interface Vec3Like {
  x: number;
  y: number;
  z: number;
}

export const LOOK_PITCH_MIN = -1.15;
export const LOOK_PITCH_MAX = 0.62;
export const MOUSE_LOOK_SENSITIVITY = 0.0032;
export const TOUCH_LOOK_SENSITIVITY = 0.0042;
export const LOOK_PITCH_SCALE = 0.9;

/**
 * Is the player standing in the exit zone of the open doorway during the
 * post-ending epilogue? Pure helper so epilogue navigation is unit-testable.
 */
export function isAtExitDoor(
  playerX: number,
  playerZ: number,
  epilogue: boolean,
  asleep: boolean,
  door: typeof DOOR = DOOR,
): boolean {
  if (!epilogue || !asleep) return false;
  const centerX = door.hingeX + door.width / 2;
  return Math.abs(playerX - centerX) <= door.width * 0.72 && playerZ <= -2.92;
}

/**
 * Does a pointer ray hit the open door plane? Mirrors the in-game click/tap
 * check (plane slightly in front of the frame, within the doorway bounds).
 */
export function rayHitsDoorPlane(
  origin: Vec3Like,
  direction: Vec3Like,
  door: typeof DOOR = DOOR,
  maxDistance = 4.5,
): boolean {
  if (Math.abs(direction.z) < 1e-4) return false;
  const t = (door.z + 0.08 - origin.z) / direction.z;
  if (t <= 0 || t > maxDistance) return false;
  const x = origin.x + direction.x * t;
  const y = origin.y + direction.y * t;
  return (
    x >= door.hingeX - 0.12 &&
    x <= door.hingeX + door.width + 0.12 &&
    y >= 0.05 &&
    y <= door.height + 0.12
  );
}

/**
 * Apply a mouse/touch drag delta to camera yaw/pitch with the shared clamps.
 */
export function applyLookDelta(
  yaw: number,
  pitch: number,
  dx: number,
  dy: number,
  sensitivity: number,
): { yaw: number; pitch: number } {
  const nextYaw = yaw - dx * sensitivity;
  const nextPitch = Math.min(
    LOOK_PITCH_MAX,
    Math.max(LOOK_PITCH_MIN, pitch - dy * sensitivity * LOOK_PITCH_SCALE),
  );
  return { yaw: nextYaw, pitch: nextPitch };
}
