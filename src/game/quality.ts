export type ResolvedQuality = 'high' | 'low';

export interface QualityEnvironment {
  touchMode: boolean;
  coarsePointer: boolean;
  smallViewport: boolean;
  deviceMemory?: number;
}

export interface QualityDecision {
  mode: ResolvedQuality;
  reason: 'url' | 'mobile' | 'default';
}

/**
 * Choose render quality. An explicit `?quality=low|high` always wins; without
 * it, touch/small/constrained devices get the light mode by default.
 */
export function resolveQuality(urlQuality: string | null, env: QualityEnvironment): QualityDecision {
  if (urlQuality === 'low' || urlQuality === 'high') {
    return { mode: urlQuality, reason: 'url' };
  }
  if (
    env.touchMode ||
    env.coarsePointer ||
    env.smallViewport ||
    (typeof env.deviceMemory === 'number' && env.deviceMemory > 0 && env.deviceMemory <= 4)
  ) {
    return { mode: 'low', reason: 'mobile' };
  }
  return { mode: 'high', reason: 'default' };
}
