import {
  DRAWING,
  DrawingDef,
  EndingVariant,
  NoteDef,
  NOTES,
  OBJECTIVES,
  paintChildDrawing,
  ProgressSnapshot,
  RADIO,
  resolveExitEpilogue,
} from '../game/logic';
import {
  HUSH_SECONDS,
  NIGHT_ACTION_LABELS,
  NIGHT_RECEIPT_TEXT,
  NIGHT_STAGE_TITLES,
  NightShiftSnapshot,
  NightTarget,
  PATROL_CHECK,
  PATROL_WARN,
  nightOutcomeCopy,
} from '../game/nightShift';
import {
  PeepholeAction,
  PeepholeSnapshot,
  peepholeActionLabel,
} from '../game/peephole';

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
  onHandModeToggle(): void;
  onPhotoToggle(): void;
  onDrawingClose(): void;
  onRadioStop(): void;
  onRadioTranscript(): void;
  onPhotoHandsToggle(): void;
  onPhotoSave(): void;
  onNightAction(target: NightTarget): void;
  onNightReceiptClose(): void;
  onPeepholeAction(action: PeepholeAction): void;
}

export interface EndingSummary {
  variant: EndingVariant;
  trust: number;
  notesRead: number;
  notesTotal: number;
  elapsedSeconds: number;
  radioHeard?: boolean;
  drawingCollected?: boolean;
  tucked?: boolean;
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch] ?? ch);
}

function byId<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`[Hud] missing element #${id}`);
  return el as T;
}

const TOUCH_OBJECTIVE_HINTS: Record<string, string> = {
  touch: 'Коснись Пупса пальцем и задержи его на нём; кнопка "Рука: хватать" — взять или потянуть',
  tickle: 'Води пальцем по животу или пяточкам без нажатия — он засмеётся',
  hold: 'Переключи "Рука: хватать", схвати Пупса за торс, приподними и плавно покачай; не дёргай резко',
  cradle: 'Отнеси Пупса к колыбели у дальней стены, наведи и отпусти палец',
  lullaby: 'Води пальцем по голове или животику Пупса в колыбели, пока он не уснёт. Записки, плёнка и рисунок доступны до сна',
};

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
  private readonly vrError = byId<HTMLDivElement>('vr-error');
  private vrErrorTimer = 0;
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
  private readonly trustLabel = byId<HTMLSpanElement>('trust-label');
  private readonly sleepLabel = byId<HTMLSpanElement>('sleep-label');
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
  private readonly drawingModal = byId<HTMLDivElement>('drawing-modal');
  private readonly drawingKicker = byId<HTMLDivElement>('drawing-kicker');
  private readonly drawingTitle = byId<HTMLHeadingElement>('drawing-title');
  private readonly drawingText = byId<HTMLParagraphElement>('drawing-text');
  private readonly drawingCanvas = byId<HTMLCanvasElement>('drawing-canvas');
  private readonly btnDrawingClose = byId<HTMLButtonElement>('btn-drawing-close');
  private readonly radioPanel = byId<HTMLDivElement>('radio-panel');
  private readonly radioKicker = byId<HTMLSpanElement>('radio-kicker');
  private readonly radioTranscript = byId<HTMLParagraphElement>('radio-transcript');
  private readonly radioProgress = byId<HTMLDivElement>('radio-progress');
  private readonly radioProgressFill = byId<HTMLSpanElement>('radio-progress-fill');
  private readonly btnRadioStop = byId<HTMLButtonElement>('btn-radio-stop');
  private readonly radioStopLabel = byId<HTMLSpanElement>('radio-stop-label');
  private readonly radioStopKbd = byId<HTMLElement>('radio-stop-kbd');
  private readonly epilogueHint = byId<HTMLDivElement>('epilogue-hint');
  private readonly helpModal = byId<HTMLDivElement>('help-modal');
  private readonly pauseMenu = byId<HTMLDivElement>('pause-menu');
  private readonly endingScreen = byId<HTMLDivElement>('ending-screen');
  private readonly endingKicker = byId<HTMLDivElement>('ending-kicker');
  private readonly endingTitle = byId<HTMLHeadingElement>('ending-title');
  private readonly endingText = byId<HTMLParagraphElement>('ending-text');
  private readonly endingTrust = byId<HTMLSpanElement>('ending-trust');
  private readonly endingNotes = byId<HTMLSpanElement>('ending-notes');
  private readonly endingTime = byId<HTMLSpanElement>('ending-time');
  private readonly exitScreen = byId<HTMLDivElement>('exit-screen');
  private readonly exitKicker = byId<HTMLDivElement>('exit-kicker');
  private readonly exitTitle = byId<HTMLHeadingElement>('exit-title');
  private readonly exitText = byId<HTMLParagraphElement>('exit-text');
  private readonly exitAfterword = byId<HTMLParagraphElement>('exit-afterword');
  private readonly exitTrust = byId<HTMLSpanElement>('exit-trust');
  private readonly exitNotes = byId<HTMLSpanElement>('exit-notes');
  private readonly exitTime = byId<HTMLSpanElement>('exit-time');
  private readonly qualityIcon = byId<HTMLSpanElement>('quality-icon');
  private readonly btnPauseSound = byId<HTMLButtonElement>('btn-pause-sound');
  private readonly btnPauseQuality = byId<HTMLButtonElement>('btn-pause-quality');
  private readonly btnHandMode = byId<HTMLButtonElement>('btn-hand-mode');
  private readonly btnPhoto = byId<HTMLButtonElement>('btn-photo');
  private readonly btnRadioText = byId<HTMLButtonElement>('btn-radio-text');
  private readonly btnPhotoHands = byId<HTMLButtonElement>('btn-photo-hands');
  private readonly btnPhotoSave = byId<HTMLButtonElement>('btn-photo-save');
  private readonly photoUi = byId<HTMLDivElement>('photo-ui');
  private readonly btnSound = byId<HTMLButtonElement>('btn-sound');
  private readonly btnQuality = byId<HTMLButtonElement>('btn-quality');
  private readonly btnMenu = byId<HTMLButtonElement>('btn-menu');
  private readonly btnHelpTitle = byId<HTMLButtonElement>('btn-help-title');
  private readonly btnHelpClose = byId<HTMLButtonElement>('btn-help-close');
  private readonly btnNoteClose = byId<HTMLButtonElement>('btn-note-close');
  private readonly btnResume = byId<HTMLButtonElement>('btn-resume');
  private readonly btnEndingAgain = byId<HTMLButtonElement>('btn-ending-again');
  private readonly onboardingHint = byId<HTMLElement>('onboarding-hint');
  private readonly btnOnboardingDismiss = byId<HTMLButtonElement>('btn-onboarding-dismiss');
  private readonly sleepBarWrap = byId<HTMLDivElement>('sleep-bar-wrap');
  private readonly nightFalse = byId<HTMLDivElement>('night-false');
  private readonly nightFalseLine = byId<HTMLDivElement>('night-false-line');
  private readonly nightAlert = byId<HTMLDivElement>('night-alert');
  private readonly nightAlertText = byId<HTMLDivElement>('night-alert-text');
  private readonly nightAlertFill = byId<HTMLSpanElement>('night-alert-fill');
  private readonly nightSubtitle = byId<HTMLDivElement>('night-subtitle');
  private readonly nightInventory = byId<HTMLDivElement>('night-inventory');
  private readonly nightActions = byId<HTMLDivElement>('night-actions');
  private readonly nightReceiptModal = byId<HTMLDivElement>('night-receipt-modal');
  private readonly nightReceiptText = byId<HTMLPreElement>('night-receipt-text');
  private readonly btnNightReceiptClose = byId<HTMLButtonElement>('btn-night-receipt-close');
  private readonly exitNightSummary = byId<HTMLParagraphElement>('exit-night-summary');
  private readonly peepholeView = byId<HTMLDivElement>('peephole-view');
  private readonly peepholeMirror = byId<HTMLDivElement>('peephole-mirror');
  private readonly peepholeGrab = byId<HTMLDivElement>('peephole-grab');
  private readonly peepholePhoto = byId<HTMLDivElement>('peephole-photo');
  private readonly peepholeReverse = byId<HTMLDivElement>('peephole-reverse');
  private readonly peepholeExitCheck = byId<HTMLDivElement>('peephole-exit-check');
  private nightMode = false;
  private nightReceiptOpen = false;
  private nightActionsKey = '';
  private peepholeMode = false;

  private readonly dotEls: HTMLSpanElement[] = [];
  private lastPrompt = '';
  private lastPromptTone = '';
  private lastTrust = -1;
  private lastTrustTone = '';
  private lastObjective = -1;
  private lastAsleep: boolean | null = null;
  private lastNotesCount = -1;
  private lastSleepPct = -1;
  private lastSleepShown = false;
  private lastDotsKey = '';
  private noteOpen = false;
  private drawingOpen = false;
  private radioOpen = false;
  private helpOpen = false;
  private pauseOpen = false;
  private endingOpen = false;
  private exitOpen = false;
  private photoOpen = false;
  private photoHandsVisible = false;
  private photoSaveTimer = 0;
  private photoFocusReturn: HTMLElement | null = null;
  private lastRadioHeard: boolean | null = null;
  private toastTimers = new Set<number>();
  private onboardingVisible = false;
  private onboardingTimer = 0;
  private readonly focusReturn = new Map<HTMLElement, HTMLElement | null>();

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
    this.btnHelpTitle.addEventListener('click', () => this.cb.onHelpOpen());
    byId('btn-pause-help').addEventListener('click', () => this.cb.onHelpOpen());
    this.btnHelpClose.addEventListener('click', () => this.cb.onHelpClose());
    this.btnMenu.addEventListener('click', () => this.cb.onPause());
    this.btnResume.addEventListener('click', () => this.cb.onResume());
    byId('btn-clear-pose').addEventListener('click', () => this.cb.onClearPose());
    byId('btn-restart').addEventListener('click', () => this.cb.onRestart());
    this.btnEndingAgain.addEventListener('click', () => this.cb.onRestart());
    byId('btn-ending-stay').addEventListener('click', () => this.cb.onEndingStay());
    byId('btn-exit-again').addEventListener('click', () => this.cb.onRestart());
    this.btnNightReceiptClose.addEventListener('click', () => this.cb.onNightReceiptClose());
    this.btnNoteClose.addEventListener('click', () => this.cb.onNoteClose());
    this.btnDrawingClose.addEventListener('click', () => this.cb.onDrawingClose());
    this.btnRadioStop.addEventListener('click', () => this.cb.onRadioStop());
    this.btnRadioText.addEventListener('click', () => this.cb.onRadioTranscript());
    this.btnOnboardingDismiss.addEventListener('click', () => this.dismissOnboarding());
    document.addEventListener('keydown', (e) => this.onFocusTrapKeydown(e));
    this.btnSound.addEventListener('click', () => this.cb.onSoundToggle());
    this.btnPauseSound.addEventListener('click', () => this.cb.onSoundToggle());
    this.btnQuality.addEventListener('click', () => this.cb.onQualityToggle());
    this.btnPauseQuality.addEventListener('click', () => this.cb.onQualityToggle());
    this.btnHandMode.addEventListener('click', () => this.cb.onHandModeToggle());
    this.btnPhoto.addEventListener('click', () => this.cb.onPhotoToggle());
    this.btnPhotoHands.addEventListener('click', () => this.cb.onPhotoHandsToggle());
    this.btnPhotoSave.addEventListener('click', () => this.cb.onPhotoSave());
    // Clicking the dimmed backdrop closes the note (not the ending).
    this.noteModal.addEventListener('click', (e) => {
      if (e.target === this.noteModal) this.cb.onNoteClose();
    });
    this.drawingModal.addEventListener('click', (e) => {
      if (e.target === this.drawingModal) this.cb.onDrawingClose();
    });
    this.helpModal.addEventListener('click', (e) => {
      if (e.target === this.helpModal) this.cb.onHelpClose();
    });
  }

  private topModal(): HTMLElement | null {
    if (!this.exitScreen.classList.contains('hidden')) return this.exitScreen;
    if (!this.endingScreen.classList.contains('hidden')) return this.endingScreen;
    if (!this.helpModal.classList.contains('hidden')) return this.helpModal;
    if (!this.drawingModal.classList.contains('hidden')) return this.drawingModal;
    if (!this.noteModal.classList.contains('hidden')) return this.noteModal;
    if (!this.pauseMenu.classList.contains('hidden')) return this.pauseMenu;
    return null;
  }

  private focusableIn(root: HTMLElement): HTMLElement[] {
    const selector =
      'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
    return Array.from(root.querySelectorAll<HTMLElement>(selector)).filter(
      (el) => !el.closest('.hidden') && el.getClientRects().length > 0,
    );
  }

  private onFocusTrapKeydown(e: KeyboardEvent): void {
    if (e.key !== 'Tab') return;
    const modal = this.topModal();
    if (!modal) return;
    const items = this.focusableIn(modal);
    if (items.length === 0) {
      e.preventDefault();
      modal.focus({ preventScroll: true });
      return;
    }
    const first = items[0];
    const last = items[items.length - 1];
    const active = document.activeElement;
    if (!(active instanceof HTMLElement) || !modal.contains(active)) {
      e.preventDefault();
      (e.shiftKey ? last : first).focus({ preventScroll: true });
      return;
    }
    if (e.shiftKey && active === first) {
      e.preventDefault();
      last.focus({ preventScroll: true });
    } else if (!e.shiftKey && active === last) {
      e.preventDefault();
      first.focus({ preventScroll: true });
    }
  }

  private get touchMode(): boolean {
    return document.body.classList.contains('touch-mode');
  }

  private syncBackgroundAria(): void {
    const modalOpen = this.isModalOpen;
    for (const el of [this.title, this.hud]) {
      if (modalOpen || el.classList.contains('hidden')) el.setAttribute('aria-hidden', 'true');
      else el.removeAttribute('aria-hidden');
    }
    // Stacked dialogs (e.g. help opened over pause): only the topmost stays
    // exposed to assistive tech; dialogs underneath become inert.
    const top = this.topModal();
    const dialogs: Array<[HTMLElement, boolean]> = [
      [this.noteModal, this.noteOpen],
      [this.drawingModal, this.drawingOpen],
      [this.helpModal, this.helpOpen],
      [this.pauseMenu, this.pauseOpen],
      [this.endingScreen, this.endingOpen],
      [this.exitScreen, this.exitOpen],
    ];
    for (const [el, open] of dialogs) {
      if (open && el === top) {
        el.removeAttribute('aria-hidden');
        el.removeAttribute('inert');
      } else {
        el.setAttribute('aria-hidden', 'true');
        el.toggleAttribute('inert', open || !el.classList.contains('hidden'));
      }
    }
  }

  private openDialog(modal: HTMLElement, initialFocus: HTMLElement | null, fallback: HTMLElement | null = null): void {
    const active = document.activeElement;
    const prev =
      active instanceof HTMLElement && active !== document.body && active !== document.documentElement
        ? active
        : fallback;
    this.focusReturn.set(modal, prev);
    modal.classList.remove('hidden');
    modal.removeAttribute('aria-hidden');
    this.syncBackgroundAria();
    const target = initialFocus ?? this.focusableIn(modal)[0] ?? null;
    target?.focus({ preventScroll: true });
  }

  private closeDialog(modal: HTMLElement): void {
    const wasOpen = !modal.classList.contains('hidden');
    modal.classList.add('hidden');
    modal.setAttribute('aria-hidden', 'true');
    this.syncBackgroundAria();
    if (!wasOpen) return;
    const prev = this.focusReturn.get(modal) ?? null;
    this.focusReturn.delete(modal);
    if (prev && prev.isConnected && !prev.closest('.hidden') && prev.getClientRects().length > 0) {
      prev.focus({ preventScroll: true });
    }
  }

  private showOnboarding(): void {
    window.clearTimeout(this.onboardingTimer);
    this.onboardingHint.classList.remove('hidden', 'is-leaving');
    this.onboardingVisible = true;
  }

  private dismissOnboarding(): void {
    if (!this.onboardingVisible) return;
    this.onboardingVisible = false;
    window.clearTimeout(this.onboardingTimer);
    this.onboardingHint.classList.add('is-leaving');
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    this.onboardingTimer = window.setTimeout(() => {
      this.onboardingHint.classList.add('hidden');
      this.onboardingHint.classList.remove('is-leaving');
    }, reduced ? 0 : 280);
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
    this.syncBackgroundAria();
  }

  enterGame(canVR: boolean, showOnboarding = true): void {
    this.title.classList.add('hidden');
    this.hud.classList.remove('hidden');
    this.btnVrPause.classList.toggle('hidden', !canVR);
    document.body.classList.remove('is-title');
    document.body.classList.add('is-playing');
    this.lastPrompt = '';
    this.lastObjective = -1;
    this.lastAsleep = null;
    this.lastTrust = -1;
    this.lastNotesCount = -1;
    this.lastSleepPct = -1;
    this.lastSleepShown = false;
    this.lastDotsKey = '';
    if (showOnboarding) {
      this.showOnboarding();
    } else {
      // Returning to an already-finished story ("Осмотреться", XR exit): never flash the intro card.
      window.clearTimeout(this.onboardingTimer);
      this.onboardingVisible = false;
      this.onboardingHint.classList.add('hidden');
      this.onboardingHint.classList.remove('is-leaving');
    }
    this.syncBackgroundAria();
  }

  setVRError(message = ''): void {
    window.clearTimeout(this.vrErrorTimer);
    this.vrError.textContent = message;
    if (message) this.vrErrorTimer = window.setTimeout(() => this.setVRError(), 6000);
  }

  setVRAvailable(canVR: boolean): void {
    this.btnVrTitle.classList.toggle('hidden', !canVR);
    this.btnVrPause.classList.toggle('hidden', !canVR);
  }

  // ───────────── pause / help / note / ending ─────────────

  openPause(): void {
    this.pauseOpen = true;
    this.openDialog(this.pauseMenu, this.btnResume, this.btnMenu);
  }

  closePause(): void {
    this.pauseOpen = false;
    this.closeDialog(this.pauseMenu);
  }

  get isPaused(): boolean {
    return this.pauseOpen;
  }

  get isNightMode(): boolean {
    return this.nightMode;
  }

  get isNightReceiptOpen(): boolean {
    return this.nightReceiptOpen;
  }

  openNightReceipt(): void {
    if (this.nightReceiptOpen) return;
    this.nightReceiptOpen = true;
    this.nightReceiptText.textContent = NIGHT_RECEIPT_TEXT;
    this.openDialog(this.nightReceiptModal, this.btnNightReceiptClose, this.btnMenu);
    this.setPointerVisible(false);
  }

  closeNightReceipt(): void {
    if (!this.nightReceiptOpen) return;
    this.nightReceiptOpen = false;
    this.closeDialog(this.nightReceiptModal);
  }

  enterNightShift(): void {
    this.nightMode = true;
    this.peepholeMode = false;
    this.hidePeepholeOverlays();
    document.body.classList.add('night-mode');
    this.title.classList.add('hidden');
    this.hud.classList.remove('hidden');
    document.body.classList.remove('is-title');
    document.body.classList.add('is-playing');
    this.hideEnding();
    this.hideExit();
    this.hideDrawing();
    this.hideRadioTranscript();
    this.closeNote();
    this.closePause();
    this.closeHelp();
    this.closeNightReceipt();
    this.clearToasts();
    this.setEpilogueHint(false);
    this.onboardingHint.classList.add('hidden');
    this.onboardingVisible = false;
    this.trustLabel.textContent = 'Тебя гладят';
    this.sleepLabel.textContent = 'Проверка';
    this.nightActionsKey = '';
    this.nightActions.innerHTML = '';
    this.lastObjective = -1;
    this.lastTrust = -1;
    this.lastTrustTone = '';
    this.lastSleepShown = false;
    this.trustCard.classList.remove('trust-low', 'trust-warm');
    this.syncBackgroundAria();
  }

  leaveNightShift(): void {
    this.nightMode = false;
    this.peepholeMode = false;
    this.hidePeepholeOverlays();
    document.body.classList.remove('night-mode');
    this.closeNightReceipt();
    this.nightFalse.classList.add('hidden');
    this.nightAlert.classList.add('hidden');
    this.nightSubtitle.classList.add('hidden');
    this.nightInventory.classList.add('hidden');
    this.nightActions.innerHTML = '';
    this.nightActionsKey = '';
    this.trustLabel.textContent = 'Доверие Пупса';
    this.sleepLabel.textContent = 'Засыпает';
    this.exitNightSummary.classList.add('hidden');
  }

  private rebuildNightActions(targets: NightTarget[]): void {
    const key = targets.join('|');
    if (key === this.nightActionsKey) return;
    this.nightActionsKey = key;
    this.nightActions.innerHTML = '';
    for (const target of targets) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'night-action-btn';
      button.id = `night-action-${target}`;
      button.dataset.target = target;
      button.textContent = NIGHT_ACTION_LABELS[target];
      button.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        this.cb.onNightAction(target);
      });
      this.nightActions.appendChild(button);
    }
  }

  /** Chapter II HUD state: objective, subtitle, check bar, inventory and contextual actions. */
  updateNightShift(snapshot: NightShiftSnapshot): void {
    if (!this.nightMode) return;
    const stage = snapshot.stage;
    this.objectiveStep.textContent = 'Ночная смена';
    this.objectiveTitle.textContent = NIGHT_STAGE_TITLES[stage];
    this.objectiveHint.textContent = snapshot.hint;
    const hands = (snapshot.leftOnBed ? 1 : 0) + (snapshot.rightOnBed ? 1 : 0);
    const trustText = snapshot.covered ? 'под ковром' : snapshot.patrolPhase === 'check' ? 'проверка' : 'спит';
    this.trustValue.textContent = `${hands}/2`;
    this.trustFill.style.width = `${Math.max(8, hands * 50)}%`;
    this.trustBarWrap.setAttribute('aria-valuenow', String(hands * 50));
    this.trustBarWrap.setAttribute('aria-valuetext', `Рук на постели: ${hands} из 2`);
    this.trustMood.textContent = trustText;
    this.notesCounter.textContent = snapshot.knocks > 0 ? `Стуков: ${snapshot.knocks} / 3` : 'Ночная смена';
    this.sleepCard.classList.add('hidden');

    const falseOn = stage === 'intro' && snapshot.stageTime < 3.1;
    this.nightFalse.classList.toggle('hidden', !falseOn);
    if (falseOn) {
      const t = snapshot.stageTime;
      const line = 'Почему тогда ты всё ещё здесь';
      const typed = Math.max(0, Math.min(line.length, Math.ceil(((t - 1) / 1.4) * line.length)));
      this.nightFalseLine.textContent = t >= 1 ? line.slice(0, typed) : '';
      const fade = 1 - Math.max(0, Math.min(1, (t - 2.35) / 0.75));
      this.nightFalse.style.opacity = String(fade);
      this.nightFalse.setAttribute('aria-hidden', fade < 0.05 ? 'true' : 'false');
    } else {
      this.nightFalse.style.opacity = '';
    }

    // The false-victory card already carries the opening lines; avoid doubling them at the bottom.
    const subtitle = falseOn ? '' : snapshot.subtitle;
    this.nightSubtitle.classList.toggle('hidden', !subtitle);
    if (subtitle) this.nightSubtitle.textContent = subtitle;

    let alertText = '';
    let alertRatio = 0;
    if (snapshot.patrolPhase === 'warn' && stage !== 'audit') {
      alertText = 'Приготовься. Сейчас проверка';
      alertRatio = Math.max(0, 1 - snapshot.patrolTime / PATROL_WARN);
    } else if (snapshot.patrolPhase === 'check' && stage !== 'audit') {
      alertText = snapshot.autoBrake ? 'Проверка. Няня придерживает тебя' : 'Проверка. Замри';
      alertRatio = Math.max(0, 1 - snapshot.patrolTime / PATROL_CHECK);
    } else if (stage === 'hush' && snapshot.hushWarning) {
      alertText = 'Перчатка шевелится. Не двигайся';
      alertRatio = Math.max(0, 1 - snapshot.hushTime / HUSH_SECONDS);
    }
    this.nightAlert.classList.toggle('hidden', !alertText);
    if (alertText) {
      this.nightAlertText.textContent = alertText;
      this.nightAlertFill.style.width = `${Math.round(Math.max(0, Math.min(1, alertRatio)) * 100)}%`;
    }

    let inventory = '';
    if (snapshot.pegTaken && !snapshot.clipApplied) inventory = 'В руке: бельевая прищепка';
    else if (snapshot.clipApplied) inventory = 'Прищепка на левом манжете';
    if (snapshot.covered) inventory = 'Вам удобно. Действие — сбросить ковёр';
    this.nightInventory.classList.toggle('hidden', !inventory);
    if (inventory) this.nightInventory.textContent = inventory;

    const targets = snapshot.outcome ? [] : snapshot.availableTargets;
    this.rebuildNightActions(targets);
    this.nightActions.classList.toggle('hidden', targets.length === 0);
  }

  private hidePeepholeOverlays(): void {
    for (const el of [this.peepholeView, this.peepholeMirror, this.peepholeGrab, this.peepholePhoto, this.peepholeReverse, this.peepholeExitCheck]) {
      el.classList.add('hidden');
      el.setAttribute('aria-hidden', 'true');
    }
  }

  get isPeepholeMode(): boolean {
    return this.peepholeMode;
  }

  enterPeephole(): void {
    this.nightMode = true;
    this.peepholeMode = true;
    document.body.classList.add('night-mode');
    this.title.classList.add('hidden');
    this.hud.classList.remove('hidden');
    document.body.classList.remove('is-title');
    document.body.classList.add('is-playing');
    this.hideEnding();
    this.hideExit();
    this.hideDrawing();
    this.hideRadioTranscript();
    this.closeNote();
    this.closePause();
    this.closeHelp();
    this.closeNightReceipt();
    this.clearToasts();
    this.setEpilogueHint(false);
    this.onboardingHint.classList.add('hidden');
    this.onboardingVisible = false;
    this.nightFalse.classList.add('hidden');
    this.sleepCard.classList.add('hidden');
    this.nightActionsKey = '';
    this.nightActions.innerHTML = '';
    this.setPrompt('');
    this.hidePeepholeOverlays();
    this.trustLabel.textContent = 'Глава III';
    this.sleepLabel.textContent = 'Наблюдение';
    this.trustCard.classList.remove('trust-low', 'trust-warm');
    this.syncBackgroundAria();
  }

  leavePeephole(): void {
    this.peepholeMode = false;
    this.hidePeepholeOverlays();
    this.nightActionsKey = '';
    this.nightActions.innerHTML = '';
    this.trustLabel.textContent = 'Тебя гладят';
    this.sleepLabel.textContent = 'Проверка';
  }

  private rebuildPeepholeActions(actions: PeepholeAction[], snapshot: PeepholeSnapshot): void {
    const labels = actions.map((a) => `${a}:${peepholeActionLabel(a, snapshot)}`);
    const key = `peephole|${labels.join('|')}`;
    if (key === this.nightActionsKey) return;
    this.nightActionsKey = key;
    this.nightActions.innerHTML = '';
    for (const action of actions) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'night-action-btn';
      button.id = `peephole-action-${action}`;
      button.dataset.action = action;
      button.textContent = peepholeActionLabel(action, snapshot);
      button.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        this.cb.onPeepholeAction(action);
      });
      this.nightActions.appendChild(button);
    }
  }

  /** Chapter III HUD: objective, mirror/rhythm inventory, danger margin, actions and overlays. */
  updatePeephole(snapshot: PeepholeSnapshot): void {
    if (!this.peepholeMode) return;
    this.objectiveStep.textContent = 'Глава III';
    this.objectiveTitle.textContent = snapshot.title;
    this.objectiveHint.textContent = snapshot.hint;
    this.trustValue.textContent = snapshot.observed ? 'видишь' : '—';
    this.trustFill.style.width = snapshot.observed ? '100%' : snapshot.infiltrateStage >= 3 ? '30%' : '55%';
    this.trustBarWrap.setAttribute('aria-valuenow', snapshot.observed ? '100' : '45');
    this.trustBarWrap.setAttribute('aria-valuetext', snapshot.observed ? 'Двойник под наблюдением' : 'Двойник не под наблюдением');
    this.trustLabel.textContent = 'Наблюдение';
    this.trustMood.textContent = snapshot.mirrorHeld ? 'зеркальце' : snapshot.viewOpen ? 'глазок' : snapshot.observed ? 'наблюдаешь' : 'не видишь';
    this.notesCounter.textContent = snapshot.failures > 0 ? `Провалов: ${snapshot.failures} / 2` : 'Ритм: 3 стука';
    this.sleepCard.classList.add('hidden');
    this.trustCard.classList.remove('trust-low', 'trust-warm');
    this.nightFalse.classList.add('hidden');

    this.nightSubtitle.classList.toggle('hidden', !snapshot.subtitle);
    if (snapshot.subtitle) this.nightSubtitle.textContent = snapshot.subtitle;

    this.nightAlert.classList.toggle('hidden', !snapshot.alertText);
    if (snapshot.alertText) {
      this.nightAlertText.textContent = snapshot.alertText;
      this.nightAlertFill.style.width = `${Math.round(Math.max(0, Math.min(1, snapshot.alertRatio)) * 100)}%`;
    }

    this.nightInventory.classList.toggle('hidden', !snapshot.inventory);
    if (snapshot.inventory) this.nightInventory.textContent = snapshot.inventory;

    this.rebuildPeepholeActions(snapshot.actions, snapshot);
    this.nightActions.classList.toggle('hidden', snapshot.actions.length === 0);

    const viewVisible =
      snapshot.active &&
      snapshot.viewOpen &&
      snapshot.viewMode !== 'closed' &&
      snapshot.viewMode !== 'reverse' &&
      snapshot.stage !== 'caught' &&
      snapshot.stage !== 'done';
    this.peepholeView.classList.toggle('hidden', !viewVisible);
    this.peepholeView.setAttribute('aria-hidden', viewVisible ? 'false' : 'true');
    const mirrorVisible =
      snapshot.active &&
      snapshot.mirrorHeld &&
      !snapshot.viewOpen &&
      snapshot.stage === 'task' &&
      !snapshot.photoVisible;
    this.peepholeMirror.classList.toggle('hidden', !mirrorVisible);
    this.peepholeMirror.setAttribute('aria-hidden', mirrorVisible ? 'false' : 'true');
    const grabVisible = snapshot.active && snapshot.stage === 'caught' && snapshot.caughtPhase === 'sleeve';
    this.peepholeGrab.classList.toggle('hidden', !grabVisible);
    this.peepholeGrab.setAttribute('aria-hidden', grabVisible ? 'false' : 'true');
    this.peepholePhoto.classList.toggle('hidden', !snapshot.photoVisible);
    this.peepholePhoto.setAttribute('aria-hidden', snapshot.photoVisible ? 'false' : 'true');
    const reverseVisible = snapshot.active && snapshot.reverseVisible && snapshot.stage === 'resolution';
    this.peepholeReverse.classList.toggle('hidden', !reverseVisible);
    this.peepholeReverse.setAttribute('aria-hidden', reverseVisible ? 'false' : 'true');
    this.peepholeExitCheck.classList.toggle('hidden', !snapshot.checkVisible);
  }

  openHelp(): void {
    this.helpOpen = true;
    const fallback = !this.title.classList.contains('hidden') ? this.btnHelpTitle : this.btnMenu;
    this.openDialog(this.helpModal, this.btnHelpClose, fallback);
  }

  closeHelp(): void {
    this.helpOpen = false;
    this.closeDialog(this.helpModal);
  }

  get isHelpOpen(): boolean {
    return this.helpOpen;
  }

  openNote(note: NoteDef, index: number): void {
    this.noteOpen = true;
    this.noteKicker.textContent = `Записка ${index + 1} из ${NOTES.length} · ${note.hint}`;
    this.noteTitle.textContent = note.title.replace(/^Записка [IVX]+ · /, '');
    this.noteText.textContent = note.text;
    this.openDialog(this.noteModal, this.btnNoteClose, this.btnMenu);
    this.setPointerVisible(false);
  }

  closeNote(): void {
    this.noteOpen = false;
    this.closeDialog(this.noteModal);
  }

  get isNoteOpen(): boolean {
    return this.noteOpen;
  }

  openDrawing(drawing: DrawingDef = DRAWING): void {
    this.drawingOpen = true;
    this.drawingKicker.textContent = `${drawing.kicker} · ${drawing.hint}`;
    this.drawingTitle.textContent = drawing.title;
    this.drawingText.textContent = drawing.text;
    const ctx = this.drawingCanvas.getContext('2d');
    if (ctx) paintChildDrawing(ctx, this.drawingCanvas.width, this.drawingCanvas.height);
    this.openDialog(this.drawingModal, this.btnDrawingClose, this.btnMenu);
    this.setPointerVisible(false);
  }

  closeDrawing(): void {
    this.drawingOpen = false;
    this.closeDialog(this.drawingModal);
  }

  hideDrawing(): void {
    this.drawingOpen = false;
    this.drawingModal.classList.add('hidden');
    this.drawingModal.setAttribute('aria-hidden', 'true');
    this.syncBackgroundAria();
  }

  get isDrawingOpen(): boolean {
    return this.drawingOpen;
  }

  showRadioTranscript(playing = true): void {
    this.radioOpen = true;
    this.radioKicker.textContent = playing ? RADIO.title : 'Плёнка №1 · расшифровка';
    this.radioStopLabel.textContent = playing ? 'Стоп' : 'Закрыть';
    this.radioStopKbd.toggleAttribute('hidden', !playing);
    this.radioTranscript.textContent = RADIO.transcript;
    this.radioPanel.classList.remove('hidden');
    document.body.classList.add('radio-open');
    this.updateRadioProgress(playing ? 0 : 1);
  }

  updateRadioProgress(ratio: number): void {
    const pct = Math.round(Math.max(0, Math.min(1, ratio)) * 100);
    this.radioProgressFill.style.width = `${pct}%`;
    this.radioProgress.setAttribute('aria-valuenow', String(pct));
    this.radioProgress.setAttribute('aria-valuetext', `${pct}%`);
  }

  hideRadioTranscript(): void {
    this.radioOpen = false;
    this.radioPanel.classList.add('hidden');
    document.body.classList.remove('radio-open');
  }

  get isRadioOpen(): boolean {
    return this.radioOpen;
  }

  setEpilogueHint(visible: boolean): void {
    this.epilogueHint.classList.toggle('hidden', !visible);
    if (!visible) return;
    this.epilogueHint.innerHTML = this.touchMode
      ? 'Дверь открыта: подойди к двери и коснись её, чтобы выйти.'
      : 'Дверь открыта: подойди к двери и нажми <kbd>E</kbd> или кликни по ней, чтобы выйти.';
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
    this.hud.classList.add('hidden');
    this.openDialog(this.endingScreen, this.btnEndingAgain, null);
    document.body.classList.remove('is-playing');
    this.setPointerVisible(false);
  }

  hideEnding(): void {
    this.endingOpen = false;
    this.closeDialog(this.endingScreen);
  }

  get isEndingOpen(): boolean {
    return this.endingOpen;
  }

  /** Final screen after the player walks out through the open door in the epilogue. */
  showExit(summary: EndingSummary): void {
    this.exitOpen = true;
    this.exitNightSummary.classList.add('hidden');
    const epilogue = resolveExitEpilogue({
      endingVariant: summary.variant,
      trust: summary.trust,
      notesRead: summary.notesRead,
      notesTotal: summary.notesTotal,
      radioHeard: Boolean(summary.radioHeard),
      drawingCollected: Boolean(summary.drawingCollected),
      tucked: Boolean(summary.tucked),
    });
    this.exitKicker.textContent = epilogue.kicker;
    this.exitTitle.textContent = 'Ты вышел из подвала';
    this.exitText.textContent = epilogue.text;
    this.exitAfterword.textContent = epilogue.afterword;
    this.exitTrust.textContent = String(summary.trust);
    this.exitNotes.textContent = `${summary.notesRead} / ${summary.notesTotal}`;
    this.exitTime.textContent = formatTime(summary.elapsedSeconds);
    this.hud.classList.add('hidden');
    this.openDialog(this.exitScreen, byId<HTMLButtonElement>('btn-exit-again'), null);
    document.body.classList.remove('is-playing');
    this.setPointerVisible(false);
  }

  hideExit(): void {
    this.exitOpen = false;
    this.exitNightSummary.classList.add('hidden');
    this.closeDialog(this.exitScreen);
  }

  get isExitOpen(): boolean {
    return this.exitOpen;
  }

  get isModalOpen(): boolean {
    return this.noteOpen || this.drawingOpen || this.helpOpen || this.pauseOpen || this.endingOpen || this.exitOpen || this.nightReceiptOpen;
  }

  /** Final screen after one of the three chapter II outcomes. */
  showNightOutcome(snapshot: NightShiftSnapshot): void {
    const outcome = snapshot.outcome ?? 'warm';
    const copy = nightOutcomeCopy(outcome);
    const ch = snapshot.chapter1;
    const old = resolveExitEpilogue({
      endingVariant: ch?.variant ?? snapshot.variant ?? 'bitter',
      trust: ch?.trust ?? 0,
      notesRead: ch?.notesRead ?? 0,
      notesTotal: ch?.notesTotal ?? 3,
      radioHeard: Boolean(ch?.radioHeard),
      drawingCollected: Boolean(ch?.drawingCollected),
      tucked: snapshot.tuckedCount > 0,
    });
    this.exitOpen = true;
    this.exitKicker.textContent = copy.kicker;
    this.exitTitle.textContent = copy.title;
    this.exitText.textContent = copy.text;
    this.exitAfterword.textContent =
      outcome === 'secret' ? copy.afterword : `${copy.afterword} ${old.text} ${old.afterword}`;
    this.exitTrust.textContent = String(ch?.trust ?? 0);
    this.exitNotes.textContent = `${ch?.notesRead ?? 0} / ${ch?.notesTotal ?? 3}`;
    this.exitTime.textContent = formatTime(snapshot.totalTime);
    this.exitNightSummary.textContent = `Глава II: ${formatTime(snapshot.totalTime)} · укрытий: ${snapshot.tuckedCount} · ${outcome === 'secret' ? 'достижение «Уложил разработчика»' : old.kicker}`;
    this.exitNightSummary.classList.remove('hidden');
    this.hud.classList.add('hidden');
    this.closeNightReceipt();
    this.openDialog(this.exitScreen, byId<HTMLButtonElement>('btn-exit-again'), null);
    document.body.classList.remove('is-playing');
    this.setPointerVisible(false);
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
      const hint = this.touchMode ? (TOUCH_OBJECTIVE_HINTS[def.id] ?? def.hint) : def.hint;
      this.objectiveHint.textContent = state.asleep
        ? 'Тишина. Только музыкальная шкатулка и свет из открытой двери.'
        : hint;
    }
    const dotsKey = `${state.objectiveIndex}:${state.asleep ? 1 : 0}:${state.completed.join(',')}`;
    if (dotsKey !== this.lastDotsKey) {
      this.lastDotsKey = dotsKey;
      for (let i = 0; i < this.dotEls.length; i += 1) {
        const id = OBJECTIVES[i].id;
        const done = state.completed.includes(id);
        this.dotEls[i].classList.toggle('done', done);
        this.dotEls[i].classList.toggle('current', !done && i === state.objectiveIndex && !state.asleep);
      }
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
    if (state.notesRead.length !== this.lastNotesCount) {
      this.lastNotesCount = state.notesRead.length;
      this.notesCounter.textContent = `Записки: ${state.notesRead.length} / ${state.notesTotal}`;
      this.notesCounter.setAttribute('aria-label', `Прочитано записок: ${state.notesRead.length} из ${state.notesTotal}`);
      this.notesCounter.classList.toggle(
        'notes-complete',
        state.notesTotal > 0 && state.notesRead.length >= state.notesTotal,
      );
    }

    const showSleep = state.inCradle || state.lullabyProgress > 0.01 || state.asleep;
    if (showSleep !== this.lastSleepShown) {
      this.lastSleepShown = showSleep;
      this.sleepCard.classList.toggle('hidden', !showSleep);
    }
    if (showSleep) {
      const pct = state.asleep ? 100 : Math.round(state.lullabyProgress * 100);
      if (pct !== this.lastSleepPct) {
        this.lastSleepPct = pct;
        this.sleepValue.textContent = `${pct}%`;
        this.sleepFill.style.width = `${Math.max(0, pct)}%`;
        this.sleepBarWrap.setAttribute('aria-valuenow', String(pct));
        this.sleepBarWrap.setAttribute('aria-valuetext', `${pct}%`);
      }
    }

    if (state.completed.length >= 1) this.dismissOnboarding();
    if (state.radioHeard !== this.lastRadioHeard) {
      this.lastRadioHeard = state.radioHeard;
      this.btnRadioText.classList.toggle('hidden', !state.radioHeard);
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
    this.promptBar.classList.toggle('hidden', text.trim().length === 0);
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
    if (this.hoverLabel.textContent !== text) this.hoverLabel.textContent = text;
    const left = x > window.innerWidth * 0.6;
    const above = y > 68;
    this.hoverLabel.style.transform = `translate(${x + (left ? -24 : 24)}px, ${y + (above ? -26 : 26)}px) translate(${left ? '-100%' : '0'}, ${above ? '-100%' : '0'})`;
    this.hoverLabel.classList.remove('hidden');
  }

  setMuted(muted: boolean): void {
    this.btnSound.classList.toggle('is-off', muted);
    this.btnSound.setAttribute('aria-pressed', String(muted));
    this.btnSound.setAttribute('aria-label', muted ? 'Включить звук' : 'Выключить звук');
    this.btnSound.title = muted ? 'Включить звук (M)' : 'Выключить звук (M)';
    this.btnPauseSound.textContent = `Звук: ${muted ? 'выкл' : 'вкл'}`;
  }

  setQuality(mode: QualityMode): void {
    const label = mode === 'high' ? 'высокое' : 'низкое';
    this.qualityIcon.textContent = mode === 'high' ? 'HQ' : 'LQ';
    this.btnQuality.classList.toggle('is-off', mode === 'low');
    this.btnQuality.setAttribute('aria-label', `Качество графики: ${label}. Переключить`);
    this.btnQuality.setAttribute('aria-pressed', String(mode === 'high'));
    this.btnQuality.title = `Качество графики: ${label} (G)`;
    this.btnPauseQuality.textContent = `Графика: ${label}`;
  }

  setHandMode(mode: 'stroke' | 'grab'): void {
    const grab = mode === 'grab';
    this.btnHandMode.textContent = grab ? 'Рука: хватать' : 'Рука: гладить';
    this.btnHandMode.setAttribute('aria-pressed', String(grab));
    this.btnHandMode.setAttribute(
      'aria-label',
      grab ? 'Режим руки: хватать. Переключить на гладить' : 'Режим руки: гладить. Переключить на хватать',
    );
  }

  setPhotoMode(active: boolean): void {
    const wasOpen = this.photoOpen;
    if (active && !wasOpen) {
      const activeEl = document.activeElement;
      this.photoFocusReturn =
        activeEl instanceof HTMLElement && activeEl !== document.body && activeEl !== document.documentElement
          ? activeEl
          : null;
    }
    this.photoOpen = active;
    window.clearTimeout(this.photoSaveTimer);
    this.btnPhotoSave.textContent = 'Снимок';
    this.btnPhotoSave.classList.remove('is-saved');
    document.body.classList.toggle('photo-mode', active);
    this.btnPhoto.setAttribute('aria-pressed', String(active));
    this.btnPhoto.classList.toggle('is-active', active);
    this.btnPhoto.title = active ? 'Выйти из фоторежима (P)' : 'Фоторежим (P)';
    this.photoUi.setAttribute('aria-hidden', String(!active));
    if (active) {
      this.setPointerVisible(false);
      this.setHoverLabel(null);
    }
    this.setPhotoHandsVisible(false);
    if (active && !wasOpen) {
      this.btnPhotoHands.focus({ preventScroll: true });
    } else if (!active && wasOpen) {
      const target =
        this.photoFocusReturn &&
        this.photoFocusReturn.isConnected &&
        !this.photoFocusReturn.closest('.hidden') &&
        this.photoFocusReturn.getClientRects().length > 0
          ? this.photoFocusReturn
          : this.btnPhoto;
      this.photoFocusReturn = null;
      target.focus({ preventScroll: true });
    } else if (!active) {
      this.photoFocusReturn = null;
    }
  }

  setPhotoHandsVisible(visible: boolean): void {
    this.photoHandsVisible = visible;
    this.btnPhotoHands.setAttribute('aria-pressed', String(visible));
    this.btnPhotoHands.classList.toggle('is-active', visible);
    this.btnPhotoHands.title = visible ? 'Скрыть руки (H)' : 'Показать руки (H)';
    this.btnPhotoHands.setAttribute('aria-label', visible ? 'Скрыть руки в кадре' : 'Показать руки в кадре');
  }

  flashPhotoSaved(): void {
    window.clearTimeout(this.photoSaveTimer);
    this.btnPhotoSave.textContent = 'Сохранено';
    this.btnPhotoSave.classList.add('is-saved');
    this.photoSaveTimer = window.setTimeout(() => {
      this.btnPhotoSave.textContent = 'Снимок';
      this.btnPhotoSave.classList.remove('is-saved');
    }, 1400);
  }

  get isPhotoMode(): boolean {
    return this.photoOpen;
  }

  setXRActive(active: boolean): void {
    document.body.classList.toggle('xr-active', active);
    if (active) {
      this.setPhotoMode(false);
      this.setPointerVisible(false);
      this.closePause();
      this.closeHelp();
    }
  }

  /** Debug helper used by tests. */
  getStateForTests(): {
    noteOpen: boolean;
    drawingOpen: boolean;
    radioOpen: boolean;
    helpOpen: boolean;
    pauseOpen: boolean;
    endingOpen: boolean;
    exitOpen: boolean;
    prompt: string;
    photoOpen: boolean;
    photoHandsVisible: boolean;
    nightReceiptOpen: boolean;
    nightMode: boolean;
    peepholeOpen: boolean;
  } {
    return {
      noteOpen: this.noteOpen,
      drawingOpen: this.drawingOpen,
      radioOpen: this.radioOpen,
      helpOpen: this.helpOpen,
      pauseOpen: this.pauseOpen,
      endingOpen: this.endingOpen,
      exitOpen: this.exitOpen,
      prompt: this.lastPrompt,
      photoOpen: this.photoOpen,
      photoHandsVisible: this.photoHandsVisible,
      nightReceiptOpen: this.nightReceiptOpen,
      nightMode: this.nightMode,
      peepholeOpen: this.peepholeMode,
    };
  }
}
