import { describe, expect, it } from 'vitest';
import { GameProgress, HOLD_ROCK_CYCLES, LULLABY_SECONDS, NOTES, WARM_TRUST_THRESHOLD } from './logic';

function dtFrames(model: GameProgress, seconds: number, dt = 1 / 30): void {
  const frames = Math.round(seconds / dt);
  for (let i = 0; i < frames; i += 1) model.update(dt);
}

function tickleOnce(model: GameProgress): void {
  for (let i = 0; i < 60; i += 1) {
    model.update(1 / 30);
    if (model.tickle(1 / 30, 1)) return;
  }
  throw new Error('giggle did not trigger');
}

function gentleCarryAndRock(model: GameProgress): void {
  model.beginCarry(false);
  for (let i = 0; i < HOLD_ROCK_CYCLES; i += 1) {
    dtFrames(model, 0.6);
    model.rockHalfCycle();
  }
}

function layInCradle(model: GameProgress): void {
  if (!model.carried) model.beginCarry(false);
  model.endCarry(true, 0.05);
}

function lullabyToSleep(model: GameProgress): void {
  const frames = Math.ceil((LULLABY_SECONDS + 0.2) / (1 / 30));
  for (let i = 0; i < frames; i += 1) {
    model.update(1 / 30);
    if (model.lullaby(1 / 30, 1)) return;
  }
  throw new Error('lullaby did not finish');
}

describe('GameProgress', () => {
  it('completes the gentle path through all objectives and reaches the warm ending', () => {
    const model = new GameProgress();
    model.update(0.01);
    for (let i = 0; i < 20; i += 1) model.touch(1 / 30);
    expect(model.completed.has('touch')).toBe(true);
    const touchTrust = model.trust;
    expect(touchTrust).toBeGreaterThan(40);

    tickleOnce(model);
    expect(model.completed.has('tickle')).toBe(true);
    expect(model.drainEvents().some((e) => e.type === 'giggle')).toBe(true);

    gentleCarryAndRock(model);
    expect(model.completed.has('hold')).toBe(true);

    layInCradle(model);
    expect(model.completed.has('cradle')).toBe(true);
    expect(model.inCradle).toBe(true);
    expect(model.carried).toBe(false);

    lullabyToSleep(model);
    expect(model.asleep).toBe(true);
    expect(model.completed.has('lullaby')).toBe(true);
    expect(model.endingVariant).toBe('warm');
    expect(model.trust).toBeGreaterThanOrEqual(WARM_TRUST_THRESHOLD);
    const events = model.drainEvents();
    expect(events.some((e) => e.type === 'ending' && e.variant === 'warm')).toBe(true);
  });

  it('reaches the warm ending without notes when handled gently', () => {
    const model = new GameProgress();
    for (let i = 0; i < 20; i += 1) model.touch(1 / 30);
    tickleOnce(model);
    gentleCarryAndRock(model);
    layInCradle(model);
    lullabyToSleep(model);
    expect(model.notesRead.size).toBe(0);
    expect(model.endingVariant).toBe('warm');
  });

  it('penalises rough handling and drops, producing the bitter ending unless soothed', () => {
    const model = new GameProgress();
    model.beginCarry(false);
    dtFrames(model, 0.7);
    expect(model.rough()).toBe(true);
    expect(model.rough()).toBe(false); // cooldown
    const afterRough = model.trust;
    expect(afterRough).toBeLessThan(40);
    model.endCarry(false, 0.9);
    expect(model.trust).toBeLessThan(afterRough);
    expect(model.drainEvents().some((e) => e.type === 'cry' && e.reason === 'drop')).toBe(true);

    // still completes the story, but with the bitter ending
    tickleOnce(model);
    gentleCarryAndRock(model);
    layInCradle(model);
    lullabyToSleep(model);
    expect(model.asleep).toBe(true);
    expect(model.endingVariant).toBe('bitter');
  });

  it('notes are rewarded once and add trust', () => {
    const model = new GameProgress();
    const before = model.trust;
    expect(model.readNote('note1')?.id).toBe('note1');
    expect(model.readNote('note1')).toBeNull();
    expect(model.readNote('nope')).toBeNull();
    expect(model.notesRead.size).toBe(1);
    expect(model.trust).toBe(before + 4);
    for (const note of NOTES) model.readNote(note.id);
    expect(model.notesRead.size).toBe(NOTES.length);
  });

  it('gentle lowering without cradle does not punish the player', () => {
    const model = new GameProgress();
    model.beginCarry(false);
    dtFrames(model, 0.8);
    model.endCarry(false, 0.05);
    expect(model.trust).toBe(40);
    expect(model.drainEvents().some((e) => e.type === 'cry')).toBe(false);
  });

  it('cannot tickle or lullaby while carried and resets cleanly', () => {
    const model = new GameProgress();
    model.beginCarry(false);
    expect(model.tickle(0.1, 1)).toBe(false);
    expect(model.lullaby(0.1, 1)).toBe(false);
    model.reset();
    expect(model.snapshot().objectiveIndex).toBe(0);
    expect(model.trust).toBe(40);
    expect(model.notesRead.size).toBe(0);
    expect(model.carried).toBe(false);
  });

  it('re-placing the doll in the cradle does not farm trust', () => {
    const model = new GameProgress();
    model.beginCarry(false);
    model.endCarry(true, 0);
    const afterFirstPlacement = model.trust;
    for (let i = 0; i < 4; i += 1) {
      model.beginCarry(true);
      model.endCarry(true, 0);
    }
    expect(model.trust).toBe(afterFirstPlacement);
  });

  it('sleeping locks further actions', () => {
    const model = new GameProgress();
    layInCradle(model);
    lullabyToSleep(model);
    const trust = model.trust;
    model.rough();
    model.touch(1);
    expect(model.trust).toBe(trust);
    expect(model.locked).toBe(true);
  });

  it('picking up from the cradle cancels cradle state and pauses lullaby', () => {
    const model = new GameProgress();
    layInCradle(model);
    for (let i = 0; i < 40; i += 1) {
      model.update(1 / 30);
      model.lullaby(1 / 30, 1);
    }
    expect(model.lullabyProgress).toBeGreaterThan(0.2);
    model.beginCarry(true);
    expect(model.carried).toBe(true);
    expect(model.inCradle).toBe(false);
    expect(model.lullabyProgress).toBeLessThan(0.6);
  });
});
