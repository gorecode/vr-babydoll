/**
 * Procedural Web Audio engine for «ПУПС».
 * Stub replaced by the audio agent; see docs/CONTRACTS.md §3.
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

export class AudioEngine {
  muted = false;

  async unlock(): Promise<void> {}
  startAmbient(): void {}
  stopAmbient(): void {}
  setLampLevel(_level: number): void {}
  setMasterVolume(_volume: number): void {}
  setMuted(muted: boolean): void {
    this.muted = muted;
  }
  playSfx(_name: SfxName, _opts?: { volume?: number; pitch?: number }): void {}
  startMusicBox(): void {}
  stopMusicBox(): void {}
  startHeartbeat(_bpm?: number): void {}
  stopHeartbeat(): void {}
  dispose(): void {}
}

export const audio = new AudioEngine();
