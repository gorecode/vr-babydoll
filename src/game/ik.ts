import { Vector3 } from 'three';

export interface TwoBoneSolution {
  elbow: Vector3;
  end: Vector3;
  reachable: boolean;
  distance: number;
}

const EPS = 1e-5;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Clamp a target to the annulus reachable by a two-bone chain. */
export function clampReach(
  origin: Vector3,
  target: Vector3,
  upperLength: number,
  lowerLength: number,
  out = new Vector3(),
): { point: Vector3; reachable: boolean; distance: number } {
  const min = Math.abs(upperLength - lowerLength) + EPS;
  const max = upperLength + lowerLength - EPS;
  const delta = out.copy(target).sub(origin);
  let dist = delta.length();
  const reachable = dist >= min && dist <= max;
  if (dist < EPS) {
    delta.set(0, 1, 0);
    dist = 1;
  }
  const clamped = clamp(dist, min, max);
  delta.multiplyScalar(clamped / dist);
  return { point: delta.add(origin), reachable, distance: clamped };
}

/**
 * Analytic two-bone IK. The elbow/knee is placed in the plane spanned by the
 * target direction and `poleDir`, at `alpha` from the target line.
 */
export function solveTwoBone(
  origin: Vector3,
  target: Vector3,
  upperLength: number,
  lowerLength: number,
  poleDir: Vector3,
  out?: TwoBoneSolution,
): TwoBoneSolution {
  const result: TwoBoneSolution = out ?? {
    elbow: new Vector3(),
    end: new Vector3(),
    reachable: true,
    distance: 0,
  };
  const { point, reachable, distance } = clampReach(origin, target, upperLength, lowerLength, result.end);
  result.reachable = reachable;
  result.distance = distance;

  const dir = new Vector3().copy(point).sub(origin).normalize();
  const cosAlpha = clamp(
    (upperLength * upperLength + distance * distance - lowerLength * lowerLength) / (2 * upperLength * distance),
    -1,
    1,
  );
  const sinAlpha = Math.sqrt(Math.max(0, 1 - cosAlpha * cosAlpha));

  const perp = new Vector3().copy(poleDir).addScaledVector(dir, -poleDir.dot(dir));
  if (perp.lengthSq() < 1e-8) {
    // Degenerate pole: pick any axis perpendicular to dir.
    const fallback = Math.abs(dir.y) < 0.9 ? new Vector3(0, 1, 0) : new Vector3(1, 0, 0);
    perp.copy(fallback).addScaledVector(dir, -fallback.dot(dir));
  }
  perp.normalize();

  result.elbow.copy(origin).addScaledVector(dir, cosAlpha * upperLength).addScaledVector(perp, sinAlpha * upperLength);
  return result;
}
