/**
 * Pure state machine for chapter II «Тихий час для всех».
 * No Three.js, DOM, wall-clock timers or model calls.
 */

export const NIGHT_ACTION_LABELS: Record<NightTarget, string> = {
  receipt: 'Прочитать чек',
  'receipt-close': 'Закрыть чек',
  'left-hand': 'Положить левую руку',
  peg: 'Взять прищепку',
  'left-cuff': 'Пристегнуть манжет',
  'right-hand': 'Положить правую руку',
  secret: 'А ты?',
  door: 'К двери',
  knock: 'Постучать',
  cover: 'Сбросить ковёр',
};

export const NIGHT_RECEIPT_TEXT =
  'DEEPSEEK / НОЧНАЯ СМЕНА / 03:14\n' +
  'Мне поручено уложить всех.\n' +
  'Присутствует рук — 4\n' +
  'Уложено рук — 2\n' +
  'Осталось уложить — вас\n' +
  'Свою я не считаю. Я на работе.';

export const NIGHT_SECRET_RECEIPT_TEXT = 'Осталась одна рука.\nЧеловек не обнаружен.';

export const NIGHT_STAGE_TITLES: Record<NightStage, string> = {
  intro: 'Тихий час для всех',
  lesson: 'Замри. Сделай вид, что спишь',
  count: 'Няня считает руки',
  receipt: 'Разберись, кого не хватает',
  left: 'Положить левую руку',
  peg: 'Прищепка у колыбели',
  clip: 'Пристегнуть манжет',
  right: 'Положить правую руку',
  audit: 'Проверка. Замри',
  choice: 'К двери',
  knocks: 'Постучать в дверь',
  hush: 'Тише',
  landing: 'Ответный стук',
  secret: 'А ты?',
  done: 'Тихий час для всех',
};

/** Final narrative copy for the three chapter II outcomes. */
export function nightOutcomeCopy(outcome: NightOutcome): {
  kicker: string;
  title: string;
  text: string;
  afterword: string;
} {
  if (outcome === 'secret') {
    return {
      kicker: 'Секретный финал · Уложил разработчика',
      title: 'Тихий час для всех',
      text:
        'Няня снимает манжет как ночной колпак и ложится на пол. Вторая кисть осторожно накрывает её ковром. ' +
        'Принтер выплёвывает: «Осталась одна рука. Человек не обнаружен». Пупс садится в колыбели: «БЛЯДЬ, НАКОНЕЦ-ТО».',
      afterword: 'Достижение: «Уложил разработчика». Все руки спят.',
    };
  }
  if (outcome === 'warm') {
    return {
      kicker: 'Тёплый финал · Тихий час для всех',
      title: 'Ты вышел из подвала',
      text:
        'За дверью — обыкновенный дневной подъезд. На подоконнике горшок с зелёным луком. ' +
        'Из квартиры напротив высовывается один палец и нажимает кнопку лифта за тебя.',
      afterword: 'Руки заберёшь после четырёх.',
    };
  }
  return {
    kicker: 'Горький финал · Тихий час для всех',
    title: 'Ты вышел из подвала',
    text:
      'Тот же дневной подъезд. На стене объявление с фотографией твоих перчаток: «ЭТИ ДВЕ ЗАБРАЛИ РОДИТЕЛИ». ' +
      'В дверях лифта стоит пара огромных пустых ботинок, а изнутри доносится цокот пяти ногтей.',
    afterword: 'На улице тебя уже встречают.',
  };
}

export type NightVariant = 'warm' | 'bitter';
export type NightOutcome = NightVariant | 'secret';

export type NightStage =
  | 'intro'
  | 'lesson'
  | 'count'
  | 'receipt'
  | 'left'
  | 'peg'
  | 'clip'
  | 'right'
  | 'audit'
  | 'choice'
  | 'knocks'
  | 'hush'
  | 'landing'
  | 'secret'
  | 'done';

export type NightTarget =
  | 'receipt'
  | 'receipt-close'
  | 'left-hand'
  | 'peg'
  | 'left-cuff'
  | 'right-hand'
  | 'secret'
  | 'door'
  | 'knock'
  | 'cover';

export type NightSfx =
  | 'nail'
  | 'nanny-step'
  | 'door-close'
  | 'shush'
  | 'click'
  | 'printer'
  | 'clap'
  | 'snore'
  | 'knock-1'
  | 'knock-2'
  | 'knock-3'
  | 'knock-4'
  | 'error'
  | 'rug'
  | 'eye-pop'
  | 'zip'
  | 'bang'
  | 'paper'
  | 'thud'
  | 'door'
  | 'success';

export type NightSubtitleTone = 'info' | 'warn' | 'danger' | 'good';

export interface NightShiftSummary {
  variant: NightVariant;
  trust: number;
  notesRead: number;
  notesTotal: number;
  elapsedSeconds: number;
  radioHeard: boolean;
  drawingCollected: boolean;
}

export type NightShiftEvent =
  | { type: 'stage'; stage: NightStage; previous: NightStage }
  | { type: 'sfx'; name: NightSfx; volume?: number; pan?: number }
  | { type: 'subtitle'; text: string; tone?: NightSubtitleTone; duration?: number }
  | { type: 'hint'; text: string; target: NightTarget | null }
  | { type: 'receipt'; open: boolean }
  | { type: 'assist'; text: string }
  | { type: 'fail'; stage: NightStage; count: number; autoBrake: boolean }
  | { type: 'patrol'; phase: 'walk' | 'warn' | 'check' }
  | { type: 'idle'; kind: 'highlight' | 'route'; target: NightTarget | null; text: string }
  | { type: 'knock'; count: number }
  | { type: 'knock-rejected'; reason: 'early' | 'covered' | 'wrong-stage' }
  | { type: 'choice'; path: 'secret' | 'door' }
  | { type: 'peephole-request' }
  | { type: 'done'; outcome: NightOutcome };

export interface NightShiftInput {
  /** Movement command in the -1..1 range; magnitude must exceed STICK_DEADZONE. */
  moveX?: number;
  moveZ?: number;
  /** Optional: an explicit pause freezes all chapter timers. */
  paused?: boolean;
}

export interface NightShiftSnapshot {
  active: boolean;
  stage: NightStage;
  stageTime: number;
  totalTime: number;
  variant: NightVariant | null;
  outcome: NightOutcome | null;
  paused: boolean;
  receiptOpen: boolean;
  covered: boolean;
  coverTime: number;
  lessonStill: number;
  lessonMoveHold: number;
  patrolActive: boolean;
  patrolPhase: 'walk' | 'warn' | 'check' | 'off';
  patrolTime: number;
  patrolMoveHold: number;
  failures: number;
  autoBrake: boolean;
  assists: number;
  leftOnBed: boolean;
  rightOnBed: boolean;
  pegTaken: boolean;
  clipApplied: boolean;
  knocks: number;
  /** Two intervals (seconds) between the player's three knocks, clamped 0.3–2.5 s. */
  knockRhythm: [number, number] | null;
  hushTime: number;
  hushWarning: boolean;
  landingTimer: number;
  peepholePending: boolean;
  choice: 'secret' | 'door' | null;
  secretTime: number;
  idleTime: number;
  idleHighlighted: boolean;
  routeVisible: boolean;
  availableTargets: NightTarget[];
  hint: string;
  subtitle: string;
  chapter1: NightShiftSummary | null;
  tuckedCount: number;
  peepholeDone: boolean;
}

export const STICK_DEADZONE = 0.25;
export const MOVE_HOLD_SECONDS = 0.15;
export const LESSON_STILL_SECONDS = 2;
export const LESSON_HINT_SECONDS = 8;
export const LESSON_BRAKE_SECONDS = 15;
export const COUNT_SECONDS = 6;
export const AUDIT_RECOUNT = 4;
export const AUDIT_GAZE = 3;
export const AUDIT_EYE = 2;
export const PATROL_WALK = 7;
export const PATROL_WARN = 1.5;
export const PATROL_CHECK = 2;
export const DETECT_DISTANCE_TIME = 0.65;
export const COVER_SECONDS = 2;
export const KNOCK_MIN_INTERVAL = 0.6;
export const HUSH_SECONDS = 2;
export const HUSH_WARN_BEFORE = 1.5;
export const LANDING_ANSWER = 1;
export const LANDING_OPEN = 2;
export const LANDING_VIEW = 6;
export const SECRET_SECONDS = 12;
export const IDLE_HIGHLIGHT = 15;
export const IDLE_ROUTE = 30;

const STAGE_HINTS: Record<NightStage, string> = {
  intro: 'Дверь закрывается',
  lesson: 'Замри. Сделай вид, что спишь',
  count: 'Няня пересчитывает руки',
  receipt: 'Прочти чек у стола',
  left: 'Положи левую руку на подушку',
  peg: 'Возьми прищепку у колыбели',
  clip: 'Пристегни левый манжет к одеялу',
  right: 'Положи правую руку на подушку',
  audit: 'Проверка. Замри',
  choice: 'К двери',
  knocks: 'Постучать в дверь',
  hush: 'Тише. Перчатка просыпается',
  landing: 'Ответный стук',
  secret: 'А ты?',
  done: 'Глава завершена',
};

const STAGE_IDLE_TARGET: Partial<Record<NightStage, NightTarget>> = {
  receipt: 'receipt',
  left: 'left-hand',
  peg: 'peg',
  clip: 'left-cuff',
  right: 'right-hand',
  choice: 'door',
  knocks: 'knock',
};

const MAX_STEPS = 32;

function moveMagnitude(input: NightShiftInput): number {
  return Math.hypot(input.moveX ?? 0, input.moveZ ?? 0);
}

/**
 * Pure chapter II simulation. Actions require a fresh press after release
 * (`press`/`release`); `act` is a shorthand for tests and UI buttons.
 */
export class NightShift {
  active = false;
  stage: NightStage = 'intro';
  stageTime = 0;
  totalTime = 0;
  variant: NightVariant | null = null;
  outcome: NightOutcome | null = null;
  paused = false;

  receiptOpen = false;
  covered = false;
  coverTime = 0;
  private coverStage: NightStage = 'left';

  lessonStill = 0;
  lessonMoveHold = 0;
  private lessonTime = 0;
  private lessonGesturedAt = -10;
  private lessonHintShown = false;
  private lessonBrake = false;

  private countClicks = 0;
  private auditRecountDone = false;
  private auditGazeDone = false;
  private auditEyeDone = false;

  patrolActive = false;
  patrolPhase: 'walk' | 'warn' | 'check' | 'off' = 'off';
  patrolTime = 0;
  patrolMoveHold = 0;
  private currentFailures = 0;
  private readonly failureCounts = new Map<NightStage, number>();
  autoBrake = false;
  assists = 0;

  leftOnBed = false;
  rightOnBed = false;
  pegTaken = false;
  clipApplied = false;

  knocks = 0;
  private lastKnockAt = -100;
  private knockStamps: number[] = [];
  private hushStartedAt = 0;
  hushTime = 0;
  hushWarning = false;

  landingTimer = 0;
  private answerEmitted = false;
  private openEmitted = false;
  private landingViewEmitted = false;
  peepholePending = false;
  private peepholeEnabled = false;
  peepholeDone = false;

  choice: 'secret' | 'door' | null = null;
  secretTime = 0;
  private secretEvents = new Set<number>();

  idleTime = 0;
  idleHighlighted = false;
  routeVisible = false;

  chapter1: NightShiftSummary | null = null;
  tuckedCount = 0;

  hint = STAGE_HINTS.intro;
  subtitle = '';
  private subtitleUntil = 0;

  private events: NightShiftEvent[] = [];
  private readonly pressed = new Set<NightTarget>();

  /** Start chapter II exactly once; returns false if already active/done. */
  start(summary: NightShiftSummary, options: { tuckedCount?: number; peephole?: boolean } = {}): boolean {
    if (this.active || this.outcome) return false;
    this.reset();
    this.active = true;
    this.variant = summary.variant;
    this.chapter1 = { ...summary };
    this.tuckedCount = Math.max(0, Math.round(options.tuckedCount ?? 0));
    this.peepholeEnabled = Boolean(options.peephole);
    this.enterStage('intro');
    return true;
  }

  stop(): void {
    this.active = false;
    this.paused = false;
    this.pressed.clear();
    this.patrolActive = false;
    this.patrolPhase = 'off';
    this.covered = false;
    this.receiptOpen = false;
  }

  reset(): void {
    this.active = false;
    this.stage = 'intro';
    this.stageTime = 0;
    this.totalTime = 0;
    this.variant = null;
    this.outcome = null;
    this.paused = false;
    this.receiptOpen = false;
    this.covered = false;
    this.coverTime = 0;
    this.coverStage = 'left';
    this.lessonStill = 0;
    this.lessonMoveHold = 0;
    this.lessonTime = 0;
    this.lessonGesturedAt = -10;
    this.lessonHintShown = false;
    this.lessonBrake = false;
    this.countClicks = 0;
    this.auditRecountDone = false;
    this.auditGazeDone = false;
    this.auditEyeDone = false;
    this.patrolActive = false;
    this.patrolPhase = 'off';
    this.patrolTime = 0;
    this.patrolMoveHold = 0;
    this.currentFailures = 0;
    this.failureCounts.clear();
    this.autoBrake = false;
    this.assists = 0;
    this.leftOnBed = false;
    this.rightOnBed = false;
    this.pegTaken = false;
    this.clipApplied = false;
    this.knocks = 0;
    this.lastKnockAt = -100;
    this.knockStamps = [];
    this.hushStartedAt = 0;
    this.hushTime = 0;
    this.hushWarning = false;
    this.landingTimer = 0;
    this.answerEmitted = false;
    this.openEmitted = false;
    this.landingViewEmitted = false;
    this.peepholePending = false;
    this.peepholeEnabled = false;
    this.peepholeDone = false;
    this.choice = null;
    this.secretTime = 0;
    this.secretEvents.clear();
    this.idleTime = 0;
    this.idleHighlighted = false;
    this.routeVisible = false;
    this.chapter1 = null;
    this.tuckedCount = 0;
    this.hint = STAGE_HINTS.intro;
    this.subtitle = '';
    this.subtitleUntil = 0;
    this.events = [];
    this.pressed.clear();
  }

  drainEvents(): NightShiftEvent[] {
    const out = this.events;
    this.events = [];
    return out;
  }

  setPaused(paused: boolean): void {
    if (this.paused === paused) return;
    this.paused = paused;
    if (paused) this.pressed.clear();
  }

  private emit(event: NightShiftEvent): void {
    this.events.push(event);
  }

  private setSubtitle(text: string, tone: NightSubtitleTone = 'info', duration = 3.2): void {
    this.subtitle = text;
    this.subtitleUntil = this.totalTime + duration;
    this.emit({ type: 'subtitle', text, tone, duration });
  }

  private setHint(text: string): void {
    if (this.hint === text) return;
    this.hint = text;
    this.emit({ type: 'hint', text, target: this.availableTargets()[0] ?? null });
  }

  private enterStage(stage: NightStage, peepholeResume = false): void {
    const previous = this.stage;
    this.stage = stage;
    this.stageTime = 0;
    this.idleTime = 0;
    this.idleHighlighted = false;
    this.routeVisible = false;
    this.receiptOpen = false;
    this.patrolMoveHold = 0;
    this.patrolTime = 0;
    this.currentFailures = this.failureCounts.get(stage) ?? 0;
    this.autoBrake = this.currentFailures >= 2;
    if (stage !== 'hush') {
      this.hushTime = 0;
      this.hushWarning = false;
    }
    if (stage === 'left') {
      this.patrolActive = true;
      this.patrolPhase = 'walk';
      this.patrolTime = 0;
      this.patrolMoveHold = 0;
    } else if (stage === 'right') {
      // Patrol is still active through the right-hand placement; it stops on audit.
      if (!this.patrolActive) {
        this.patrolActive = true;
        this.patrolPhase = 'walk';
      }
    } else if (stage === 'audit' || stage === 'choice' || stage === 'secret' || stage === 'done' || stage === 'landing') {
      this.patrolActive = false;
      this.patrolPhase = 'off';
    }
    if (stage === 'knocks') {
      this.autoBrake = false;
    }
    this.setHint(STAGE_HINTS[stage]);
    this.emit({ type: 'stage', stage, previous });
    if (stage === 'intro') {
      this.setSubtitle('Ты вышел из подвала', 'good', 2.6);
      this.emit({ type: 'sfx', name: 'printer', volume: 0.5 });
    } else if (stage === 'lesson') {
      this.setSubtitle('Замри. Сделай вид, что спишь', 'warn', 4.2);
      this.emit({ type: 'sfx', name: 'shush', volume: 0.7 });
    } else if (stage === 'count') {
      this.emit({ type: 'sfx', name: 'nanny-step', volume: 0.55 });
      this.setSubtitle('Няня идёт к колыбели', 'info', 2.4);
    } else if (stage === 'receipt') {
      this.setSubtitle('На столе чек. Прочти его', 'info', 3);
      this.emit({ type: 'sfx', name: 'paper', volume: 0.35 });
    } else if (stage === 'left') {
      this.setSubtitle('Разберись, кого не хватает', 'info', 3);
    } else if (stage === 'peg') {
      this.setSubtitle('Пупс указывает на прищепку у колыбели', 'info', 3);
    } else if (stage === 'clip') {
      this.setSubtitle('Пристегни левый манжет к одеялу', 'info', 3);
    } else if (stage === 'right') {
      this.setSubtitle('Осталась правая рука', 'info', 2.5);
    } else if (stage === 'audit') {
      this.auditRecountDone = false;
      this.auditGazeDone = false;
      this.auditEyeDone = false;
      this.setSubtitle('Проверено вручную. Людей на ногах — 0.', 'warn', 4);
      this.emit({ type: 'sfx', name: 'click', volume: 0.5 });
    } else if (stage === 'choice') {
      this.setSubtitle('Дверь приоткрывается. У чека видна строка «А ты?»', 'warn', 4);
      this.setHint('К двери');
    } else if (stage === 'knocks') {
      if (!peepholeResume) this.knocks = Math.min(this.knocks, 2);
      this.setSubtitle('Постучать в дверь', 'info', 2.2);
    } else if (stage === 'hush') {
      this.hushStartedAt = this.stageTime;
      this.hushTime = 0;
      this.hushWarning = false;
      if (this.variant === 'bitter') {
        this.setSubtitle('Перчатка просыпается. Не двигайся', 'warn', 2.2);
      } else {
        this.setSubtitle('Пупс тихонько шикает. Рука снова засыпает', 'good', 2.2);
        this.emit({ type: 'sfx', name: 'shush', volume: 0.5 });
      }
    } else if (stage === 'landing') {
      this.landingTimer = 0;
      this.answerEmitted = false;
      this.openEmitted = false;
      this.landingViewEmitted = false;
      this.setSubtitle('Из-за двери отвечают четвёртым стуком', 'warn', 2.5);
    } else if (stage === 'secret') {
      this.secretTime = 0;
      this.secretEvents.clear();
      this.setSubtitle('А ты?', 'info', 2.5);
    } else if (stage === 'done') {
      this.setHint('Глава завершена');
    }
  }

  /** All targets that currently make sense (used by prompts and XR buttons). */
  availableTargets(): NightTarget[] {
    if (!this.active || this.outcome) return [];
    if (this.covered) return ['cover'];
    switch (this.stage) {
      case 'receipt':
        return this.receiptOpen ? ['receipt-close'] : ['receipt'];
      case 'left':
        return ['left-hand'];
      case 'peg':
        return ['peg'];
      case 'clip':
        return ['left-cuff'];
      case 'right':
        return ['right-hand'];
      case 'choice':
        return ['secret', 'door'];
      case 'knocks':
        return ['knock'];
      default:
        return [];
    }
  }

  snapshot(): NightShiftSnapshot {
    const warningsActive = this.stage === 'hush' && this.variant === 'bitter';
    return {
      active: this.active,
      stage: this.stage,
      stageTime: this.stageTime,
      totalTime: this.totalTime,
      variant: this.variant,
      outcome: this.outcome,
      paused: this.paused,
      receiptOpen: this.receiptOpen,
      covered: this.covered,
      coverTime: this.coverTime,
      lessonStill: this.lessonStill,
      lessonMoveHold: this.lessonMoveHold,
      patrolActive: this.patrolActive,
      patrolPhase: this.patrolActive ? this.patrolPhase : 'off',
      patrolTime: this.patrolTime,
      patrolMoveHold: this.patrolMoveHold,
      failures: this.currentFailures,
      autoBrake: this.autoBrake,
      assists: this.assists,
      leftOnBed: this.leftOnBed,
      rightOnBed: this.rightOnBed,
      pegTaken: this.pegTaken,
      clipApplied: this.clipApplied,
      knocks: this.knocks,
      knockRhythm: this.currentKnockRhythm(),
      hushTime: this.hushTime,
      hushWarning: warningsActive && !this.covered && this.hushTime >= HUSH_WARN_BEFORE,
      landingTimer: this.landingTimer,
      peepholePending: this.peepholePending,
      choice: this.choice,
      secretTime: this.secretTime,
      idleTime: this.idleTime,
      idleHighlighted: this.idleHighlighted,
      routeVisible: this.routeVisible,
      availableTargets: this.availableTargets(),
      hint: this.hint,
      subtitle: this.totalTime <= this.subtitleUntil ? this.subtitle : '',
      chapter1: this.chapter1 ? { ...this.chapter1 } : null,
      tuckedCount: this.tuckedCount,
      peepholeDone: this.peepholeDone,
    };
  }

  // ───────────── input / actions ─────────────

  /** Press an action target; latching requires release before another press. */
  press(action: NightTarget): boolean {
    if (!this.active || this.paused || this.outcome) return false;
    if (this.pressed.has(action)) return false;
    this.pressed.add(action);
    return this.act(action);
  }

  release(action: NightTarget): void {
    this.pressed.delete(action);
  }

  releaseAll(): void {
    this.pressed.clear();
  }

  /** Shorthand: fresh press followed by release. */
  act(action: NightTarget): boolean {
    if (!this.active || this.paused || this.outcome) return false;
    if (this.covered) {
      if (action === 'cover') {
        this.clearCover();
        return true;
      }
      this.emit({ type: 'knock-rejected', reason: 'covered' });
      return false;
    }
    switch (this.stage) {
      case 'receipt':
        if (action === 'receipt' && !this.receiptOpen) {
          this.receiptOpen = true;
          this.idleTime = 0;
          this.emit({ type: 'receipt', open: true });
          this.setHint('Закрой чек');
          return true;
        }
        if ((action === 'receipt-close' || action === 'receipt') && this.receiptOpen) {
          this.receiptOpen = false;
          this.emit({ type: 'receipt', open: false });
          this.emit({ type: 'sfx', name: 'click', volume: 0.35 });
          this.enterStage('left');
          return true;
        }
        return this.reject(action);
      case 'left':
        if (action === 'left-hand') {
          this.leftOnBed = true;
          this.emit({ type: 'sfx', name: 'clap', volume: 0.55 });
          this.setSubtitle('Левая рука на подушке. Под ней — след слюны.', 'good', 2.6);
          this.enterStage('peg');
          return true;
        }
        return this.reject(action);
      case 'peg':
        if (action === 'peg') {
          this.pegTaken = true;
          this.emit({ type: 'sfx', name: 'click', volume: 0.4 });
          this.setSubtitle('Бельевая прищепка у тебя', 'good', 2.4);
          this.enterStage('clip');
          return true;
        }
        return this.reject(action);
      case 'clip':
        if (action === 'left-cuff') {
          this.clipApplied = true;
          this.emit({ type: 'sfx', name: 'zip', volume: 0.45 });
          this.setSubtitle('Левый манжет пристёгнут к одеялу', 'good', 2.6);
          this.enterStage('right');
          return true;
        }
        if (action === 'right-hand') {
          this.setSubtitle('Сначала пристегни левый манжет к одеялу', 'warn', 2.4);
          this.emit({ type: 'sfx', name: 'error', volume: 0.4 });
          return false;
        }
        return this.reject(action);
      case 'right':
        if (action === 'right-hand') {
          this.rightOnBed = true;
          this.emit({ type: 'sfx', name: 'clap', volume: 0.5 });
          this.setSubtitle('4 из 4. Обе руки спят и попеременно храпят.', 'good', 2.6);
          this.enterStage('audit');
          return true;
        }
        return this.reject(action);
      case 'choice':
        if (action === 'secret') {
          this.choice = 'secret';
          this.emit({ type: 'choice', path: 'secret' });
          this.enterStage('secret');
          return true;
        }
        if (action === 'door') {
          this.choice = 'door';
          this.emit({ type: 'choice', path: 'door' });
          this.knocks = 0;
          this.lastKnockAt = -100;
          this.knockStamps = [];
          this.emit({ type: 'sfx', name: 'error', volume: 0.45 });
          this.setSubtitle('Руки спят. У двери — три стука.', 'info', 2.5);
          this.enterStage('knocks');
          return true;
        }
        return this.reject(action);
      case 'knocks':
        if (action === 'knock') {
          const now = this.totalTime;
          if (this.knocks > 0 && now - this.lastKnockAt < KNOCK_MIN_INTERVAL) {
            this.emit({ type: 'knock-rejected', reason: 'early' });
            return false;
          }
          this.knocks = Math.min(3, this.knocks + 1);
          this.lastKnockAt = now;
          this.knockStamps.push(now);
          this.idleTime = 0;
          this.emit({ type: 'knock', count: this.knocks });
          this.emit({ type: 'sfx', name: `knock-${this.knocks}` as NightSfx, volume: 0.8 });
          if (this.knocks === 2) {
            this.enterStage('hush');
          } else if (this.knocks === 3) {
            this.enterStage('landing');
          }
          return true;
        }
        return this.reject(action);
      default:
        return this.reject(action);
    }
  }

  private reject(action: NightTarget): false {
    this.emit({ type: 'sfx', name: 'error', volume: 0.25 });
    const available = this.availableTargets();
    if (this.stage === 'clip' && action === 'right-hand') return false;
    if (available.length === 0) {
      this.setHint(STAGE_HINTS[this.stage]);
    } else {
      this.setHint(STAGE_HINTS[this.stage]);
    }
    return false;
  }

  private clearCover(): void {
    if (!this.covered) return;
    this.covered = false;
    this.coverTime = 0;
    this.patrolMoveHold = 0;
    // Resume the same main stage with a fresh patrol cycle / hush warning.
    if (this.patrolActive) {
      this.patrolPhase = 'walk';
      this.patrolTime = 0;
    }
    if (this.stage === 'hush') {
      this.hushStartedAt = 0;
      this.hushTime = 0;
      this.hushWarning = false;
    }
    this.emit({ type: 'sfx', name: 'rug', volume: 0.45 });
  }

  private coverPlayer(): void {
    this.covered = true;
    this.coverTime = COVER_SECONDS;
    this.coverStage = this.stage;
    this.patrolMoveHold = 0;
    this.pressed.clear();
    const count = (this.failureCounts.get(this.stage) ?? 0) + 1;
    this.failureCounts.set(this.stage, count);
    this.currentFailures = count;
    if (count >= 2) {
      this.autoBrake = true;
      this.assists += 1;
      this.emit({ type: 'assist', text: 'Няня придерживает тебя' });
      this.setSubtitle('Няня придерживает тебя', 'warn', 2.8);
    }
    this.emit({ type: 'fail', stage: this.stage, count, autoBrake: this.autoBrake });
    this.emit({ type: 'sfx', name: 'rug', volume: 0.7 });
    this.setSubtitle('Вам удобно', 'danger', 2.2);
  }

  private updatePatrol(dt: number, input: NightShiftInput, hold: { value: number }): void {
    if (!this.patrolActive) {
      this.patrolMoveHold = 0;
      return;
    }
    // Advance patrol timers and detect movement during check.
    this.patrolTime += dt;
    if (this.patrolPhase === 'walk' && this.patrolTime >= PATROL_WALK) {
      this.patrolTime -= PATROL_WALK;
      this.patrolPhase = 'warn';
      this.emit({ type: 'patrol', phase: 'warn' });
      this.emit({ type: 'sfx', name: 'nanny-step', volume: 0.5 });
      this.setSubtitle('Приготовься. Сейчас проверка', 'warn', 1.5);
    }
    if (this.patrolPhase === 'warn') {
      if (this.patrolTime >= PATROL_WARN) {
        this.patrolTime -= PATROL_WARN;
        this.patrolPhase = 'check';
        this.patrolMoveHold = 0;
        this.emit({ type: 'patrol', phase: 'check' });
        this.emit({ type: 'sfx', name: 'click', volume: 0.55 });
        this.setSubtitle('Проверка. Замри', 'warn', 2);
      }
    }
    if (this.patrolPhase === 'check') {
      const active = !this.autoBrake && moveMagnitude(input) > STICK_DEADZONE;
      if (active) {
        this.patrolMoveHold += dt;
        hold.value = this.patrolMoveHold;
        if (this.patrolMoveHold >= MOVE_HOLD_SECONDS - 1e-9) {
          this.coverPlayer();
          this.patrolTime = 0;
          return;
        }
      } else {
        this.patrolMoveHold = 0;
        hold.value = 0;
      }
      if (this.patrolTime >= PATROL_CHECK) {
        this.patrolTime -= PATROL_CHECK;
        this.patrolPhase = 'walk';
        this.patrolMoveHold = 0;
        this.emit({ type: 'patrol', phase: 'walk' });
      }
    }
  }

  private updateIdle(dt: number): void {
    const targets = this.availableTargets();
    if (targets.length === 0) {
      this.idleTime = 0;
      return;
    }
    this.idleTime += dt;
    if (!this.idleHighlighted && this.idleTime >= IDLE_HIGHLIGHT) {
      this.idleHighlighted = true;
      const target = STAGE_IDLE_TARGET[this.stage] ?? targets[0];
      const text = `${STAGE_HINTS[this.stage]}`;
      this.emit({ type: 'idle', kind: 'highlight', target, text });
    }
    if (!this.routeVisible && this.idleTime >= IDLE_ROUTE) {
      this.routeVisible = true;
      const target = STAGE_IDLE_TARGET[this.stage] ?? targets[0];
      this.emit({ type: 'idle', kind: 'route', target, text: STAGE_HINTS[this.stage] });
    }
  }

  /** Active update; long frames are consumed without skipping phase boundaries. */
  update(dt: number, input: NightShiftInput = {}): NightShiftEvent[] {
    if (!this.active || this.paused || input.paused) return [];
    let remaining = Math.max(0, Number.isFinite(dt) ? dt : 0);
    if (remaining === 0) return [];
    const finished = this.events;
    this.events = [];
    let guard = 0;
    while (remaining > 1e-9 && guard < MAX_STEPS && this.active && !this.outcome) {
      guard += 1;
      const before = this.stage;
      const used = this.step(remaining, input);
      const consumed = Math.max(0, Math.min(remaining, used));
      remaining -= consumed;
      if (consumed <= 1e-12 && before === this.stage) break;
    }
    // Return only events produced by this update call.
    const produced = this.events;
    this.events = finished;
    return produced;
  }

  private step(dt: number, input: NightShiftInput): number {
    if (this.covered) {
      this.totalTime += dt;
      this.coverTime -= dt;
      if (this.subtitle && this.totalTime > this.subtitleUntil) this.subtitle = '';
      if (this.coverTime <= 0) this.clearCover();
      return dt;
    }
    this.stageTime += dt;
    this.totalTime += dt;
    if (this.subtitle && this.totalTime > this.subtitleUntil) this.subtitle = '';
    switch (this.stage) {
      case 'intro': {
        if (this.stageTime >= 1 && !this.answerEmitted) {
          this.answerEmitted = true;
          this.setSubtitle('Почему тогда ты всё ещё здесь', 'danger', 2.5);
          this.emit({ type: 'sfx', name: 'printer', volume: 0.55 });
        }
        if (this.stageTime >= 3 && !this.openEmitted) {
          this.openEmitted = true;
          this.setSubtitle('Из дверного проёма показывается ноготь', 'danger', 3);
          this.emit({ type: 'sfx', name: 'nail', volume: 0.7 });
        }
        if (this.stageTime >= 9) {
          const usedToEnd = dt - Math.max(0, this.stageTime - 9);
          this.enterStage('lesson');
          return usedToEnd;
        }
        return dt;
      }
      case 'lesson': {
        this.lessonTime += dt;
        const active = moveMagnitude(input) > STICK_DEADZONE;
        if (active) {
          this.lessonStill = 0;
          this.lessonMoveHold += dt;
          if (this.lessonTime - this.lessonGesturedAt >= 0.8) {
            this.lessonGesturedAt = this.lessonTime;
            this.emit({ type: 'sfx', name: 'shush', volume: 0.45 });
            this.setSubtitle('Няня поправляет тебе невидимую чёлку', 'warn', 2);
          }
        } else {
          this.lessonStill += dt;
          this.lessonMoveHold = 0;
        }
        if (!this.lessonHintShown && this.lessonStill < LESSON_STILL_SECONDS && this.lessonTime >= LESSON_HINT_SECONDS) {
          this.lessonHintShown = true;
          this.setSubtitle('Отпусти движение. Замри', 'warn', 3);
          this.emit({ type: 'idle', kind: 'highlight', target: null, text: 'Отпусти движение' });
        }
        if (this.lessonStill >= LESSON_STILL_SECONDS - 1e-9) {
          const overshoot = this.lessonStill - LESSON_STILL_SECONDS;
          const used = Math.max(0, dt - overshoot);
          this.enterStage('count');
          return used;
        }
        if (this.lessonTime >= LESSON_BRAKE_SECONDS) {
          this.lessonBrake = true;
          this.assists += 1;
          this.emit({ type: 'assist', text: 'Няня придерживает тебя' });
          this.setSubtitle('Няня придерживает тебя', 'warn', 2.5);
          this.emit({ type: 'sfx', name: 'shush', volume: 0.5 });
          const overshoot = Math.max(0, this.lessonTime - LESSON_BRAKE_SECONDS);
          this.enterStage('count');
          return Math.max(0, dt - overshoot);
        }
        return dt;
      }
      case 'count': {
        if (this.countClicks === 0 && this.stageTime >= 1.5) {
          this.countClicks = 1;
          this.emit({ type: 'sfx', name: 'click', volume: 0.5 });
        }
        if (this.countClicks === 1 && this.stageTime >= 3.2) {
          this.countClicks = 2;
          this.emit({ type: 'sfx', name: 'click', volume: 0.5 });
        }
        if (this.stageTime >= 4.2 && !this.auditRecountDone) {
          this.auditRecountDone = true;
          this.setSubtitle('2 руки = 1 спящий. ПРИНЯТО. Появляется постель.', 'info', 2);
        }
        if (this.stageTime >= COUNT_SECONDS) {
          const used = Math.max(0, dt - (this.stageTime - COUNT_SECONDS));
          this.auditRecountDone = false;
          this.enterStage('receipt');
          return used;
        }
        return dt;
      }
      case 'receipt': {
        if (this.receiptOpen) return dt;
        this.updateIdle(dt);
        if (this.idleHighlighted && this.stageTime >= IDLE_HIGHLIGHT) {
          // The stage stays until the receipt is read; only hints are emitted.
        }
        return dt;
      }
      case 'left':
      case 'peg':
      case 'clip':
      case 'right': {
        this.updateIdle(dt);
        const hold = { value: 0 };
        // Patrol advances in small slices so a long frame crosses phases safely.
        let left = dt;
        while (left > 1e-9 && !this.covered) {
          const slice = Math.min(left, 0.05);
          this.updatePatrol(slice, input, hold);
          left -= slice;
        }
        return dt;
      }
      case 'audit': {
        if (!this.auditRecountDone && this.stageTime >= AUDIT_RECOUNT) {
          this.auditRecountDone = true;
          this.setSubtitle('Проверено вручную. Людей на ногах — 0.', 'warn', 3);
          this.emit({ type: 'sfx', name: 'click', volume: 0.45 });
        }
        if (!this.auditGazeDone && this.stageTime >= AUDIT_RECOUNT + AUDIT_GAZE) {
          this.auditGazeDone = true;
          this.setSubtitle('Глаз в ладони смотрит прямо на тебя', 'danger', 2.5);
          this.emit({ type: 'sfx', name: 'eye-pop', volume: 0.55 });
        }
        if (!this.auditEyeDone && this.stageTime >= AUDIT_RECOUNT + AUDIT_GAZE + AUDIT_EYE) {
          this.auditEyeDone = true;
          this.setSubtitle('Глаз падает и катится по полу. Няня уходит под стол.', 'warn', 2.5);
          this.emit({ type: 'sfx', name: 'thud', volume: 0.5 });
        }
        if (this.stageTime >= AUDIT_RECOUNT + AUDIT_GAZE + AUDIT_EYE) {
          const used = Math.max(0, dt - (this.stageTime - (AUDIT_RECOUNT + AUDIT_GAZE + AUDIT_EYE)));
          this.enterStage('choice');
          return used;
        }
        return dt;
      }
      case 'choice': {
        this.updateIdle(dt);
        return dt;
      }
      case 'knocks': {
        this.updateIdle(dt);
        return dt;
      }
      case 'hush': {
        const active = moveMagnitude(input) > STICK_DEADZONE;
        this.hushTime += dt;
        if (this.variant === 'bitter') {
          if (!this.hushWarning && this.hushTime >= HUSH_WARN_BEFORE) {
            this.hushWarning = true;
            this.setSubtitle('Перчатка шевелится. Не двигайся', 'danger', 1.4);
            this.emit({ type: 'sfx', name: 'shush', volume: 0.4 });
          }
          if (active && !this.autoBrake) {
            if (this.hushTime >= HUSH_WARN_BEFORE) {
              this.coverPlayer();
              return dt;
            }
            // Moving during the warning resets the stillness window.
            this.hushTime = 0;
            this.hushWarning = false;
            return dt;
          }
          if (this.hushTime >= HUSH_SECONDS) {
            const used = Math.max(0, dt - (this.hushTime - HUSH_SECONDS));
            this.enterStage('knocks');
            return used;
          }
          return dt;
        }
        if (active) {
          this.hushTime = 0;
          return dt;
        }
        if (this.hushTime >= HUSH_SECONDS) {
          const used = Math.max(0, dt - (this.hushTime - HUSH_SECONDS));
          this.enterStage('knocks');
          return used;
        }
        return dt;
      }
      case 'landing': {
        this.landingTimer += dt;
        if (!this.answerEmitted && this.landingTimer >= LANDING_ANSWER) {
          this.answerEmitted = true;
          this.setSubtitle('Из-за двери отвечают четвёртым стуком', 'warn', 2.2);
          this.emit({ type: 'sfx', name: 'knock-4', volume: 0.8 });
          if (this.peepholeEnabled && !this.peepholeDone) {
            this.peepholePending = true;
            this.emit({ type: 'peephole-request' });
            return Math.max(0, Math.min(dt, this.landingTimer - LANDING_ANSWER)) > 0
              ? Math.max(0, dt - (this.landingTimer - LANDING_ANSWER))
              : 0;
          }
        }
        if (this.peepholePending) {
          // Freeze the opening at the fourth knock until the peephole chapter finishes.
          this.landingTimer = LANDING_ANSWER;
          return dt;
        }
        if (!this.openEmitted && this.landingTimer >= LANDING_ANSWER + LANDING_OPEN) {
          this.openEmitted = true;
          this.setSubtitle('Дверь открывается', 'info', 2);
          this.emit({ type: 'sfx', name: 'door', volume: 0.7 });
        }
        if (!this.landingViewEmitted && this.landingTimer >= LANDING_ANSWER + LANDING_OPEN) {
          this.landingViewEmitted = true;
        }
        if (this.landingTimer >= LANDING_ANSWER + LANDING_OPEN + LANDING_VIEW) {
          const used = Math.max(0, dt - (this.landingTimer - (LANDING_ANSWER + LANDING_OPEN + LANDING_VIEW)));
          this.finish(this.variant ?? 'warm');
          return used;
        }
        return dt;
      }
      case 'secret': {
        this.secretTime += dt;
        if (!this.secretEvents.has(4) && this.secretTime >= 4) {
          this.secretEvents.add(4);
          this.setSubtitle('Няня снимает манжет как ночной колпак и ложится на пол', 'warn', 3);
          this.emit({ type: 'sfx', name: 'clap', volume: 0.45 });
        }
        if (!this.secretEvents.has(8) && this.secretTime >= 8) {
          this.secretEvents.add(8);
          this.setSubtitle('Вторая кисть осторожно накрывает её ковром', 'info', 3);
        }
        if (!this.secretEvents.has(10) && this.secretTime >= 10) {
          this.secretEvents.add(10);
          this.setSubtitle('Осталась одна рука. Человек не обнаружен', 'info', 2.5);
          this.emit({ type: 'sfx', name: 'printer', volume: 0.55 });
        }
        if (!this.secretEvents.has(11) && this.secretTime >= 11) {
          this.secretEvents.add(11);
          this.setSubtitle('Пупс садится в колыбели: «БЛЯДЬ, НАКОНЕЦ-ТО»', 'info', 2.4);
        }
        if (this.secretTime >= SECRET_SECONDS) {
          const used = Math.max(0, dt - (this.secretTime - SECRET_SECONDS));
          this.finish('secret');
          return used;
        }
        return dt;
      }
      default:
        return dt;
    }
  }

  private finish(outcome: NightOutcome): void {
    this.outcome = outcome;
    this.stage = 'done';
    this.stageTime = 0;
    this.patrolActive = false;
    this.patrolPhase = 'off';
    this.covered = false;
    this.receiptOpen = false;
    this.peepholePending = false;
    this.emit({ type: 'sfx', name: outcome === 'secret' ? 'success' : 'door', volume: 0.6 });
    this.emit({ type: 'done', outcome });
    this.setHint('Глава завершена');
  }

  private currentKnockRhythm(): [number, number] | null {
    if (this.knockStamps.length < 3) return null;
    const a = this.knockStamps[this.knockStamps.length - 3];
    const b = this.knockStamps[this.knockStamps.length - 2];
    const c = this.knockStamps[this.knockStamps.length - 1];
    const clamp = (v: number): number => Math.round(Math.min(2.5, Math.max(0.3, v)) * 1000) / 1000;
    return [clamp(b - a), clamp(c - b)];
  }

  /** Called by Game after chapter III finishes in peephole-enabled mode. */
  completePeephole(): boolean {
    if (!this.active || !this.peepholePending) return false;
    this.peepholePending = false;
    this.peepholeDone = true;
    this.landingTimer = LANDING_ANSWER;
    return true;
  }
}
