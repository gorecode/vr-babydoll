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
    hint: 'Води рукой по голове или животику Пупса в колыбели, пока он не уснёт. До сна можно собрать находки: записки, плёнку и рисунок.',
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

export type LoreId = 'radio' | 'drawing';

export interface RadioDef {
  id: 'radio';
  title: string;
  transcript: string;
  durationSeconds: number;
  hint: string;
  toast: string;
}

export const RADIO: RadioDef = {
  id: 'radio',
  title: 'Плёнка №1 · «Для того, кто найдёт»',
  transcript:
    '…Щелчок. Плёнка шипит, потом слышится тихий женский голос.\n' +
    '— Нянечка? Это снова я. Свет опять мигнул, и подвал стал совсем тёмным.\n' +
    'Не уноси Пупса наверх, слышишь? Там его никто не будет держать так, как ты.\n' +
    'Пупс не засыпает, пока дверь закрыта. Покачай его, спой ему — и дверь сама откроется.\n' +
    'А когда выйдешь — оглянись. Я оставила на столе рисунок и три записки, чтобы ты знал, как его зовут.\n' +
    '…Голос обрывается. Плёнка щёлкает и замолкает.',
  durationSeconds: 12,
  hint: 'Старый магнитофон на табурете',
  toast: 'На плёнке сохранилась старая запись — слушай или читай текст на экране',
};

export interface DrawingDef {
  id: 'drawing';
  title: 'Рисунок · «Наш подвал»',
  kicker: 'Находка · детский рисунок',
  hint: 'Стол, передний край',
  text:
    'Цветные карандаши на старой бумаге. В углу — солнце, рядом дом с трубой и открытой дверью, из которой льётся тёплый свет. В центре маленькая фигурка в боди на руках у нянечки, а внизу печатными буквами подписано: «ПУПС, НЯНЕЧКА И СВЕТ». Рядом нарисованы колыбель и три чёрточки — будто три записки.',
  toast: 'Детский рисунок добавлен в находки',
};

export const DRAWING: DrawingDef = {
  id: 'drawing',
  title: 'Рисунок · «Наш подвал»',
  kicker: 'Находка · детский рисунок',
  hint: 'Стол, передний край',
  text:
    'Цветные карандаши на старой бумаге. В углу — солнце, рядом дом с трубой и открытой дверью, из которой льётся тёплый свет. В центре маленькая фигурка в боди на руках у нянечки, а внизу печатными буквами подписано: «ПУПС, НЯНЕЧКА И СВЕТ». Рядом нарисованы колыбель и три чёрточки — будто три записки.',
  toast: 'Детский рисунок добавлен в находки',
};

export type GameEvent =
  | { type: 'objective'; id: ObjectiveId; index: number; def: ObjectiveDef }
  | { type: 'toast'; text: string; tone: 'good' | 'bad' | 'info' }
  | { type: 'coo' }
  | { type: 'giggle' }
  | { type: 'cry'; reason: 'drop' | 'rough' }
  | { type: 'sleep' }
  | { type: 'ending'; variant: EndingVariant }
  | { type: 'note'; note: NoteDef; count: number }
  | { type: 'lore'; id: LoreId; first: boolean }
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
  radioHeard: boolean;
  radioPlaying: boolean;
  radioElapsed: number;
  drawingCollected: boolean;
}

export const EXIT_LORE_THRESHOLD = 2;

export type ExitEpilogueVariant = 'warm-lore' | 'warm-quiet' | 'bitter-lore' | 'bitter-quiet';

export interface ExitEpilogue {
  variant: ExitEpilogueVariant;
  kicker: string;
  text: string;
  afterword: string;
}

export interface ExitEpilogueInput {
  endingVariant: EndingVariant;
  trust: number;
  notesRead: number;
  notesTotal: number;
  radioHeard: boolean;
  drawingCollected: boolean;
  tucked?: boolean;
}

export function loreScore(input: {
  notesRead: number;
  notesTotal: number;
  radioHeard: boolean;
  drawingCollected: boolean;
}): number {
  const notes = Math.max(0, Math.min(Math.round(input.notesRead), Math.max(0, Math.round(input.notesTotal))));
  return notes + (input.radioHeard ? 1 : 0) + (input.drawingCollected ? 1 : 0);
}

function joinRu(parts: string[]): string {
  if (parts.length === 0) return '';
  if (parts.length === 1) return parts[0];
  return `${parts.slice(0, -1).join(', ')} и ${parts[parts.length - 1]}`;
}

function loreClauses(notes: number, notesTotal: number, radioHeard: boolean, drawingCollected: boolean): string[] {
  const clauses: string[] = [];
  if (notes > 0) clauses.push(`прочитал записки ${notes}/${notesTotal}`);
  if (radioHeard) clauses.push('услышал плёнку');
  if (drawingCollected) clauses.push('рассмотрел рисунок');
  return clauses;
}

/** Pick the exit-screen epilogue from ending variant, trust and collected lore. */
export function resolveExitEpilogue(input: ExitEpilogueInput): ExitEpilogue {
  const notesTotal = Math.max(0, Math.round(input.notesTotal));
  const notes = Math.max(0, Math.min(Math.round(input.notesRead), notesTotal));
  const score = loreScore({ notesRead: notes, notesTotal, radioHeard: input.radioHeard, drawingCollected: input.drawingCollected });
  const richLore = score >= EXIT_LORE_THRESHOLD;
  const warm = input.endingVariant === 'warm';
  const trust = Math.round(input.trust);
  const found: string[] = [];
  if (notes > 0) found.push(`записки ${notes}/${notesTotal}`);
  if (input.radioHeard) found.push('плёнка');
  if (input.drawingCollected) found.push('рисунок');
  const summary = found.length ? found.join(' · ') : 'ничего';
  const clauses = joinRu(loreClauses(notes, notesTotal, input.radioHeard, input.drawingCollected));
  const tuckedLine = input.tucked
    ? 'Перед уходом ты укрыл Пупса одеялом.'
    : 'Одеяло осталось сложенным — Пупс уснул сам, и это тоже нормально.';

  if (warm && richLore) {
    return {
      variant: 'warm-lore',
      kicker: 'Тёплый финал · история услышана',
      text: `Ты ${clauses}. За спиной дверь закрывается тихо-тихо: Пупс спит, и подвал отпускает и тебя, и то, что ты успел узнать. Свет наверху кажется родным.`,
      afterword: `Ты унёс с собой историю подвала (${summary}). Пупс доверял тебе (${trust}) и запомнил тёплые руки. ${tuckedLine}`,
    };
  }
  if (warm) {
    return {
      variant: 'warm-quiet',
      kicker: 'Тёплый финал · тихий шаг',
      text:
        'Тёплый свет остался позади. Пупс тихо спит в колыбели, и дверь за спиной закрывается сама. Ты унёс с собой только память о его маленькой ладони.',
      afterword: `Ты ушёл тихо, не узнав историю подвала до конца. Доверие Пупса — ${trust}. ${tuckedLine}`,
    };
  }
  if (richLore) {
    return {
      variant: 'bitter-lore',
      kicker: 'Горький финал · голоса подвала',
      text: `Ты ${clauses} — теперь ты знаешь больше о подвале и о том, почему дверь открылась именно сейчас. Но за спиной всё ещё плачет тот, кого ты не удержал на руках.`,
      afterword: `Ты узнал историю подвала (${summary}), но Пупс всё ещё ждёт бережных рук. Доверие — ${trust}. ${tuckedLine}`,
    };
  }
  return {
    variant: 'bitter-quiet',
    kicker: 'Горький финал · один шаг',
    text:
      'Ты вышел из подвала, но тихий плач всё ещё звучит за спиной. Дверь закрылась, а Пупс остался ждать кого-то более бережного.',
    afterword: `Ты ушёл, не собрав всех следов подвала. Доверие Пупса — ${trust}. ${tuckedLine}`,
  };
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
  radioHeard = false;
  radioPlaying = false;
  radioElapsed = 0;
  drawingCollected = false;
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
    this.radioHeard = false;
    this.radioPlaying = false;
    this.radioElapsed = 0;
    this.drawingCollected = false;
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
      radioHeard: this.radioHeard,
      radioPlaying: this.radioPlaying,
      radioElapsed: this.radioElapsed,
      drawingCollected: this.drawingCollected,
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

  /** Starts the tape recording; returns false while asleep or already playing. */
  startRadio(): boolean {
    if (this.asleep || this.radioPlaying) return false;
    const first = !this.radioHeard;
    this.radioHeard = true;
    this.radioPlaying = true;
    this.radioElapsed = 0;
    this.events.push({ type: 'lore', id: 'radio', first });
    return true;
  }

  stopRadio(): void {
    this.radioPlaying = false;
    this.radioElapsed = 0;
  }

  /** Advances the tape; returns true on the frame the recording ends. */
  advanceRadio(dt: number): boolean {
    if (!this.radioPlaying) return false;
    this.radioElapsed = Math.min(RADIO.durationSeconds, this.radioElapsed + Math.max(0, Math.min(dt, 0.5)));
    if (this.radioElapsed >= RADIO.durationSeconds) {
      this.radioPlaying = false;
      return true;
    }
    return false;
  }

  /** Marks the child's drawing as collected; true only on the first inspection. */
  collectDrawing(): boolean {
    if (this.asleep || this.drawingCollected) return false;
    this.drawingCollected = true;
    this.events.push({ type: 'lore', id: 'drawing', first: true });
    return true;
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

/**
 * Deterministic, safe nostalgic child's drawing shared by the 3D paper texture
 * and the close-up modal. Draws in a 320×400 logical space scaled to the canvas.
 */
export function paintChildDrawing(ctx: CanvasRenderingContext2D, width: number, height: number): void {
  ctx.save();
  ctx.scale(width / 320, height / 400);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.fillStyle = '#efe5cd';
  ctx.fillRect(0, 0, 320, 400);

  let seed = 20261230;
  const rnd = (): number => {
    seed = (seed * 1664525 + 1013904223) & 0x7fffffff;
    return seed / 0x7fffffff;
  };
  const jitter = (n: number): number => (rnd() - 0.5) * n;

  const line = (x1: number, y1: number, x2: number, y2: number, color: string, w = 3): void => {
    ctx.strokeStyle = color;
    ctx.lineWidth = w;
    for (let pass = 0; pass < 2; pass += 1) {
      ctx.beginPath();
      ctx.moveTo(x1 + jitter(1.6), y1 + jitter(1.6));
      ctx.lineTo(x2 + jitter(1.6), y2 + jitter(1.6));
      ctx.stroke();
    }
  };
  const circle = (cx: number, cy: number, r: number, color: string, w = 3, fill?: string): void => {
    if (fill) {
      ctx.fillStyle = fill;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.strokeStyle = color;
    ctx.lineWidth = w;
    for (let pass = 0; pass < 2; pass += 1) {
      ctx.beginPath();
      ctx.arc(cx + jitter(1.2), cy + jitter(1.2), r, 0, Math.PI * 2);
      ctx.stroke();
    }
  };

  // Light pencil smudges and a paper fold, like an old drawing kept in a box.
  ctx.fillStyle = 'rgba(120, 92, 48, 0.08)';
  for (let i = 0; i < 9; i += 1) {
    ctx.beginPath();
    ctx.arc(20 + rnd() * 280, 20 + rnd() * 360, 14 + rnd() * 26, 0, Math.PI * 2);
    ctx.fill();
  }
  line(160, 16, 160, 384, 'rgba(110, 86, 50, 0.18)', 1.5);

  // Sun in the corner.
  circle(58, 62, 22, '#d99a1a', 4, 'rgba(250, 210, 92, 0.35)');
  for (let i = 0; i < 8; i += 1) {
    const a = (i / 8) * Math.PI * 2 + 0.2;
    line(58 + Math.cos(a) * 28, 62 + Math.sin(a) * 28, 58 + Math.cos(a) * 41, 62 + Math.sin(a) * 41, '#e0a62a', 3);
  }

  // Ground and grass.
  line(16, 334, 304, 334, '#5c8a3c', 4);
  for (let x = 26; x < 300; x += 22) {
    line(x, 334, x - 5, 322, '#6d9a48', 2);
    line(x, 334, x + 6, 324, '#6d9a48', 2);
  }

  // House with a warm light in the doorway.
  ctx.fillStyle = 'rgba(215, 160, 90, 0.25)';
  ctx.fillRect(196, 232, 86, 102);
  line(196, 334, 196, 236, '#6a5a4a', 4);
  line(282, 334, 282, 236, '#6a5a4a', 4);
  line(196, 236, 282, 236, '#6a5a4a', 4);
  line(188, 238, 239, 188, '#a04a34', 5);
  line(239, 188, 290, 238, '#a04a34', 5);
  line(262, 194, 262, 216, '#6a5a4a', 4);
  // door with light
  ctx.fillStyle = '#f6d47a';
  ctx.fillRect(212, 278, 24, 56);
  line(212, 334, 212, 278, '#5a4632', 3);
  line(236, 334, 236, 278, '#5a4632', 3);
  line(212, 278, 236, 278, '#5a4632', 3);
  circle(231, 306, 2, '#5a4632', 2, '#5a4632');
  // window
  ctx.fillStyle = 'rgba(160, 200, 220, 0.75)';
  ctx.fillRect(252, 260, 22, 26);
  line(252, 260, 274, 286, '#5a4632', 2);
  line(274, 260, 252, 286, '#5a4632', 2);
  line(252, 260, 274, 260, '#5a4632', 3);
  line(252, 286, 274, 286, '#5a4632', 3);
  // light rays from the door
  line(238, 292, 258, 284, '#e8b84a', 2.5);
  line(238, 308, 260, 314, '#e8b84a', 2.5);

  // Cradle in the foreground.
  line(206, 354, 206, 328, '#7a5a36', 4);
  line(286, 354, 286, 328, '#7a5a36', 4);
  line(202, 328, 290, 328, '#7a5a36', 4);
  line(202, 348, 290, 348, '#7a5a36', 4);
  line(206, 356, 198, 368, '#7a5a36', 3);
  line(286, 356, 294, 368, '#7a5a36', 3);

  // Nanny holding Pups (Pups is the small figure in a onesie).
  circle(108, 196, 18, '#5a4632', 3, 'rgba(238, 206, 176, 0.7)');
  ctx.fillStyle = '#7a5a36';
  ctx.beginPath();
  ctx.arc(108, 186, 18, Math.PI, 0);
  ctx.fill();
  // dress
  line(88, 320, 104, 214, '#7b5f8a', 4);
  line(132, 320, 114, 214, '#7b5f8a', 4);
  line(88, 320, 132, 320, '#7b5f8a', 4);
  // face smile and eyes
  circle(102, 194, 1.8, '#3b2b22', 2, '#3b2b22');
  circle(114, 194, 1.8, '#3b2b22', 2, '#3b2b22');
  ctx.strokeStyle = '#8b4034';
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.arc(108, 200, 6, 0.15 * Math.PI, 0.85 * Math.PI);
  ctx.stroke();
  // arms cradling the doll
  line(92, 238, 124, 270, '#7b5f8a', 4);
  line(126, 238, 148, 262, '#7b5f8a', 4);

  // Pups: round head and blue onesie.
  circle(142, 270, 15, '#4f6f9a', 3, 'rgba(247, 222, 202, 0.9)');
  ctx.fillStyle = '#4f7fb8';
  ctx.beginPath();
  ctx.roundRect(126, 286, 34, 38, 9);
  ctx.fill();
  ctx.strokeStyle = '#3d5f8a';
  ctx.lineWidth = 3;
  ctx.stroke();
  // tiny eyes and smile
  circle(136, 268, 1.6, '#3b2b22', 2, '#3b2b22');
  circle(148, 268, 1.6, '#3b2b22', 2, '#3b2b22');
  ctx.strokeStyle = '#8b4034';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(142, 273, 5, 0.15 * Math.PI, 0.85 * Math.PI);
  ctx.stroke();
  // tiny arms and legs of the doll
  line(128, 300, 118, 312, '#4f7fb8', 3);
  line(158, 300, 169, 312, '#4f7fb8', 3);
  line(136, 324, 133, 338, '#4f7fb8', 3);
  line(150, 324, 153, 338, '#4f7fb8', 3);

  // Child's block letters and little arrows.
  ctx.fillStyle = '#43506a';
  ctx.font = '700 17px Georgia, "Times New Roman", serif';
  ctx.textAlign = 'center';
  ctx.fillText('ПУПС', 142, 352);
  ctx.fillStyle = '#6b4a6b';
  ctx.fillText('НЯНЕЧКА', 106, 176);
  ctx.fillStyle = '#8a5a2a';
  ctx.fillText('СВЕТ', 250, 250);
  ctx.fillStyle = '#4f6f3c';
  ctx.fillText('ДОМ', 239, 182);
  ctx.strokeStyle = '#6b4a6b';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(98, 180);
  ctx.lineTo(104, 188);
  ctx.stroke();
  ctx.restore();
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
