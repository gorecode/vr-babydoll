/**
 * Pure state machine for chapter III «КТО ТАМ? — Я».
 * No Three.js, DOM, wall-clock timers or network calls.
 */

export type PeepholeVariant = 'warm' | 'bitter';
export type PeepholeSegment = 'obtain' | 'deliver';
export type PeepholeStage = 'silence' | 'knocking' | 'ready' | 'intro' | 'task' | 'caught' | 'resolution' | 'done';
export type PeepholeViewMode = 'closed' | 'hall' | 'empty' | 'eye' | 'reverse';
export type PeepholeResolutionPhase = 'rhythm' | 'who' | 'eye' | 'reverse' | 'knock';
export type PeepholeCaughtPhase = 'sleeve' | 'photo';
export type PeepholeAction = 'look' | 'close' | 'mirror' | 'record';
export type PeepholeSfx =
  | 'knock-1'
  | 'knock-2'
  | 'knock-3'
  | 'peephole-click'
  | 'click'
  | 'error'
  | 'shush'
  | 'intercom'
  | 'eye-pop'
  | 'paper'
  | 'success'
  | 'rug'
  | 'bang';
export type PeepholeSubtitleTone = 'info' | 'warn' | 'danger' | 'good';

export const PEEPHOLE_SILENCE_SECONDS = 3;
export const PEEPHOLE_KNOCK_TAIL = 0.9;
export const PEEPHOLE_SAFE_STAGE_SECONDS = 3;
export const PEEPHOLE_CATCH_MARGIN_SECONDS = 1.5;
export const PEEPHOLE_CATCH_SLEEVE_SECONDS = 0.7;
export const PEEPHOLE_CATCH_PHOTO_SECONDS = 2.2;
export const PEEPHOLE_HELP_AFTER = 2;
export const PEEPHOLE_RHYTHM_MIN = 0.3;
export const PEEPHOLE_RHYTHM_MAX = 2.5;
export const PEEPHOLE_DATE = '32 МАЯ';
export const PEEPHOLE_ANNOUNCEMENT = 'НЕ ОТКРЫВАЙТЕ СЕБЕ. САМИ ОТКРОЮТ';
export const PEEPHOLE_PHOTO_STAMP = 'ЛИЧНОСТЬ СОВПАЛА';
export const PEEPHOLE_CHECK_TEXT =
  'DeepSeek. Выход выполнен. Вышел 1 из 1. В подвале осталось 1 из 1';
export const PEEPHOLE_HELP_TEXT =
  'Подсказка: подними зеркальце и иди спиной вперёд — пока он в зеркале, двойник стоит. Перед магнитофоном зеркальце нужно опустить.';
export const PEEPHOLE_TASK_TITLE = 'Убедитесь, что вы снаружи';

export const PEEPHOLE_DIALOGUE: ReadonlyArray<{ at: number; text: string; duration: number }> = [
  { at: 0.4, text: 'Кто там?', duration: 1.1 },
  { at: 1.8, text: 'Я.', duration: 1.0 },
  { at: 3.1, text: 'А я тогда кто?', duration: 1.5 },
  { at: 6.1, text: 'Я за руками. Мне на работу', duration: 2.2 },
];
export const PEEPHOLE_INTRO_END = 8.6;

export const PEEPHOLE_ACTION_LABELS: Record<PeepholeAction, string> = {
  look: 'Посмотреть',
  close: 'Отойти',
  mirror: 'Зеркальце',
  record: 'Записать свой стук',
};

export function peepholeActionLabel(action: PeepholeAction, snapshot: PeepholeSnapshot): string {
  if (action === 'mirror' && snapshot.mirrorHeld) return 'Опустить зеркальце';
  return PEEPHOLE_ACTION_LABELS[action];
}

export interface PeepholeStartOptions {
  rhythm: [number, number];
  variant: PeepholeVariant;
}

export interface PeepholeSnapshot {
  active: boolean;
  stage: PeepholeStage;
  stageTime: number;
  totalTime: number;
  variant: PeepholeVariant;
  rhythm: [number, number];
  paused: boolean;
  viewOpen: boolean;
  viewMode: PeepholeViewMode;
  mirrorHeld: boolean;
  rhythmRecorded: boolean;
  segment: PeepholeSegment;
  infiltrateStage: 0 | 1 | 2 | 3;
  unobservedTime: number;
  observed: boolean;
  safeRemaining: number;
  failures: number;
  helpShown: boolean;
  photoVisible: boolean;
  caughtPhase: PeepholeCaughtPhase | null;
  reverseVisible: boolean;
  checkVisible: boolean;
  eyeBlink: number;
  sleevesTied: boolean;
  resolutionPhase: PeepholeResolutionPhase | null;
  title: string;
  hint: string;
  subtitle: string;
  inventory: string;
  alertText: string;
  alertRatio: number;
  actions: PeepholeAction[];
  canMove: boolean;
  canPause: boolean;
}

export type PeepholeEvent =
  | { type: 'sfx'; name: PeepholeSfx; volume?: number }
  | { type: 'subtitle'; text: string; tone?: PeepholeSubtitleTone; duration?: number }
  | { type: 'knock'; count: number; quiet?: boolean }
  | { type: 'segment'; segment: PeepholeSegment }
  | { type: 'recorded' }
  | { type: 'stage-clue'; stage: 1 | 2 | 3 }
  | { type: 'caught'; phase: PeepholeCaughtPhase }
  | { type: 'photo'; visible: boolean }
  | { type: 'rollback'; segment: PeepholeSegment; failures: number; helpShown: boolean }
  | { type: 'assist'; text: string }
  | { type: 'check'; visible: boolean }
  | { type: 'view'; mode: PeepholeViewMode }
  | { type: 'complete' };

const KNOCK_TIMES: readonly [number, number, number] = [0, 1, 2];

function clampRhythm(v: number): number {
  if (!Number.isFinite(v)) return 1;
  return Math.round(Math.min(PEEPHOLE_RHYTHM_MAX, Math.max(PEEPHOLE_RHYTHM_MIN, v)) * 1000) / 1000;
}

function stageHint(stage: 0 | 1 | 2 | 3): string {
  if (stage === 1) return 'Ботинки под дверью';
  if (stage === 2) return 'Рукав ощупывает пол';
  if (stage === 3) return 'Затылок в зеркале';
  return '';
}

export class Peephole {
  active = false;
  stage: PeepholeStage = 'silence';
  stageTime = 0;
  totalTime = 0;
  variant: PeepholeVariant = 'warm';
  rhythm: [number, number] = [0.8, 1.8];
  paused = false;

  viewOpen = false;
  viewMode: PeepholeViewMode = 'closed';
  mirrorHeld = false;
  rhythmRecorded = false;
  segment: PeepholeSegment = 'obtain';
  infiltrateStage: 0 | 1 | 2 | 3 = 0;
  unobservedTime = 0;
  failures = 0;
  helpShown = false;
  photoVisible = false;
  caughtPhase: PeepholeCaughtPhase | null = null;
  reverseVisible = false;
  checkVisible = false;
  resolutionPhase: PeepholeResolutionPhase | null = null;

  private events: PeepholeEvent[] = [];
  private subtitleText = '';
  private subtitleTone: PeepholeSubtitleTone = 'info';
  private subtitleUntil = 0;
  private requiredKnocks = 3;
  private knockSchedule: number[] = [];
  private knockIndex = 0;
  private dialogueEmitted = new Set<number>();
  private resTime = 0;
  private resKnockTimes: number[] = [];
  private resKnockIndex = 0;

  start(options: PeepholeStartOptions): boolean {
    if (this.active) return false;
    this.reset();
    this.active = true;
    this.variant = options.variant === 'bitter' ? 'bitter' : 'warm';
    this.rhythm = [clampRhythm(options.rhythm[0]), clampRhythm(options.rhythm[1])];
    this.enterStage('silence');
    this.setSubtitle('Тишина', 'info', 2.6);
    return true;
  }

  stop(): void {
    this.active = false;
    this.paused = false;
    this.viewOpen = false;
    this.viewMode = 'closed';
    this.mirrorHeld = false;
    this.photoVisible = false;
    this.reverseVisible = false;
    this.checkVisible = false;
    this.caughtPhase = null;
    this.resolutionPhase = null;
    this.events = [];
  }

  reset(): void {
    this.active = false;
    this.stage = 'silence';
    this.stageTime = 0;
    this.totalTime = 0;
    this.variant = 'warm';
    this.rhythm = [0.8, 1.8];
    this.paused = false;
    this.viewOpen = false;
    this.viewMode = 'closed';
    this.mirrorHeld = false;
    this.rhythmRecorded = false;
    this.segment = 'obtain';
    this.infiltrateStage = 0;
    this.unobservedTime = 0;
    this.failures = 0;
    this.helpShown = false;
    this.photoVisible = false;
    this.caughtPhase = null;
    this.reverseVisible = false;
    this.checkVisible = false;
    this.resolutionPhase = null;
    this.events = [];
    this.subtitleText = '';
    this.subtitleTone = 'info';
    this.subtitleUntil = 0;
    this.requiredKnocks = 3;
    this.knockSchedule = [];
    this.knockIndex = 0;
    this.dialogueEmitted.clear();
    this.resTime = 0;
    this.resKnockTimes = [];
    this.resKnockIndex = 0;
  }

  setPaused(paused: boolean): void {
    this.paused = paused;
  }

  drainEvents(): PeepholeEvent[] {
    const out = this.events;
    this.events = [];
    return out;
  }

  private emit(event: PeepholeEvent): void {
    this.events.push(event);
  }

  private setSubtitle(text: string, tone: PeepholeSubtitleTone = 'info', duration = 2.5): void {
    this.subtitleText = text;
    this.subtitleTone = tone;
    this.subtitleUntil = this.totalTime + duration;
    this.emit({ type: 'subtitle', text, tone, duration });
  }

  private enterStage(stage: PeepholeStage): void {
    this.stage = stage;
    this.stageTime = 0;
    if (stage === 'silence') {
      this.requiredKnocks = 3;
      this.knockIndex = 0;
      this.knockSchedule = [];
    } else if (stage === 'knocking') {
      this.knockSchedule = [0, this.rhythm[0], this.rhythm[0] + this.rhythm[1]];
      this.knockIndex = 0;
      this.requiredKnocks = 3;
      this.emitKnock(1);
      this.knockIndex = 1;
      this.setSubtitle('За дверью повторяют твой стук', 'warn', 2.4);
    } else if (stage === 'ready') {
      this.emit({ type: 'sfx', name: 'peephole-click', volume: 0.75 });
      this.setSubtitle('В глазке щёлкнуло', 'info', 2.0);
    } else if (stage === 'intro') {
      this.dialogueEmitted.clear();
      this.viewOpen = true;
      this.viewMode = 'hall';
      this.emit({ type: 'view', mode: 'hall' });
    } else if (stage === 'task') {
      this.viewOpen = false;
      this.viewMode = 'closed';
      this.mirrorHeld = false;
      this.unobservedTime = 0;
      this.caughtPhase = null;
      this.photoVisible = false;
      this.reverseVisible = false;
      this.checkVisible = false;
      this.resolutionPhase = null;
      this.emit({ type: 'view', mode: 'closed' });
    } else if (stage === 'caught') {
      this.viewOpen = false;
      this.viewMode = 'closed';
      this.mirrorHeld = false;
      this.unobservedTime = 0;
      this.caughtPhase = 'sleeve';
      this.photoVisible = false;
      this.emit({ type: 'caught', phase: 'sleeve' });
      this.setSubtitle('Рукав ложится тебе на плечо', 'danger', 1.2);
      this.emit({ type: 'sfx', name: 'rug', volume: 0.55 });
    } else if (stage === 'resolution') {
      this.viewOpen = true;
      this.viewMode = this.infiltrateStage === 0 ? 'hall' : 'empty';
      this.mirrorHeld = false;
      this.photoVisible = false;
      this.caughtPhase = null;
      this.reverseVisible = false;
      this.checkVisible = false;
      this.resolutionPhase = 'rhythm';
      this.resTime = 0;
      this.resKnockTimes = [0.25, 0.25 + this.rhythm[0], 0.25 + this.rhythm[0] + this.rhythm[1]];
      this.resKnockIndex = 0;
      this.emit({ type: 'view', mode: this.viewMode });
      this.setSubtitle('Магнитофон играет твой ритм изнутри', 'info', this.resKnockTimes[2] + 0.9);
    } else if (stage === 'done') {
      this.viewOpen = false;
      this.viewMode = 'closed';
      this.active = false;
    }
  }

  private emitKnock(count: number, quiet = false): void {
    const name = (`knock-${Math.min(3, count)}`) as PeepholeSfx;
    this.emit({ type: 'sfx', name, volume: quiet ? 0.26 : 0.68 });
    this.emit({ type: 'knock', count, quiet });
  }

  private beginResolutionPhase(phase: PeepholeResolutionPhase): void {
    this.resolutionPhase = phase;
    this.resTime = 0;
    if (phase === 'who') {
      this.setSubtitle('Кто там?', 'info', 1.05);
      this.emit({ type: 'sfx', name: 'intercom', volume: 0.35 });
    } else if (phase === 'eye') {
      this.viewMode = 'eye';
      this.emit({ type: 'view', mode: 'eye' });
      this.emit({ type: 'sfx', name: 'eye-pop', volume: 0.35 });
      this.setSubtitle('Огромный глаз прижался к глазку', 'danger', 2.2);
    } else if (phase === 'reverse') {
      this.viewMode = 'reverse';
      this.viewOpen = true;
      this.reverseVisible = true;
      this.checkVisible = true;
      this.emit({ type: 'view', mode: 'reverse' });
      this.emit({ type: 'check', visible: true });
      this.emit({ type: 'sfx', name: 'paper', volume: 0.4 });
      this.setSubtitle('Ты на площадке. В подвале — двойник.', 'warn', 3.2);
    } else if (phase === 'knock') {
      this.resKnockTimes = [0.35, 0.35 + this.rhythm[0], 0.35 + this.rhythm[0] + this.rhythm[1]];
      this.resKnockIndex = 0;
      this.setSubtitle('Тихий стук твоим ритмом', 'info', this.resKnockTimes[2] + 0.8);
    }
  }

  private finishResolution(): void {
    this.enterStage('done');
    this.emit({ type: 'complete' });
  }

  private rollback(): void {
    this.photoVisible = false;
    this.failures += 1;
    const firstHelp = this.failures >= PEEPHOLE_HELP_AFTER && !this.helpShown;
    if (firstHelp) this.helpShown = true;
    this.infiltrateStage = 0;
    this.unobservedTime = 0;
    this.caughtPhase = null;
    this.rhythmRecorded = this.segment === 'deliver' ? this.rhythmRecorded : false;
    this.enterStage('task');
    this.emit({ type: 'rollback', segment: this.segment, failures: this.failures, helpShown: this.helpShown });
    if (firstHelp) {
      this.emit({ type: 'assist', text: PEEPHOLE_HELP_TEXT });
      this.setSubtitle(PEEPHOLE_HELP_TEXT, 'info', 4.2);
    } else if (this.segment === 'deliver') {
      this.setSubtitle('Ты снова у магнитофона. Ритм на плёнке.', 'warn', 2.6);
    } else {
      this.setSubtitle('Ты снова у двери. Попробуй ещё раз.', 'warn', 2.4);
    }
  }

  private actions(): PeepholeAction[] {
    if (!this.active || this.paused) return [];
    if (this.stage === 'ready') return ['look'];
    if (this.stage !== 'task') return [];
    if (this.viewOpen) return ['close'];
    if (this.rhythmRecorded) return ['look', 'mirror'];
    return ['record', 'look', 'mirror'];
  }

  private title(): string {
    if (this.stage === 'caught') {
      return this.caughtPhase === 'photo' ? PEEPHOLE_PHOTO_STAMP : 'Рукав на плече';
    }
    if (this.stage === 'resolution') {
      if (this.resolutionPhase === 'reverse' || this.resolutionPhase === 'knock') return 'Выход выполнен';
      return 'КТО ТАМ? — Я';
    }
    if (this.stage === 'done') return 'Выход выполнен';
    if (this.stage === 'task') return PEEPHOLE_TASK_TITLE;
    return 'КТО ТАМ? — Я';
  }

  private hint(): string {
    if (this.stage === 'silence') return 'Три секунды тишины за дверью';
    if (this.stage === 'knocking') return 'Кто-то повторяет твой стук';
    if (this.stage === 'ready') return 'В глазке щёлкнуло — посмотри, кто там';
    if (this.stage === 'intro') return 'Посмотри в глазок';
    if (this.stage === 'caught') {
      return this.caughtPhase === 'photo' ? 'Откат текущего отрезка' : 'Рукав на плече';
    }
    if (this.stage === 'resolution') {
      if (this.resolutionPhase === 'rhythm') return 'Магнитофон играет твой ритм изнутри';
      if (this.resolutionPhase === 'who') return 'Кто там?';
      if (this.resolutionPhase === 'eye') return 'Глаз у глазка';
      if (this.resolutionPhase === 'reverse') return 'Ты на площадке';
      if (this.resolutionPhase === 'knock') return 'Тихий стук твоим ритмом';
      return '';
    }
    if (this.stage === 'done') return PEEPHOLE_CHECK_TEXT;
    // task
    let base = '';
    if (this.viewOpen) base = 'Глазок открыт — закрой, чтобы отойти';
    else if (this.mirrorHeld) base = 'Зеркальце поднято — он стоит';
    else if (this.rhythmRecorded) base = 'Ритм записан. Вернись к глазку';
    else base = 'Дойди до магнитофона и включи запись своего стука';
    const clue = stageHint(this.infiltrateStage);
    if (clue) base = `${clue}. ${base}`;
    if (this.helpShown) base = `${base}. ${PEEPHOLE_HELP_TEXT}`;
    return base;
  }

  private subtitleNow(): string {
    return this.totalTime <= this.subtitleUntil ? this.subtitleText : '';
  }

  private inventory(): string {
    const parts: string[] = [];
    if (this.mirrorHeld) parts.push('Зеркальце поднято');
    if (this.rhythmRecorded) parts.push('Стук записан на плёнку');
    if (this.viewOpen && this.stage === 'task') parts.push('Глазок открыт');
    if (this.failures > 0 && this.stage === 'task') parts.push(`Провалов: ${this.failures}`);
    return parts.join(' · ');
  }

  private alert(): { text: string; ratio: number } {
    if (this.stage !== 'task' || this.viewOpen || this.mirrorHeld) return { text: '', ratio: 0 };
    if (this.infiltrateStage < 3) {
      const progress = Math.min(1, this.unobservedTime / PEEPHOLE_SAFE_STAGE_SECONDS);
      if (progress <= 0) return { text: '', ratio: 0 };
      return { text: 'Ты отвернулся — он приближается', ratio: 1 - progress };
    }
    const ratio = Math.max(0, 1 - this.unobservedTime / PEEPHOLE_CATCH_MARGIN_SECONDS);
    return { text: 'Он уже за спиной — подними зеркальце', ratio };
  }

  snapshot(): PeepholeSnapshot {
    const observed = this.viewOpen || this.mirrorHeld;
    const alert = this.alert();
    let eyeBlink = 1;
    if (this.stage === 'resolution' && this.resolutionPhase === 'eye') {
      const cycle = this.resTime % 0.9;
      eyeBlink = cycle > 0.78 ? 0 : 1;
    }
    const sleevesTied =
      this.stage === 'intro' && this.stageTime >= 0.8 && Math.floor((this.stageTime - 0.8) / 1.3) % 2 === 0;
    let safeRemaining = 0;
    if (this.stage === 'task' && !observed) {
      safeRemaining =
        this.infiltrateStage < 3
          ? Math.max(0, PEEPHOLE_SAFE_STAGE_SECONDS - this.unobservedTime)
          : Math.max(0, PEEPHOLE_CATCH_MARGIN_SECONDS - this.unobservedTime);
    }
    return {
      active: this.active,
      stage: this.stage,
      stageTime: this.stageTime,
      totalTime: this.totalTime,
      variant: this.variant,
      rhythm: [this.rhythm[0], this.rhythm[1]],
      paused: this.paused,
      viewOpen: this.viewOpen,
      viewMode: this.viewMode,
      mirrorHeld: this.mirrorHeld,
      rhythmRecorded: this.rhythmRecorded,
      segment: this.segment,
      infiltrateStage: this.infiltrateStage,
      unobservedTime: this.unobservedTime,
      observed,
      safeRemaining,
      failures: this.failures,
      helpShown: this.helpShown,
      photoVisible: this.photoVisible,
      caughtPhase: this.caughtPhase,
      reverseVisible: this.reverseVisible,
      checkVisible: this.checkVisible,
      eyeBlink,
      sleevesTied,
      resolutionPhase: this.resolutionPhase,
      title: this.title(),
      hint: this.hint(),
      subtitle: this.subtitleNow(),
      inventory: this.inventory(),
      alertText: alert.text,
      alertRatio: alert.ratio,
      actions: this.actions(),
      canMove: this.active && this.stage === 'task' && !this.viewOpen && !this.viewOpen,
      canPause: this.active && (this.stage === 'task' && !this.viewOpen || this.stage === 'silence' || this.stage === 'knocking' || this.stage === 'ready'),
    };
  }

  /** Perform a contextual action; returns true when accepted. */
  act(action: PeepholeAction): boolean {
    if (!this.active || this.paused) return false;
    if (this.stage === 'ready') {
      if (action !== 'look') return false;
      this.enterStage('intro');
      this.emit({ type: 'sfx', name: 'click', volume: 0.4 });
      return true;
    }
    if (this.stage !== 'task') return false;
    if (action === 'close') {
      if (!this.viewOpen) return false;
      this.viewOpen = false;
      this.viewMode = 'closed';
      this.unobservedTime = 0;
      this.emit({ type: 'view', mode: 'closed' });
      this.emit({ type: 'sfx', name: 'click', volume: 0.35 });
      return true;
    }
    if (action === 'mirror') {
      if (this.viewOpen) return false;
      this.mirrorHeld = !this.mirrorHeld;
      this.unobservedTime = 0;
      this.emit({ type: 'sfx', name: 'click', volume: 0.35 });
      if (this.mirrorHeld) this.setSubtitle('Зеркальце поднято', 'info', 1.6);
      return true;
    }
    if (action === 'record') {
      if (this.mirrorHeld) {
        this.emit({ type: 'sfx', name: 'error', volume: 0.35 });
        this.setSubtitle('Сначала опусти зеркальце', 'warn', 2.0);
        return false;
      }
      if (this.viewOpen) return false;
      if (this.rhythmRecorded) return false;
      this.rhythmRecorded = true;
      this.segment = 'deliver';
      this.unobservedTime = 0;
      this.emit({ type: 'recorded' });
      this.emit({ type: 'segment', segment: 'deliver' });
      this.emit({ type: 'sfx', name: 'click', volume: 0.5 });
      this.setSubtitle('Стук записан. Возвращайся к глазку.', 'good', 2.8);
      return true;
    }
    if (action === 'look') {
      if (this.viewOpen) return false;
      if (this.rhythmRecorded) {
        this.enterStage('resolution');
        return true;
      }
      this.viewOpen = true;
      this.viewMode = this.infiltrateStage === 0 ? 'hall' : 'empty';
      this.unobservedTime = 0;
      this.emit({ type: 'view', mode: this.viewMode });
      this.emit({ type: 'sfx', name: 'click', volume: 0.35 });
      return true;
    }
    return false;
  }

  update(dt: number): PeepholeEvent[] {
    if (!this.active || this.paused) return [];
    const produced: PeepholeEvent[] = [];
    const saved = this.events;
    this.events = [];
    let remaining = Math.max(0, Number.isFinite(dt) ? Math.min(dt, 600) : 0);
    let guard = 0;
    while (remaining > 1e-9 && guard < 12000 && this.active) {
      guard += 1;
      const slice = Math.min(remaining, 0.05);
      remaining -= slice;
      this.step(slice);
    }
    produced.push(...this.events);
    this.events = saved;
    return produced;
  }

  private step(dt: number): void {
    this.stageTime += dt;
    this.totalTime += dt;
    if (this.subtitleText && this.totalTime > this.subtitleUntil) this.subtitleText = '';

    switch (this.stage) {
      case 'silence': {
        if (this.stageTime >= PEEPHOLE_SILENCE_SECONDS) {
          this.enterStage('knocking');
        }
        break;
      }
      case 'knocking': {
        if (this.knockIndex === 1 && this.stageTime >= this.knockSchedule[1]) {
          this.emitKnock(2);
          this.knockIndex = 2;
        }
        if (this.knockIndex === 2 && this.stageTime >= this.knockSchedule[2]) {
          this.emitKnock(3);
          this.knockIndex = 3;
        }
        if (this.stageTime >= this.knockSchedule[2] + PEEPHOLE_KNOCK_TAIL) {
          this.enterStage('ready');
        }
        break;
      }
      case 'ready':
        break;
      case 'intro': {
        for (let i = 0; i < PEEPHOLE_DIALOGUE.length; i += 1) {
          const line = PEEPHOLE_DIALOGUE[i];
          if (!this.dialogueEmitted.has(i) && this.stageTime >= line.at) {
            this.dialogueEmitted.add(i);
            this.setSubtitle(line.text, i === 3 ? 'warn' : 'info', line.duration);
          }
        }
        if (this.stageTime >= PEEPHOLE_INTRO_END) {
          this.emit({ type: 'sfx', name: 'click', volume: 0.35 });
          this.enterStage('task');
          this.segment = 'obtain';
          this.rhythmRecorded = false;
          this.dialogueEmitted.clear();
          this.emit({ type: 'segment', segment: 'obtain' });
          this.setSubtitle(PEEPHOLE_TASK_TITLE, 'info', 3.0);
        }
        break;
      }
      case 'task': {
        if (this.viewOpen || this.mirrorHeld) {
          this.unobservedTime = 0;
          break;
        }
        if (this.infiltrateStage < 3) {
          this.unobservedTime += dt;
          if (this.unobservedTime >= PEEPHOLE_SAFE_STAGE_SECONDS) {
            this.unobservedTime = 0;
            this.infiltrateStage = (this.infiltrateStage + 1) as 1 | 2 | 3;
            const clue = stageHint(this.infiltrateStage);
            this.emit({ type: 'stage-clue', stage: this.infiltrateStage });
            this.setSubtitle(clue, this.infiltrateStage === 3 ? 'danger' : 'warn', 2.8);
            this.emit({ type: 'sfx', name: this.infiltrateStage === 3 ? 'shush' : 'click', volume: 0.35 });
          }
        } else {
          this.unobservedTime += dt;
          if (this.unobservedTime >= PEEPHOLE_CATCH_MARGIN_SECONDS) {
            this.enterStage('caught');
          }
        }
        break;
      }
      case 'caught': {
        if (this.caughtPhase === 'sleeve' && this.stageTime >= PEEPHOLE_CATCH_SLEEVE_SECONDS) {
          this.caughtPhase = 'photo';
          this.photoVisible = true;
          this.emit({ type: 'photo', visible: true });
          this.emit({ type: 'caught', phase: 'photo' });
          this.emit({ type: 'sfx', name: 'bang', volume: 0.4 });
        }
        if (
          this.caughtPhase === 'photo' &&
          this.stageTime >= PEEPHOLE_CATCH_SLEEVE_SECONDS + PEEPHOLE_CATCH_PHOTO_SECONDS
        ) {
          this.emit({ type: 'photo', visible: false });
          this.rollback();
        }
        break;
      }
      case 'resolution': {
        this.resTime += dt;
        if (this.resolutionPhase === 'rhythm') {
          while (this.resKnockIndex < 3 && this.resTime >= this.resKnockTimes[this.resKnockIndex]) {
            this.emitKnock(this.resKnockIndex + 1);
            this.resKnockIndex += 1;
          }
          if (this.resTime >= this.resKnockTimes[2] + 1.0) this.beginResolutionPhase('who');
        } else if (this.resolutionPhase === 'who') {
          if (this.resTime >= 1.05) this.beginResolutionPhase('eye');
        } else if (this.resolutionPhase === 'eye') {
          if (this.resTime >= 2.6) this.beginResolutionPhase('reverse');
        } else if (this.resolutionPhase === 'reverse') {
          if (this.resTime >= 4.2) this.beginResolutionPhase('knock');
        } else if (this.resolutionPhase === 'knock') {
          while (this.resKnockIndex < 3 && this.resTime >= this.resKnockTimes[this.resKnockIndex]) {
            const name = (`knock-${this.resKnockIndex + 1}`) as PeepholeSfx;
            this.emit({ type: 'sfx', name, volume: 0.24 });
            this.emit({ type: 'knock', count: this.resKnockIndex + 1, quiet: true });
            this.resKnockIndex += 1;
          }
          if (this.resTime >= this.resKnockTimes[2] + 1.0) this.finishResolution();
        }
        break;
      }
      case 'done':
        break;
    }
  }
}

export const PEEPHOLE_KNOCK_COUNTS = KNOCK_TIMES;
