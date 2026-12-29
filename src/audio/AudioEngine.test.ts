import { describe, expect, it } from 'vitest';
import { AudioEngine } from './AudioEngine';

describe('AudioEngine stub', () => {
  it('does not throw without Web Audio API', async () => {
    const engine = new AudioEngine();
    await expect(engine.unlock()).resolves.toBeUndefined();
    expect(() => {
      engine.startAmbient();
      engine.playSfx('giggle');
      engine.setMuted(true);
      engine.setLampLevel(0.5);
      engine.startMusicBox();
      engine.stopMusicBox();
      engine.dispose();
    }).not.toThrow();
    expect(engine.muted).toBe(true);
  });
});
