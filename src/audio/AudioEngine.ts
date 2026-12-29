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
  | 'whisper';

type AudioCtxCtor = new (options?: AudioContextOptions) => AudioContext;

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
  persistentNodes: AudioNode[];
  persistentSources: AudioScheduledSourceNode[];
  nextDripAt: number;
  nextKnockAt: number;
}

interface MusicSession {
  timer: ReturnType<typeof setInterval> | null;
  out: GainNode;
  loopStart: number;
  index: number;
  tracker: NodeTracker;
}

interface HeartbeatSession {
  timer: ReturnType<typeof setInterval> | null;
  out: GainNode;
  bpm: number;
  nextBeatTime: number;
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
const MUSIC_BEAT_SECONDS = 0.64;
const MUSIC_LOOKAHEAD = 0.4;
const MUSIC_TICK_MS = 100;
const AMBIENT_TICK_MS = 250;
const HEARTBEAT_TICK_MS = 60;
const HEARTBEAT_LOOKAHEAD = 0.2;
const NOISE_SECONDS = 1.6;

/** Original A-minor lullaby: 7 four-beat phrases (28 beats total). */
const LULLABY: ReadonlyArray<LullabyNote> = [
  // 1: A C B A
  { midi: 69, beat: 0, dur: 1 },
  { midi: 72, beat: 1, dur: 1 },
  { midi: 71, beat: 2, dur: 1 },
  { midi: 69, beat: 3, dur: 1 },
  // 2: E G A E
  { midi: 64, beat: 4, dur: 1.5 },
  { midi: 67, beat: 5.5, dur: 0.5 },
  { midi: 69, beat: 6, dur: 1 },
  { midi: 64, beat: 7, dur: 1 },
  // 3: F A G# B E (harmonic-minor colour)
  { midi: 65, beat: 8, dur: 1 },
  { midi: 69, beat: 9, dur: 1 },
  { midi: 68, beat: 10, dur: 0.5 },
  { midi: 71, beat: 10.5, dur: 0.5 },
  { midi: 64, beat: 11, dur: 1 },
  // 4: A C D B
  { midi: 69, beat: 12, dur: 1 },
  { midi: 72, beat: 13, dur: 1 },
  { midi: 74, beat: 14, dur: 1 },
  { midi: 71, beat: 15, dur: 1 },
  // 5: C B A G
  { midi: 72, beat: 16, dur: 1.5 },
  { midi: 71, beat: 17.5, dur: 0.5 },
  { midi: 69, beat: 18, dur: 1 },
  { midi: 67, beat: 19, dur: 1 },
  // 6: F E D E
  { midi: 65, beat: 20, dur: 1 },
  { midi: 64, beat: 21, dur: 1 },
  { midi: 62, beat: 22, dur: 1 },
  { midi: 64, beat: 23, dur: 1 },
  // 7: A G# A
  { midi: 69, beat: 24, dur: 1 },
  { midi: 68, beat: 25, dur: 1 },
  { midi: 69, beat: 26, dur: 2 },
];
const MUSIC_LOOP_BEATS = 28;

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

  playSfx(
    name: SfxName,
    opts?: { volume?: number; pitch?: number },
  ): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state === 'closed') return;
    const volume = clamp(opts?.volume ?? 1, 0, 2);
    const pitch = clamp(opts?.pitch ?? 1, 0.25, 4);
    if (volume <= 0) return;
    try {
      const t = ctx.currentTime + 0.006;
      const voice = this.createVoice(t);
      switch (name) {
        case 'giggle':
          this.synthGiggle(voice, t, volume, pitch);
          break;
        case 'cry':
          this.synthCry(voice, t, volume, pitch);
          break;
        case 'coo':
          this.synthCoo(voice, t, volume, pitch);
          break;
        case 'grab':
          this.synthGrab(voice, t, volume, pitch);
          break;
        case 'release':
          this.synthRelease(voice, t, volume, pitch);
          break;
        case 'tickle':
          this.synthTickle(voice, t, volume, pitch);
          break;
        case 'gasp':
          this.synthGasp(voice, t, volume, pitch);
          break;
        case 'paper':
          this.synthPaper(voice, t, volume, pitch);
          break;
        case 'lamp':
          this.synthLamp(voice, t, volume, pitch);
          break;
        case 'door':
          this.synthDoor(voice, t, volume, pitch);
          break;
        case 'music_box':
          this.synthMusicBoxPhrase(voice, t, volume, pitch);
          break;
        case 'thud':
          this.synthThud(voice, t, volume, pitch);
          break;
        case 'success':
          this.synthSuccess(voice, t, volume, pitch);
          break;
        case 'whisper':
          this.synthWhisper(voice, t, volume, pitch);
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
      out.connect(bus);
      const now = ctx.currentTime;
      out.gain.setValueAtTime(0.0001, now);
      out.gain.linearRampToValueAtTime(1, now + 0.45);
      const session: MusicSession = {
        timer: null,
        out,
        loopStart: now + 0.08,
        index: 0,
        tracker: { nodes: new Set(), sources: new Set() },
      };
      this.musicSession = session;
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
      gain.linearRampToValueAtTime(0.0001, now + 0.35);
      const nodes = [...session.tracker.nodes, session.out];
      const tracker = session.tracker;
      this.scheduleTimeout(() => {
        for (const node of nodes) this.dropNode(node);
        tracker.nodes.clear();
        tracker.sources.clear();
      }, 450);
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

  dispose(): void {
    for (const session of [
      this.ambientSession,
      this.musicSession,
      this.heartbeatSession,
    ]) {
      if (session && session.timer !== null) {
        clearInterval(session.timer);
        session.timer = null;
      }
    }
    this.ambientSession = null;
    this.musicSession = null;
    this.heartbeatSession = null;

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
    master.connect(ctx.destination);
    this.masterGain = master;

    const sfxBus = this.makeGain(1);
    sfxBus.connect(master);
    this.sfxBus = sfxBus;

    const ambientBus = this.makeGain(1);
    ambientBus.connect(master);
    this.ambientBus = ambientBus;

    const musicBus = this.makeGain(1);
    musicBus.connect(master);
    this.musicBus = musicBus;

    const heartbeatBus = this.makeGain(1);
    heartbeatBus.connect(master);
    this.heartbeatBus = heartbeatBus;

    try {
      const convolver = ctx.createConvolver();
      convolver.buffer = this.createReverbImpulse(ctx);
      this.nodes.add(convolver);
      const reverbGain = this.makeGain(0.55);
      convolver.connect(reverbGain);
      reverbGain.connect(master);
      const addSend = (bus: AudioNode, amount: number): void => {
        const send = this.makeGain(amount);
        bus.connect(send);
        send.connect(convolver);
      };
      addSend(sfxBus, 0.16);
      addSend(ambientBus, 0.42);
      addSend(musicBus, 0.5);
    } catch {
      // Convolver is optional: the engine still works dry.
    }
  }

  private createReverbImpulse(ctx: AudioContext): AudioBuffer {
    const sr = Math.max(8000, ctx.sampleRate || 44100);
    const seconds = 2.2;
    const length = Math.max(1, Math.floor(sr * seconds));
    const buffer = ctx.createBuffer(2, length, sr);
    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      let smooth = 0;
      for (let i = 0; i < length; i++) {
        const x = i / length;
        const decay = Math.pow(1 - x, 2.6);
        const white = Math.random() * 2 - 1;
        smooth += (white - smooth) * 0.35;
        data[i] = smooth * decay * (ch === 0 ? 0.72 : 0.66);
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

    // Low drone: two oscillators plus a detuned third and filtered noise.
    const droneGain = addNode(this.makeGain(0.075));
    droneGain.connect(out);
    const droneLfo = addSource(this.makeOsc('sine', 0.09, now));
    const droneLfoGain = addNode(this.makeGain(0.018));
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
    const rumbleGain = addNode(this.makeGain(0.035));
    rumble.connect(rumbleFilter);
    rumbleFilter.connect(rumbleGain);
    rumbleGain.connect(out);

    // Lamp hum: 50 Hz plus harmonics, level driven by setLampLevel().
    const lampGain = addNode(this.makeGain(this.lampLevel * LAMP_HUM_MAX));
    lampGain.connect(out);
    const humLayers: Array<[OscillatorType, number, number]> = [
      ['sine', 50, 0.55],
      ['triangle', 100, 0.22],
      ['sine', 150, 0.09],
    ];
    for (const [type, freq, level] of humLayers) {
      const osc = addSource(this.makeOsc(type, freq, now));
      const g = addNode(this.makeGain(level));
      osc.connect(g);
      g.connect(lampGain);
    }

    const session: AmbientSession = {
      timer: null,
      out,
      lampGain,
      persistentNodes,
      persistentSources,
      nextDripAt: now + 1.4,
      nextKnockAt: now + 7 + Math.random() * 5,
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
        session.nextDripAt = now + 1.8 + Math.random() * 2.8;
      }
      if (now >= session.nextKnockAt) {
        this.schedulePipeKnock(now + 0.01, session.out);
        session.nextKnockAt = now + 9 + Math.random() * 12;
      }
    } catch {
      // keep ambient alive even if one tick fails
    }
  }

  private scheduleDrip(t: number, destination: AudioNode): void {
    const v = this.createVoice(t);
    const f = 950 + Math.random() * 750;
    const osc = this.voiceOsc(v, 'sine', f, t, t + 0.35);
    glide(osc.frequency, t, f, f * 0.42, 0.085 + Math.random() * 0.03);
    const env = this.voiceGain(v, 0);
    osc.connect(env);
    env.connect(destination);
    expEnvelope(env.gain, t, 0.095 + Math.random() * 0.025, 0.004, 0.17);
    if (v.endSource) this.scheduleRelease(v.endSource, v.endTime, v.nodes);
  }

  private schedulePipeKnock(t: number, destination: AudioNode): void {
    const v = this.createVoice(t);
    const f = 110 + Math.random() * 30;
    const osc = this.voiceOsc(v, 'sine', f, t, t + 0.55);
    glide(osc.frequency, t, f, f * 0.55, 0.09);
    const env = this.voiceGain(v, 0);
    osc.connect(env);
    env.connect(destination);
    expEnvelope(env.gain, t, 0.17, 0.006, 0.35);

    const noise = this.voiceNoise(v, t, t + 0.16);
    const filter = this.voiceFilter(v, 'bandpass', 420, 2.4);
    const nenv = this.voiceGain(v, 0);
    noise.connect(filter);
    filter.connect(nenv);
    nenv.connect(destination);
    expEnvelope(nenv.gain, t, 0.045, 0.004, 0.11);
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
    let endTime = when;
    let endSource: AudioScheduledSourceNode | null = null;
    for (const [type, mult, level, decayFactor] of partials) {
      const decay = Math.max(0.05, ring * decayFactor);
      const stopAt = when + decay + 0.03;
      const osc = this.makeOsc(type, safeFreq(freq * mult), when, stopAt);
      const g = this.makeGain(0);
      osc.connect(g);
      g.connect(destination);
      g.gain.setValueAtTime(0.0001, when);
      g.gain.exponentialRampToValueAtTime(
        Math.max(0.0001, amplitude * level),
        when + 0.004,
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
        session.loopStart = now + 0.08;
        session.index = 0;
      }
      let guard = 0;
      while (guard++ < 64) {
        if (session.index >= LULLABY.length) {
          session.index = 0;
          session.loopStart += loopDuration;
          continue;
        }
        const note = LULLABY[session.index];
        const when = session.loopStart + note.beat * MUSIC_BEAT_SECONDS;
        if (when > now + MUSIC_LOOKAHEAD) break;
        session.index++;
        if (when < now - 0.15) continue;
        const startAt = Math.max(when, now + 0.01);
        const tone = this.createMusicBoxTone(
          startAt,
          note.midi,
          note.dur * MUSIC_BEAT_SECONDS,
          0.14,
          session.out,
        );
        for (const node of tone.nodes) session.tracker.nodes.add(node);
        for (const src of tone.sources) session.tracker.sources.add(src);
        this.scheduleRelease(tone.endSource, tone.endTime, tone.nodes, session.tracker);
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
      const osc = this.voiceOsc(v, 'sine', fStart, t, t + decay + 0.04);
      glide(osc.frequency, t, fStart, fEnd, decay * 0.7);
      const env = this.voiceGain(v, 0);
      osc.connect(env);
      env.connect(session.out);
      env.gain.setValueAtTime(0.0001, t);
      env.gain.linearRampToValueAtTime(peak, t + 0.012);
      env.gain.exponentialRampToValueAtTime(0.0001, t + decay);
    };
    beat(when, 68, 42, 0.28, 0.19);
    beat(when + gap, 78, 48, 0.19, 0.16);
    for (const node of v.nodes) session.tracker.nodes.add(node);
    for (const src of v.sources) session.tracker.sources.add(src);
    if (v.endSource) {
      this.scheduleRelease(v.endSource, v.endTime, v.nodes, session.tracker);
    }
  }

  // ---------------------------------------------------------------------------
  // Sound effects
  // ---------------------------------------------------------------------------

  private synthGiggle(v: Voice, t: number, volume: number, pitch: number): void {
    const out = this.voiceGain(v, volume);
    out.connect(this.sfxBus!);
    const offsets = [0, 0.11, 0.22, 0.33, 0.44, 0.55, 0.66];
    const freqs = [500, 545, 585, 625, 590, 610, 545];
    for (let i = 0; i < offsets.length; i++) {
      const t0 = t + offsets[i] + (i % 2 === 1 ? 0.012 : 0);
      const dur = 0.1;
      const f = freqs[i] * pitch;
      const amp = 0.085 * (i === 0 || i === offsets.length - 1 ? 0.85 : 1);
      const osc = this.voiceOsc(v, 'sawtooth', f, t0, t0 + dur + 0.06);
      glide(osc.frequency, t0, f * 1.12, f * 0.86, dur * 0.9);
      const env = this.voiceGain(v, 0);
      osc.connect(env);
      env.gain.setValueAtTime(0.0001, t0);
      env.gain.exponentialRampToValueAtTime(amp, t0 + 0.012);
      env.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      this.routeVocal(
        v,
        env,
        out,
        [
          [900, 5, 0.7],
          [2300, 7, 0.42],
          [3300, 8, 0.18],
        ],
        pitch,
        0.32,
        2600,
      );
      const noise = this.voiceNoise(v, t0, t0 + 0.05);
      const hp = this.voiceFilter(v, 'bandpass', 2600 * pitch, 1.4);
      const ng = this.voiceGain(v, 0);
      noise.connect(hp);
      hp.connect(ng);
      ng.connect(out);
      ng.gain.setValueAtTime(0.0001, t0);
      ng.gain.exponentialRampToValueAtTime(amp * 0.3, t0 + 0.008);
      ng.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.045);
    }
  }

  private synthCry(v: Voice, t: number, volume: number, pitch: number): void {
    const out = this.voiceGain(v, volume);
    out.connect(this.sfxBus!);
    const dur = 1.42;
    const f0 = 380 * pitch;
    const osc = this.voiceOsc(v, 'sawtooth', f0, t, t + dur + 0.06);
    osc.frequency.setValueAtTime(safeFreq(f0 * 0.92), t);
    osc.frequency.exponentialRampToValueAtTime(f0 * 1.38, t + 0.28);
    osc.frequency.exponentialRampToValueAtTime(f0 * 1.5, t + 0.66);
    osc.frequency.exponentialRampToValueAtTime(f0 * 1.15, t + 1.08);
    osc.frequency.exponentialRampToValueAtTime(f0 * 0.9, t + 1.35);

    const lfo = this.voiceOsc(v, 'sine', 6.2, t, t + dur);
    const lfoGain = this.voiceGain(v, 11 * pitch);
    lfo.connect(lfoGain);
    lfoGain.connect(osc.frequency);

    const env = this.voiceGain(v, 0);
    osc.connect(env);
    const eg = env.gain;
    eg.setValueAtTime(0.0001, t);
    eg.exponentialRampToValueAtTime(0.085, t + 0.12);
    eg.exponentialRampToValueAtTime(0.058, t + 0.42);
    eg.exponentialRampToValueAtTime(0.095, t + 0.68);
    eg.exponentialRampToValueAtTime(0.072, t + 1.1);
    eg.exponentialRampToValueAtTime(0.0001, t + 1.4);
    this.routeVocal(
      v,
      env,
      out,
      [
        [1050, 4, 0.9],
        [2200, 6, 0.55],
        [3150, 8, 0.2],
      ],
      pitch,
      0.3,
      2400,
    );

    const noise = this.voiceNoise(v, t, t + dur);
    const nf = this.voiceFilter(v, 'bandpass', 1600 * pitch, 1.1);
    const ne = this.voiceGain(v, 0);
    noise.connect(nf);
    nf.connect(ne);
    ne.connect(out);
    const ng = ne.gain;
    ng.setValueAtTime(0.0001, t);
    ng.exponentialRampToValueAtTime(0.022, t + 0.15);
    ng.exponentialRampToValueAtTime(0.015, t + 0.7);
    ng.exponentialRampToValueAtTime(0.0001, t + 1.4);
  }

  private synthCoo(v: Voice, t: number, volume: number, pitch: number): void {
    const out = this.voiceGain(v, volume);
    out.connect(this.sfxBus!);
    const dur = 0.72;
    const f0 = 300 * pitch;
    const osc = this.voiceOsc(v, 'triangle', f0, t, t + dur + 0.05);
    osc.frequency.setValueAtTime(safeFreq(f0 * 0.93), t);
    osc.frequency.exponentialRampToValueAtTime(f0 * 1.2, t + 0.28);
    osc.frequency.exponentialRampToValueAtTime(f0, t + 0.58);

    const lfo = this.voiceOsc(v, 'sine', 4.5, t, t + dur);
    const lfoGain = this.voiceGain(v, 4.5 * pitch);
    lfo.connect(lfoGain);
    lfoGain.connect(osc.frequency);

    const env = this.voiceGain(v, 0);
    osc.connect(env);
    env.gain.setValueAtTime(0.0001, t);
    env.gain.exponentialRampToValueAtTime(0.11, t + 0.12);
    env.gain.exponentialRampToValueAtTime(0.09, t + 0.45);
    env.gain.exponentialRampToValueAtTime(0.0001, t + 0.7);
    this.routeVocal(
      v,
      env,
      out,
      [
        [620, 3, 1],
        [1250, 5, 0.35],
        [2500, 7, 0.08],
      ],
      pitch,
      0.5,
      1800,
    );
  }

  private synthGrab(v: Voice, t: number, volume: number, pitch: number): void {
    const out = this.voiceGain(v, volume);
    out.connect(this.sfxBus!);
    const noise = this.voiceNoise(v, t, t + 0.24);
    const filter = this.voiceFilter(v, 'bandpass', 1600 * pitch, 2.2);
    filter.frequency.setValueAtTime(safeFreq(1400 * pitch), t);
    filter.frequency.exponentialRampToValueAtTime(safeFreq(2800 * pitch), t + 0.08);
    filter.frequency.exponentialRampToValueAtTime(safeFreq(1700 * pitch), t + 0.2);
    const env = this.voiceGain(v, 0);
    noise.connect(filter);
    filter.connect(env);
    env.connect(out);
    expEnvelope(env.gain, t, 0.11, 0.018, 0.19);

    const squeak = this.voiceOsc(v, 'sine', 1050 * pitch, t, t + 0.2);
    squeak.frequency.setValueAtTime(safeFreq(1050 * pitch), t);
    squeak.frequency.exponentialRampToValueAtTime(safeFreq(1500 * pitch), t + 0.06);
    squeak.frequency.exponentialRampToValueAtTime(safeFreq(1150 * pitch), t + 0.14);
    const senv = this.voiceGain(v, 0);
    squeak.connect(senv);
    senv.connect(out);
    expEnvelope(senv.gain, t, 0.035, 0.012, 0.13);
  }

  private synthRelease(v: Voice, t: number, volume: number, pitch: number): void {
    const out = this.voiceGain(v, volume);
    out.connect(this.sfxBus!);
    const noise = this.voiceNoise(v, t, t + 0.27);
    const filter = this.voiceFilter(v, 'lowpass', 900 * pitch, 0.9);
    filter.frequency.setValueAtTime(safeFreq(900 * pitch), t);
    filter.frequency.exponentialRampToValueAtTime(safeFreq(420 * pitch), t + 0.22);
    const env = this.voiceGain(v, 0);
    noise.connect(filter);
    filter.connect(env);
    env.connect(out);
    expEnvelope(env.gain, t, 0.065, 0.025, 0.22);

    const osc = this.voiceOsc(v, 'sine', 620 * pitch, t, t + 0.25);
    glide(osc.frequency, t, 640 * pitch, 320 * pitch, 0.18);
    const oenv = this.voiceGain(v, 0);
    osc.connect(oenv);
    oenv.connect(out);
    expEnvelope(oenv.gain, t, 0.04, 0.02, 0.19);
  }

  private synthTickle(v: Voice, t: number, volume: number, pitch: number): void {
    const out = this.voiceGain(v, volume);
    out.connect(this.sfxBus!);
    const offsets = [0, 0.075, 0.15, 0.225, 0.3, 0.375];
    const freqs = [1500, 1750, 1620, 1900, 1700, 1850];
    for (let i = 0; i < offsets.length; i++) {
      const t0 = t + offsets[i];
      const f = freqs[i] * pitch;
      const osc = this.voiceOsc(v, i % 2 === 0 ? 'triangle' : 'sine', f, t0, t0 + 0.1);
      osc.frequency.setValueAtTime(safeFreq(f), t0);
      osc.frequency.exponentialRampToValueAtTime(safeFreq(f * 1.12), t0 + 0.025);
      osc.frequency.exponentialRampToValueAtTime(safeFreq(f * 0.92), t0 + 0.06);
      const env = this.voiceGain(v, 0);
      osc.connect(env);
      env.connect(out);
      expEnvelope(env.gain, t0, 0.032, 0.005, 0.055);
      const noise = this.voiceNoise(v, t0, t0 + 0.04);
      const nf = this.voiceFilter(v, 'bandpass', f * 1.4, 2);
      const ng = this.voiceGain(v, 0);
      noise.connect(nf);
      nf.connect(ng);
      ng.connect(out);
      expEnvelope(ng.gain, t0, 0.014, 0.004, 0.03);
    }
  }

  private synthGasp(v: Voice, t: number, volume: number, pitch: number): void {
    const out = this.voiceGain(v, volume);
    out.connect(this.sfxBus!);
    const noise = this.voiceNoise(v, t, t + 0.48);
    const filter = this.voiceFilter(v, 'bandpass', 500 * pitch, 1.3);
    filter.frequency.setValueAtTime(safeFreq(500 * pitch), t);
    filter.frequency.exponentialRampToValueAtTime(safeFreq(2600 * pitch), t + 0.22);
    const env = this.voiceGain(v, 0);
    noise.connect(filter);
    filter.connect(env);
    env.connect(out);
    const eg = env.gain;
    eg.setValueAtTime(0.0001, t);
    eg.exponentialRampToValueAtTime(0.11, t + 0.08);
    eg.exponentialRampToValueAtTime(0.0001, t + 0.42);

    const osc = this.voiceOsc(v, 'sawtooth', 520 * pitch, t, t + 0.24);
    osc.frequency.setValueAtTime(safeFreq(520 * pitch), t);
    osc.frequency.exponentialRampToValueAtTime(safeFreq(900 * pitch), t + 0.08);
    osc.frequency.exponentialRampToValueAtTime(safeFreq(640 * pitch), t + 0.18);
    const oenv = this.voiceGain(v, 0);
    osc.connect(oenv);
    oenv.gain.setValueAtTime(0.0001, t);
    oenv.gain.exponentialRampToValueAtTime(0.065, t + 0.025);
    oenv.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
    this.routeVocal(
      v,
      oenv,
      out,
      [
        [1100, 5, 0.8],
        [2400, 6, 0.4],
        [3300, 7, 0.14],
      ],
      pitch,
      0.3,
      2400,
    );
  }

  private synthPaper(v: Voice, t: number, volume: number, pitch: number): void {
    const out = this.voiceGain(v, volume);
    out.connect(this.sfxBus!);
    const offsets = [0, 0.055, 0.1, 0.17, 0.22, 0.29];
    const centers = [2400, 3200, 1900, 3800, 2700, 3400];
    const durs = [0.07, 0.06, 0.08, 0.05, 0.07, 0.09];
    for (let i = 0; i < offsets.length; i++) {
      const t0 = t + offsets[i];
      const dur = durs[i];
      const noise = this.voiceNoise(v, t0, t0 + dur + 0.02);
      const filter = this.voiceFilter(v, 'bandpass', centers[i] * pitch, 1.2);
      const env = this.voiceGain(v, 0);
      noise.connect(filter);
      filter.connect(env);
      env.connect(out);
      expEnvelope(env.gain, t0, 0.065 + (i % 2) * 0.025, 0.012, dur);
    }
    const bed = this.voiceNoise(v, t, t + 0.4);
    const hp = this.voiceFilter(v, 'highpass', 2800 * pitch, 0.7);
    const bedGain = this.voiceGain(v, 0);
    bed.connect(hp);
    hp.connect(bedGain);
    bedGain.connect(out);
    expEnvelope(bedGain.gain, t, 0.025, 0.05, 0.32);
  }

  private synthLamp(v: Voice, t: number, volume: number, pitch: number): void {
    const out = this.voiceGain(v, volume);
    out.connect(this.sfxBus!);
    const clicks = [0, 0.07];
    for (let i = 0; i < clicks.length; i++) {
      const t0 = t + clicks[i];
      const noise = this.voiceNoise(v, t0, t0 + 0.06);
      const hp = this.voiceFilter(v, 'highpass', 3000 * pitch, 0.8);
      const env = this.voiceGain(v, 0);
      noise.connect(hp);
      hp.connect(env);
      env.connect(out);
      expEnvelope(env.gain, t0, i === 0 ? 0.16 : 0.09, 0.002, 0.025);
    }
    const buzz = this.voiceOsc(v, 'sawtooth', 100 * pitch, t + 0.005, t + 0.36);
    const bp = this.voiceFilter(v, 'bandpass', 420 * pitch, 1.3);
    const benv = this.voiceGain(v, 0);
    buzz.connect(bp);
    bp.connect(benv);
    benv.connect(out);
    benv.gain.setValueAtTime(0.0001, t + 0.005);
    benv.gain.exponentialRampToValueAtTime(0.045, t + 0.03);
    benv.gain.exponentialRampToValueAtTime(0.0001, t + 0.32);

    const hum = this.voiceOsc(v, 'sine', 50 * pitch, t + 0.005, t + 0.34);
    const henv = this.voiceGain(v, 0);
    hum.connect(henv);
    henv.connect(out);
    henv.gain.setValueAtTime(0.0001, t + 0.005);
    henv.gain.exponentialRampToValueAtTime(0.028, t + 0.04);
    henv.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
  }

  private synthDoor(v: Voice, t: number, volume: number, pitch: number): void {
    const out = this.voiceGain(v, volume);
    out.connect(this.sfxBus!);
    const creakTime = 0.78;
    const osc = this.voiceOsc(v, 'sawtooth', 85 * pitch, t, t + creakTime + 0.08);
    osc.frequency.setValueAtTime(safeFreq(85 * pitch), t);
    osc.frequency.exponentialRampToValueAtTime(safeFreq(130 * pitch), t + 0.15);
    osc.frequency.exponentialRampToValueAtTime(safeFreq(105 * pitch), t + 0.32);
    osc.frequency.exponentialRampToValueAtTime(safeFreq(150 * pitch), t + 0.5);
    osc.frequency.exponentialRampToValueAtTime(safeFreq(115 * pitch), t + 0.72);
    const lfo = this.voiceOsc(v, 'sine', 13, t, t + creakTime);
    const lfoGain = this.voiceGain(v, 8 * pitch);
    lfo.connect(lfoGain);
    lfoGain.connect(osc.frequency);

    const env = this.voiceGain(v, 0);
    osc.connect(env);
    env.gain.setValueAtTime(0.0001, t);
    env.gain.exponentialRampToValueAtTime(0.065, t + 0.09);
    env.gain.exponentialRampToValueAtTime(0.05, t + 0.5);
    env.gain.exponentialRampToValueAtTime(0.0001, t + creakTime);
    const bp1 = this.voiceFilter(v, 'bandpass', 780 * pitch, 9);
    bp1.frequency.setValueAtTime(safeFreq(700 * pitch), t);
    bp1.frequency.exponentialRampToValueAtTime(safeFreq(1100 * pitch), t + creakTime);
    const g1 = this.voiceGain(v, 0.85);
    env.connect(bp1);
    bp1.connect(g1);
    g1.connect(out);
    const bp2 = this.voiceFilter(v, 'bandpass', 1650 * pitch, 11);
    const g2 = this.voiceGain(v, 0.5);
    env.connect(bp2);
    bp2.connect(g2);
    g2.connect(out);
    const lp = this.voiceFilter(v, 'lowpass', 2600 * pitch, 0.7);
    const lg = this.voiceGain(v, 0.22);
    env.connect(lp);
    lp.connect(lg);
    lg.connect(out);

    const noise = this.voiceNoise(v, t, t + creakTime);
    const hp = this.voiceFilter(v, 'highpass', 1200 * pitch, 0.8);
    const nenv = this.voiceGain(v, 0);
    noise.connect(hp);
    hp.connect(nenv);
    nenv.connect(out);
    expEnvelope(nenv.gain, t, 0.016, 0.1, 0.62);

    const thudAt = t + 0.76;
    const thud = this.voiceOsc(v, 'sine', 82 * pitch, thudAt, thudAt + 0.42);
    glide(thud.frequency, thudAt, 82 * pitch, 40 * pitch, 0.16);
    const tenv = this.voiceGain(v, 0);
    thud.connect(tenv);
    tenv.connect(out);
    expEnvelope(tenv.gain, thudAt, 0.22, 0.008, 0.31);
    const tn = this.voiceNoise(v, thudAt, thudAt + 0.25);
    const tlp = this.voiceFilter(v, 'lowpass', 220 * pitch, 0.8);
    const tng = this.voiceGain(v, 0);
    tn.connect(tlp);
    tlp.connect(tng);
    tng.connect(out);
    expEnvelope(tng.gain, thudAt, 0.09, 0.006, 0.18);
  }

  private synthMusicBoxPhrase(
    v: Voice,
    t: number,
    volume: number,
    pitch: number,
  ): void {
    const out = this.voiceGain(v, volume);
    out.connect(this.sfxBus!);
    const phrase = [69, 72, 71, 69, 64, 67, 69];
    const step = 0.15;
    for (let i = 0; i < phrase.length; i++) {
      const when = t + i * step;
      const tone = this.createMusicBoxTone(
        when,
        phrase[i],
        0.2,
        0.13,
        out,
        pitch,
      );
      for (const node of tone.nodes) v.nodes.push(node);
      for (const src of tone.sources) v.sources.push(src);
      if (tone.endTime >= v.endTime) {
        v.endTime = tone.endTime;
        v.endSource = tone.endSource;
      }
    }
  }

  private synthThud(v: Voice, t: number, volume: number, pitch: number): void {
    const out = this.voiceGain(v, volume);
    out.connect(this.sfxBus!);
    const osc = this.voiceOsc(v, 'sine', 92 * pitch, t, t + 0.5);
    glide(osc.frequency, t, 92 * pitch, 38 * pitch, 0.18);
    const env = this.voiceGain(v, 0);
    osc.connect(env);
    env.connect(out);
    expEnvelope(env.gain, t, 0.36, 0.006, 0.34);

    const noise = this.voiceNoise(v, t, t + 0.35);
    const lp = this.voiceFilter(v, 'lowpass', 260 * pitch, 0.8);
    const nenv = this.voiceGain(v, 0);
    noise.connect(lp);
    lp.connect(nenv);
    nenv.connect(out);
    expEnvelope(nenv.gain, t, 0.1, 0.005, 0.2);
  }

  private synthSuccess(v: Voice, t: number, volume: number, pitch: number): void {
    const out = this.voiceGain(v, volume);
    out.connect(this.sfxBus!);
    const chord = [60, 64, 67, 72];
    for (let i = 0; i < chord.length; i++) {
      const when = t + i * 0.04;
      const freq = midiToFreq(chord[i], pitch);
      const sine = this.voiceOsc(v, 'sine', freq, when, t + 1.5);
      const senv = this.voiceGain(v, 0);
      sine.connect(senv);
      senv.connect(out);
      senv.gain.setValueAtTime(0.0001, when);
      senv.gain.exponentialRampToValueAtTime(0.07, when + 0.1);
      senv.gain.exponentialRampToValueAtTime(0.0001, when + 1.3);

      const tri = this.voiceOsc(v, 'triangle', freq * 0.995, when, t + 1.4);
      const lp = this.voiceFilter(v, 'lowpass', 1600 * pitch, 0.7);
      const tenv = this.voiceGain(v, 0);
      tri.connect(lp);
      lp.connect(tenv);
      tenv.connect(out);
      tenv.gain.setValueAtTime(0.0001, when);
      tenv.gain.exponentialRampToValueAtTime(0.022, when + 0.16);
      tenv.gain.exponentialRampToValueAtTime(0.0001, when + 1.2);
    }
  }

  private synthWhisper(v: Voice, t: number, volume: number, pitch: number): void {
    const out = this.voiceGain(v, volume);
    out.connect(this.sfxBus!);
    const syllables = [
      { at: 0, dur: 0.11, f: 1500 },
      { at: 0.11, dur: 0.12, f: 2100 },
      { at: 0.22, dur: 0.1, f: 1600 },
      { at: 0.36, dur: 0.14, f: 2300 },
      { at: 0.47, dur: 0.11, f: 1800 },
      { at: 0.59, dur: 0.16, f: 2000 },
    ];
    for (let i = 0; i < syllables.length; i++) {
      const s = syllables[i];
      const t0 = t + s.at;
      const noise = this.voiceNoise(v, t0, t0 + s.dur + 0.04);
      const bp = this.voiceFilter(v, 'bandpass', s.f * pitch, 1.8);
      const env = this.voiceGain(v, 0);
      noise.connect(bp);
      bp.connect(env);
      env.connect(out);
      expEnvelope(env.gain, t0, 0.04 + (i % 2) * 0.01, 0.022, s.dur);
    }
  }
}

export const audio = new AudioEngine();
