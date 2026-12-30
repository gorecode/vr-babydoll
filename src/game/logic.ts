export type ObjectiveId = 'touch' | 'tickle' | 'hold' | 'cradle' | 'lullaby';

export interface ObjectiveDef {
  id: ObjectiveId;
  step: string;
  title: string;
  hint: string;
  doneText: string;
}

export const OBJECTIVES: readonly ObjectiveDef[] = [
  {
    id: 'touch',
    step: 'I',
    title: 'Коснись Пупса',
    hint: 'Подойди к столу. Наведи руку на Пупса и задержи её на нём. Зажми ЛКМ, чтобы взять или потянуть.',
    doneText: 'Пупс почувствовал твою руку.',
  },
  {
    id: 'tickle',
    step: 'II',
    title: 'Рассмеши Пупса',
    hint: 'Води рукой по животу или пяточкам без нажатия — он засмеётся.',
    doneText: 'Пупс засмеялся.',
  },
  {
    id: 'hold',
    step: 'III',
    title: 'Возьми на руки и покачай',
    hint: 'Схвати Пупса за торс (ЛКМ), приподними и плавно покачай из стороны в сторону. Не дёргай резко.',
    doneText: 'Пупс довольно гулит на руках.',
  },
  {
    id: 'cradle',
    step: 'IV',
    title: 'Уложи в колыбель',
    hint: 'Отнеси Пупса к старой колыбели у дальней стены. Наведи на неё и отпусти ЛКМ.',
    doneText: 'Пупс в колыбели.',
  },
  {
    id: 'lullaby',
    step: 'V',
    title: 'Убаюкай',
    hint: 'Води рукой по голове или животику Пупса в колыбели, пока он не уснёт.',
    doneText: 'Пупс уснул.',
  },
] as const;

export type EndingVariant = 'warm' | 'bitter';

export interface NoteDef {
  id: string;
  title: string;
  text: string;
  hint: string;
}

export const NOTES: readonly NoteDef[] = [
  {
    id: 'note1',
    title: 'Записка I · «Пяточки»',
    text: 'Нянечка говорила: не привязывайся. А он смотрел так, будто я — весь его мир. Я звала его Пупсом. Он улыбался, когда я щекотала ему пяточки, и весь подвал становился теплее.',
    hint: 'Стеллаж у левой стены',
  },
  {
    id: 'note2',
    title: 'Записка II · «Свет»',
    text: 'В тот вечер в доме отключили свет. Я оставила его на минуту — только за свечой. Вернулась, а подвал уже не отпускал. Свет вернулся, но не для него.',
    hint: 'Радиатор у правой стены',
  },
  {
    id: 'note3',
    title: 'Записка III · «Дверь»',
    text: 'Если ты нашёл его — не бойся. Он не кусается. Возьми на руки, покачай. Он просто хочет, чтобы его держали. И тогда дверь откроется.',
    hint: 'Ящик слева у входа',
  },
] as const;

export type GameEvent =
  | { type: 'objective'; id: ObjectiveId; index: number; def: ObjectiveDef }
  | { type: 'toast'; text: string; tone: 'good' | 'bad' | 'info' }
  | { type: 'coo' }
  | { type: 'giggle' }
  | { type: 'cry'; reason: 'drop' | 'rough' }
  | { type: 'sleep' }
  | { type: 'ending'; variant: EndingVariant }
  | { type: 'note'; note: NoteDef; count: number }
  | { type: 'carry-start' }
  | { type: 'carry-end'; placedInCradle: boolean; dropHeight: number };

export interface ProgressSnapshot {
  trust: number;
  objectiveIndex: number;
  objective: ObjectiveDef;
  completed: ObjectiveId[];
  tickleEnergy: number;
  lullabyProgress: number;
  inCradle: boolean;
  carried: boolean;
  asleep: boolean;
  endingVariant: EndingVariant | null;
  notesRead: string[];
  notesTotal: number;
  rockHalfCycles: number;
}

const START_TRUST = 40;
export const WARM_TRUST_THRESHOLD = 62;
export const LULLABY_SECONDS = 4.5;
export const TICKLE_CHARGE_SECONDS = 0.55;
export const HOLD_ROCK_CYCLES = 2;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Pure game-progress model: no Three.js, DOM or timers. Every player action
 * goes through here so balance and endings can be unit-tested.
 */
export class GameProgress {
  trust = START_TRUST;
  carried = false;
  inCradle = false;
  asleep = false;
  endingVariant: EndingVariant | null = null;
  tickleEnergy = 0;
  rockHalfCycles = 0;
  lullabyProgress = 0;
  readonly completed = new Set<ObjectiveId>();
  readonly notesRead = new Set<string>();
  private events: GameEvent[] = [];
  private touchTime = 0;
  private touchRewarded = false;
  private tickleCooldown = 0;
  private rockRewardCooldown = 0;
  private rockCount = 0;
  private roughCooldown = 0;
  private cooCooldown = 0;
  private carriedTime = 0;
  private notesRewardCount = 0;
  private cradleRewarded = false;

  reset(): void {
    this.trust = START_TRUST;
    this.carried = false;
    this.inCradle = false;
    this.asleep = false;
    this.endingVariant = null;
    this.tickleEnergy = 0;
    this.rockHalfCycles = 0;
    this.lullabyProgress = 0;
    this.completed.clear();
    this.notesRead.clear();
    this.events = [];
    this.touchTime = 0;
    this.touchRewarded = false;
    this.tickleCooldown = 0;
    this.rockRewardCooldown = 0;
    this.rockCount = 0;
    this.roughCooldown = 0;
    this.cooCooldown = 0;
    this.carriedTime = 0;
    this.notesRewardCount = 0;
    this.cradleRewarded = false;
  }

  drainEvents(): GameEvent[] {
    const out = this.events;
    this.events = [];
    return out;
  }

  get locked(): boolean {
    return this.asleep;
  }

  currentObjective(): { def: ObjectiveDef; index: number } {
    const index = OBJECTIVES.findIndex((o) => !this.completed.has(o.id));
    if (index === -1) {
      const last = OBJECTIVES.length - 1;
      return { def: OBJECTIVES[last], index: last };
    }
    return { def: OBJECTIVES[index], index };
  }

  snapshot(): ProgressSnapshot {
    const { def, index } = this.currentObjective();
    return {
      trust: Math.round(this.trust),
      objectiveIndex: index,
      objective: def,
      completed: [...this.completed],
      tickleEnergy: this.tickleEnergy,
      lullabyProgress: this.lullabyProgress,
      inCradle: this.inCradle,
      carried: this.carried,
      asleep: this.asleep,
      endingVariant: this.endingVariant,
      notesRead: [...this.notesRead],
      notesTotal: NOTES.length,
      rockHalfCycles: this.rockHalfCycles,
    };
  }

  update(dt: number): void {
    const step = Math.max(0, Math.min(dt, 0.1));
    this.tickleCooldown = Math.max(0, this.tickleCooldown - step);
    this.rockRewardCooldown = Math.max(0, this.rockRewardCooldown - step);
    this.roughCooldown = Math.max(0, this.roughCooldown - step);
    this.cooCooldown = Math.max(0, this.cooCooldown - step);
    if (this.carried) this.carriedTime += step;
  }

  private addTrust(amount: number): void {
    this.trust = clamp(this.trust + amount, 0, 100);
  }

  private complete(id: ObjectiveId): void {
    if (this.completed.has(id)) return;
    this.completed.add(id);
    const index = OBJECTIVES.findIndex((o) => o.id === id);
    const def = OBJECTIVES[index];
    this.events.push({ type: 'objective', id, index, def });
  }

  /** Called every frame while the hand rests on / strokes the doll. */
  touch(dt: number): void {
    if (this.asleep) return;
    this.touchTime += clamp(dt, 0, 0.1);
    if (!this.touchRewarded && !this.completed.has('touch') && this.touchTime >= 0.35) {
      this.touchRewarded = true;
      this.addTrust(2);
      this.complete('touch');
      this.events.push({ type: 'coo' });
    }
  }

  /**
   * Gentle stroking over a tickle zone. `intensity` is 0..1 from hand motion.
   * Returns true on the frame a giggle fires.
   */
  tickle(dt: number, intensity: number): boolean {
    if (this.asleep || this.carried) return false;
    const step = clamp(dt, 0, 0.1);
    if (intensity > 0.15) {
      this.tickleEnergy = Math.min(1.2, this.tickleEnergy + (step * Math.min(1, intensity)) / TICKLE_CHARGE_SECONDS);
    } else {
      this.tickleEnergy = Math.max(0, this.tickleEnergy - step * 1.4);
    }
    if (this.tickleEnergy >= 1 && this.tickleCooldown <= 0) {
      this.tickleEnergy = 0;
      this.tickleCooldown = 1.3;
      this.addTrust(8);
      if (!this.completed.has('touch')) {
        this.touchTime = 1;
        this.touch(0.01);
      }
      this.complete('tickle');
      this.events.push({ type: 'giggle' });
      return true;
    }
    return false;
  }

  beginCarry(wasInCradle: boolean): void {
    if (this.asleep) return;
    this.carried = true;
    this.carriedTime = 0;
    this.roughCooldown = 0;
    this.rockHalfCycles = 0;
    if (wasInCradle) {
      this.inCradle = false;
      this.lullabyProgress = Math.max(0, this.lullabyProgress - 0.35);
    }
    this.tickleEnergy = 0;
    this.events.push({ type: 'carry-start' });
    if (this.cooCooldown <= 0) {
      this.cooCooldown = 3;
      this.events.push({ type: 'coo' });
    }
  }

  /**
   * Ends a carry: either placed in the cradle, or lowered/dropped.
   * `dropHeight` — height of the doll's back above the landing surface.
   */
  endCarry(placedInCradle: boolean, dropHeight: number): void {
    if (!this.carried) return;
    this.carried = false;
    this.events.push({ type: 'carry-end', placedInCradle, dropHeight });
    if (placedInCradle) {
      if (this.asleep) return;
      this.inCradle = true;
      this.rockHalfCycles = 0;
      if (!this.cradleRewarded) {
        this.cradleRewarded = true;
        this.addTrust(4);
      }
      this.complete('cradle');
      if (this.cooCooldown <= 0) {
        this.cooCooldown = 2.5;
        this.events.push({ type: 'coo' });
      }
      return;
    }
    if (dropHeight > 0.2) {
      const penalty = Math.round(clamp(6 + (dropHeight - 0.2) * 28, 6, 18));
      this.addTrust(-penalty);
      this.events.push({ type: 'cry', reason: 'drop' });
      this.events.push({
        type: 'toast',
        text: 'Пупс упал. Он испугался — подними и успокой его.',
        tone: 'bad',
      });
    } else if (this.carriedTime > 0.6 && !this.touchRewarded) {
      // no-op: gentle lowering is fine
    }
  }

  /** A full left↔right half-cycle while carried, with motion above the threshold. */
  rockHalfCycle(): boolean {
    if (!this.carried || this.asleep) return false;
    this.rockHalfCycles += 1;
    let rewarded = false;
    if (this.rockRewardCooldown <= 0) {
      this.rockRewardCooldown = 0.55;
      this.addTrust(1.5);
      rewarded = true;
    }
    this.rockCount += 1;
    if (this.rockHalfCycles >= HOLD_ROCK_CYCLES) {
      this.complete('hold');
    }
    if (this.rockCount % 4 === 0 && this.cooCooldown <= 0) {
      this.cooCooldown = 2.2;
      this.events.push({ type: 'coo' });
    }
    return rewarded;
  }

  /** Rough handling: violent shake, overstretch or squeeze. */
  rough(): boolean {
    if (this.asleep) return false;
    if (this.roughCooldown > 0) return false;
    this.roughCooldown = 2.2;
    this.addTrust(-7);
    this.events.push({ type: 'cry', reason: 'rough' });
    this.events.push({
      type: 'toast',
      text: 'Слишком резко! Пупс сморщился и заплакал. Двигай руками плавнее.',
      tone: 'bad',
    });
    return true;
  }

  readNote(id: string): NoteDef | null {
    const note = NOTES.find((n) => n.id === id);
    if (!note || this.notesRead.has(id)) return null;
    this.notesRead.add(id);
    if (this.notesRewardCount < NOTES.length) {
      this.notesRewardCount += 1;
      this.addTrust(4);
    }
    const count = this.notesRead.size;
    this.events.push({ type: 'note', note, count });
    return note;
  }

  /**
   * Gentle stroking of the doll in the cradle. Fills the lullaby meter and
   * triggers the ending when full.
   */
  lullaby(dt: number, soothing: number): boolean {
    if (this.asleep || !this.inCradle || this.carried) return false;
    const step = clamp(dt, 0, 0.1);
    if (soothing > 0.15) {
      this.lullabyProgress = Math.min(1, this.lullabyProgress + (step * Math.min(1, soothing)) / LULLABY_SECONDS);
    } else {
      this.lullabyProgress = Math.max(0, this.lullabyProgress - step * 0.18);
    }
    if (this.lullabyProgress >= 1) {
      this.asleep = true;
      this.addTrust(8);
      this.complete('lullaby');
      this.endingVariant = this.trust >= WARM_TRUST_THRESHOLD ? 'warm' : 'bitter';
      this.events.push({ type: 'sleep' });
      this.events.push({ type: 'ending', variant: this.endingVariant });
      return true;
    }
    return false;
  }
}

// ─────────────────────────── life, gaze & tuck helpers ───────────────────────────

export interface GazeAngles {
  x: number;
  y: number;
  z: number;
}

/**
 * Convert a camera direction expressed in the doll's root space into subtle
 * head-tilt angles. The doll's face looks along local +Y and the top of the
 * head points toward local -Z (docs/CONTRACTS.md §1), so pitch is rotation
 * around X, yaw/turn around Z and a tiny sympathetic roll around Y.
 */
export function computeGazeAngles(x: number, y: number, z: number, out: GazeAngles = { x: 0, y: 0, z: 0 }): GazeAngles {
  const len = Math.hypot(x, y, z);
  if (len < 1e-4) {
    out.x = 0;
    out.y = 0;
    out.z = 0;
    return out;
  }
  const nx = x / len;
  const ny = y / len;
  const nz = z / len;
  out.x = clamp(Math.atan2(nz, Math.max(0.2, ny)), -0.34, 0.34);
  out.y = clamp(nx * 0.16, -0.12, 0.12);
  out.z = clamp(-Math.atan2(nx, Math.max(0.2, ny)), -0.42, 0.42);
  return out;
}

export interface CarrySwayPose {
  bounce: number;
  torso: number;
  armL: number;
  armR: number;
  legL: number;
  legR: number;
}

const SWAY_ZERO: Readonly<CarrySwayPose> = { bounce: 0, torso: 0, armL: 0, armR: 0, legL: 0, legR: 0 };

/** Small, physically plausible limb sway for a doll carried while walking. */
export function computeCarrySway(phase: number, amount: number, out: CarrySwayPose = { ...SWAY_ZERO }): CarrySwayPose {
  const a = clamp(amount, 0, 1);
  if (a <= 1e-4) {
    out.bounce = 0;
    out.torso = 0;
    out.armL = 0;
    out.armR = 0;
    out.legL = 0;
    out.legR = 0;
    return out;
  }
  const swing = Math.sin(phase);
  const step = Math.abs(swing);
  out.bounce = -0.0065 * a * step;
  out.torso = Math.sin(phase * 2) * 0.012 * a;
  out.armL = swing * 0.085 * a;
  out.armR = -swing * 0.085 * a;
  out.legL = -swing * 0.06 * a;
  out.legR = swing * 0.06 * a;
  return out;
}

/** Smooth 0→1→0 envelope for short procedural life reactions. */
export function reactionEnvelope(t: number, duration: number): number {
  if (duration <= 0) return 0;
  const p = t / duration;
  if (p <= 0 || p >= 1) return 0;
  return Math.pow(Math.sin(p * Math.PI), 1.25);
}

export type LifeReactionKind = 'yawn' | 'murmur' | 'lamp';

export interface LifeReactionContext {
  asleep: boolean;
  carried: boolean;
  inCradle: boolean;
  lullabyProgress: number;
  /** Effective lamp brightness including flicker (0..~1.2). */
  lampBrightness: number;
}

export const LIFE_REACTION_GAP = 1.6;
export const YAWN_FIRST_DELAY = 8;
export const MURMUR_FIRST_DELAY = 4.5;
export const LAMP_REACT_COOLDOWN = 8;

/**
 * Deterministic scheduler for sparse ambient reactions. It uses elapsed game
 * time and lamp levels only — no randomness — so unit tests can drive it with
 * fixed dt steps. It returns at most one reaction per call and never while asleep.
 */
export class LifeReactions {
  yawnCount = 0;
  murmurCount = 0;
  lampCount = 0;
  private gap = 0;
  private settledTime = 0;
  private nextYawn = YAWN_FIRST_DELAY;
  private cradleTime = 0;
  private nextMurmur = MURMUR_FIRST_DELAY;
  private lampCooldown = 0;
  private lastLamp = 1;

  reset(): void {
    this.yawnCount = 0;
    this.murmurCount = 0;
    this.lampCount = 0;
    this.gap = 0;
    this.settledTime = 0;
    this.nextYawn = YAWN_FIRST_DELAY;
    this.cradleTime = 0;
    this.nextMurmur = MURMUR_FIRST_DELAY;
    this.lampCooldown = 0;
    this.lastLamp = 1;
  }

  update(dt: number, ctx: LifeReactionContext): LifeReactionKind | null {
    const step = clamp(dt, 0, 0.1);
    this.gap = Math.max(0, this.gap - step);
    this.lampCooldown = Math.max(0, this.lampCooldown - step);
    const lamp = ctx.lampBrightness;
    const lampDrop = (lamp < 0.74 && this.lastLamp >= 0.82) || (this.lastLamp - lamp > 0.24 && lamp < 0.9);
    this.lastLamp = lamp;
    if (ctx.asleep) return null;
    if (this.gap > 0) return null;

    if (lampDrop && this.lampCooldown <= 0) {
      this.lampCooldown = LAMP_REACT_COOLDOWN;
      this.gap = LIFE_REACTION_GAP;
      this.lampCount += 1;
      return 'lamp';
    }

    if (ctx.carried || ctx.inCradle) {
      this.settledTime += step;
      if (this.settledTime >= this.nextYawn) {
        this.settledTime = 0;
        this.yawnCount += 1;
        this.nextYawn = 15 + (this.yawnCount % 3) * 3;
        this.gap = LIFE_REACTION_GAP;
        return 'yawn';
      }
    } else {
      this.settledTime = Math.max(0, this.settledTime - step * 0.5);
    }

    if (ctx.inCradle && !ctx.carried) {
      this.cradleTime += step;
      if (this.cradleTime >= this.nextMurmur && ctx.lullabyProgress < 0.98) {
        this.cradleTime = 0;
        this.murmurCount += 1;
        this.nextMurmur = 6.5 + (this.murmurCount % 3) * 2;
        this.gap = LIFE_REACTION_GAP;
        return 'murmur';
      }
    } else {
      this.cradleTime = 0;
    }
    return null;
  }
}

export const TUCK_SECONDS = 1.35;

/**
 * Pure tuck/blanket ritual state. Tucking is allowed once asleep in the cradle,
 * works during the ending countdown and is repeatable in the epilogue without
 * granting any reward (no farming).
 */
export class TuckRitual {
  covered = false;
  progress = 0;
  count = 0;
  pulse = 0;

  request(asleep: boolean, inCradle = true): boolean {
    if (!asleep || !inCradle) return false;
    this.count += 1;
    this.covered = true;
    if (this.progress <= 0) this.progress = 0.001;
    this.pulse = 1;
    return true;
  }

  update(dt: number, asleep: boolean): void {
    if (!asleep) {
      this.reset();
      return;
    }
    const step = clamp(dt, 0, 0.1);
    if (this.covered && this.progress < 1) {
      this.progress = Math.min(1, this.progress + step / TUCK_SECONDS);
    }
    this.pulse = Math.max(0, this.pulse - step * 1.6);
  }

  reset(): void {
    this.covered = false;
    this.progress = 0;
    this.count = 0;
    this.pulse = 0;
  }
}
