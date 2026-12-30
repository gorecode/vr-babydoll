/**
 * Procedural Web Audio engine for «ПУПС».
 *
 * Pure synthesis via the Web Audio API — no external audio files, no network,
 * no imports from the rest of `src/`. Safe to construct and call in Node/SSR
 * without `AudioContext` (all methods become no-ops until a real context is
 * available and `unlock()` creates it lazily).
 *
 * Public API matches docs/CONTRACTS.md §3. Architecture notes live in
 * docs/AUDIO.md.
 */

export type SfxName =
  | 'giggle'
  | 'cry'
  | 'coo'
  | 'grab'
  | 'release'
  | 'tickle'
  | 'gasp'
  | 'paper'
  | 'lamp'
  | 'door'
  | 'music_box'
  | 'thud'
  | 'success'
  | 'whisper'
  | 'footstep'
  | 'yawn'
  | 'murmur'
  | 'tuck'
  | 'breath'
  | 'nail'
  | 'nanny-step'
  | 'shush'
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
  | 'peephole-click'
  | 'intercom'
  | 'click'
  | 'door-close'
  | 'bang';

type AudioCtxCtor = new (options?: AudioContextOptions) => AudioContext;

export interface PlaySfxOptions {
  volume?: number;
  pitch?: number;
  /** Stereo pan -1 (left) .. 1 (right), applied when StereoPannerNode/PannerNode exists. */
  pan?: number;
}

interface Voice {
  nodes: AudioNode[];
  sources: AudioScheduledSourceNode[];
  endTime: number;
  endSource: AudioScheduledSourceNode | null;
}

interface NodeTracker {
  nodes: Set<AudioNode>;
  sources: Set<AudioScheduledSourceNode>;
}

interface AmbientSession {
  timer: ReturnType<typeof setInterval> | null;
  out: GainNode;
  lampGain: GainNode;
  lullabyGain: GainNode;
  nextLullabyAt: number;
  lullabyIndex: number;
  persistentNodes: AudioNode[];
  persistentSources: AudioScheduledSourceNode[];
  nextDripAt: number;
  nextKnockAt: number;
  nextCrackleAt: number;
}

interface MusicSession {
  timer: ReturnType<typeof setInterval> | null;
  out: GainNode;
  loopStart: number;
  index: number;
  bassIndex: number;
  tracker: NodeTracker;
}

interface HeartbeatSession {
  timer: ReturnType<typeof setInterval> | null;
  out: GainNode;
  bpm: number;
  nextBeatTime: number;
  tracker: NodeTracker;
}

interface TapeSession {
  timer: ReturnType<typeof setInterval> | null;
  out: GainNode;
  nextCrackleAt: number;
  nextToneAt: number;
  noteIndex: number;
  tracker: NodeTracker;
}

interface MusicBoxTone {
  nodes: AudioNode[];
  sources: AudioScheduledSourceNode[];
  endTime: number;
  endSource: AudioScheduledSourceNode;
}

interface LullabyNote {
  midi: number;
  beat: number;
  dur: number;
}

const MASTER_DEFAULT_VOLUME = 0.75;
const LAMP_HUM_MAX = 0.05;
const MUSIC_BEAT_SECONDS = 0.56;
const MUSIC_LOOKAHEAD = 0.6;
const MUSIC_TICK_MS = 80;
const AMBIENT_TICK_MS = 200;
const HEARTBEAT_TICK_MS = 60;
const HEARTBEAT_LOOKAHEAD = 0.2;
const TAPE_TICK_MS = 120;
const TAPE_LOOKAHEAD = 0.35;
const TAPE_NOTES: ReadonlyArray<number> = [57, 56, 52, 55, 57, 60, 59, 57, 55, 52, 50, 52];
const NOISE_SECONDS = 1.6;

// Two rocking groups per phrase. Leave the cadence unresolved until
// the music box finally plays its full tune.
const BASEMENT_LULLABIES = [
  [69, 72, 71, 69, 64, 68],
  [76, 72, 71, 70, 65, 64],
  [69, 70, 76, 75, 72, 70],
] as const;
const BASEMENT_OFFSETS = [0, 0.81, 1.24, 2.48, 3.32, 3.8] as const;

/**
 * Original A-minor lullaby in four 4-bar sections (A–A'–B–A''),
 * 32 beats at 0.56 s ≈ 17.9 s per loop.
 */
const LULLABY: ReadonlyArray<LullabyNote> = [
  // A (bars 1–2): A C B A | E G A —
  { midi: 69, beat: 0, dur: 1 },
  { midi: 72, beat: 1, dur: 1 },
  { midi: 71, beat: 2, dur: 1 },
  { midi: 69, beat: 3, dur: 1 },
  { midi: 64, beat: 4, dur: 1.5 },
  { midi: 67, beat: 5.5, dur: 0.5 },
  { midi: 69, beat: 6, dur: 2 },
  // A' (bars 3–4): A C B A | D C A — (harmonic G# colour)
  { midi: 69, beat: 8, dur: 0.5 },
  { midi: 72, beat: 8.5, dur: 0.5 },
  { midi: 71, beat: 9, dur: 1 },
  { midi: 69, beat: 10, dur: 1 },
  { midi: 74, beat: 11, dur: 1 },
  { midi: 72, beat: 12, dur: 1 },
  { midi: 69, beat: 13, dur: 1 },
  { midi: 68, beat: 14, dur: 1 },
  { midi: 69, beat: 15, dur: 1 },
  // B (bars 5–6): F E D C | B A G# B (lift and fall)
  { midi: 65, beat: 16, dur: 1 },
  { midi: 64, beat: 17, dur: 1 },
  { midi: 62, beat: 18, dur: 1 },
  { midi: 72, beat: 19, dur: 1 },
  { midi: 71, beat: 20, dur: 1 },
  { midi: 69, beat: 21, dur: 1 },
  { midi: 68, beat: 22, dur: 1 },
  { midi: 71, beat: 23, dur: 1 },
  // A'' (bars 7–8): A C B A | E D C A — resolved, seamless into A
  { midi: 69, beat: 24, dur: 1 },
  { midi: 72, beat: 25, dur: 1 },
  { midi: 71, beat: 26, dur: 1 },
  { midi: 69, beat: 27, dur: 1 },
  { midi: 64, beat: 28, dur: 1 },
  { midi: 62, beat: 29, dur: 1 },
  { midi: 60, beat: 30, dur: 1 },
  { midi: 69, beat: 31, dur: 1 },
];
const LULLABY_BASS: ReadonlyArray<LullabyNote> = [
  { midi: 45, beat: 0, dur: 3.5 },
  { midi: 40, beat: 4, dur: 3.5 },
  { midi: 45, beat: 8, dur: 3.5 },
  { midi: 41, beat: 11, dur: 1 },
  { midi: 45, beat: 12, dur: 2 },
  { midi: 40, beat: 14, dur: 2 },
  { midi: 41, beat: 16, dur: 3.5 },
  { midi: 36, beat: 20, dur: 3.5 },
  { midi: 45, beat: 24, dur: 3.5 },
  { midi: 40, beat: 28, dur: 3.5 },
];
const MUSIC_LOOP_BEATS = 32;

/** Gentle deterministic rubato (seconds); zero at loop boundaries for a clean seam. */
function musicRubato(beat: number): number {
  return 0.018 * Math.sin((beat * Math.PI * 2) / 8) + 0.008 * Math.sin((beat * Math.PI * 2) / 32);
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function safeFreq(freq: number): number {
  return Math.max(1, Math.min(20000, freq));
}

function midiToFreq(midi: number, pitch = 1): number {
  return 440 * Math.pow(2, (midi - 69) / 12) * pitch;
}

function glide(param: AudioParam, when: number, from: number, to: number, duration: number): void {
  param.setValueAtTime(safeFreq(from), when);
  param.exponentialRampToValueAtTime(safeFreq(to), when + Math.max(0.005, duration));
}

function expEnvelope(
  param: AudioParam,
  when: number,
  peak: number,
  attack: number,
  decay: number,
): void {
  const p = Math.max(0.0001, peak);
  const a = Math.max(0.002, attack);
  const d = Math.max(0.005, decay);
  param.setValueAtTime(0.0001, when);
  param.exponentialRampToValueAtTime(p, when + a);
  param.exponentialRampToValueAtTime(0.0001, when + a + d);
}

function getAudioContextCtor(): AudioCtxCtor | null {
  const g = globalThis as typeof globalThis & {
    AudioContext?: AudioCtxCtor;
    webkitAudioContext?: AudioCtxCtor;
  };
  const ctor = g.AudioContext ?? g.webkitAudioContext;
  return typeof ctor === 'function' ? ctor : null;
}

export class AudioEngine {
  muted = false;

  private ctx: AudioContext | null = null;
  private unlockPromise: Promise<void> | null = null;
  private masterVolume = MASTER_DEFAULT_VOLUME;
  private lampLevel = 0.5;

  private masterGain: GainNode | null = null;
  private sfxBus: GainNode | null = null;
  private ambientBus: GainNode | null = null;
  private musicBus: GainNode | null = null;
  private heartbeatBus: GainNode | null = null;

  private nodes = new Set<AudioNode>();
  private sources = new Set<AudioScheduledSourceNode>();
  private cleanupTimers = new Set<ReturnType<typeof setTimeout>>();
  private noiseBuffer: AudioBuffer | null = null;

  private ambientSession: AmbientSession | null = null;
  private musicSession: MusicSession | null = null;
  private heartbeatSession: HeartbeatSession | null = null;
  private tapeSession: TapeSession | null = null;

  // ---------------------------------------------------------------------------
  // Public API
  // ---------------------------------------------------------------------------

  unlock(): Promise<void> {
    if (this.ctx && this.ctx.state !== 'closed') {
      return this.resumeContext();
    }
    if (!this.unlockPromise) {
      this.unlockPromise = this.createContext().finally(() => {
        this.unlockPromise = null;
      });
    }
    return this.unlockPromise;
  }

  startAmbient(): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state === 'closed' || this.ambientSession) return;
    try {
      this.buildAmbientSession(ctx);
    } catch {
      this.stopAmbient();
    }
  }

  stopAmbient(): void {
    const session = this.ambientSession;
    this.ambientSession = null;
    if (!session) return;
    if (session.timer !== null) {
      clearInterval(session.timer);
      session.timer = null;
    }
    const ctx = this.ctx;
    if (!ctx) {
      for (const node of session.persistentNodes) this.dropNode(node);
      return;
    }
    try {
      const now = ctx.currentTime;
      const gain = session.out.gain;
      gain.cancelScheduledValues(now);
      gain.setValueAtTime(Math.max(0.0001, gain.value), now);
      gain.linearRampToValueAtTime(0.0001, now + 0.35);
      for (const src of session.persistentSources) {
        try {
          src.stop(now + 0.4);
        } catch {
          // already stopped
        }
      }
      const nodes = session.persistentNodes;
      this.scheduleTimeout(() => {
        for (const node of nodes) this.dropNode(node);
      }, 480);
    } catch {
      for (const node of session.persistentNodes) this.dropNode(node);
    }
  }

  setLampLevel(level: number): void {
    this.lampLevel = clamp(level, 0, 1);
    const session = this.ambientSession;
    const ctx = this.ctx;
    if (!session || !ctx) return;
    const target = this.lampLevel * LAMP_HUM_MAX;
    try {
      const now = ctx.currentTime;
      const gain = session.lampGain.gain;
      gain.cancelScheduledValues(now);
      gain.setValueAtTime(gain.value, now);
      gain.linearRampToValueAtTime(target, now + 0.2);
    } catch {
      session.lampGain.gain.value = target;
    }
  }

  setMasterVolume(volume: number): void {
    this.masterVolume = clamp(volume, 0, 1);
    this.applyMasterGain();
  }

  setMuted(muted: boolean): void {
    this.muted = Boolean(muted);
    this.applyMasterGain();
  }

  playSfx(name: SfxName, opts?: PlaySfxOptions): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state === 'closed') return;
    const volume = clamp(opts?.volume ?? 1, 0, 2);
    const pitch = clamp(opts?.pitch ?? 1, 0.25, 4);
    const pan = clamp(opts?.pan ?? 0, -1, 1);
    if (volume <= 0) return;
    try {
      const t = ctx.currentTime + 0.006;
      const voice = this.createVoice(t);
      switch (name) {
        case 'giggle':
          this.synthGiggle(voice, t, volume, pitch, pan);
          break;
        case 'cry':
          this.synthCry(voice, t, volume, pitch, pan);
          break;
        case 'coo':
          this.synthCoo(voice, t, volume, pitch, pan);
          break;
        case 'grab':
          this.synthGrab(voice, t, volume, pitch, pan);
          break;
        case 'release':
          this.synthRelease(voice, t, volume, pitch, pan);
          break;
        case 'tickle':
          this.synthTickle(voice, t, volume, pitch, pan);
          break;
        case 'gasp':
          this.synthGasp(voice, t, volume, pitch, pan);
          break;
        case 'paper':
          this.synthPaper(voice, t, volume, pitch, pan);
          break;
        case 'lamp':
          this.synthLamp(voice, t, volume, pitch, pan);
          break;
        case 'door':
          this.synthDoor(voice, t, volume, pitch, pan);
          break;
        case 'music_box':
          this.synthMusicBoxPhrase(voice, t, volume, pitch, pan);
          break;
        case 'thud':
          this.synthThud(voice, t, volume, pitch, pan);
          break;
        case 'success':
          this.synthSuccess(voice, t, volume, pitch, pan);
          break;
        case 'whisper':
          this.synthWhisper(voice, t, volume, pitch, pan);
          break;
        case 'footstep':
          this.synthFootstep(voice, t, volume, pitch, pan);
          break;
        case 'yawn':
          this.synthYawn(voice, t, volume, pitch, pan);
          break;
        case 'murmur':
          this.synthMurmur(voice, t, volume, pitch, pan);
          break;
        case 'tuck':
          this.synthTuck(voice, t, volume, pitch, pan);
          break;
        case 'breath':
          this.synthBreath(voice, t, volume, pitch, pan);
          break;
        case 'nail':
        case 'nanny-step':
        case 'shush':
        case 'printer':
        case 'clap':
        case 'snore':
        case 'knock-1':
        case 'knock-2':
        case 'knock-3':
        case 'knock-4':
        case 'error':
        case 'rug':
        case 'eye-pop':
        case 'zip':
        case 'peephole-click':
        case 'intercom':
        case 'click':
        case 'door-close':
        case 'bang':
          this.synthNightSfx(voice, t, volume, pitch, pan, name);
          break;
      }
      if (voice.endSource) {
        this.scheduleRelease(voice.endSource, voice.endTime, voice.nodes);
      } else {
        for (const node of voice.nodes) this.dropNode(node);
      }
    } catch {
      // Audio must never crash gameplay.
    }
  }

  startMusicBox(): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state === 'closed' || this.musicSession) return;
    try {
      const bus = this.musicBus;
      if (!bus) return;
      const out = this.makeGain(0);
      const warm = this.makeFilter('lowpass', 4800, 0.6);
      out.connect(warm);
      warm.connect(bus);
      const now = ctx.currentTime;
      out.gain.setValueAtTime(0.0001, now);
      out.gain.linearRampToValueAtTime(1, now + 0.5);
      const tracker: NodeTracker = { nodes: new Set([warm]), sources: new Set() };
      const session: MusicSession = {
        timer: null,
        out,
        loopStart: now + 0.1,
        index: 0,
        bassIndex: 0,
        tracker,
      };
      this.musicSession = session;
      this.fadeAmbientLullaby(now);
      this.musicTick(session);
      session.timer = setInterval(() => this.musicTick(session), MUSIC_TICK_MS);
    } catch {
      this.stopMusicBox();
    }
  }

  stopMusicBox(): void {
    const session = this.musicSession;
    this.musicSession = null;
    if (!session) return;
    if (session.timer !== null) {
      clearInterval(session.timer);
      session.timer = null;
    }
    const ctx = this.ctx;
    if (!ctx) {
      for (const node of session.tracker.nodes) this.dropNode(node);
      this.dropNode(session.out);
      session.tracker.nodes.clear();
      session.tracker.sources.clear();
      return;
    }
    try {
      const now = ctx.currentTime;
      const gain = session.out.gain;
      gain.cancelScheduledValues(now);
      gain.setValueAtTime(Math.max(0.0001, gain.value), now);
      gain.linearRampToValueAtTime(0.0001, now + 0.45);
      const nodes = [...session.tracker.nodes, session.out];
      const tracker = session.tracker;
      this.scheduleTimeout(() => {
        for (const node of nodes) this.dropNode(node);
        tracker.nodes.clear();
        tracker.sources.clear();
      }, 560);
    } catch {
      for (const node of session.tracker.nodes) this.dropNode(node);
      this.dropNode(session.out);
      session.tracker.nodes.clear();
      session.tracker.sources.clear();
    }
  }

  startHeartbeat(bpm = 60): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state === 'closed') return;
    const tempo = clamp(bpm, 30, 180);
    if (this.heartbeatSession) {
      this.heartbeatSession.bpm = tempo;
      return;
    }
    try {
      const bus = this.heartbeatBus;
      if (!bus) return;
      const out = this.makeGain(0);
      out.connect(bus);
      const now = ctx.currentTime;
      out.gain.setValueAtTime(0.0001, now);
      out.gain.linearRampToValueAtTime(1, now + 0.3);
      const session: HeartbeatSession = {
        timer: null,
        out,
        bpm: tempo,
        nextBeatTime: now + 0.08,
        tracker: { nodes: new Set(), sources: new Set() },
      };
      this.heartbeatSession = session;
      this.heartbeatTick(session);
      session.timer = setInterval(() => this.heartbeatTick(session), HEARTBEAT_TICK_MS);
    } catch {
      this.stopHeartbeat();
    }
  }

  stopHeartbeat(): void {
    const session = this.heartbeatSession;
    this.heartbeatSession = null;
    if (!session) return;
    if (session.timer !== null) {
      clearInterval(session.timer);
      session.timer = null;
    }
    const ctx = this.ctx;
    if (!ctx) {
      for (const node of session.tracker.nodes) this.dropNode(node);
      this.dropNode(session.out);
      session.tracker.nodes.clear();
      session.tracker.sources.clear();
      return;
    }
    try {
      const now = ctx.currentTime;
      const gain = session.out.gain;
      gain.cancelScheduledValues(now);
      gain.setValueAtTime(Math.max(0.0001, gain.value), now);
      gain.linearRampToValueAtTime(0.0001, now + 0.22);
      const nodes = [...session.tracker.nodes, session.out];
      const tracker = session.tracker;
      this.scheduleTimeout(() => {
        for (const node of nodes) this.dropNode(node);
        tracker.nodes.clear();
        tracker.sources.clear();
      }, 320);
    } catch {
      for (const node of session.tracker.nodes) this.dropNode(node);
      this.dropNode(session.out);
      session.tracker.nodes.clear();
      session.tracker.sources.clear();
    }
  }

  startTape(): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state === 'closed' || this.tapeSession) return;
    try {
      const bus = this.sfxBus;
      if (!bus) return;
      const out = this.makeGain(0);
      out.connect(bus);
      const now = ctx.currentTime;
      out.gain.setValueAtTime(0.0001, now);
      out.gain.linearRampToValueAtTime(0.85, now + 0.18);
      const tracker: NodeTracker = { nodes: new Set(), sources: new Set() };
      // Faint tape hiss bed.
      const hiss = this.makeNoise(now, undefined, true);
      const hp = this.makeFilter('highpass', 1200, 0.7);
      const lp = this.makeFilter('lowpass', 3600, 0.8);
      const hissGain = this.makeGain(0.055);
      hiss.connect(hp);
      hp.connect(lp);
      lp.connect(hissGain);
      hissGain.connect(out);
      for (const node of [hiss, hp, lp, hissGain]) tracker.nodes.add(node);
      tracker.sources.add(hiss);
      // Mains hum of the old recorder.
      const hum = this.makeOsc('sine', 55, now);
      const hum2 = this.makeOsc('triangle', 110, now);
      const humGain = this.makeGain(0.018);
      const hum2Gain = this.makeGain(0.008);
      hum.connect(humGain);
      humGain.connect(out);
      hum2.connect(hum2Gain);
      hum2Gain.connect(out);
      for (const node of [hum, hum2, humGain, hum2Gain]) tracker.nodes.add(node);
      tracker.sources.add(hum);
      tracker.sources.add(hum2);
      const session: TapeSession = {
        timer: null,
        out,
        nextCrackleAt: now + 0.05,
        nextToneAt: now + 0.35,
        noteIndex: 0,
        tracker,
      };
      this.tapeSession = session;
      this.fadeAmbientLullaby(now);
      this.tapeTick(session);
      session.timer = setInterval(() => this.tapeTick(session), TAPE_TICK_MS);
    } catch {
      this.stopTape();
    }
  }

  stopTape(): void {
    const session = this.tapeSession;
    this.tapeSession = null;
    if (!session) return;
    if (session.timer !== null) {
      clearInterval(session.timer);
      session.timer = null;
    }
    const ctx = this.ctx;
    if (!ctx) {
      for (const node of session.tracker.nodes) this.dropNode(node);
      this.dropNode(session.out);
      session.tracker.nodes.clear();
      session.tracker.sources.clear();
      return;
    }
    try {
      const now = ctx.currentTime;
      const gain = session.out.gain;
      gain.cancelScheduledValues(now);
      gain.setValueAtTime(Math.max(0.0001, gain.value), now);
      gain.linearRampToValueAtTime(0.0001, now + 0.22);
      for (const src of [...session.tracker.sources]) {
        try {
          src.stop(now + 0.26);
        } catch {
          // already stopped
        }
      }
      const nodes = [...session.tracker.nodes, session.out];
      const tracker = session.tracker;
      this.scheduleTimeout(() => {
        for (const node of nodes) this.dropNode(node);
        tracker.nodes.clear();
        tracker.sources.clear();
      }, 360);
    } catch {
      for (const node of session.tracker.nodes) this.dropNode(node);
      this.dropNode(session.out);
      session.tracker.nodes.clear();
      session.tracker.sources.clear();
    }
  }

  dispose(): void {
    for (const session of [
      this.ambientSession,
      this.musicSession,
      this.heartbeatSession,
      this.tapeSession,
    ]) {
      if (session && session.timer !== null) {
        clearInterval(session.timer);
        session.timer = null;
      }
    }
    this.ambientSession = null;
    this.musicSession = null;
    this.heartbeatSession = null;
    this.tapeSession = null;

    for (const id of this.cleanupTimers) clearTimeout(id);
    this.cleanupTimers.clear();

    const ctx = this.ctx;
    const now = ctx ? ctx.currentTime : 0;
    for (const src of [...this.sources]) {
      try {
        src.stop(now);
      } catch {
        // already stopped/disconnected
      }
    }
    for (const node of [...this.nodes]) this.dropNode(node);
    this.nodes.clear();
    this.sources.clear();
    this.noiseBuffer = null;

    this.masterGain = null;
    this.sfxBus = null;
    this.ambientBus = null;
    this.musicBus = null;
    this.heartbeatBus = null;
    this.ctx = null;

    if (ctx) {
      try {
        const result: unknown = ctx.close();
        if (result && typeof (result as Promise<void>).then === 'function') {
          (result as Promise<void>).then(
            () => {},
            () => {},
          );
        }
      } catch {
        // ignore close errors
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Context and graph lifecycle
  // ---------------------------------------------------------------------------

  private async resumeContext(): Promise<void> {
    const ctx = this.ctx;
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      try {
        await ctx.resume();
      } catch {
        // resume can reject without a user gesture; later calls retry
      }
    }
  }

  private async createContext(): Promise<void> {
    const Ctor = getAudioContextCtor();
    if (!Ctor) return;
    let ctx: AudioContext;
    try {
      ctx = new Ctor();
    } catch {
      return;
    }
    this.ctx = ctx;
    try {
      this.buildGraph(ctx);
    } catch {
      for (const node of [...this.nodes]) this.dropNode(node);
      this.nodes.clear();
      this.sources.clear();
      this.masterGain = null;
      this.sfxBus = null;
      this.ambientBus = null;
      this.musicBus = null;
      this.heartbeatBus = null;
      this.ctx = null;
      try {
        const result: unknown = ctx.close();
        if (result && typeof (result as Promise<void>).then === 'function') {
          (result as Promise<void>).then(
            () => {},
            () => {},
          );
        }
      } catch {
        // ignore
      }
      return;
    }
    if (ctx.state === 'suspended') {
      try {
        await ctx.resume();
      } catch {
        // ignore; unlock can be retried
      }
    }
  }

  private buildGraph(ctx: AudioContext): void {
    const master = this.makeGain(this.muted ? 0 : this.masterVolume);
    this.masterGain = master;
    // DynamicsCompressor acts as a gentle limiter before the speakers so stacked
    // SFX + ambient + music never clip. Optional for minimal/legacy contexts.
    const limiter = this.makeLimiter();
    if (limiter) {
      master.connect(limiter);
      limiter.connect(ctx.destination);
    } else {
      master.connect(ctx.destination);
    }

    const sfxBus = this.makeGain(0.95);
    sfxBus.connect(master);
    this.sfxBus = sfxBus;

    const ambientBus = this.makeGain(0.88);
    ambientBus.connect(master);
    this.ambientBus = ambientBus;

    const musicBus = this.makeGain(0.92);
    musicBus.connect(master);
    this.musicBus = musicBus;

    const heartbeatBus = this.makeGain(0.85);
    heartbeatBus.connect(master);
    this.heartbeatBus = heartbeatBus;

    try {
      const convolver = ctx.createConvolver();
      convolver.buffer = this.createReverbImpulse(ctx);
      this.nodes.add(convolver);
      const reverbGain = this.makeGain(0.5);
      convolver.connect(reverbGain);
      reverbGain.connect(master);
      const addSend = (bus: AudioNode, amount: number): void => {
        const send = this.makeGain(amount);
        bus.connect(send);
        send.connect(convolver);
      };
      addSend(sfxBus, 0.16);
      addSend(ambientBus, 0.4);
      addSend(musicBus, 0.55);
    } catch {
      // Convolver is optional: the engine still works dry.
    }
  }

  private makeLimiter(): DynamicsCompressorNode | null {
    const ctx = this.ctx;
    if (!ctx || typeof ctx.createDynamicsCompressor !== 'function') return null;
    try {
      const limiter = ctx.createDynamicsCompressor();
      limiter.threshold.value = -14;
      limiter.knee.value = 10;
      limiter.ratio.value = 8;
      limiter.attack.value = 0.004;
      limiter.release.value = 0.18;
      this.nodes.add(limiter);
      return limiter;
    } catch {
      return null;
    }
  }

  /** StereoPannerNode when available, otherwise a mono-safe PannerNode fallback. */
  private makePanner(pan: number): AudioNode | null {
    const ctx = this.ctx;
    if (!ctx) return null;
    const p = clamp(pan, -1, 1);
    if (Math.abs(p) < 0.001) return null;
    try {
      if (typeof ctx.createStereoPanner === 'function') {
        const node = ctx.createStereoPanner();
        node.pan.value = p;
        this.nodes.add(node);
        return node;
      }
      if (typeof ctx.createPanner === 'function') {
        const node = ctx.createPanner();
        node.panningModel = 'equalpower';
        node.distanceModel = 'inverse';
        if (typeof node.positionX === 'object' && node.positionX) {
          node.positionX.value = p * 2;
        } else if (typeof node.setPosition === 'function') {
          node.setPosition(p * 2, 0, 0.5);
        }
        this.nodes.add(node);
        return node;
      }
    } catch {
      // fall through to unpanned
    }
    return null;
  }

  private createReverbImpulse(ctx: AudioContext): AudioBuffer {
    const sr = Math.max(8000, ctx.sampleRate || 44100);
    const seconds = 2.6;
    const length = Math.max(1, Math.floor(sr * seconds));
    const buffer = ctx.createBuffer(2, length, sr);
    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      let smooth = 0;
      let warm = 0;
      for (let i = 0; i < length; i++) {
        const x = i / length;
        const decay = Math.pow(1 - x, 2.4);
        const white = Math.random() * 2 - 1;
        smooth += (white - smooth) * 0.3;
        warm += (smooth - warm) * 0.25;
        const preDelay = i < sr * 0.012 ? 0.3 : 1;
        data[i] = warm * decay * preDelay * (ch === 0 ? 0.68 : 0.62);
      }
    }
    return buffer;
  }

  private applyMasterGain(): void {
    const ctx = this.ctx;
    const master = this.masterGain;
    if (!ctx || !master) return;
    const target = this.muted ? 0 : this.masterVolume;
    try {
      const now = ctx.currentTime;
      const gain = master.gain;
      gain.cancelScheduledValues(now);
      gain.setValueAtTime(Math.max(0.0001, gain.value), now);
      if (target <= 0.0001) {
        gain.linearRampToValueAtTime(0.0001, now + 0.08);
      } else {
        gain.linearRampToValueAtTime(target, now + 0.08);
      }
    } catch {
      master.gain.value = target;
    }
  }

  // ---------------------------------------------------------------------------
  // Node helpers
  // ---------------------------------------------------------------------------

  private makeGain(value = 0): GainNode {
    const ctx = this.ctx!;
    const gain = ctx.createGain();
    gain.gain.value = value;
    this.nodes.add(gain);
    return gain;
  }

  private voiceGain(v: Voice, value = 0): GainNode {
    const gain = this.makeGain(value);
    v.nodes.push(gain);
    return gain;
  }

  private makeOsc(
    type: OscillatorType,
    freq: number,
    when: number,
    stopAt?: number,
  ): OscillatorNode {
    const ctx = this.ctx!;
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.value = safeFreq(freq);
    this.nodes.add(osc);
    this.sources.add(osc);
    osc.start(when);
    if (stopAt !== undefined) osc.stop(Math.max(when + 0.001, stopAt));
    return osc;
  }

  private voiceOsc(
    v: Voice,
    type: OscillatorType,
    freq: number,
    when: number,
    stopAt: number,
  ): OscillatorNode {
    const osc = this.makeOsc(type, freq, when, stopAt);
    v.nodes.push(osc);
    v.sources.push(osc);
    if (stopAt >= v.endTime) {
      v.endTime = stopAt;
      v.endSource = osc;
    }
    return osc;
  }

  private getNoiseBuffer(): AudioBuffer {
    if (this.noiseBuffer) return this.noiseBuffer;
    const ctx = this.ctx!;
    const sr = Math.max(8000, ctx.sampleRate || 44100);
    const length = Math.max(1, Math.floor(sr * NOISE_SECONDS));
    const buffer = ctx.createBuffer(1, length, sr);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    this.noiseBuffer = buffer;
    return buffer;
  }

  private makeNoise(
    when: number,
    stopAt?: number,
    loop = false,
  ): AudioBufferSourceNode {
    const ctx = this.ctx!;
    const source = ctx.createBufferSource();
    source.buffer = this.getNoiseBuffer();
    source.loop = loop || stopAt !== undefined;
    this.nodes.add(source);
    this.sources.add(source);
    source.start(when, Math.random() * 0.9);
    if (stopAt !== undefined) {
      source.stop(Math.max(when + 0.005, stopAt));
    }
    return source;
  }

  private voiceNoise(
    v: Voice,
    when: number,
    stopAt: number,
    loop = false,
  ): AudioBufferSourceNode {
    const source = this.makeNoise(when, stopAt, loop);
    v.nodes.push(source);
    v.sources.push(source);
    if (stopAt >= v.endTime) {
      v.endTime = stopAt;
      v.endSource = source;
    }
    return source;
  }

  private makeFilter(
    type: BiquadFilterType,
    frequency: number,
    q = 0.7,
  ): BiquadFilterNode {
    const ctx = this.ctx!;
    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = Math.max(20, Math.min(18000, frequency));
    filter.Q.value = q;
    this.nodes.add(filter);
    return filter;
  }

  private voiceFilter(
    v: Voice,
    type: BiquadFilterType,
    frequency: number,
    q = 0.7,
  ): BiquadFilterNode {
    const filter = this.makeFilter(type, frequency, q);
    v.nodes.push(filter);
    return filter;
  }

  private createVoice(startTime: number): Voice {
    return { nodes: [], sources: [], endTime: startTime, endSource: null };
  }

  private addToneToVoice(v: Voice, tone: MusicBoxTone): void {
    v.nodes.push(...tone.nodes);
    v.sources.push(...tone.sources);
    if (tone.endTime >= v.endTime) {
      v.endTime = tone.endTime;
      v.endSource = tone.endSource;
    }
  }

  private dropNode(node: AudioNode): void {
    this.nodes.delete(node);
    this.sources.delete(node as AudioScheduledSourceNode);
    try {
      node.disconnect();
    } catch {
      // already disconnected
    }
  }

  private scheduleTimeout(fn: () => void, delayMs: number): void {
    const id = setTimeout(() => {
      this.cleanupTimers.delete(id);
      fn();
    }, Math.max(0, delayMs));
    this.cleanupTimers.add(id);
  }

  private scheduleRelease(
    endSource: AudioScheduledSourceNode,
    endTime: number,
    nodes: AudioNode[],
    owner?: NodeTracker,
  ): void {
    const ctx = this.ctx;
    if (!ctx) {
      for (const node of nodes) this.dropNode(node);
      return;
    }
    let timer: ReturnType<typeof setTimeout> | null = null;
    let released = false;
    const release = (): void => {
      if (released) return;
      released = true;
      if (timer !== null) {
        clearTimeout(timer);
        this.cleanupTimers.delete(timer);
        timer = null;
      }
      for (const node of nodes) {
        this.dropNode(node);
        if (owner) {
          owner.nodes.delete(node);
          owner.sources.delete(node as AudioScheduledSourceNode);
        }
      }
    };
    try {
      endSource.onended = release;
    } catch {
      // fallback timer still cleans up
    }
    const delay = Math.max(0, (endTime - ctx.currentTime) * 1000) + 220;
    timer = setTimeout(release, delay);
    this.cleanupTimers.add(timer);
  }

  private routeVocal(
    v: Voice,
    source: AudioNode,
    out: AudioNode,
    formants: ReadonlyArray<readonly [number, number, number]>,
    pitch: number,
    bodyGain = 0.35,
    bodyFreq = 2200,
  ): void {
    for (const [freq, q, gainValue] of formants) {
      const filter = this.voiceFilter(v, 'bandpass', freq * pitch, q);
      const gain = this.voiceGain(v, gainValue);
      source.connect(filter);
      filter.connect(gain);
      gain.connect(out);
    }
    const lowpass = this.voiceFilter(
      v,
      'lowpass',
      Math.min(18000, bodyFreq * pitch),
      0.8,
    );
    const body = this.voiceGain(v, bodyGain);
    source.connect(lowpass);
    lowpass.connect(body);
    body.connect(out);
  }

  // ---------------------------------------------------------------------------
  // Ambient basement
  // ---------------------------------------------------------------------------

  private buildAmbientSession(ctx: AudioContext): void {
    const bus = this.ambientBus;
    if (!bus) return;
    const now = ctx.currentTime;
    const out = this.makeGain(0);
    out.connect(bus);
    out.gain.setValueAtTime(0.0001, now);
    out.gain.linearRampToValueAtTime(1, now + 1.1);

    const persistentNodes: AudioNode[] = [out];
    const persistentSources: AudioScheduledSourceNode[] = [];
    const addNode = <T extends AudioNode>(node: T): T => {
      persistentNodes.push(node);
      return node;
    };
    const addSource = <T extends AudioScheduledSourceNode>(src: T): T => {
      persistentNodes.push(src);
      persistentSources.push(src);
      return src;
    };

    // Low drone: three oscillators plus filtered noise.
    const droneGain = addNode(this.makeGain(0.062));
    droneGain.connect(out);
    const droneLfo = addSource(this.makeOsc('sine', 0.09, now));
    const droneLfoGain = addNode(this.makeGain(0.016));
    droneLfo.connect(droneLfoGain);
    droneLfoGain.connect(droneGain.gain);

    const droneOscs: Array<[OscillatorType, number, number]> = [
      ['sine', 43, 0.72],
      ['triangle', 55.5, 0.24],
      ['sine', 64.8, 0.12],
    ];
    for (const [type, freq, level] of droneOscs) {
      const osc = addSource(this.makeOsc(type, freq, now));
      const g = addNode(this.makeGain(level));
      osc.connect(g);
      g.connect(droneGain);
    }

    const rumble = addSource(this.makeNoise(now, undefined, true));
    const rumbleFilter = addNode(this.makeFilter('lowpass', 180, 0.8));
    const rumbleGain = addNode(this.makeGain(0.03));
    rumble.connect(rumbleFilter);
    rumbleFilter.connect(rumbleGain);
    rumbleGain.connect(out);

    // Room tone + ventilation: slowly breathing filtered noise layers.
    const vent = addSource(this.makeNoise(now, undefined, true));
    const ventFilter = addNode(this.makeFilter('lowpass', 460, 0.6));
    const ventShelf = addNode(this.makeFilter('bandpass', 210, 0.5));
    const ventGain = addNode(this.makeGain(0.02));
    vent.connect(ventFilter);
    ventFilter.connect(ventShelf);
    ventShelf.connect(ventGain);
    ventGain.connect(out);
    const ventLfo = addSource(this.makeOsc('sine', 0.07, now));
    const ventLfoGain = addNode(this.makeGain(0.007));
    ventLfo.connect(ventLfoGain);
    ventLfoGain.connect(ventGain.gain);

    const air = addSource(this.makeNoise(now, undefined, true));
    const airFilter = addNode(this.makeFilter('bandpass', 880, 0.45));
    const airGain = addNode(this.makeGain(0.0055));
    air.connect(airFilter);
    airFilter.connect(airGain);
    airGain.connect(out);
    const airLfo = addSource(this.makeOsc('sine', 0.11, now));
    const airLfoGain = addNode(this.makeGain(0.0022));
    airLfo.connect(airLfoGain);
    airLfoGain.connect(airGain.gain);

    // Very quiet old-recording grit: band-limited hiss plus random soft crackles.
    const grit = addSource(this.makeNoise(now, undefined, true));
    const gritHp = addNode(this.makeFilter('highpass', 1900, 0.7));
    const gritLp = addNode(this.makeFilter('lowpass', 5200, 0.7));
    const gritGain = addNode(this.makeGain(0.0022));
    grit.connect(gritHp);
    gritHp.connect(gritLp);
    gritLp.connect(gritGain);
    gritGain.connect(out);

    // Lamp hum: 50 Hz plus harmonics, level driven by setLampLevel().
    const lampGain = addNode(this.makeGain(this.lampLevel * LAMP_HUM_MAX));
    lampGain.connect(out);
    const humLayers: Array<[OscillatorType, number, number]> = [
      ['sine', 50, 0.55],
      ['triangle', 100, 0.22],
      ['sine', 150, 0.09],
      ['sine', 250, 0.03],
    ];
    for (const [type, freq, level] of humLayers) {
      const osc = addSource(this.makeOsc(type, freq, now));
      const g = addNode(this.makeGain(level));
      osc.connect(g);
      g.connect(lampGain);
    }

    const lullabyGain = addNode(this.makeGain(1));
    lullabyGain.connect(out);
    const session: AmbientSession = {
      timer: null,
      out,
      lampGain,
      lullabyGain,
      nextLullabyAt: now + 3.5,
      lullabyIndex: 0,
      persistentNodes,
      persistentSources,
      nextDripAt: now + 1.2,
      nextKnockAt: now + 6 + Math.random() * 5,
      nextCrackleAt: now + 0.6 + Math.random() * 1.2,
    };
    this.ambientSession = session;
    session.timer = setInterval(() => this.ambientTick(session), AMBIENT_TICK_MS);
  }

  private ambientTick(session: AmbientSession): void {
    if (this.ambientSession !== session) return;
    const ctx = this.ctx;
    if (!ctx || ctx.state === 'closed') return;
    try {
      const now = ctx.currentTime;
      if (now >= session.nextDripAt) {
        this.scheduleDrip(now + 0.01, session.out);
        session.nextDripAt = now + 1.6 + Math.random() * 2.8;
      }
      if (now >= session.nextKnockAt) {
        this.schedulePipeKnock(now + 0.01, session.out);
        session.nextKnockAt = now + 8 + Math.random() * 13;
      }
      if (now >= session.nextCrackleAt) {
        this.scheduleCrackle(now + 0.01, session.out);
        session.nextCrackleAt = now + 0.7 + Math.random() * 2.4;
      }
      if (this.musicSession || this.tapeSession) {
        session.nextLullabyAt = Math.max(session.nextLullabyAt, now + 3.5);
      } else if (now >= session.nextLullabyAt) {
        const index = session.lullabyIndex++;
        session.nextLullabyAt = now + 15 + Math.random() * 9;
        this.scheduleAmbientLullaby(now + 0.05, session.lullabyGain, index);
      }
    } catch {
      // keep ambient alive even if one tick fails
    }
  }

  private connectPanned(
    v: Voice,
    source: AudioNode,
    destination: AudioNode,
    pan: number,
  ): void {
    const panner = this.makePanner(pan);
    if (panner) {
      v.nodes.push(panner);
      source.connect(panner);
      panner.connect(destination);
    } else {
      source.connect(destination);
    }
  }

  private fadeAmbientLullaby(now: number): void {
    const session = this.ambientSession;
    if (!session) return;
    session.lullabyGain.gain.cancelScheduledValues(now);
    session.lullabyGain.gain.setTargetAtTime(0, now, 0.07);
  }

  private scheduleAmbientLullaby(t: number, out: GainNode, index: number): void {
    // Reopen only for a fresh phrase, never halfway through a faded one.
    out.gain.setValueAtTime(1, t);
    const v = this.createVoice(t);
    const notes = BASEMENT_LULLABIES[index % BASEMENT_LULLABIES.length];
    const side = index % 2 === 0 ? -1 : 1;
    const pace = 0.97 + Math.random() * 0.1;

    // Two strokes of a rusty rocker, with a shorter return stroke.
    for (const [offset, from, to, level] of [[0, 184, 273, 0.014], [1.25, 255, 161, 0.009]]) {
      const start = t + offset * pace;
      const end = start + 0.84;
      const wood = this.voiceOsc(v, 'sawtooth', from, start, end);
      glide(wood.frequency, start, from, to, 0.63);
      const tremolo = this.voiceOsc(v, 'sine', 13, start, end);
      const depth = this.voiceGain(v, 5);
      tremolo.connect(depth).connect(wood.frequency);
      const grit = this.voiceNoise(v, start, end);
      const resonance = this.voiceFilter(v, 'bandpass', 730, 3);
      const env = this.voiceGain(v);
      wood.connect(resonance);
      grit.connect(resonance);
      resonance.connect(env);
      this.connectPanned(v, env, out, -side * 0.62);
      env.gain.setValueAtTime(0, start);
      env.gain.linearRampToValueAtTime(level, start + 0.23);
      env.gain.exponentialRampToValueAtTime(0.0001, end);
    }

    // The bells and the wordless voice answer from opposite sides.
    const start = t + 0.72;
    const end = start + 5.85 * pace;
    const bells = this.voiceFilter(v, 'lowpass', 2100);
    this.connectPanned(v, bells, out, side * 0.44);
    const hum = this.voiceOsc(v, 'triangle', midiToFreq(notes[0] - 12), start, end);
    const vibrato = this.voiceOsc(v, 'sine', 4.7, start, end);
    const depth = this.voiceGain(v, 1.6);
    vibrato.connect(depth).connect(hum.frequency);
    const voice = this.voiceGain(v);
    this.routeVocal(v, hum, voice, [[380, 3, 0.6], [940, 5, 0.3]], 1, 0.68, 1200);
    const air = this.voiceNoise(v, start, end);
    const breath = this.voiceFilter(v, 'bandpass', 1350, 2);
    air.connect(breath).connect(voice);
    this.connectPanned(v, voice, out, -side * 0.28);
    voice.gain.setValueAtTime(0, start);
    notes.forEach((midi, i) => {
      const when = start + BASEMENT_OFFSETS[i] * pace;
      const pitch = i % 2 === 0 ? 1.006 : 0.989;
      const tone = this.createMusicBoxTone(when, midi, 0.82, 0.046, bells, pitch);
      this.addToneToVoice(v, tone);
      // The voice lags behind the tines and slides into pitch.
      const f = midiToFreq(midi - 12);
      hum.frequency.linearRampToValueAtTime(f, when + 0.19);
      hum.frequency.setValueAtTime(f, when + 0.39);
      voice.gain.linearRampToValueAtTime(i % 3 === 0 ? 0.024 : 0.018, when + 0.31);
      if (i === 2) voice.gain.linearRampToValueAtTime(0, when + pace * 1.16);
    });
    voice.gain.linearRampToValueAtTime(0, end);
    if (v.endSource) this.scheduleRelease(v.endSource, v.endTime, v.nodes);
  }

  private scheduleCrackle(t: number, destination: AudioNode): void {
    const v = this.createVoice(t);
    const count = Math.random() < 0.3 ? 2 : 1;
    for (let i = 0; i < count; i++) {
      const t0 = t + i * (0.02 + Math.random() * 0.045);
      const dur = 0.012 + Math.random() * 0.02;
      const noise = this.voiceNoise(v, t0, t0 + dur + 0.01);
      const filter = this.voiceFilter(
        v,
        'bandpass',
        1400 + Math.random() * 3200,
        2.2,
      );
      const env = this.voiceGain(v, 0);
      noise.connect(filter);
      filter.connect(env);
      this.connectPanned(v, env, destination, (Math.random() * 2 - 1) * 0.75);
      expEnvelope(env.gain, t0, 0.008 + Math.random() * 0.012, 0.002, dur);
    }
    if (v.endSource) this.scheduleRelease(v.endSource, v.endTime, v.nodes);
  }

  private scheduleDrip(t: number, destination: AudioNode): void {
    const v = this.createVoice(t);
    const pan = (Math.random() * 2 - 1) * 0.65;
    const panner = this.makePanner(pan);
    let dest: AudioNode = destination;
    if (panner) {
      v.nodes.push(panner);
      panner.connect(destination);
      dest = panner;
    }

    const f = 900 + Math.random() * 850;
    const osc = this.voiceOsc(v, 'sine', f, t, t + 0.38);
    glide(osc.frequency, t, f, f * 0.42, 0.08 + Math.random() * 0.035);
    const env = this.voiceGain(v, 0);
    osc.connect(env);
    env.connect(dest);
    expEnvelope(env.gain, t, 0.075 + Math.random() * 0.025, 0.004, 0.19);

    const splash = this.voiceNoise(v, t, t + 0.07);
    const splashF = this.voiceFilter(v, 'bandpass', 2100 + Math.random() * 900, 1.8);
    const splashG = this.voiceGain(v, 0);
    splash.connect(splashF);
    splashF.connect(splashG);
    splashG.connect(dest);
    expEnvelope(splashG.gain, t, 0.015, 0.003, 0.05);
    if (v.endSource) this.scheduleRelease(v.endSource, v.endTime, v.nodes);
  }

  private schedulePipeKnock(t: number, destination: AudioNode): void {
    const v = this.createVoice(t);
    const pan = (Math.random() * 2 - 1) * 0.55;
    const panner = this.makePanner(pan);
    let dest: AudioNode = destination;
    if (panner) {
      v.nodes.push(panner);
      panner.connect(destination);
      dest = panner;
    }
    const f = 95 + Math.random() * 40;
    const osc = this.voiceOsc(v, 'sine', f, t, t + 0.7);
    glide(osc.frequency, t, f, f * 0.55, 0.1);
    const env = this.voiceGain(v, 0);
    const lp = this.voiceFilter(v, 'lowpass', 320, 0.8);
    osc.connect(lp);
    lp.connect(env);
    env.connect(dest);
    expEnvelope(env.gain, t, 0.15, 0.008, 0.46);

    const noise = this.voiceNoise(v, t, t + 0.2);
    const filter = this.voiceFilter(v, 'bandpass', 280, 1.8);
    const nenv = this.voiceGain(v, 0);
    noise.connect(filter);
    filter.connect(nenv);
    nenv.connect(dest);
    expEnvelope(nenv.gain, t, 0.035, 0.005, 0.13);

    // Distant muffled echo of the pipe resonance.
    const echoAt = t + 0.19;
    const echo = this.voiceOsc(v, 'sine', f * 0.92, echoAt, echoAt + 0.5);
    const elp = this.voiceFilter(v, 'lowpass', 220, 0.8);
    const eenv = this.voiceGain(v, 0);
    echo.connect(elp);
    elp.connect(eenv);
    eenv.connect(dest);
    expEnvelope(eenv.gain, echoAt, 0.045, 0.015, 0.32);
    if (v.endSource) this.scheduleRelease(v.endSource, v.endTime, v.nodes);
  }

  // ---------------------------------------------------------------------------
  // Music box and heartbeat
  // ---------------------------------------------------------------------------

  private createMusicBoxTone(
    when: number,
    midi: number,
    durationSeconds: number,
    amplitude: number,
    destination: AudioNode,
    pitch = 1,
    pan = 0,
  ): MusicBoxTone {
    const freq = midiToFreq(midi, pitch);
    const ring = clamp(durationSeconds * 1.8, 0.55, 1.4);
    const partials: Array<[OscillatorType, number, number, number]> = [
      ['sine', 1, 1.0, 1.0],
      ['triangle', 1, 0.34, 0.82],
      ['sine', 2.76, 0.11, 0.4],
      ['sine', 5.4, 0.055, 0.24],
    ];
    const nodes: AudioNode[] = [];
    const sources: AudioScheduledSourceNode[] = [];
    const panner = this.makePanner(pan);
    if (panner) {
      panner.connect(destination);
      nodes.push(panner);
    }
    const toneOut: AudioNode = panner ?? destination;
    let endTime = when;
    let endSource: AudioScheduledSourceNode | null = null;
    for (const [type, mult, level, decayFactor] of partials) {
      const decay = Math.max(0.05, ring * decayFactor);
      const stopAt = when + decay + 0.03;
      const osc = this.makeOsc(type, safeFreq(freq * mult), when, stopAt);
      const g = this.makeGain(0);
      osc.connect(g);
      g.connect(toneOut);
      g.gain.setValueAtTime(0.0001, when);
      g.gain.exponentialRampToValueAtTime(
        Math.max(0.0001, amplitude * level),
        when + 0.005,
      );
      g.gain.exponentialRampToValueAtTime(0.0001, when + decay);
      nodes.push(osc, g);
      sources.push(osc);
      if (stopAt >= endTime) {
        endTime = stopAt;
        endSource = osc;
      }
    }
    return {
      nodes,
      sources,
      endTime,
      endSource: endSource ?? sources[sources.length - 1],
    };
  }

  private musicTick(session: MusicSession): void {
    if (this.musicSession !== session) return;
    const ctx = this.ctx;
    if (!ctx || ctx.state === 'closed') return;
    try {
      const now = ctx.currentTime;
      const loopDuration = MUSIC_LOOP_BEATS * MUSIC_BEAT_SECONDS;
      if (session.loopStart < now - loopDuration) {
        session.loopStart = now + 0.1;
        session.index = 0;
        session.bassIndex = 0;
      }
      const scheduleNote = (note: LullabyNote, amplitude: number, pan: number): void => {
        const when = session.loopStart + note.beat * MUSIC_BEAT_SECONDS + musicRubato(note.beat);
        if (when < now - 0.15) return;
        const startAt = Math.max(when, now + 0.01);
        const tone = this.createMusicBoxTone(
          startAt,
          note.midi,
          note.dur * MUSIC_BEAT_SECONDS,
          amplitude,
          session.out,
          1,
          pan,
        );
        for (const node of tone.nodes) session.tracker.nodes.add(node);
        for (const src of tone.sources) session.tracker.sources.add(src);
        this.scheduleRelease(tone.endSource, tone.endTime, tone.nodes, session.tracker);
      };
      let guard = 0;
      while (guard++ < 96) {
        const melodyNote = session.index < LULLABY.length ? LULLABY[session.index] : null;
        const bassNote =
          session.bassIndex < LULLABY_BASS.length ? LULLABY_BASS[session.bassIndex] : null;
        if (!melodyNote && !bassNote) {
          session.index = 0;
          session.bassIndex = 0;
          session.loopStart += loopDuration;
          continue;
        }
        const melodyWhen = melodyNote
          ? session.loopStart + melodyNote.beat * MUSIC_BEAT_SECONDS + musicRubato(melodyNote.beat)
          : Infinity;
        const bassWhen = bassNote
          ? session.loopStart + bassNote.beat * MUSIC_BEAT_SECONDS + musicRubato(bassNote.beat)
          : Infinity;
        const nextWhen = Math.min(melodyWhen, bassWhen);
        if (nextWhen > now + MUSIC_LOOKAHEAD) break;
        if (melodyWhen <= bassWhen && melodyNote) {
          session.index++;
          // Light accent on phrase starts and a deterministic human touch on pan.
          const accent = melodyNote.beat % 4 === 0 ? 0.145 : 0.125;
          const pan = 0.18 * Math.sin((melodyNote.beat * Math.PI) / 4);
          scheduleNote(melodyNote, accent, pan);
        } else if (bassNote) {
          session.bassIndex++;
          scheduleNote(bassNote, 0.062, -0.12);
        }
      }
    } catch {
      // keep the loop alive
    }
  }

  private heartbeatTick(session: HeartbeatSession): void {
    if (this.heartbeatSession !== session) return;
    const ctx = this.ctx;
    if (!ctx || ctx.state === 'closed') return;
    try {
      const now = ctx.currentTime;
      const interval = 60 / session.bpm;
      if (session.nextBeatTime < now - 0.5) {
        session.nextBeatTime = now + 0.02;
      }
      let guard = 0;
      while (session.nextBeatTime < now + HEARTBEAT_LOOKAHEAD && guard++ < 8) {
        this.scheduleHeartbeatBeat(session, session.nextBeatTime);
        session.nextBeatTime += interval;
      }
    } catch {
      // keep the loop alive
    }
  }

  private scheduleHeartbeatBeat(session: HeartbeatSession, when: number): void {
    const interval = 60 / session.bpm;
    const gap = Math.min(0.2, interval * 0.32);
    const v = this.createVoice(when);
    const beat = (
      t: number,
      fStart: number,
      fEnd: number,
      peak: number,
      decay: number,
    ): void => {
      const osc = this.voiceOsc(v, 'sine', fStart, t, t + decay + 0.05);
      glide(osc.frequency, t, fStart, fEnd, decay * 0.75);
      const lp = this.voiceFilter(v, 'lowpass', 170, 0.7);
      const body = this.voiceOsc(v, 'triangle', fStart * 0.5, t, t + decay + 0.04);
      glide(body.frequency, t, fStart * 0.5, fEnd * 0.5, decay * 0.75);
      const bodyGain = this.voiceGain(v, 0.18);
      body.connect(bodyGain);
      bodyGain.connect(lp);
      const env = this.voiceGain(v, 0);
      osc.connect(lp);
      lp.connect(env);
      env.connect(session.out);
      env.gain.setValueAtTime(0.0001, t);
      env.gain.linearRampToValueAtTime(peak, t + 0.022);
      env.gain.exponentialRampToValueAtTime(0.0001, t + decay);
    };
    beat(when, 66, 42, 0.23, 0.21);
    beat(when + gap, 76, 48, 0.15, 0.18);
    for (const node of v.nodes) session.tracker.nodes.add(node);
    for (const src of v.sources) session.tracker.sources.add(src);
    if (v.endSource) {
      this.scheduleRelease(v.endSource, v.endTime, v.nodes, session.tracker);
    }
  }

  private tapeTick(session: TapeSession): void {
    if (this.tapeSession !== session) return;
    const ctx = this.ctx;
    if (!ctx || ctx.state === 'closed') return;
    try {
      const now = ctx.currentTime;
      if (session.nextCrackleAt < now - 0.5) session.nextCrackleAt = now + 0.05;
      let guard = 0;
      while (session.nextCrackleAt < now + TAPE_LOOKAHEAD && guard++ < 8) {
        this.scheduleTapeCrackle(session, session.nextCrackleAt);
        session.nextCrackleAt += 0.16 + Math.random() * 0.55;
      }
      if (session.nextToneAt < now - 0.5) session.nextToneAt = now + 0.1;
      guard = 0;
      while (session.nextToneAt < now + TAPE_LOOKAHEAD && guard++ < 4) {
        const midi = TAPE_NOTES[session.noteIndex % TAPE_NOTES.length];
        session.noteIndex += 1;
        const dur = 0.85 + (session.noteIndex % 3) * 0.16;
        this.scheduleTapeTone(session, session.nextToneAt, midi, dur);
        session.nextToneAt += 0.94;
      }
    } catch {
      // keep the tape alive even if one tick fails
    }
  }

  private scheduleTapeCrackle(session: TapeSession, t: number): void {
    const v = this.createVoice(t);
    const dur = 0.012 + Math.random() * 0.03;
    const noise = this.voiceNoise(v, t, t + dur + 0.02);
    const filter = this.voiceFilter(v, 'bandpass', 1300 + Math.random() * 2400, 2.4);
    const env = this.voiceGain(v, 0);
    noise.connect(filter);
    filter.connect(env);
    env.connect(session.out);
    expEnvelope(env.gain, t, 0.008 + Math.random() * 0.016, 0.002, dur);
    for (const node of v.nodes) session.tracker.nodes.add(node);
    for (const src of v.sources) session.tracker.sources.add(src);
    if (v.endSource) this.scheduleRelease(v.endSource, v.endTime, v.nodes, session.tracker);
  }

  private scheduleTapeTone(session: TapeSession, when: number, midi: number, dur: number): void {
    const v = this.createVoice(when);
    const f = midiToFreq(midi, 1);
    const wobble = f * 0.018;
    const osc = this.voiceOsc(v, 'triangle', f, when, when + dur + 0.22);
    osc.frequency.setValueAtTime(f, when);
    osc.frequency.linearRampToValueAtTime(f + wobble, when + dur * 0.5);
    osc.frequency.linearRampToValueAtTime(f - wobble * 0.6, when + dur);
    const sub = this.voiceOsc(v, 'sine', f * 0.5, when, when + dur + 0.2);
    const lp = this.voiceFilter(v, 'lowpass', 720, 0.9);
    const env = this.voiceGain(v, 0);
    osc.connect(lp);
    sub.connect(lp);
    lp.connect(env);
    env.connect(session.out);
    env.gain.setValueAtTime(0.0001, when);
    env.gain.linearRampToValueAtTime(0.055, when + 0.08);
    env.gain.exponentialRampToValueAtTime(0.038, when + Math.max(0.12, dur * 0.7));
    env.gain.exponentialRampToValueAtTime(0.0001, when + dur + 0.15);

    // Breathe-like ghostly swell under the note.
    const whisper = this.voiceNoise(v, when, when + dur + 0.08);
    const wf = this.voiceFilter(v, 'bandpass', 620, 4.5);
    const wg = this.voiceGain(v, 0);
    whisper.connect(wf);
    wf.connect(wg);
    wg.connect(session.out);
    wg.gain.setValueAtTime(0.0001, when);
    wg.gain.linearRampToValueAtTime(0.012, when + 0.15);
    wg.gain.exponentialRampToValueAtTime(0.0001, when + dur + 0.06);

    for (const node of v.nodes) session.tracker.nodes.add(node);
    for (const src of v.sources) session.tracker.sources.add(src);
    if (v.endSource) this.scheduleRelease(v.endSource, v.endTime, v.nodes, session.tracker);
  }

  // ---------------------------------------------------------------------------
  // Sound effects
  // ---------------------------------------------------------------------------

  private sfxOut(v: Voice, volume: number, pan: number): GainNode {
    const out = this.voiceGain(v, volume);
    const panner = this.makePanner(pan);
    if (panner) {
      v.nodes.push(panner);
      out.connect(panner);
      panner.connect(this.sfxBus!);
    } else {
      out.connect(this.sfxBus!);
    }
    return out;
  }

  private synthGiggle(
    v: Voice,
    t: number,
    volume: number,
    pitch: number,
    pan: number,
  ): void {
    const out = this.sfxOut(v, volume, pan);
    // Soft catch of breath before the first syllable.
    const inhale = this.voiceNoise(v, t - 0.01, t + 0.07);
    const inhaleF = this.voiceFilter(v, 'bandpass', 1800 * pitch, 1.2);
    const inhaleG = this.voiceGain(v, 0);
    inhale.connect(inhaleF);
    inhaleF.connect(inhaleG);
    inhaleG.connect(out);
    expEnvelope(inhaleG.gain, t, 0.018, 0.015, 0.055);

    const offsets = [0.02, 0.105, 0.185, 0.27, 0.365, 0.46, 0.57, 0.7];
    const freqs = [475, 525, 575, 610, 585, 620, 560, 485];
    const durs = [0.085, 0.08, 0.085, 0.08, 0.09, 0.085, 0.095, 0.12];
    const formantSets: ReadonlyArray<ReadonlyArray<readonly [number, number, number]>> = [
      [[820, 5, 0.8], [2050, 7, 0.45], [3100, 8, 0.18]],
      [[920, 5, 0.75], [2250, 7, 0.42], [3250, 8, 0.16]],
      [[760, 5, 0.85], [1950, 7, 0.46], [3000, 8, 0.18]],
    ];
    for (let i = 0; i < offsets.length; i++) {
      const t0 = t + offsets[i] + (i % 3 === 1 ? 0.008 : 0);
      const dur = durs[i];
      const f = freqs[i] * pitch * (1 + (Math.sin(i * 2.1) * 0.018));
      const amp = 0.07 * (i === 0 || i === offsets.length - 1 ? 0.82 : 1);
      const osc = this.voiceOsc(v, 'sawtooth', f, t0, t0 + dur + 0.05);
      glide(osc.frequency, t0, f * 1.14, f * 0.86, dur * 0.92);
      const sub = this.voiceOsc(v, 'triangle', f * 0.5, t0, t0 + dur + 0.04);
      glide(sub.frequency, t0, f * 0.57, f * 0.43, dur * 0.92);
      const env = this.voiceGain(v, 0);
      osc.connect(env);
      sub.connect(env);
      env.gain.setValueAtTime(0.0001, t0);
      env.gain.exponentialRampToValueAtTime(amp, t0 + 0.012);
      env.gain.exponentialRampToValueAtTime(amp * 0.55, t0 + dur * 0.55);
      env.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      this.routeVocal(
        v,
        env,
        out,
        formantSets[i % formantSets.length],
        pitch,
        0.26,
        2500,
      );
      const noise = this.voiceNoise(v, t0, t0 + dur + 0.01);
      const hp = this.voiceFilter(v, 'bandpass', 2400 * pitch, 1.3);
      const ng = this.voiceGain(v, 0);
      noise.connect(hp);
      hp.connect(ng);
      ng.connect(out);
      expEnvelope(ng.gain, t0, amp * 0.38, 0.008, dur * 0.8);
    }
  }

  private synthCry(v: Voice, t: number, volume: number, pitch: number, pan: number): void {
    const out = this.sfxOut(v, volume, pan);
    const dur = 1.72;
    const f0 = 355 * pitch;
    const osc = this.voiceOsc(v, 'triangle', f0, t, t + dur + 0.06);
    const saw = this.voiceOsc(v, 'sawtooth', f0, t, t + dur + 0.06);
    const sawLp = this.voiceFilter(v, 'lowpass', 1200 * pitch, 0.6);
    const sawG = this.voiceGain(v, 0.35);
    saw.connect(sawLp);
    sawLp.connect(sawG);

    for (const carrier of [osc, saw]) {
      const fq = carrier.frequency;
      fq.setValueAtTime(safeFreq(f0 * 0.88), t);
      fq.exponentialRampToValueAtTime(safeFreq(f0 * 1.25), t + 0.22);
      fq.exponentialRampToValueAtTime(safeFreq(f0 * 1.38), t + 0.42);
      fq.exponentialRampToValueAtTime(safeFreq(f0 * 1.05), t + 0.72);
      fq.exponentialRampToValueAtTime(safeFreq(f0 * 1.3), t + 0.96);
      fq.exponentialRampToValueAtTime(safeFreq(f0 * 1.12), t + 1.25);
      fq.exponentialRampToValueAtTime(safeFreq(f0 * 0.82), t + 1.66);
    }

    const lfo = this.voiceOsc(v, 'sine', 5.4, t, t + dur);
    const lfoGain = this.voiceGain(v, 8 * pitch);
    lfo.connect(lfoGain);
    lfoGain.connect(osc.frequency);
    lfoGain.connect(saw.frequency);

    const env = this.voiceGain(v, 0);
    osc.connect(env);
    sawG.connect(env);
    const eg = env.gain;
    eg.setValueAtTime(0.0001, t);
    eg.exponentialRampToValueAtTime(0.062, t + 0.14);
    eg.exponentialRampToValueAtTime(0.04, t + 0.36);
    eg.exponentialRampToValueAtTime(0.068, t + 0.55);
    eg.exponentialRampToValueAtTime(0.036, t + 0.82);
    eg.exponentialRampToValueAtTime(0.058, t + 1.06);
    eg.exponentialRampToValueAtTime(0.03, t + 1.36);
    eg.exponentialRampToValueAtTime(0.0001, t + 1.7);
    this.routeVocal(
      v,
      env,
      out,
      [
        [900, 3.5, 0.9],
        [2100, 5, 0.55],
        [3000, 7, 0.18],
      ],
      pitch,
      0.42,
      1700,
    );

    // Sobbing breath pulses riding the contour.
    const noise = this.voiceNoise(v, t, t + dur);
    const nf = this.voiceFilter(v, 'bandpass', 1450 * pitch, 1.1);
    const ne = this.voiceGain(v, 0);
    noise.connect(nf);
    nf.connect(ne);
    ne.connect(out);
    const ng = ne.gain;
    ng.setValueAtTime(0.0001, t);
    for (const [at, peak] of [
      [0.12, 0.024],
      [0.4, 0.012],
      [0.62, 0.026],
      [0.9, 0.012],
      [1.12, 0.022],
      [1.45, 0.008],
    ] as ReadonlyArray<readonly [number, number]>) {
      ng.linearRampToValueAtTime(peak, t + at);
      ng.exponentialRampToValueAtTime(0.0008, t + at + 0.16);
    }
    ng.exponentialRampToValueAtTime(0.0001, t + 1.7);
  }

  private synthCoo(v: Voice, t: number, volume: number, pitch: number, pan: number): void {
    const out = this.sfxOut(v, volume, pan);
    const dur = 0.95;
    const f0 = 290 * pitch;
    const osc = this.voiceOsc(v, 'triangle', f0, t, t + dur + 0.05);
    const sine = this.voiceOsc(v, 'sine', f0 * 1.002, t, t + dur + 0.05);
    const sineG = this.voiceGain(v, 0.5);
    sine.connect(sineG);
    for (const carrier of [osc, sine]) {
      const fq = carrier.frequency;
      fq.setValueAtTime(safeFreq(f0 * 0.9), t);
      fq.exponentialRampToValueAtTime(safeFreq(f0 * 1.08), t + 0.28);
      fq.exponentialRampToValueAtTime(safeFreq(f0 * 1.26), t + 0.5);
      fq.exponentialRampToValueAtTime(safeFreq(f0 * 0.98), t + 0.82);
    }

    const lfo = this.voiceOsc(v, 'sine', 4.1, t, t + dur);
    const lfoGain = this.voiceGain(v, 4 * pitch);
    lfo.connect(lfoGain);
    lfoGain.connect(osc.frequency);
    lfoGain.connect(sine.frequency);

    const env = this.voiceGain(v, 0);
    osc.connect(env);
    sineG.connect(env);
    env.gain.setValueAtTime(0.0001, t);
    env.gain.exponentialRampToValueAtTime(0.085, t + 0.16);
    env.gain.exponentialRampToValueAtTime(0.095, t + 0.5);
    env.gain.exponentialRampToValueAtTime(0.0001, t + 0.92);
    this.routeVocal(
      v,
      env,
      out,
      [
        [560, 3, 1],
        [1180, 5, 0.36],
        [2550, 7, 0.07],
      ],
      pitch,
      0.5,
      1650,
    );
    const breath = this.voiceNoise(v, t, t + 0.85);
    const bf = this.voiceFilter(v, 'bandpass', 900 * pitch, 1.1);
    const bg = this.voiceGain(v, 0);
    breath.connect(bf);
    bf.connect(bg);
    bg.connect(out);
    expEnvelope(bg.gain, t, 0.014, 0.12, 0.6);
  }

  private synthGrab(v: Voice, t: number, volume: number, pitch: number, pan: number): void {
    const out = this.sfxOut(v, volume, pan);
    const noise = this.voiceNoise(v, t, t + 0.26);
    const filter = this.voiceFilter(v, 'bandpass', 1600 * pitch, 2);
    filter.frequency.setValueAtTime(safeFreq(1400 * pitch), t);
    filter.frequency.exponentialRampToValueAtTime(safeFreq(2700 * pitch), t + 0.08);
    filter.frequency.exponentialRampToValueAtTime(safeFreq(1650 * pitch), t + 0.22);
    const env = this.voiceGain(v, 0);
    noise.connect(filter);
    filter.connect(env);
    env.connect(out);
    expEnvelope(env.gain, t, 0.09, 0.018, 0.2);

    const fabric = this.voiceNoise(v, t, t + 0.2);
    const flp = this.voiceFilter(v, 'lowpass', 650 * pitch, 0.8);
    const fg = this.voiceGain(v, 0);
    fabric.connect(flp);
    flp.connect(fg);
    fg.connect(out);
    expEnvelope(fg.gain, t, 0.035, 0.02, 0.14);

    const squeak = this.voiceOsc(v, 'sine', 1020 * pitch, t, t + 0.21);
    squeak.frequency.setValueAtTime(safeFreq(1020 * pitch), t);
    squeak.frequency.exponentialRampToValueAtTime(safeFreq(1460 * pitch), t + 0.06);
    squeak.frequency.exponentialRampToValueAtTime(safeFreq(1120 * pitch), t + 0.15);
    const senv = this.voiceGain(v, 0);
    squeak.connect(senv);
    senv.connect(out);
    expEnvelope(senv.gain, t, 0.028, 0.014, 0.14);
  }

  private synthRelease(v: Voice, t: number, volume: number, pitch: number, pan: number): void {
    const out = this.sfxOut(v, volume, pan);
    const noise = this.voiceNoise(v, t, t + 0.3);
    const filter = this.voiceFilter(v, 'lowpass', 1000 * pitch, 0.85);
    filter.frequency.setValueAtTime(safeFreq(1000 * pitch), t);
    filter.frequency.exponentialRampToValueAtTime(safeFreq(380 * pitch), t + 0.25);
    const env = this.voiceGain(v, 0);
    noise.connect(filter);
    filter.connect(env);
    env.connect(out);
    expEnvelope(env.gain, t, 0.055, 0.024, 0.24);

    const osc = this.voiceOsc(v, 'sine', 600 * pitch, t, t + 0.27);
    glide(osc.frequency, t, 640 * pitch, 310 * pitch, 0.2);
    const oenv = this.voiceGain(v, 0);
    osc.connect(oenv);
    oenv.connect(out);
    expEnvelope(oenv.gain, t, 0.032, 0.02, 0.2);

    const puff = this.voiceNoise(v, t, t + 0.18);
    const hp = this.voiceFilter(v, 'bandpass', 2100 * pitch, 0.9);
    const pg = this.voiceGain(v, 0);
    puff.connect(hp);
    hp.connect(pg);
    pg.connect(out);
    expEnvelope(pg.gain, t, 0.012, 0.02, 0.12);
  }

  private synthTickle(v: Voice, t: number, volume: number, pitch: number, pan: number): void {
    const out = this.sfxOut(v, volume, pan);
    const offsets = [0, 0.07, 0.14, 0.21, 0.285, 0.36, 0.44];
    const freqs = [1460, 1740, 1590, 1920, 1660, 1860, 1520];
    for (let i = 0; i < offsets.length; i++) {
      const t0 = t + offsets[i];
      const f = freqs[i] * pitch * (1 + Math.sin(i * 1.7) * 0.02);
      const osc = this.voiceOsc(v, i % 2 === 0 ? 'triangle' : 'sine', f, t0, t0 + 0.11);
      osc.frequency.setValueAtTime(safeFreq(f), t0);
      osc.frequency.exponentialRampToValueAtTime(safeFreq(f * 1.16), t0 + 0.022);
      osc.frequency.exponentialRampToValueAtTime(safeFreq(f * 0.9), t0 + 0.06);
      const env = this.voiceGain(v, 0);
      osc.connect(env);
      env.connect(out);
      expEnvelope(env.gain, t0, 0.027, 0.006, 0.06);
      const noise = this.voiceNoise(v, t0, t0 + 0.045);
      const nf = this.voiceFilter(v, 'bandpass', f * 1.35, 2);
      const ng = this.voiceGain(v, 0);
      noise.connect(nf);
      nf.connect(ng);
      ng.connect(out);
      expEnvelope(ng.gain, t0, 0.011, 0.004, 0.035);
    }
  }

  private synthGasp(v: Voice, t: number, volume: number, pitch: number, pan: number): void {
    const out = this.sfxOut(v, volume, pan);
    const noise = this.voiceNoise(v, t, t + 0.52);
    const filter = this.voiceFilter(v, 'bandpass', 480 * pitch, 1.4);
    filter.frequency.setValueAtTime(safeFreq(460 * pitch), t);
    filter.frequency.exponentialRampToValueAtTime(safeFreq(2400 * pitch), t + 0.2);
    filter.frequency.exponentialRampToValueAtTime(safeFreq(1500 * pitch), t + 0.38);
    const env = this.voiceGain(v, 0);
    noise.connect(filter);
    filter.connect(env);
    env.connect(out);
    const eg = env.gain;
    eg.setValueAtTime(0.0001, t);
    eg.exponentialRampToValueAtTime(0.08, t + 0.07);
    eg.exponentialRampToValueAtTime(0.05, t + 0.22);
    eg.exponentialRampToValueAtTime(0.0001, t + 0.48);

    const osc = this.voiceOsc(v, 'sawtooth', 470 * pitch, t + 0.02, t + 0.27);
    osc.frequency.setValueAtTime(safeFreq(470 * pitch), t + 0.02);
    osc.frequency.exponentialRampToValueAtTime(safeFreq(820 * pitch), t + 0.1);
    osc.frequency.exponentialRampToValueAtTime(safeFreq(600 * pitch), t + 0.22);
    const oenv = this.voiceGain(v, 0);
    osc.connect(oenv);
    oenv.gain.setValueAtTime(0.0001, t + 0.02);
    oenv.gain.exponentialRampToValueAtTime(0.05, t + 0.045);
    oenv.gain.exponentialRampToValueAtTime(0.0001, t + 0.23);
    this.routeVocal(
      v,
      oenv,
      out,
      [
        [1050, 5, 0.8],
        [2350, 6, 0.4],
        [3300, 7, 0.12],
      ],
      pitch,
      0.28,
      2100,
    );
  }

  /** Original procedural foley for chapter II/III (no samples, no network). */
  private synthNightSfx(
    v: Voice,
    t: number,
    volume: number,
    pitch: number,
    pan: number,
    name: SfxName,
  ): void {
    const out = this.sfxOut(v, volume, pan);
    const burst = (
      at: number,
      dur: number,
      center: number,
      q: number,
      peak: number,
      type: BiquadFilterType = 'bandpass',
      attack = 0.005,
    ): void => {
      const noise = this.voiceNoise(v, at, at + dur + 0.02);
      const filter = this.voiceFilter(v, type, center * pitch, q);
      const env = this.voiceGain(v, 0);
      noise.connect(filter);
      filter.connect(env);
      env.connect(out);
      expEnvelope(env.gain, at, peak, attack, dur);
    };
    const tone = (
      at: number,
      dur: number,
      from: number,
      to: number,
      peak: number,
      type: OscillatorType = 'sine',
    ): void => {
      const osc = this.voiceOsc(v, type, from * pitch, at, at + dur + 0.03);
      glide(osc.frequency, at, from * pitch, to * pitch, dur);
      const env = this.voiceGain(v, 0);
      osc.connect(env);
      env.connect(out);
      expEnvelope(env.gain, at, peak, 0.006, dur);
    };
    const knock = (at: number, frequency: number, dur: number, peak: number): void => {
      tone(at, dur, frequency, frequency * 0.55, peak);
      burst(at, dur * 0.45, frequency * 2.2, 1.1, peak * 0.42, 'lowpass', 0.003);
    };
    switch (name) {
      case 'nail':
        burst(t, 0.045, 4100, 2.2, 0.16, 'bandpass', 0.002);
        burst(t + 0.18, 0.06, 3300, 1.5, 0.12, 'bandpass', 0.004);
        burst(t + 0.42, 0.09, 2600, 1.2, 0.1, 'bandpass', 0.005);
        break;
      case 'nanny-step':
        knock(t, 68, 0.2, 0.24);
        burst(t + 0.02, 0.12, 520, 0.9, 0.06, 'lowpass', 0.012);
        break;
      case 'shush':
        burst(t, 0.62, 2800, 1.2, 0.15, 'bandpass', 0.08);
        burst(t + 0.48, 0.5, 3200, 1.4, 0.11, 'bandpass', 0.07);
        break;
      case 'printer': {
        for (let i = 0; i < 13; i += 1) {
          const at = t + i * 0.07;
          tone(at, 0.025, 150 + (i % 3) * 18, 120, 0.045, 'square');
          burst(at, 0.03, 1800 + (i % 2) * 400, 1.5, 0.035, 'bandpass', 0.002);
        }
        tone(t + 0.15, 0.85, 46, 42, 0.045, 'sawtooth');
        break;
      }
      case 'clap':
        burst(t, 0.11, 1400, 0.7, 0.22, 'lowpass', 0.002);
        burst(t + 0.16, 0.1, 1250, 0.7, 0.17, 'lowpass', 0.002);
        break;
      case 'snore': {
        const osc = this.voiceOsc(v, 'sawtooth', 49 * pitch, t, t + 1.1);
        const lp = this.voiceFilter(v, 'lowpass', 170 * pitch, 1.1);
        const env = this.voiceGain(v, 0);
        const lfo = this.makeOsc('sine', 5.2, t, t + 1.15);
        const lfoGain = this.makeGain(0.035);
        this.nodes.add(lfoGain);
        lfo.connect(lfoGain);
        lfoGain.connect(env.gain);
        osc.connect(lp);
        lp.connect(env);
        env.connect(out);
        env.gain.setValueAtTime(0.0001, t);
        env.gain.exponentialRampToValueAtTime(0.12, t + 0.25);
        env.gain.exponentialRampToValueAtTime(0.0001, t + 1.05);
        burst(t + 0.08, 0.85, 240, 1.6, 0.06, 'bandpass', 0.2);
        break;
      }
      case 'knock-1':
        knock(t, 82, 0.2, 0.28);
        break;
      case 'knock-2':
        knock(t, 97, 0.17, 0.26);
        break;
      case 'knock-3':
        knock(t, 71, 0.23, 0.3);
        break;
      case 'knock-4':
        knock(t, 63, 0.28, 0.34);
        burst(t + 0.08, 0.25, 190, 1.0, 0.08, 'lowpass', 0.02);
        break;
      case 'error':
        tone(t, 0.11, 196, 180, 0.08, 'square');
        tone(t + 0.13, 0.16, 155, 120, 0.075, 'square');
        break;
      case 'rug':
        burst(t, 0.38, 420, 0.7, 0.16, 'lowpass', 0.04);
        burst(t + 0.12, 0.32, 1600, 1.1, 0.07, 'bandpass', 0.06);
        break;
      case 'eye-pop':
        tone(t, 0.13, 480, 170, 0.12, 'triangle');
        burst(t + 0.04, 0.1, 2200, 1.8, 0.07, 'bandpass', 0.003);
        break;
      case 'zip':
        for (let i = 0; i < 8; i += 1) {
          burst(t + i * 0.035, 0.04, 1800 + i * 160, 2.4, 0.055, 'bandpass', 0.002);
        }
        break;
      case 'peephole-click':
        burst(t, 0.05, 900, 1.2, 0.18, 'bandpass', 0.003);
        tone(t + 0.02, 0.12, 180, 110, 0.07, 'sine');
        burst(t + 0.06, 0.18, 420, 0.9, 0.06, 'lowpass', 0.01);
        break;
      case 'intercom':
        tone(t, 0.16, 660, 660, 0.07, 'square');
        tone(t + 0.22, 0.26, 440, 440, 0.065, 'square');
        burst(t, 0.3, 1900, 1.4, 0.025, 'bandpass', 0.03);
        break;
      case 'click':
        burst(t, 0.035, 2500, 2.1, 0.12, 'bandpass', 0.002);
        tone(t + 0.01, 0.05, 900, 600, 0.025, 'square');
        break;
      case 'door-close':
        knock(t, 58, 0.26, 0.3);
        burst(t + 0.04, 0.35, 520, 0.8, 0.1, 'lowpass', 0.015);
        break;
      case 'bang':
        knock(t, 46, 0.34, 0.38);
        burst(t + 0.02, 0.4, 900, 0.8, 0.16, 'lowpass', 0.004);
        break;
      default:
        break;
    }
  }

  private synthPaper(v: Voice, t: number, volume: number, pitch: number, pan: number): void {
    const out = this.sfxOut(v, volume, pan);
    const offsets = [0, 0.045, 0.085, 0.14, 0.18, 0.235, 0.29, 0.345];
    const centers = [2300, 3300, 1850, 3750, 2700, 3450, 2100, 3050];
    const durs = [0.065, 0.055, 0.075, 0.05, 0.07, 0.055, 0.08, 0.075];
    for (let i = 0; i < offsets.length; i++) {
      const t0 = t + offsets[i];
      const dur = durs[i];
      const noise = this.voiceNoise(v, t0, t0 + dur + 0.02);
      const filter = this.voiceFilter(v, 'bandpass', centers[i] * pitch, 1.3);
      const env = this.voiceGain(v, 0);
      noise.connect(filter);
      filter.connect(env);
      env.connect(out);
      expEnvelope(env.gain, t0, 0.052 + (i % 2) * 0.022, 0.01, dur);
    }
    const low = this.voiceNoise(v, t, t + 0.3);
    const lf = this.voiceFilter(v, 'bandpass', 720 * pitch, 0.9);
    const lg = this.voiceGain(v, 0);
    low.connect(lf);
    lf.connect(lg);
    lg.connect(out);
    expEnvelope(lg.gain, t, 0.02, 0.04, 0.24);
    const bed = this.voiceNoise(v, t, t + 0.46);
    const hp = this.voiceFilter(v, 'highpass', 2800 * pitch, 0.7);
    const bedGain = this.voiceGain(v, 0);
    bed.connect(hp);
    hp.connect(bedGain);
    bedGain.connect(out);
    expEnvelope(bedGain.gain, t, 0.02, 0.05, 0.38);
  }

  private synthLamp(v: Voice, t: number, volume: number, pitch: number, pan: number): void {
    const out = this.sfxOut(v, volume, pan);
    const clicks = [0, 0.075];
    for (let i = 0; i < clicks.length; i++) {
      const t0 = t + clicks[i];
      const noise = this.voiceNoise(v, t0, t0 + 0.06);
      const hp = this.voiceFilter(v, 'highpass', 2800 * pitch, 0.8);
      const env = this.voiceGain(v, 0);
      noise.connect(hp);
      hp.connect(env);
      env.connect(out);
      expEnvelope(env.gain, t0, i === 0 ? 0.13 : 0.075, 0.002, 0.026);
    }
    // Fine filament ping and a short warm buzz.
    const ping = this.voiceOsc(v, 'sine', 2350 * pitch, t + 0.02, t + 0.2);
    ping.frequency.setValueAtTime(safeFreq(2350 * pitch), t + 0.02);
    ping.frequency.exponentialRampToValueAtTime(safeFreq(1850 * pitch), t + 0.16);
    const pe = this.voiceGain(v, 0);
    ping.connect(pe);
    pe.connect(out);
    expEnvelope(pe.gain, t + 0.02, 0.015, 0.006, 0.14);

    const buzz = this.voiceOsc(v, 'sawtooth', 100 * pitch, t + 0.005, t + 0.4);
    const bp = this.voiceFilter(v, 'bandpass', 420 * pitch, 1.3);
    const benv = this.voiceGain(v, 0);
    buzz.connect(bp);
    bp.connect(benv);
    benv.connect(out);
    benv.gain.setValueAtTime(0.0001, t + 0.005);
    benv.gain.exponentialRampToValueAtTime(0.038, t + 0.035);
    benv.gain.exponentialRampToValueAtTime(0.0001, t + 0.36);

    const hum = this.voiceOsc(v, 'sine', 50 * pitch, t + 0.005, t + 0.38);
    const henv = this.voiceGain(v, 0);
    hum.connect(henv);
    henv.connect(out);
    henv.gain.setValueAtTime(0.0001, t + 0.005);
    henv.gain.exponentialRampToValueAtTime(0.024, t + 0.045);
    henv.gain.exponentialRampToValueAtTime(0.0001, t + 0.34);
  }

  private synthDoor(v: Voice, t: number, volume: number, pitch: number, pan: number): void {
    const out = this.sfxOut(v, volume, pan);
    const creakTime = 0.82;
    const osc = this.voiceOsc(v, 'sawtooth', 85 * pitch, t, t + creakTime + 0.1);
    const osc2 = this.voiceOsc(v, 'sawtooth', 86.8 * pitch, t, t + creakTime + 0.1);
    for (const carrier of [osc, osc2]) {
      carrier.frequency.setValueAtTime(safeFreq(85 * pitch), t);
      carrier.frequency.exponentialRampToValueAtTime(safeFreq(130 * pitch), t + 0.15);
      carrier.frequency.exponentialRampToValueAtTime(safeFreq(105 * pitch), t + 0.32);
      carrier.frequency.exponentialRampToValueAtTime(safeFreq(150 * pitch), t + 0.52);
      carrier.frequency.exponentialRampToValueAtTime(safeFreq(112 * pitch), t + 0.76);
    }
    const lfo = this.voiceOsc(v, 'sine', 12.5, t, t + creakTime);
    const lfoGain = this.voiceGain(v, 8 * pitch);
    lfo.connect(lfoGain);
    lfoGain.connect(osc.frequency);
    lfoGain.connect(osc2.frequency);

    const env = this.voiceGain(v, 0);
    osc.connect(env);
    const o2g = this.voiceGain(v, 0.6);
    osc2.connect(o2g);
    o2g.connect(env);
    env.gain.setValueAtTime(0.0001, t);
    env.gain.exponentialRampToValueAtTime(0.055, t + 0.09);
    env.gain.exponentialRampToValueAtTime(0.042, t + 0.5);
    env.gain.exponentialRampToValueAtTime(0.0001, t + creakTime);
    const bp1 = this.voiceFilter(v, 'bandpass', 780 * pitch, 9);
    bp1.frequency.setValueAtTime(safeFreq(700 * pitch), t);
    bp1.frequency.exponentialRampToValueAtTime(safeFreq(1100 * pitch), t + creakTime);
    const g1 = this.voiceGain(v, 0.85);
    env.connect(bp1);
    bp1.connect(g1);
    g1.connect(out);
    const bp2 = this.voiceFilter(v, 'bandpass', 1650 * pitch, 11);
    const g2 = this.voiceGain(v, 0.45);
    env.connect(bp2);
    bp2.connect(g2);
    g2.connect(out);
    const lp = this.voiceFilter(v, 'lowpass', 2300 * pitch, 0.7);
    const lg = this.voiceGain(v, 0.2);
    env.connect(lp);
    lp.connect(lg);
    lg.connect(out);

    const noise = this.voiceNoise(v, t, t + creakTime);
    const hp = this.voiceFilter(v, 'highpass', 1100 * pitch, 0.8);
    const nenv = this.voiceGain(v, 0);
    noise.connect(hp);
    hp.connect(nenv);
    nenv.connect(out);
    expEnvelope(nenv.gain, t, 0.014, 0.1, 0.65);

    const thudAt = t + 0.82;
    const thud = this.voiceOsc(v, 'sine', 82 * pitch, thudAt, thudAt + 0.45);
    glide(thud.frequency, thudAt, 82 * pitch, 40 * pitch, 0.18);
    const tenv = this.voiceGain(v, 0);
    thud.connect(tenv);
    tenv.connect(out);
    expEnvelope(tenv.gain, thudAt, 0.19, 0.01, 0.33);
    const tn = this.voiceNoise(v, thudAt, thudAt + 0.26);
    const tlp = this.voiceFilter(v, 'lowpass', 220 * pitch, 0.8);
    const tng = this.voiceGain(v, 0);
    tn.connect(tlp);
    tlp.connect(tng);
    tng.connect(out);
    expEnvelope(tng.gain, thudAt, 0.08, 0.008, 0.19);
  }

  private synthMusicBoxPhrase(
    v: Voice,
    t: number,
    volume: number,
    pitch: number,
    pan: number,
  ): void {
    const out = this.sfxOut(v, volume, pan);
    void pan;
    const phrase = [69, 72, 71, 69, 64, 67, 69, 76];
    const step = 0.16;
    for (let i = 0; i < phrase.length; i++) {
      const when = t + i * step;
      const tone = this.createMusicBoxTone(
        when,
        phrase[i],
        0.22,
        0.105,
        out,
        pitch,
        0.12 * Math.sin(i * 0.9),
      );
      this.addToneToVoice(v, tone);
    }
    for (const [midi, at] of [
      [45, 0],
      [40, 0.64],
    ] as ReadonlyArray<readonly [number, number]>) {
      const tone = this.createMusicBoxTone(t + at, midi, 0.8, 0.055, out, pitch, 0);
      this.addToneToVoice(v, tone);
    }
  }

  private synthThud(v: Voice, t: number, volume: number, pitch: number, pan: number): void {
    const out = this.sfxOut(v, volume, pan);
    const osc = this.voiceOsc(v, 'sine', 90 * pitch, t, t + 0.55);
    glide(osc.frequency, t, 92 * pitch, 36 * pitch, 0.2);
    const env = this.voiceGain(v, 0);
    osc.connect(env);
    env.connect(out);
    expEnvelope(env.gain, t, 0.3, 0.008, 0.38);

    const body = this.voiceOsc(v, 'triangle', 54 * pitch, t, t + 0.32);
    const blp = this.voiceFilter(v, 'lowpass', 180, 0.7);
    const benv = this.voiceGain(v, 0);
    body.connect(blp);
    blp.connect(benv);
    benv.connect(out);
    expEnvelope(benv.gain, t, 0.09, 0.01, 0.22);

    const noise = this.voiceNoise(v, t, t + 0.38);
    const lp = this.voiceFilter(v, 'lowpass', 250 * pitch, 0.8);
    const nenv = this.voiceGain(v, 0);
    noise.connect(lp);
    lp.connect(nenv);
    nenv.connect(out);
    expEnvelope(nenv.gain, t, 0.085, 0.006, 0.22);
  }

  private synthSuccess(v: Voice, t: number, volume: number, pitch: number, pan: number): void {
    const out = this.sfxOut(v, volume, pan);
    const chord = [60, 64, 67, 72];
    for (let i = 0; i < chord.length; i++) {
      const when = t + i * 0.045;
      const freq = midiToFreq(chord[i], pitch);
      const sine = this.voiceOsc(v, 'sine', freq, when, t + 1.6);
      const senv = this.voiceGain(v, 0);
      sine.connect(senv);
      senv.connect(out);
      senv.gain.setValueAtTime(0.0001, when);
      senv.gain.exponentialRampToValueAtTime(0.064, when + 0.12);
      senv.gain.exponentialRampToValueAtTime(0.0001, when + 1.36);

      const tri = this.voiceOsc(v, 'triangle', freq * 0.996, when, t + 1.5);
      const lp = this.voiceFilter(v, 'lowpass', 1500 * pitch, 0.7);
      const tenv = this.voiceGain(v, 0);
      tri.connect(lp);
      lp.connect(tenv);
      tenv.connect(out);
      tenv.gain.setValueAtTime(0.0001, when);
      tenv.gain.exponentialRampToValueAtTime(0.02, when + 0.18);
      tenv.gain.exponentialRampToValueAtTime(0.0001, when + 1.26);

      // Soft octave shimmer above the chord.
      const shimmer = this.voiceOsc(v, 'sine', freq * 2, when + 0.02, t + 1.25);
      const sheenv = this.voiceGain(v, 0);
      shimmer.connect(sheenv);
      sheenv.connect(out);
      sheenv.gain.setValueAtTime(0.0001, when + 0.02);
      sheenv.gain.exponentialRampToValueAtTime(0.012, when + 0.16);
      sheenv.gain.exponentialRampToValueAtTime(0.0001, when + 1.1);
    }
  }

  /** Very soft concrete footstep: low thump plus quiet band-limited sole shuffle. */
  private synthFootstep(v: Voice, t: number, volume: number, pitch: number, pan: number): void {
    const out = this.sfxOut(v, volume, pan);
    // Low-frequency thump (~60–90 Hz, ~60 ms).
    const thump = this.voiceOsc(v, 'sine', 78 * pitch, t, t + 0.085);
    glide(thump.frequency, t, 82 * pitch, 58 * pitch, 0.055);
    const thumpEnv = this.voiceGain(v, 0);
    thump.connect(thumpEnv);
    thumpEnv.connect(out);
    thumpEnv.gain.setValueAtTime(0.0001, t);
    thumpEnv.gain.exponentialRampToValueAtTime(0.18, t + 0.007);
    thumpEnv.gain.exponentialRampToValueAtTime(0.0001, t + 0.07);

    const body = this.voiceOsc(v, 'triangle', 62 * pitch, t, t + 0.075);
    const bodyLp = this.voiceFilter(v, 'lowpass', 170 * pitch, 0.7);
    const bodyEnv = this.voiceGain(v, 0);
    body.connect(bodyLp);
    bodyLp.connect(bodyEnv);
    bodyEnv.connect(out);
    expEnvelope(bodyEnv.gain, t, 0.06, 0.009, 0.055);

    // Soft sole shuffle, kept narrow and quiet.
    const scuff = this.voiceNoise(v, t + 0.01, t + 0.13);
    const scuffBp = this.voiceFilter(v, 'bandpass', 820 * pitch, 0.85);
    scuffBp.frequency.setValueAtTime(safeFreq(700 * pitch), t + 0.01);
    scuffBp.frequency.exponentialRampToValueAtTime(safeFreq(1050 * pitch), t + 0.065);
    const scuffEnv = this.voiceGain(v, 0);
    scuff.connect(scuffBp);
    scuffBp.connect(scuffEnv);
    scuffEnv.connect(out);
    expEnvelope(scuffEnv.gain, t + 0.01, 0.024, 0.02, 0.085);

    // Barely-there low noise floor glues the step into the concrete room.
    const grit = this.voiceNoise(v, t, t + 0.07);
    const gritLp = this.voiceFilter(v, 'lowpass', 230 * pitch, 0.7);
    const gritEnv = this.voiceGain(v, 0);
    grit.connect(gritLp);
    gritLp.connect(gritEnv);
    gritEnv.connect(out);
    expEnvelope(gritEnv.gain, t, 0.03, 0.006, 0.05);
  }

  /** Soft sleepy yawn: opening vowel glide with a long breathy exhale. */
  private synthYawn(v: Voice, t: number, volume: number, pitch: number, pan: number): void {
    const out = this.sfxOut(v, volume, pan);
    const dur = 1.55;
    const f0 = 205 * pitch;
    const osc = this.voiceOsc(v, 'triangle', f0, t, t + dur + 0.05);
    const sub = this.voiceOsc(v, 'sine', f0 * 0.5, t, t + dur + 0.05);
    for (const carrier of [osc, sub]) {
      const fq = carrier.frequency;
      const base = carrier === osc ? f0 : f0 * 0.5;
      fq.setValueAtTime(safeFreq(base * 0.8), t);
      fq.exponentialRampToValueAtTime(safeFreq(base * 1.12), t + 0.42);
      fq.exponentialRampToValueAtTime(safeFreq(base * 1.22), t + 0.72);
      fq.exponentialRampToValueAtTime(safeFreq(base * 0.74), t + 1.42);
    }
    const subGain = this.voiceGain(v, 0.35);
    sub.connect(subGain);
    const env = this.voiceGain(v, 0);
    osc.connect(env);
    subGain.connect(env);
    const eg = env.gain;
    eg.setValueAtTime(0.0001, t);
    eg.exponentialRampToValueAtTime(0.055, t + 0.3);
    eg.exponentialRampToValueAtTime(0.075, t + 0.72);
    eg.exponentialRampToValueAtTime(0.032, t + 1.05);
    eg.exponentialRampToValueAtTime(0.0001, t + 1.48);
    this.routeVocal(
      v,
      env,
      out,
      [
        [540, 2.4, 1],
        [1120, 3.6, 0.42],
        [2380, 5, 0.08],
      ],
      pitch,
      0.45,
      1500,
    );
    // Long opening inhale and relaxed sigh.
    const inhale = this.voiceNoise(v, t, t + 1.5);
    const inFilter = this.voiceFilter(v, 'bandpass', 760 * pitch, 1.1);
    inFilter.frequency.setValueAtTime(safeFreq(540 * pitch), t);
    inFilter.frequency.exponentialRampToValueAtTime(safeFreq(1100 * pitch), t + 0.55);
    inFilter.frequency.exponentialRampToValueAtTime(safeFreq(520 * pitch), t + 1.35);
    const inGain = this.voiceGain(v, 0);
    inhale.connect(inFilter);
    inFilter.connect(inGain);
    inGain.connect(out);
    inGain.gain.setValueAtTime(0.0001, t);
    inGain.gain.exponentialRampToValueAtTime(0.02, t + 0.42);
    inGain.gain.exponentialRampToValueAtTime(0.014, t + 0.95);
    inGain.gain.exponentialRampToValueAtTime(0.0001, t + 1.45);
  }

  /** Quiet sleepy murmur: two soft vowel syllables. */
  private synthMurmur(v: Voice, t: number, volume: number, pitch: number, pan: number): void {
    const out = this.sfxOut(v, volume, pan);
    const syllables = [
      { at: 0, dur: 0.34, f: 228 },
      { at: 0.42, dur: 0.4, f: 205 },
    ];
    for (let i = 0; i < syllables.length; i += 1) {
      const s = syllables[i];
      const t0 = t + s.at;
      const f0 = s.f * pitch;
      const osc = this.voiceOsc(v, 'triangle', f0, t0, t0 + s.dur + 0.06);
      osc.frequency.setValueAtTime(safeFreq(f0 * 0.92), t0);
      osc.frequency.exponentialRampToValueAtTime(safeFreq(f0 * 1.05), t0 + s.dur * 0.5);
      osc.frequency.exponentialRampToValueAtTime(safeFreq(f0 * 0.84), t0 + s.dur);
      const env = this.voiceGain(v, 0);
      osc.connect(env);
      env.gain.setValueAtTime(0.0001, t0);
      env.gain.exponentialRampToValueAtTime(0.045, t0 + 0.09);
      env.gain.exponentialRampToValueAtTime(0.03, t0 + s.dur * 0.55);
      env.gain.exponentialRampToValueAtTime(0.0001, t0 + s.dur);
      this.routeVocal(
        v,
        env,
        out,
        [
          [380 + i * 40, 2.6, 1],
          [880 + i * 60, 4, 0.35],
          [2200, 5, 0.05],
        ],
        pitch,
        0.35,
        1200,
      );
      const breath = this.voiceNoise(v, t0, t0 + s.dur + 0.05);
      const bf = this.voiceFilter(v, 'bandpass', 900 * pitch, 1.2);
      const bg = this.voiceGain(v, 0);
      breath.connect(bf);
      bf.connect(bg);
      bg.connect(out);
      expEnvelope(bg.gain, t0, 0.01, 0.07, s.dur * 0.8);
    }
  }

  /** Blanket pulled up: soft cloth swish plus a gentle settling pat. */
  private synthTuck(v: Voice, t: number, volume: number, pitch: number, pan: number): void {
    const out = this.sfxOut(v, volume, pan);
    const swish = this.voiceNoise(v, t, t + 0.95);
    const bp = this.voiceFilter(v, 'bandpass', 900 * pitch, 0.9);
    bp.frequency.setValueAtTime(safeFreq(620 * pitch), t);
    bp.frequency.exponentialRampToValueAtTime(safeFreq(1650 * pitch), t + 0.35);
    bp.frequency.exponentialRampToValueAtTime(safeFreq(760 * pitch), t + 0.85);
    const env = this.voiceGain(v, 0);
    swish.connect(bp);
    bp.connect(env);
    env.connect(out);
    env.gain.setValueAtTime(0.0001, t);
    env.gain.exponentialRampToValueAtTime(0.075, t + 0.22);
    env.gain.exponentialRampToValueAtTime(0.05, t + 0.5);
    env.gain.exponentialRampToValueAtTime(0.0001, t + 0.92);
    // Second softer fold layer.
    const fold = this.voiceNoise(v, t + 0.16, t + 0.78);
    const lp = this.voiceFilter(v, 'lowpass', 520 * pitch, 0.8);
    const fg = this.voiceGain(v, 0);
    fold.connect(lp);
    lp.connect(fg);
    fg.connect(out);
    expEnvelope(fg.gain, t + 0.16, 0.04, 0.16, 0.46);
    // Settling pat on the blanket.
    const patAt = t + 0.62;
    const pat = this.voiceOsc(v, 'sine', 92 * pitch, patAt, patAt + 0.28);
    glide(pat.frequency, patAt, 98 * pitch, 58 * pitch, 0.14);
    const pg = this.voiceGain(v, 0);
    pat.connect(pg);
    pg.connect(out);
    expEnvelope(pg.gain, patAt, 0.09, 0.012, 0.2);
  }

  /** Quiet asleep breathing swell (played sparsely by the game). */
  private synthBreath(v: Voice, t: number, volume: number, pitch: number, pan: number): void {
    const out = this.sfxOut(v, volume, pan);
    const inhale = this.voiceNoise(v, t, t + 0.7);
    const inF = this.voiceFilter(v, 'bandpass', 520 * pitch, 0.9);
    inF.frequency.setValueAtTime(safeFreq(420 * pitch), t);
    inF.frequency.exponentialRampToValueAtTime(safeFreq(720 * pitch), t + 0.6);
    const inG = this.voiceGain(v, 0);
    inhale.connect(inF);
    inF.connect(inG);
    inG.connect(out);
    expEnvelope(inG.gain, t, 0.03, 0.32, 0.34);
    const exhale = this.voiceNoise(v, t + 0.78, t + 1.7);
    const exF = this.voiceFilter(v, 'bandpass', 380 * pitch, 0.8);
    exF.frequency.setValueAtTime(safeFreq(520 * pitch), t + 0.78);
    exF.frequency.exponentialRampToValueAtTime(safeFreq(260 * pitch), t + 1.62);
    const exG = this.voiceGain(v, 0);
    exhale.connect(exF);
    exF.connect(exG);
    exG.connect(out);
    expEnvelope(exG.gain, t + 0.78, 0.026, 0.3, 0.58);
  }

  private synthWhisper(v: Voice, t: number, volume: number, pitch: number, pan: number): void {
    const out = this.sfxOut(v, volume, pan);
    const syllables = [
      { at: 0, dur: 0.11, f: 1500 },
      { at: 0.11, dur: 0.12, f: 2100 },
      { at: 0.22, dur: 0.1, f: 1600 },
      { at: 0.36, dur: 0.14, f: 2300 },
      { at: 0.47, dur: 0.11, f: 1800 },
      { at: 0.59, dur: 0.18, f: 1950 },
    ];
    for (let i = 0; i < syllables.length; i++) {
      const s = syllables[i];
      const t0 = t + s.at;
      const noise = this.voiceNoise(v, t0, t0 + s.dur + 0.05);
      const bp = this.voiceFilter(v, 'bandpass', s.f * pitch, 1.8);
      const env = this.voiceGain(v, 0);
      noise.connect(bp);
      bp.connect(env);
      env.connect(out);
      expEnvelope(env.gain, t0, 0.034 + (i % 2) * 0.01, 0.024, s.dur);
      const air = this.voiceNoise(v, t0, t0 + s.dur + 0.04);
      const hp = this.voiceFilter(v, 'highpass', 3200 * pitch, 0.7);
      const ag = this.voiceGain(v, 0);
      air.connect(hp);
      hp.connect(ag);
      ag.connect(out);
      expEnvelope(ag.gain, t0, 0.008, 0.03, s.dur * 0.9);
    }
  }
}

export const audio = new AudioEngine();
