import { afterEach, describe, expect, it, vi } from 'vitest';
import { AudioEngine, audio, type SfxName } from './AudioEngine';

const ALL_SFX: SfxName[] = [
  'giggle',
  'cry',
  'coo',
  'grab',
  'release',
  'tickle',
  'gasp',
  'paper',
  'lamp',
  'door',
  'music_box',
  'thud',
  'success',
  'whisper',
  'footstep',
  'yawn',
  'murmur',
  'tuck',
  'breath',
];

class FakeAudioParam {
  value: number;
  calls: Array<{ method: string; value: number; time: number }> = [];

  constructor(value = 0) {
    this.value = value;
  }

  setValueAtTime(value: number, time: number): FakeAudioParam {
    this.calls.push({ method: 'setValueAtTime', value, time });
    this.value = value;
    return this;
  }

  linearRampToValueAtTime(value: number, time: number): FakeAudioParam {
    this.calls.push({ method: 'linearRampToValueAtTime', value, time });
    this.value = value;
    return this;
  }

  exponentialRampToValueAtTime(value: number, time: number): FakeAudioParam {
    if (!(value > 0)) {
      throw new RangeError('exponentialRampToValueAtTime target must be positive');
    }
    this.calls.push({ method: 'exponentialRampToValueAtTime', value, time });
    this.value = value;
    return this;
  }

  cancelScheduledValues(time: number): FakeAudioParam {
    this.calls.push({ method: 'cancelScheduledValues', value: 0, time });
    return this;
  }

  setTargetAtTime(value: number, time: number, _timeConstant: number): FakeAudioParam {
    this.calls.push({ method: 'setTargetAtTime', value, time });
    this.value = value;
    return this;
  }
}

class FakeAudioNode {
  connections: unknown[] = [];
  disconnectCount = 0;

  connect<T>(destination: T): T {
    this.connections.push(destination);
    return destination;
  }

  disconnect(): void {
    this.disconnectCount++;
    this.connections = [];
  }
}

class FakeGainNode extends FakeAudioNode {
  gain = new FakeAudioParam(1);
}

class FakeOscillatorNode extends FakeAudioNode {
  type = 'sine';
  frequency = new FakeAudioParam(440);
  started = false;
  stopped = false;
  onended: (() => void) | null = null;

  start(_when = 0): void {
    this.started = true;
  }

  stop(_when = 0): void {
    this.stopped = true;
  }
}

class FakeBufferSourceNode extends FakeAudioNode {
  buffer: FakeAudioBuffer | null = null;
  loop = false;
  started = false;
  stopped = false;
  onended: (() => void) | null = null;

  start(_when = 0, _offset = 0): void {
    this.started = true;
  }

  stop(_when = 0): void {
    this.stopped = true;
  }
}

class FakeBiquadFilterNode extends FakeAudioNode {
  type = 'lowpass';
  frequency = new FakeAudioParam(350);
  Q = new FakeAudioParam(1);
}

class FakeConvolverNode extends FakeAudioNode {
  buffer: FakeAudioBuffer | null = null;
  normalize = true;
}

class FakeDynamicsCompressorNode extends FakeAudioNode {
  threshold = new FakeAudioParam(-24);
  knee = new FakeAudioParam(30);
  ratio = new FakeAudioParam(12);
  attack = new FakeAudioParam(0.003);
  release = new FakeAudioParam(0.25);
}

class FakeStereoPannerNode extends FakeAudioNode {
  pan = new FakeAudioParam(0);
}

class FakeAudioBuffer {
  readonly duration: number;
  private readonly channels: Float32Array[];

  constructor(channels: number, length: number, sampleRate: number) {
    this.duration = length / sampleRate;
    this.channels = Array.from({ length: channels }, () => new Float32Array(length));
  }

  getChannelData(channel: number): Float32Array {
    return this.channels[channel] ?? this.channels[0];
  }
}

class FakeAudioContext {
  static instances: FakeAudioContext[] = [];

  state: AudioContextState = 'suspended';
  sampleRate = 8000;
  currentTime = 0;
  destination = new FakeAudioNode();
  created: FakeAudioNode[] = [];
  closed = false;

  constructor() {
    FakeAudioContext.instances.push(this);
  }

  createGain(): FakeGainNode {
    const node = new FakeGainNode();
    this.created.push(node);
    return node;
  }

  createOscillator(): FakeOscillatorNode {
    const node = new FakeOscillatorNode();
    this.created.push(node);
    return node;
  }

  createBufferSource(): FakeBufferSourceNode {
    const node = new FakeBufferSourceNode();
    this.created.push(node);
    return node;
  }

  createBiquadFilter(): FakeBiquadFilterNode {
    const node = new FakeBiquadFilterNode();
    this.created.push(node);
    return node;
  }

  createConvolver(): FakeConvolverNode {
    const node = new FakeConvolverNode();
    this.created.push(node);
    return node;
  }

  createDynamicsCompressor(): FakeDynamicsCompressorNode {
    const node = new FakeDynamicsCompressorNode();
    this.created.push(node);
    return node;
  }

  createStereoPanner(): FakeStereoPannerNode {
    const node = new FakeStereoPannerNode();
    this.created.push(node);
    return node;
  }

  createBuffer(channels: number, length: number, sampleRate: number): FakeAudioBuffer {
    return new FakeAudioBuffer(channels, length, sampleRate);
  }

  resume(): Promise<void> {
    this.state = 'running';
    return Promise.resolve();
  }

  suspend(): Promise<void> {
    this.state = 'suspended';
    return Promise.resolve();
  }

  close(): Promise<void> {
    this.closed = true;
    this.state = 'closed';
    return Promise.resolve();
  }
}

afterEach(() => {
  vi.unstubAllGlobals();
  FakeAudioContext.instances = [];
});

describe('AudioEngine without AudioContext', () => {
  it('does not throw and keeps public flags mutable', async () => {
    vi.stubGlobal('AudioContext', undefined);
    vi.stubGlobal('webkitAudioContext', undefined);
    const engine = new AudioEngine();
    expect(engine.muted).toBe(false);

    await expect(engine.unlock()).resolves.toBeUndefined();
    await expect(engine.unlock()).resolves.toBeUndefined();

    expect(() => {
      engine.startAmbient();
      engine.setLampLevel(0.5);
      engine.setMasterVolume(0.6);
      engine.setMuted(true);
      engine.startMusicBox();
      engine.startHeartbeat(72);
      engine.startTape();
      engine.stopAmbient();
      engine.stopMusicBox();
      engine.stopHeartbeat();
      engine.stopTape();
      for (const name of ALL_SFX) {
        engine.playSfx(name);
        engine.playSfx(name, { volume: 0.5, pitch: 1.2, pan: -0.4 });
        engine.playSfx(name, { pan: 4 });
      }
      engine.dispose();
      engine.dispose();
    }).not.toThrow();

    expect(engine.muted).toBe(true);
    engine.setMuted(false);
    expect(engine.muted).toBe(false);
  });

  it('exports a singleton instance', () => {
    expect(audio).toBeInstanceOf(AudioEngine);
  });
});

describe('AudioEngine with a fake AudioContext', () => {
  it('creates the context lazily once and is safe before/after unlock', async () => {
    vi.stubGlobal('AudioContext', FakeAudioContext);
    const engine = new AudioEngine();

    expect(() => {
      engine.startAmbient();
      engine.playSfx('giggle');
      engine.startMusicBox();
      engine.startHeartbeat(64);
    }).not.toThrow();
    expect(FakeAudioContext.instances).toHaveLength(0);

    await engine.unlock();
    expect(FakeAudioContext.instances).toHaveLength(1);
    const ctx = FakeAudioContext.instances[0];
    expect(ctx.state).toBe('running');

    await engine.unlock();
    expect(FakeAudioContext.instances).toHaveLength(1);

    engine.dispose();
  });

  it('applies muted and master volume to the master gain', async () => {
    vi.stubGlobal('AudioContext', FakeAudioContext);
    const engine = new AudioEngine();
    engine.setMuted(true);
    engine.setMasterVolume(0.4);
    await engine.unlock();

    const ctx = FakeAudioContext.instances[0];
    const master = ctx.created[0] as FakeGainNode;
    expect(master.gain.value).toBe(0);

    engine.setMuted(false);
    expect(engine.muted).toBe(false);
    expect(
      master.gain.calls.some(
        (call) => call.method === 'linearRampToValueAtTime' && call.value === 0.4,
      ),
    ).toBe(true);

    engine.setMasterVolume(2);
    expect(
      master.gain.calls.some(
        (call) => call.method === 'linearRampToValueAtTime' && call.value === 1,
      ),
    ).toBe(true);

    engine.dispose();
  });

  it('starts and stops ambient, lamp hum, music box and heartbeat safely', async () => {
    vi.stubGlobal('AudioContext', FakeAudioContext);
    const engine = new AudioEngine();
    await engine.unlock();
    const ctx = FakeAudioContext.instances[0];

    const beforeAmbient = ctx.created.length;
    engine.startAmbient();
    const afterAmbient = ctx.created.length;
    expect(afterAmbient).toBeGreaterThan(beforeAmbient);

    // Repeated start is idempotent and creates no extra nodes.
    engine.startAmbient();
    expect(ctx.created.length).toBe(afterAmbient);

    expect(() => {
      engine.setLampLevel(0);
      engine.setLampLevel(0.25);
      engine.setLampLevel(1);
      engine.setLampLevel(120);
    }).not.toThrow();
    expect(ctx.created.length).toBe(afterAmbient);

    engine.stopAmbient();
    engine.stopAmbient();

    engine.startMusicBox();
    const afterMusic = ctx.created.length;
    expect(afterMusic).toBeGreaterThan(afterAmbient);
    engine.startMusicBox();
    expect(ctx.created.length).toBe(afterMusic);
    engine.stopMusicBox();
    engine.stopMusicBox();

    engine.startHeartbeat(90);
    const afterHeartbeat = ctx.created.length;
    expect(afterHeartbeat).toBeGreaterThan(afterMusic);
    engine.startHeartbeat(120);
    expect(ctx.created.length).toBe(afterHeartbeat);
    engine.stopHeartbeat();
    engine.stopHeartbeat();

    engine.dispose();
  });

  it('plays every SFX with volume/pitch/pan options and disconnects all nodes on dispose', async () => {
    vi.stubGlobal('AudioContext', FakeAudioContext);
    const engine = new AudioEngine();
    await engine.unlock();
    const ctx = FakeAudioContext.instances[0];

    for (const name of ALL_SFX) {
      const before = ctx.created.length;
      expect(() => {
        engine.playSfx(name, { volume: 0.8, pitch: 1.1, pan: 0.5 });
      }).not.toThrow();
      expect(ctx.created.length).toBeGreaterThan(before);
    }

    const silent = ctx.created.length;
    engine.playSfx('giggle', { volume: 0 });
    expect(ctx.created.length).toBe(silent);
    expect(() => engine.playSfx('unknown' as SfxName)).not.toThrow();

    engine.startAmbient();
    engine.startMusicBox();
    engine.startHeartbeat(60);
    engine.dispose();

    expect(ctx.closed).toBe(true);
    expect(ctx.created.every((node) => node.disconnectCount >= 1)).toBe(true);

    // The engine can be unlocked again after dispose.
    await engine.unlock();
    expect(FakeAudioContext.instances).toHaveLength(2);
    engine.dispose();
  });

  it('routes master through a dynamics compressor and grills pan into a StereoPannerNode', async () => {
    vi.stubGlobal('AudioContext', FakeAudioContext);
    const engine = new AudioEngine();
    engine.setMasterVolume(0.5);
    await engine.unlock();
    const ctx = FakeAudioContext.instances[0];

    const compressor = ctx.created.find(
      (node): node is FakeDynamicsCompressorNode => node instanceof FakeDynamicsCompressorNode,
    );
    expect(compressor).toBeDefined();
    expect(compressor!.ratio.value).toBeGreaterThan(1);
    expect(compressor!.connections).toContain(ctx.destination);

    const before = ctx.created.length;
    engine.playSfx('giggle', { pan: 0.75 });
    const panner = ctx.created
      .slice(before)
      .find((node): node is FakeStereoPannerNode => node instanceof FakeStereoPannerNode);
    expect(panner).toBeDefined();
    expect(panner!.pan.value).toBeCloseTo(0.75, 5);
    expect(panner!.connections.length).toBeGreaterThan(0);

    const beforeClamped = ctx.created.length;
    engine.playSfx('thud', { pan: -5 });
    const clamped = ctx.created
      .slice(beforeClamped)
      .find((node): node is FakeStereoPannerNode => node instanceof FakeStereoPannerNode);
    expect(clamped).toBeDefined();
    expect(clamped!.pan.value).toBe(-1);

    // Pan 0 keeps the dry path without creating a panner.
    const beforeDry = ctx.created.length;
    engine.playSfx('thud', { pan: 0 });
    expect(
      ctx.created
        .slice(beforeDry)
        .some((node) => node instanceof FakeStereoPannerNode),
    ).toBe(false);

    engine.dispose();
  });

  it('plays footstep as a short soft SFX with pan and stable repeated calls', async () => {
    vi.stubGlobal('AudioContext', FakeAudioContext);
    const engine = new AudioEngine();
    await engine.unlock();
    const ctx = FakeAudioContext.instances[0];

    const before = ctx.created.length;
    const destinationsBefore = ctx.destination.disconnectCount;
    expect(() => {
      engine.playSfx('footstep', { volume: 0.24, pitch: 0.94, pan: -0.08 });
      engine.playSfx('footstep', { volume: 0.24, pitch: 0.92, pan: 0.08 });
    }).not.toThrow();
    const created = ctx.created.slice(before);
    expect(created.length).toBeGreaterThan(before);
    // Low thump oscillator uses sub-200 Hz frequencies and the voice is panned.
    const osc = created.find((n): n is FakeOscillatorNode => n instanceof FakeOscillatorNode);
    expect(osc).toBeDefined();
    expect(osc!.frequency.value).toBeLessThan(200);
    const panners = created.filter((n): n is FakeStereoPannerNode => n instanceof FakeStereoPannerNode);
    expect(panners.map((p) => p.pan.value)).toEqual([-0.08, 0.08].map((v) => expect.closeTo(v, 5)));
    // Every scheduled source stops; nothing remains started forever.
    const sources = created.filter(
      (n): n is FakeOscillatorNode | FakeBufferSourceNode =>
        n instanceof FakeOscillatorNode || n instanceof FakeBufferSourceNode,
    );
    expect(sources.length).toBeGreaterThan(0);
    expect(sources.every((src) => src.stopped)).toBe(true);
    expect(ctx.destination.disconnectCount).toBe(destinationsBefore);

    // Repeating the same footstep creates fresh voices but never throws.
    const beforeRepeat = ctx.created.length;
    for (let i = 0; i < 12; i += 1) {
      engine.playSfx('footstep', { volume: 0.24, pitch: 0.92 + (i % 3) * 0.01, pan: i % 2 ? 0.08 : -0.08 });
    }
    expect(ctx.created.length).toBeGreaterThan(beforeRepeat);
    engine.dispose();
  });

  it('plays ambient layers with stereo events and cleans up every timer on dispose', async () => {
    vi.useFakeTimers();
    try {
      vi.stubGlobal('AudioContext', FakeAudioContext);
      const engine = new AudioEngine();
      await engine.unlock();
      const ctx = FakeAudioContext.instances[0];

      engine.startAmbient();
      ctx.currentTime = 12;
      vi.advanceTimersByTime(600); // triggers drip / pipe knock / crackle ticks

      const panners = ctx.created.filter((node) => node instanceof FakeStereoPannerNode);
      expect(panners.length).toBeGreaterThan(0);

      // Music box shimmer and bass scheduling stay idempotent while running.
      engine.startMusicBox();
      const afterMusic = ctx.created.length;
      ctx.currentTime += 1;
      vi.advanceTimersByTime(800);
      expect(ctx.created.length).toBeGreaterThan(afterMusic);
      engine.startMusicBox();
      engine.stopMusicBox();

      engine.startHeartbeat(140);
      vi.advanceTimersByTime(500);
      engine.startHeartbeat(90);
      engine.stopHeartbeat();

      // stopMusicBox fades out; nodes are released by the cleanup timer.
      engine.stopAmbient();
      engine.dispose();
      expect(vi.getTimerCount()).toBe(0);
      expect(ctx.created.every((node) => node.disconnectCount >= 1)).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each(['tape', 'music box'])('fades basement lullabies for the %s and resumes between phrases', async (source) => {
    vi.useFakeTimers();
    const engine = new AudioEngine();
    try {
      vi.stubGlobal('AudioContext', FakeAudioContext);
      await engine.unlock();
      const ctx = FakeAudioContext.instances[0];
      engine.startAmbient();

      const tick = (time: number) => {
        const before = ctx.created.length;
        ctx.currentTime = time;
        vi.advanceTimersByTime(200);
        // Only the wordless melody slides between several sustained notes.
        return ctx.created.slice(before).find((node): node is FakeOscillatorNode =>
          node instanceof FakeOscillatorNode && node.type === 'triangle' &&
          node.frequency.calls.filter((call) => call.method === 'linearRampToValueAtTime').length >= 6,
        );
      };
      expect(tick(3)).toBeUndefined();
      const first = tick(4);
      expect(first?.started).toBe(true);
      expect(first?.stopped).toBe(true);
      expect(tick(5)).toBeUndefined();

      if (source === 'tape') engine.startTape();
      else engine.startMusicBox();
      const gate = ctx.created.find((node): node is FakeGainNode =>
        node instanceof FakeGainNode && node.gain.calls.some((call) =>
          call.method === 'setTargetAtTime' && call.value === 0 && call.time === 5),
      );
      expect(gate).toBeDefined();
      expect(tick(40)).toBeUndefined();
      if (source === 'tape') engine.stopTape();
      else engine.stopMusicBox();
      expect(tick(41)).toBeUndefined();
      const second = tick(45);
      expect(second).toBeDefined();
      expect(second?.frequency.value).not.toBe(first?.frequency.value);
      expect(gate?.gain.value).toBe(1);

      engine.stopAmbient();
      vi.advanceTimersByTime(8000);
      expect(second?.disconnectCount).toBeGreaterThan(0);
      expect(tick(80)).toBeUndefined();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      engine.dispose();
      vi.useRealTimers();
    }
  });

  it('starts and stops the tape recording safely and cleans up nodes', async () => {
    vi.useFakeTimers();
    try {
      vi.stubGlobal('AudioContext', FakeAudioContext);
      const engine = new AudioEngine();
      await engine.unlock();
      const ctx = FakeAudioContext.instances[0];

      const before = ctx.created.length;
      engine.startTape();
      const afterStart = ctx.created.length;
      expect(afterStart).toBeGreaterThan(before);
      // Repeated start is idempotent.
      engine.startTape();
      expect(ctx.created.length).toBe(afterStart);

      ctx.currentTime = 1.7;
      vi.advanceTimersByTime(600);
      expect(ctx.created.length).toBeGreaterThan(afterStart);

      engine.stopTape();
      engine.stopTape();
      vi.advanceTimersByTime(800);
      engine.dispose();
      expect(ctx.closed).toBe(true);
      expect(ctx.created.every((node) => node.disconnectCount >= 1)).toBe(true);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('restarts ambient, music box and heartbeat after stopping', async () => {
    vi.stubGlobal('AudioContext', FakeAudioContext);
    const engine = new AudioEngine();
    await engine.unlock();
    const ctx = FakeAudioContext.instances[0];

    engine.startAmbient();
    engine.stopAmbient();
    const afterStop = ctx.created.length;
    engine.startAmbient();
    expect(ctx.created.length).toBeGreaterThan(afterStop);
    engine.stopAmbient();

    engine.startMusicBox();
    engine.stopMusicBox();
    const afterMusicStop = ctx.created.length;
    engine.startMusicBox();
    expect(ctx.created.length).toBeGreaterThan(afterMusicStop);
    engine.stopMusicBox();

    engine.startHeartbeat(70);
    engine.stopHeartbeat();
    const afterHeartStop = ctx.created.length;
    engine.startHeartbeat(90);
    expect(ctx.created.length).toBeGreaterThan(afterHeartStop);
    engine.stopHeartbeat();

    engine.startTape();
    engine.stopTape();
    const afterTapeStop = ctx.created.length;
    engine.startTape();
    expect(ctx.created.length).toBeGreaterThan(afterTapeStop);
    engine.stopTape();

    engine.dispose();
  });
});
