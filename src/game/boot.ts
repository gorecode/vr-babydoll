export type BootStage = 'basement' | 'pups' | 'hands' | 'finish';

export interface BootStageDef {
  start: number;
  end: number;
  label: string;
}

/** Weighted loading stages for the three models plus final scene setup. */
export const BOOT_STAGES: Record<BootStage, BootStageDef> = {
  basement: { start: 0.02, end: 0.42, label: 'Подвал · загрузка…' },
  pups: { start: 0.42, end: 0.76, label: 'Пупс · загрузка…' },
  hands: { start: 0.76, end: 0.92, label: 'Руки · загрузка…' },
  finish: { start: 0.92, end: 0.99, label: 'Последний штрих — пыль в луче света…' },
};

export function clamp01(value: number): number {
  return Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0));
}

/** Progress 0..1 for a stage + intra-stage fraction (0..1). */
export function bootProgress(stage: BootStage, fraction = 0): number {
  const def = BOOT_STAGES[stage];
  return def.start + (def.end - def.start) * clamp01(fraction);
}

export function bootLabel(stage: BootStage): string {
  return BOOT_STAGES[stage].label;
}

/** Percent text used by the loading screen, e.g. «Пупс · загрузка… 64%». */
export function bootText(stage: BootStage, fraction = 0): string {
  const pct = Math.round(bootProgress(stage, fraction) * 100);
  return `${bootLabel(stage)} ${pct}%`;
}
