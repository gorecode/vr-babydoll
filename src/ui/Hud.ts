import { EndingVariant, NoteDef, NOTES, OBJECTIVES, ProgressSnapshot } from '../game/logic';

export type ToastTone = 'good' | 'bad' | 'info';
export type QualityMode = 'high' | 'low';

export interface HudCallbacks {
  onStart(): void;
  onVR(): void;
  onHelpOpen(): void;
  onHelpClose(): void;
  onPause(): void;
  onResume(): void;
  onRestart(): void;
  onClearPose(): void;
  onSoundToggle(): void;
  onQualityToggle(): void;
  onNoteClose(): void;
  onEndingStay(): void;
}

export interface EndingSummary {
  variant: EndingVariant;
  trust: number;
  notesRead: number;
  notesTotal: number;
  elapsedSeconds: number;
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch] ?? ch);
}

function byId<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`[Hud] missing element #${id}`);
  return el as T;
}

const TRUST_MOODS: Array<[number, string]> = [
  [25, 'испуган и плачет'],
  [45, 'насторожен'],
  [62, 'привыкает к рукам'],
  [100, 'доверяет тебе'],
];

function moodFor(trust: number): string {
  for (const [threshold, label] of TRUST_MOODS) {
    if (trust < threshold) return label;
  }
  return TRUST_MOODS[TRUST_MOODS.length - 1][1];
}

function formatTime(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export class Hud {
  private readonly cb: HudCallbacks;
  private readonly boot = byId<HTMLDivElement>('boot');
  private readonly bootProgress = byId<HTMLSpanElement>('boot-progress');
  private readonly bootText = byId<HTMLDivElement>('boot-text');
  private readonly title = byId<HTMLElement>('title-screen');
  private readonly hud = byId<HTMLElement>('hud');
  private readonly btnStart = byId<HTMLButtonElement>('btn-start');
  private readonly btnVrTitle = byId<HTMLButtonElement>('btn-vr-title');
  private readonly btnVrPause = byId<HTMLButtonElement>('btn-pause-vr');
  private readonly objectiveCard = byId<HTMLDivElement>('objective-card');
  private readonly objectiveStep = byId<HTMLSpanElement>('objective-step');
  private readonly objectiveTitle = byId<HTMLDivElement>('objective-title');
  private readonly objectiveHint = byId<HTMLDivElement>('objective-hint');
  private readonly objectiveDots = byId<HTMLSpanElement>('objective-dots');
  private readonly trustCard = byId<HTMLDivElement>('trust-card');
  private readonly trustValue = byId<HTMLSpanElement>('trust-value');
  private readonly trustFill = byId<HTMLDivElement>('trust-fill');
  private readonly trustBarWrap = byId<HTMLDivElement>('trust-bar-wrap');
  private readonly trustMood = byId<HTMLSpanElement>('trust-mood');
  private readonly notesCounter = byId<HTMLSpanElement>('notes-counter');
  private readonly sleepCard = byId<HTMLDivElement>('sleep-card');
  private readonly sleepValue = byId<HTMLSpanElement>('sleep-value');
  private readonly sleepFill = byId<HTMLDivElement>('sleep-fill');
  private readonly toastStack = byId<HTMLDivElement>('toast-stack');
  private readonly promptBar = byId<HTMLDivElement>('prompt-bar');
  private readonly promptText = byId<HTMLSpanElement>('prompt-text');
  private readonly pointerRing = byId<HTMLDivElement>('pointer-ring');
  private readonly hoverLabel = byId<HTMLDivElement>('hover-label');
  private readonly noteModal = byId<HTMLDivElement>('note-modal');
  private readonly noteKicker = byId<HTMLDivElement>('note-kicker');
  private readonly noteTitle = byId<HTMLHeadingElement>('note-title');
  private readonly noteText = byId<HTMLParagraphElement>('note-text');
  private readonly helpModal = byId<HTMLDivElement>('help-modal');
  private readonly pauseMenu = byId<HTMLDivElement>('pause-menu');
  private readonly endingScreen = byId<HTMLDivElement>('ending-screen');
  private readonly endingKicker = byId<HTMLDivElement>('ending-kicker');
  private readonly endingTitle = byId<HTMLHeadingElement>('ending-title');
  private readonly endingText = byId<HTMLParagraphElement>('ending-text');
  private readonly endingTrust = byId<HTMLSpanElement>('ending-trust');
  private readonly endingNotes = byId<HTMLSpanElement>('ending-notes');
  private readonly endingTime = byId<HTMLSpanElement>('ending-time');
  private readonly soundIcon = byId<HTMLSpanElement>('sound-icon');
  private readonly qualityIcon = byId<HTMLSpanElement>('quality-icon');
  private readonly btnPauseSound = byId<HTMLButtonElement>('btn-pause-sound');
  private readonly btnPauseQuality = byId<HTMLButtonElement>('btn-pause-quality');
  private readonly btnSound = byId<HTMLButtonElement>('btn-sound');
  private readonly btnQuality = byId<HTMLButtonElement>('btn-quality');

  private readonly dotEls: HTMLSpanElement[] = [];
  private lastPrompt = '';
  private lastPromptTone = '';
  private lastTrust = -1;
  private lastTrustTone = '';
  private lastObjective = -1;
  private lastAsleep: boolean | null = null;
  private noteOpen = false;
  private helpOpen = false;
  private pauseOpen = false;
  private endingOpen = false;
  private toastTimers = new Set<number>();

  constructor(callbacks: HudCallbacks) {
    this.cb = callbacks;
    for (let i = 0; i < OBJECTIVES.length; i += 1) {
      const span = document.createElement('span');
      this.objectiveDots.appendChild(span);
      this.dotEls.push(span);
    }
    this.bind();
  }

  private bind(): void {
    this.btnStart.addEventListener('click', () => this.cb.onStart());
    this.btnVrTitle.addEventListener('click', () => this.cb.onVR());
    this.btnVrPause.addEventListener('click', () => this.cb.onVR());
    byId('btn-help-title').addEventListener('click', () => this.cb.onHelpOpen());
    byId('btn-pause-help').addEventListener('click', () => this.cb.onHelpOpen());
    byId('btn-help-close').addEventListener('click', () => this.cb.onHelpClose());
    byId('btn-menu').addEventListener('click', () => this.cb.onPause());
    byId('btn-resume').addEventListener('click', () => this.cb.onResume());
    byId('btn-clear-pose').addEventListener('click', () => this.cb.onClearPose());
    byId('btn-restart').addEventListener('click', () => this.cb.onRestart());
    byId('btn-ending-again').addEventListener('click', () => this.cb.onRestart());
    byId('btn-ending-stay').addEventListener('click', () => this.cb.onEndingStay());
    byId('btn-note-close').addEventListener('click', () => this.cb.onNoteClose());
    this.btnSound.addEventListener('click', () => this.cb.onSoundToggle());
    this.btnPauseSound.addEventListener('click', () => this.cb.onSoundToggle());
    this.btnQuality.addEventListener('click', () => this.cb.onQualityToggle());
    this.btnPauseQuality.addEventListener('click', () => this.cb.onQualityToggle());
    // Clicking the dimmed backdrop closes the note (not the ending).
    this.noteModal.addEventListener('click', (e) => {
      if (e.target === this.noteModal) this.cb.onNoteClose();
    });
    this.helpModal.addEventListener('click', (e) => {
      if (e.target === this.helpModal) this.cb.onHelpClose();
    });
  }

  setBoot(progress: number, text: string): void {
    this.bootProgress.style.width = `${Math.round(Math.max(0, Math.min(1, progress)) * 100)}%`;
    this.bootText.textContent = text;
  }

  finishBoot(): void {
    this.bootProgress.style.width = '100%';
    this.bootText.textContent = 'Готово';
    this.boot.classList.add('boot-out');
    window.setTimeout(() => this.boot.classList.add('hidden'), 600);
  }

  showTitle(canVR: boolean): void {
    this.title.classList.remove('hidden');
    this.hud.classList.add('hidden');
    this.btnVrTitle.classList.toggle('hidden', !canVR);
    this.btnVrPause.classList.toggle('hidden', !canVR);
    document.body.classList.remove('is-playing');
    document.body.classList.add('is-title');
    this.setPointerVisible(false);
  }

  enterGame(canVR: boolean): void {
    this.title.classList.add('hidden');
    this.hud.classList.remove('hidden');
    this.btnVrPause.classList.toggle('hidden', !canVR);
    document.body.classList.remove('is-title');
    document.body.classList.add('is-playing');
    this.lastPrompt = '';
    this.lastObjective = -1;
    this.lastAsleep = null;
    this.lastTrust = -1;
  }

  setVRAvailable(canVR: boolean): void {
    this.btnVrTitle.classList.toggle('hidden', !canVR);
    this.btnVrPause.classList.toggle('hidden', !canVR);
  }

  // ───────────── pause / help / note / ending ─────────────

  openPause(): void {
    this.pauseOpen = true;
    this.pauseMenu.classList.remove('hidden');
  }

  closePause(): void {
    this.pauseOpen = false;
    this.pauseMenu.classList.add('hidden');
  }

  get isPaused(): boolean {
    return this.pauseOpen;
  }

  openHelp(): void {
    this.helpOpen = true;
    this.helpModal.classList.remove('hidden');
  }

  closeHelp(): void {
    this.helpOpen = false;
    this.helpModal.classList.add('hidden');
  }

  get isHelpOpen(): boolean {
    return this.helpOpen;
  }

  openNote(note: NoteDef, index: number): void {
    this.noteOpen = true;
    this.noteKicker.textContent = `Записка ${index + 1} из ${NOTES.length} · ${note.hint}`;
    this.noteTitle.textContent = note.title.replace(/^Записка [IVX]+ · /, '');
    this.noteText.textContent = note.text;
    this.noteModal.classList.remove('hidden');
    this.setPointerVisible(false);
  }

  closeNote(): void {
    this.noteOpen = false;
    this.noteModal.classList.add('hidden');
  }

  get isNoteOpen(): boolean {
    return this.noteOpen;
  }

  showEnding(summary: EndingSummary): void {
    this.endingOpen = true;
    this.endingKicker.textContent = summary.variant === 'warm' ? 'Тёплый финал' : 'Горький финал';
    this.endingTitle.textContent = summary.variant === 'warm' ? 'Пупс уснул' : 'Он уснул, но не отпустил';
    this.endingText.textContent =
      summary.variant === 'warm'
        ? 'Ты держал его на руках, пока он не перестал бояться. Пупс тихо сопит в колыбели, и дверь подвала открывается. Наверху — свет.'
        : 'Ты уложил его в колыбель, и он закрыл глаза. Дверь открывается, но на пороге всё ещё слышится тихий плач. Попробуй ещё раз — бережнее.';
    this.endingTrust.textContent = String(summary.trust);
    this.endingNotes.textContent = `${summary.notesRead} / ${summary.notesTotal}`;
    this.endingTime.textContent = formatTime(summary.elapsedSeconds);
    this.endingScreen.classList.remove('hidden');
    this.hud.classList.add('hidden');
    document.body.classList.remove('is-playing');
    this.setPointerVisible(false);
  }

  hideEnding(): void {
    this.endingOpen = false;
    this.endingScreen.classList.add('hidden');
  }

  get isEndingOpen(): boolean {
    return this.endingOpen;
  }

  get isModalOpen(): boolean {
    return this.noteOpen || this.helpOpen || this.pauseOpen || this.endingOpen;
  }

  // ───────────── HUD updates ─────────────

  update(state: ProgressSnapshot): void {
    const objectiveChanged = state.objectiveIndex !== this.lastObjective || state.asleep !== this.lastAsleep;
    if (objectiveChanged) {
      this.lastObjective = state.objectiveIndex;
      this.lastAsleep = state.asleep;
      const def = state.objective;
      this.objectiveStep.textContent = `Цель ${def.step} · шаг ${state.objectiveIndex + 1} из ${OBJECTIVES.length}`;
      this.objectiveTitle.textContent = state.asleep ? 'Пупс уснул' : def.title;
      this.objectiveHint.textContent = state.asleep ? 'Тишина. Только музыкальная шкатулка и свет из открытой двери.' : def.hint;
    }
    for (let i = 0; i < this.dotEls.length; i += 1) {
      const id = OBJECTIVES[i].id;
      const done = state.completed.includes(id);
      this.dotEls[i].classList.toggle('done', done);
      this.dotEls[i].classList.toggle('current', !done && i === state.objectiveIndex && !state.asleep);
    }

    if (state.trust !== this.lastTrust) {
      const diff = this.lastTrust >= 0 ? state.trust - this.lastTrust : 0;
      this.lastTrust = state.trust;
      this.trustValue.textContent = String(state.trust);
      this.trustFill.style.width = `${Math.max(2, state.trust)}%`;
      this.trustBarWrap.setAttribute('aria-valuenow', String(state.trust));
      this.trustMood.textContent = moodFor(state.trust);
      const tone = state.trust >= 62 ? 'warm' : state.trust < 30 ? 'low' : 'mid';
      this.trustCard.classList.toggle('trust-warm', tone === 'warm');
      this.trustCard.classList.toggle('trust-low', tone === 'low');
      if (diff !== 0 && tone !== this.lastTrustTone) {
        // class changes are enough; bump animation below is triggered from Game events
      }
      this.lastTrustTone = tone;
    }
    this.notesCounter.textContent = `Записки: ${state.notesRead.length} / ${state.notesTotal}`;

    const showSleep = state.inCradle || state.lullabyProgress > 0.01 || state.asleep;
    this.sleepCard.classList.toggle('hidden', !showSleep);
    if (showSleep) {
      const pct = Math.round(state.lullabyProgress * 100);
      this.sleepValue.textContent = state.asleep ? '100%' : `${pct}%`;
      this.sleepFill.style.width = `${Math.max(0, pct)}%`;
    }
  }

  pulseObjective(): void {
    this.objectiveCard.classList.remove('pulse');
    // force reflow to restart the animation
    void this.objectiveCard.offsetWidth;
    this.objectiveCard.classList.add('pulse');
  }

  bumpTrust(tone: 'good' | 'bad'): void {
    this.trustCard.classList.remove('bump-good', 'bump-bad');
    void this.trustCard.offsetWidth;
    this.trustCard.classList.add(tone === 'good' ? 'bump-good' : 'bump-bad');
  }

  setPrompt(text: string, tone: 'idle' | 'active' | 'danger' = 'idle'): void {
    if (text === this.lastPrompt && tone === this.lastPromptTone) return;
    this.lastPrompt = text;
    this.lastPromptTone = tone;
    this.promptText.innerHTML = escapeHtml(text).replace(/\[([^\]]+)\]/g, '<kbd>$1</kbd>');
    this.promptBar.classList.toggle('active', tone === 'active');
    this.promptBar.classList.toggle('danger', tone === 'danger');
  }

  toast(text: string, tone: ToastTone = 'info', durationMs = 3800): void {
    while (this.toastStack.children.length >= 3) {
      this.toastStack.firstElementChild?.remove();
    }
    const el = document.createElement('div');
    el.className = `toast ${tone}`;
    el.dataset.testid = 'toast';
    el.textContent = text;
    this.toastStack.appendChild(el);
    const timer = window.setTimeout(() => {
      el.classList.add('out');
      window.setTimeout(() => el.remove(), 420);
      this.toastTimers.delete(timer);
    }, durationMs);
    this.toastTimers.add(timer);
  }

  clearToasts(): void {
    for (const timer of this.toastTimers) window.clearTimeout(timer);
    this.toastTimers.clear();
    this.toastStack.replaceChildren();
  }

  setPointerVisible(visible: boolean): void {
    this.pointerRing.classList.toggle('hidden', !visible);
    if (!visible) this.hoverLabel.classList.add('hidden');
  }

  setPointer(x: number, y: number, active: boolean, danger = false): void {
    this.pointerRing.style.transform = `translate(${x}px, ${y}px)`;
    this.pointerRing.classList.remove('hidden');
    this.pointerRing.classList.toggle('is-active', active);
    this.pointerRing.classList.toggle('is-danger', danger);
  }

  setHoverLabel(text: string | null, x = 0, y = 0): void {
    if (!text) {
      this.hoverLabel.classList.add('hidden');
      return;
    }
    this.hoverLabel.textContent = text;
    this.hoverLabel.style.transform = `translate(${x + 16}px, ${y + 16}px)`;
    this.hoverLabel.classList.remove('hidden');
  }

  setMuted(muted: boolean): void {
    this.soundIcon.textContent = muted ? '×' : '♪';
    this.btnSound.classList.toggle('is-off', muted);
    this.btnSound.setAttribute('aria-pressed', String(muted));
    this.btnSound.title = muted ? 'Включить звук (M)' : 'Выключить звук (M)';
    this.btnPauseSound.textContent = `Звук: ${muted ? 'выкл' : 'вкл'}`;
  }

  setQuality(mode: QualityMode): void {
    const label = mode === 'high' ? 'высокое' : 'низкое';
    this.qualityIcon.textContent = mode === 'high' ? 'HQ' : 'LQ';
    this.btnQuality.classList.toggle('is-off', mode === 'low');
    this.btnQuality.title = `Качество графики: ${label} (G)`;
    this.btnPauseQuality.textContent = `Графика: ${label}`;
  }

  setXRActive(active: boolean): void {
    document.body.classList.toggle('xr-active', active);
    if (active) {
      this.setPointerVisible(false);
      this.closePause();
      this.closeHelp();
    }
  }

  /** Debug helper used by tests. */
  getStateForTests(): { noteOpen: boolean; helpOpen: boolean; pauseOpen: boolean; endingOpen: boolean; prompt: string } {
    return {
      noteOpen: this.noteOpen,
      helpOpen: this.helpOpen,
      pauseOpen: this.pauseOpen,
      endingOpen: this.endingOpen,
      prompt: this.lastPrompt,
    };
  }
}
