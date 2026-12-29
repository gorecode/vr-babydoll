import { Vector3 } from 'three';

/** Fixed anchors in the basement contract (docs/CONTRACTS.md §2). */
export const ROOM = {
  minX: -4.32,
  maxX: 4.32,
  minZ: -3.62,
  maxZ: 3.62,
  ceiling: 2.8,
} as const;

export const TABLE = {
  x: 0,
  z: -0.35,
  topY: 0.84,
  width: 0.95,
  depth: 1.55,
} as const;

export const CRADLE = {
  x: -2.9,
  z: -2.4,
  /** Height of the mattress top where the doll's back rests. */
  bedY: 0.63,
  yaw: 0,
  /** Usable interior half-extents (inside the boards, matched to basement.glb). */
  halfWidthX: 0.27,
  halfLengthZ: 0.27,
  /** Outer footprint of the cradle box (for player collision). */
  outerHalfX: 0.48,
  outerHalfZ: 0.34,
} as const;

export const DOOR = {
  x: 2.55,
  z: -3.78,
  width: 0.95,
  height: 2.05,
  hingeX: 2.08,
  openingAngle: -1.85,
} as const;

export const SPAWN = {
  x: 0,
  z: 2.25,
  eyeHeight: 1.62,
  yaw: 0,
  pitch: -0.4,
} as const;

export const PLAYER_RADIUS = 0.27;

export const DOLL_SURFACE_OFFSET = 0.012;

/** Where the doll lies at the start of the scene. */
export const HOME_TRANSFORM = {
  position: new Vector3(TABLE.x, TABLE.topY + DOLL_SURFACE_OFFSET, -0.3),
  yaw: 0,
} as const;

export const CRADLE_POSITION = new Vector3(CRADLE.x, CRADLE.bedY + DOLL_SURFACE_OFFSET, CRADLE.z);

export interface BoxObstacle {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export const PLAYER_OBSTACLES: readonly BoxObstacle[] = [
  // table
  {
    minX: TABLE.x - TABLE.width / 2 - 0.08,
    maxX: TABLE.x + TABLE.width / 2 + 0.08,
    minZ: TABLE.z - TABLE.depth / 2 - 0.08,
    maxZ: TABLE.z + TABLE.depth / 2 + 0.08,
  },
  // cradle (outer box)
  {
    minX: CRADLE.x - CRADLE.outerHalfX - 0.04,
    maxX: CRADLE.x + CRADLE.outerHalfX + 0.04,
    minZ: CRADLE.z - CRADLE.outerHalfZ - 0.04,
    maxZ: CRADLE.z + CRADLE.outerHalfZ + 0.04,
  },
  // shelf on the left wall
  { minX: -4.5, maxX: -3.8, minZ: -3.3, maxZ: -0.8 },
  // crate on the left near the entrance (note 3 lies on it)
  { minX: -2.98, maxX: -2.22, minZ: 1.36, maxZ: 2.08 },
];

export function tableContains(x: number, z: number, margin = 0): boolean {
  return (
    Math.abs(x - TABLE.x) <= TABLE.width / 2 + margin &&
    Math.abs(z - TABLE.z) <= TABLE.depth / 2 + margin
  );
}

export function overCradle(x: number, z: number, margin = 0): boolean {
  return (
    Math.abs(x - CRADLE.x) <= CRADLE.halfWidthX + margin &&
    Math.abs(z - CRADLE.z) <= CRADLE.halfLengthZ + margin
  );
}

/** Height of the surface a lying doll would rest on at (x, z). */
export function surfaceHeightAt(x: number, z: number): number {
  if (tableContains(x, z, 0.02)) return TABLE.topY;
  if (overCradle(x, z, 0.08)) return CRADLE.bedY;
  return 0;
}

export function clampToRoom(point: Vector3, margin = 0.1): Vector3 {
  point.x = Math.min(ROOM.maxX - margin, Math.max(ROOM.minX + margin, point.x));
  point.z = Math.min(ROOM.maxZ - margin, Math.max(ROOM.minZ + margin, point.z));
  point.y = Math.max(0.03, point.y);
  return point;
}

/** Resolve player XZ movement against room walls and furniture. */
export function resolvePlayerMove(
  fromX: number,
  fromZ: number,
  toX: number,
  toZ: number,
  radius = PLAYER_RADIUS,
): { x: number; z: number } {
  const clampX = (x: number): number => Math.min(ROOM.maxX - radius, Math.max(ROOM.minX + radius, x));
  const clampZ = (z: number): number => Math.min(ROOM.maxZ - radius, Math.max(ROOM.minZ + radius, z));

  const collides = (x: number, z: number): boolean => {
    for (const b of PLAYER_OBSTACLES) {
      const cx = Math.min(b.maxX, Math.max(b.minX, x));
      const cz = Math.min(b.maxZ, Math.max(b.minZ, z));
      const dx = x - cx;
      const dz = z - cz;
      if (dx * dx + dz * dz < radius * radius) return true;
    }
    return false;
  };

  let x = clampX(toX);
  let z = clampZ(toZ);
  if (collides(x, z)) {
    // try sliding along X, then along Z
    if (!collides(clampX(toX), fromZ)) {
      x = clampX(toX);
      z = clampZ(fromZ);
    } else if (!collides(fromX, clampZ(toZ))) {
      x = clampX(fromX);
      z = clampZ(toZ);
    } else {
      x = clampX(fromX);
      z = clampZ(fromZ);
    }
  }
  return { x, z };
}
