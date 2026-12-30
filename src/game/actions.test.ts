import { describe, expect, it } from 'vitest';
import { actionHint, resolveWorldAction, WorldActionFlags } from './actions';

const base: WorldActionFlags = {
  asleep: false,
  xrActive: false,
  epilogue: false,
  nearDoor: false,
  aimsDoor: false,
  inCradle: false,
  nearCradle: false,
  aimsBlanket: false,
  hoverDrawing: false,
  hoverRadio: false,
  hoverNote: false,
  pupsTarget: false,
};

describe('actions · unified world action priority', () => {
  it('awake: lore objects win over Pups, drawing before radio before note', () => {
    expect(resolveWorldAction({ ...base, hoverDrawing: true, hoverRadio: true, hoverNote: true, pupsTarget: true })).toBe('drawing');
    expect(resolveWorldAction({ ...base, hoverRadio: true, hoverNote: true, pupsTarget: true })).toBe('radio');
    expect(resolveWorldAction({ ...base, hoverNote: true, pupsTarget: true })).toBe('note');
    expect(resolveWorldAction({ ...base, pupsTarget: true })).toBe('pups');
    expect(resolveWorldAction(base)).toBeNull();
  });

  it('desktop asleep: door exit requires epilogue, tuck requires cradle reach', () => {
    expect(resolveWorldAction({ ...base, asleep: true, epilogue: true, nearDoor: true, aimsDoor: true })).toBe('exit-door');
    expect(resolveWorldAction({ ...base, asleep: true, epilogue: false, nearDoor: true, aimsDoor: true })).toBeNull();
    expect(resolveWorldAction({ ...base, asleep: true, epilogue: true, nearDoor: true, aimsDoor: false })).toBeNull();
    expect(
      resolveWorldAction({ ...base, asleep: true, inCradle: true, nearCradle: true, aimsBlanket: true }),
    ).toBe('tuck');
    expect(resolveWorldAction({ ...base, asleep: true, inCradle: false, nearCradle: true, aimsBlanket: true })).toBeNull();
    expect(resolveWorldAction({ ...base, asleep: true, inCradle: true, nearCradle: false, aimsBlanket: true })).toBeNull();
  });

  it('XR asleep allows door exit without desktop epilogue flag and prefers door over tuck', () => {
    expect(resolveWorldAction({ ...base, asleep: true, xrActive: true, nearDoor: true, aimsDoor: true })).toBe('exit-door');
    expect(
      resolveWorldAction({
        ...base,
        asleep: true,
        xrActive: true,
        epilogue: true,
        nearDoor: true,
        aimsDoor: true,
        inCradle: true,
        nearCradle: true,
        aimsBlanket: true,
      }),
    ).toBe('exit-door');
    expect(
      resolveWorldAction({ ...base, asleep: true, xrActive: true, inCradle: true, nearCradle: true, aimsBlanket: true }),
    ).toBe('tuck');
    expect(resolveWorldAction({ ...base, asleep: true, xrActive: true, hoverDrawing: true, pupsTarget: true })).toBeNull();
  });
});

describe('actions · XR world hint labels', () => {
  it('describes every action and tuck/radio state', () => {
    expect(actionHint('exit-door')).toContain('выйти');
    expect(actionHint('tuck', { covered: false })).toContain('укрыть');
    expect(actionHint('tuck', { covered: true })).toContain('поправить');
    expect(actionHint('radio', { radioPlaying: false })).toContain('включить');
    expect(actionHint('radio', { radioPlaying: true })).toContain('остановить');
    expect(actionHint('drawing')).toContain('рисунок');
    expect(actionHint('note')).toContain('записку');
    expect(actionHint('pups')).toContain('Пупса');
    expect(actionHint('radio', { hands: true })).toMatch(/^Щипок — /);
    expect(actionHint('radio', { hands: true })).not.toContain('Курок');
    expect(actionHint('note')).toContain('Курок');
    expect(actionHint(null)).toBe('');
  });
});
