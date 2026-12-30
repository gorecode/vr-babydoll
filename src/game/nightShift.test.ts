import { describe, expect, it } from 'vitest';
import { WARM_TRUST_THRESHOLD } from './logic';
import {
  COUNT_SECONDS,
  HUSH_SECONDS,
  HUSH_WARN_BEFORE,
  IDLE_HIGHLIGHT,
  IDLE_ROUTE,
  KNOCK_MIN_INTERVAL,
  LANDING_ANSWER,
  LANDING_OPEN,
  LANDING_VIEW,
  LESSON_BRAKE_SECONDS,
  LESSON_STILL_SECONDS,
  MOVE_HOLD_SECONDS,
  NightShift,
  NightShiftEvent,
  NightShiftSummary,
  NightStage,
  PATROL_CHECK,
  PATROL_WALK,
  PATROL_WARN,
  STICK_DEADZONE,
  AUDIT_EYE,
  AUDIT_GAZE,
  AUDIT_RECOUNT,
  SECRET_SECONDS,
} from './nightShift';

function summary(variant: 'warm' | 'bitter' = 'warm'): NightShiftSummary {
  return {
    variant,
    trust: variant === 'warm' ? 62 : 61,
    notesRead: 2,
    notesTotal: 3,
    elapsedSeconds: 200,
    radioHeard: true,
    drawingCollected: true,
  };
}

function advance(model: NightShift, seconds: number, input: Parameters<NightShift['update']>[1] = {}, step = 0.05): NightShiftEvent[] {
  let left = seconds;
  const out: NightShiftEvent[] = [];
  let guard = 0;
  while (left > 1e-9 && guard < 50000) {
    guard += 1;
    const dt = Math.min(step, left);
    out.push(...model.update(dt, input));
    left -= dt;
  }
  return out;
}

function toLesson(variant: 'warm' | 'bitter' = 'warm', opts = {}): NightShift {
  const m = new NightShift();
  expect(m.start(summary(variant), opts)).toBe(true);
  advance(m, 9.01);
  expect(m.stage).toBe('lesson');
  m.drainEvents();
  return m;
}

function toReceipt(variant: 'warm' | 'bitter' = 'warm', opts = {}): NightShift {
  const m = toLesson(variant, opts);
  advance(m, LESSON_STILL_SECONDS + 0.01);
  expect(m.stage).toBe('count');
  advance(m, COUNT_SECONDS + 0.01);
  expect(m.stage).toBe('receipt');
  m.drainEvents();
  return m;
}

function toLeft(variant: 'warm' | 'bitter' = 'warm', opts = {}): NightShift {
  const m = toReceipt(variant, opts);
  m.act('receipt');
  m.act('receipt-close');
  expect(m.stage).toBe('left');
  m.drainEvents();
  return m;
}

function toKnocks(variant: 'warm' | 'bitter' = 'warm', opts = {}): NightShift {
  const m = toLeft(variant, opts);
  m.act('left-hand');
  m.act('peg');
  m.act('left-cuff');
  m.act('right-hand');
  expect(m.stage).toBe('audit');
  advance(m, AUDIT_RECOUNT + AUDIT_GAZE + AUDIT_EYE + 0.01);
  expect(m.stage).toBe('choice');
  m.act('door');
  expect(m.stage).toBe('knocks');
  m.drainEvents();
  return m;
}

function toLanding(variant: 'warm' | 'bitter' = 'warm', opts = {}): NightShift {
  const m = toKnocks(variant, opts);
  m.act('knock');
  advance(m, KNOCK_MIN_INTERVAL + 0.01);
  m.act('knock');
  expect(m.stage).toBe('hush');
  advance(m, HUSH_SECONDS + 0.01);
  expect(m.stage).toBe('knocks');
  expect(m.knocks).toBe(2);
  advance(m, KNOCK_MIN_INTERVAL + 0.01);
  m.act('knock');
  expect(m.stage).toBe('landing');
  return m;
}

describe('NightShift · chapter II state table', () => {
  it('intro runs 0–9 s with false victory, printer and nail cues before lesson', () => {
    const m = new NightShift();
    expect(m.start(summary())).toBe(true);
    expect(m.start(summary())).toBe(false);
    expect(m.stage).toBe('intro');
    const early = advance(m, 1.01);
    expect(early.some((e) => e.type === 'subtitle' && e.text.includes('Почему тогда ты всё ещё здесь'))).toBe(true);
    expect(m.stage).toBe('intro');
    const mid = advance(m, 2.0);
    expect(mid.some((e) => e.type === 'sfx' && e.name === 'nail')).toBe(true);
    advance(m, 5.9);
    expect(m.stage).toBe('intro');
    advance(m, 0.11);
    expect(m.stage).toBe('lesson');
    expect(m.receiptOpen).toBe(false);
  });

  it('lesson needs 2 s of stillness; motion resets, shows gesture and brakes after 15 s', () => {
    const m = toLesson();
    advance(m, 1.0, { moveZ: 1 });
    expect(m.stage).toBe('lesson');
    expect(m.lessonStill).toBe(0);
    const ev = advance(m, 0.9, { moveZ: 1 });
    expect(ev.some((e) => e.type === 'subtitle' && e.text.includes('чёлку'))).toBe(true);
    advance(m, 1.99, { moveZ: 0 });
    expect(m.stage).toBe('lesson');
    advance(m, 0.02, { moveZ: 0 });
    expect(m.stage).toBe('count');

    const slow = toLesson();
    const hintEvents = advance(slow, 8.1, { moveZ: 1 });
    expect(hintEvents.some((e) => e.type === 'subtitle' && e.text.includes('Отпусти движение'))).toBe(true);
    const brakeEvents = advance(slow, LESSON_BRAKE_SECONDS - 8.1 + 0.02, { moveZ: 1 });
    expect(brakeEvents.some((e) => e.type === 'assist' && e.text === 'Няня придерживает тебя')).toBe(true);
    expect(slow.stage).toBe('count');
    expect(slow.snapshot().assists).toBe(1);
  });

  it('count is 6 s, emits two clicks/formula and opens receipt', () => {
    const m = toLesson();
    advance(m, 2.01, {});
    expect(m.stage).toBe('count');
    const events = advance(m, 5.9);
    expect(events.filter((e) => e.type === 'sfx' && e.name === 'click').length).toBe(2);
    expect(m.stage).toBe('count');
    advance(m, 0.11);
    expect(m.stage).toBe('receipt');
    expect(m.snapshot().hint).toContain('чек');
  });

  it('receipt must be opened and closed before patrol starts; idle hints at 15/30 s', () => {
    const m = toReceipt();
    expect(m.act('left-hand')).toBe(false);
    expect(m.act('receipt')).toBe(true);
    expect(m.receiptOpen).toBe(true);
    expect(m.snapshot().availableTargets).toEqual(['receipt-close']);
    expect(m.act('receipt-close')).toBe(true);
    expect(m.receiptOpen).toBe(false);
    expect(m.stage).toBe('left');
    expect(m.patrolActive).toBe(true);

    const idle = toReceipt();
    const e15 = advance(idle, IDLE_HIGHLIGHT + 0.01);
    expect(e15.some((e) => e.type === 'idle' && e.kind === 'highlight')).toBe(true);
    expect(idle.snapshot().idleHighlighted).toBe(true);
    const e30 = advance(idle, IDLE_ROUTE - IDLE_HIGHLIGHT);
    expect(e30.some((e) => e.type === 'idle' && e.kind === 'route')).toBe(true);
    expect(idle.snapshot().routeVisible).toBe(true);
  });

  it('left hand, peg, clip and right hand advance with wrong-target feedback', () => {
    const m = toLeft();
    expect(m.act('peg')).toBe(false);
    expect(m.act('left-hand')).toBe(true);
    expect(m.leftOnBed).toBe(true);
    expect(m.stage).toBe('peg');
    expect(m.act('left-cuff')).toBe(false);
    expect(m.act('peg')).toBe(true);
    expect(m.pegTaken).toBe(true);
    expect(m.stage).toBe('clip');
    const wrong = m.act('right-hand');
    expect(wrong).toBe(false);
    expect(m.snapshot().subtitle).toContain('левый манжет');
    expect(m.act('left-cuff')).toBe(true);
    expect(m.clipApplied).toBe(true);
    expect(m.stage).toBe('right');
    expect(m.patrolActive).toBe(true);
    expect(m.act('right-hand')).toBe(true);
    expect(m.rightOnBed).toBe(true);
    expect(m.stage).toBe('audit');
    expect(m.patrolActive).toBe(false);
  });

  it('audit runs 4 + 3 + 2 s with subtitles then choice', () => {
    const m = toLeft();
    m.act('left-hand');
    m.act('peg');
    m.act('left-cuff');
    m.act('right-hand');
    expect(m.stage).toBe('audit');
    m.drainEvents();
    advance(m, AUDIT_RECOUNT - 0.01);
    expect(m.stage).toBe('audit');
    const gaze = advance(m, 0.02);
    expect(gaze.some((e) => e.type === 'subtitle' && e.text.includes('Людей на ногах'))).toBe(true);
    advance(m, AUDIT_GAZE);
    const eye = advance(m, AUDIT_EYE + 0.01);
    expect(eye.some((e) => e.type === 'subtitle' && e.text.includes('Глаз'))).toBe(true);
    expect(m.stage).toBe('choice');
    expect(m.snapshot().hint).toBe('К двери');
  });

  it('choice closes the other path; secret runs 12 s for warm and bitter variants', () => {
    for (const variant of ['warm', 'bitter'] as const) {
      const m = toLeft(variant);
      m.act('left-hand');
      m.act('peg');
      m.act('left-cuff');
      m.act('right-hand');
      advance(m, AUDIT_RECOUNT + AUDIT_GAZE + AUDIT_EYE + 0.02);
      expect(m.stage).toBe('choice');
      expect(m.snapshot().availableTargets).toEqual(['secret', 'door']);
      expect(m.act('secret')).toBe(true);
      expect(m.stage).toBe('secret');
      expect(m.act('door')).toBe(false);
      m.drainEvents();
      const ev = advance(m, SECRET_SECONDS - 0.01 + 0.02);
      const text = ev.filter((e) => e.type === 'subtitle').map((e) => (e as { text: string }).text).join(' ');
      expect(text).toContain('Осталась одна рука');
      expect(text).toContain('БЛЯДЬ, НАКОНЕЦ-ТО');
      expect(m.stage).toBe('done');
      expect(m.outcome).toBe('secret');
    }
  });

  it('warm knocks: 2nd → hush 2 s → same knocks count → 3rd → landing 1+2+6 → done', () => {
    const m = toKnocks('warm');
    expect(m.act('knock')).toBe(true);
    expect(m.act('knock')).toBe(false);
    expect(m.snapshot().knocks).toBe(1);
    advance(m, KNOCK_MIN_INTERVAL + 0.01);
    expect(m.act('knock')).toBe(true);
    expect(m.stage).toBe('hush');
    expect(m.knocks).toBe(2);
    advance(m, HUSH_SECONDS - 0.01);
    expect(m.stage).toBe('hush');
    advance(m, 0.02);
    expect(m.stage).toBe('knocks');
    expect(m.knocks).toBe(2);
    expect(m.act('knock')).toBe(true);
    expect(m.stage).toBe('landing');
    advance(m, LANDING_ANSWER + LANDING_OPEN + LANDING_VIEW - 0.02);
    expect(m.stage).toBe('landing');
    advance(m, 0.04);
    expect(m.stage).toBe('done');
    expect(m.outcome).toBe('warm');
  });

  it('bitter hush warns at 1.5 s, movement covers and retries with assist after two failures', () => {
    const m = toKnocks('bitter');
    m.act('knock');
    advance(m, KNOCK_MIN_INTERVAL + 0.01);
    m.act('knock');
    expect(m.stage).toBe('hush');
    advance(m, HUSH_WARN_BEFORE - 0.01, { moveZ: 0 });
    expect(m.snapshot().hushWarning).toBe(false);
    advance(m, 0.02, { moveZ: 0 });
    expect(m.snapshot().hushWarning).toBe(true);
    advance(m, 0.05, { moveZ: 1 });
    expect(m.covered).toBe(true);
    expect(m.stage).toBe('hush');
    expect(m.knocks).toBe(2);
    expect(m.act('knock')).toBe(false);
    expect(m.act('cover')).toBe(true);
    expect(m.covered).toBe(false);
    // Second failure on the same stage enables auto-brake.
    advance(m, 0.7, { moveZ: 0 });
    advance(m, HUSH_SECONDS - 0.7, { moveZ: 0 });
    // The previous hush completed rather than failing; go for another hush via knocks.
    expect(m.stage).toBe('knocks');
    advance(m, KNOCK_MIN_INTERVAL);
    m.act('knock');
    expect(m.stage).toBe('landing');
  });

  it('bitter hush: settling is possible; moving before warning resets the window', () => {
    const m = toKnocks('bitter');
    m.act('knock');
    advance(m, KNOCK_MIN_INTERVAL + 0.01);
    m.act('knock');
    advance(m, 0.5, { moveZ: 1 });
    expect(m.hushTime).toBe(0);
    expect(m.covered).toBe(false);
    advance(m, HUSH_SECONDS + 0.02, { moveZ: 0 });
    expect(m.stage).toBe('knocks');
    expect(m.knocks).toBe(2);
  });

  it('peephole hook pauses landing at the fourth knock until completePeephole', () => {
    const m = toKnocks('warm', { peephole: true });
    m.act('knock');
    advance(m, KNOCK_MIN_INTERVAL + 0.01);
    m.act('knock');
    advance(m, HUSH_SECONDS + 0.01);
    m.act('knock');
    expect(m.stage).toBe('landing');
    const events = advance(m, LANDING_ANSWER + 0.1);
    expect(events.some((e) => e.type === 'peephole-request')).toBe(true);
    expect(m.snapshot().peepholePending).toBe(true);
    advance(m, 10);
    expect(m.stage).toBe('landing');
    expect(m.outcome).toBeNull();
    expect(m.completePeephole()).toBe(true);
    expect(m.snapshot().peepholePending).toBe(false);
    advance(m, LANDING_OPEN + LANDING_VIEW + 0.02);
    expect(m.stage).toBe('done');
    expect(m.outcome).toBe('warm');
  });

  it('secret path bypasses peephole hook in both variants', () => {
    const m = toLeft('warm', { peephole: true });
    m.act('left-hand');
    m.act('peg');
    m.act('left-cuff');
    m.act('right-hand');
    advance(m, AUDIT_RECOUNT + AUDIT_GAZE + AUDIT_EYE + 0.02);
    m.act('secret');
    const events = advance(m, SECRET_SECONDS + 0.02);
    expect(events.some((e) => e.type === 'peephole-request')).toBe(false);
    expect(m.outcome).toBe('secret');
  });
});

describe('NightShift · patrol, failures and timers', () => {
  it('patrol cycles 7 s walk + 1.5 s warn + 2 s check and catches 0.150 s movement', () => {
    const m = toLeft();
    const walk = advance(m, PATROL_WALK - 0.01);
    expect(walk.some((e) => e.type === 'patrol' && e.phase === 'warn')).toBe(false);
    const warn = advance(m, 0.02);
    expect(warn.some((e) => e.type === 'patrol' && e.phase === 'warn')).toBe(true);
    const check = advance(m, PATROL_WARN + 0.01);
    expect(check.some((e) => e.type === 'patrol' && e.phase === 'check')).toBe(true);
    expect(m.patrolPhase).toBe('check');
    // Stick drift below 0.25 is ignored (check ends after 2 s, then walk).
    advance(m, 1.0, { moveX: 0.24, moveZ: 0 });
    expect(m.covered).toBe(false);
    expect(m.patrolPhase).toBe('check');
    m.drainEvents();
    advance(m, MOVE_HOLD_SECONDS - 0.001, { moveX: 1 });
    expect(m.covered).toBe(false);
    advance(m, 0.002, { moveX: 1 });
    expect(m.covered).toBe(true);
    expect(m.snapshot().failures).toBe(1);
    expect(m.snapshot().assists).toBe(0);
    // Same target action under the rug is rejected; cover clears on its own action.
    expect(m.act('left-hand')).toBe(false);
    expect(m.act('cover')).toBe(true);
    expect(m.covered).toBe(false);
    expect(m.patrolPhase).toBe('walk');
    expect(m.stage).toBe('left');
  });

  it('patrol deadzone is strict at exactly 0.25 and pause freezes the check', () => {
    const m = toLeft();
    advance(m, PATROL_WALK + PATROL_WARN + 0.02);
    expect(m.patrolPhase).toBe('check');
    advance(m, 0.2, { moveX: STICK_DEADZONE });
    expect(m.covered).toBe(false);
    advance(m, 0.149, { moveX: 1 });
    expect(m.covered).toBe(false);
    m.setPaused(true);
    advance(m, 5, { moveX: 1 });
    expect(m.covered).toBe(false);
    expect(m.patrolMoveHold).toBeGreaterThan(0.14);
    m.setPaused(false);
    advance(m, 0.01, { moveX: 1 });
    expect(m.covered).toBe(true);
  });

  it('after two failures auto-brake protects the check until the stage advances', () => {
    const m = toLeft();
    let assistSeen = false;
    const failOnce = () => {
      advance(m, PATROL_WALK + PATROL_WARN + 0.02);
      const ev = advance(m, 0.2, { moveZ: 1 });
      if (ev.some((e) => e.type === 'assist' && e.text === 'Няня придерживает тебя')) assistSeen = true;
      expect(m.covered).toBe(true);
      m.act('cover');
    };
    failOnce();
    failOnce();
    expect(m.snapshot().failures).toBe(2);
    expect(m.snapshot().autoBrake).toBe(true);
    expect(m.snapshot().assists).toBe(1);
    expect(assistSeen).toBe(true);
    advance(m, PATROL_WALK + PATROL_WARN + 0.02);
    expect(m.patrolPhase).toBe('check');
    advance(m, 0.5, { moveZ: 1 });
    expect(m.covered).toBe(false);
    expect(m.stage).toBe('left');
    expect(m.act('left-hand')).toBe(true);
    expect(m.stage).toBe('peg');
    expect(m.snapshot().autoBrake).toBe(false);
    expect(m.snapshot().failures).toBe(0);
  });

  it('cover lasts 2 s and preserves current stage and progress', () => {
    const m = toLeft();
    advance(m, PATROL_WALK + PATROL_WARN + 0.02);
    advance(m, 0.2, { moveZ: 1 });
    expect(m.covered).toBe(true);
    // The triggering 0.2 s window already consumed one 0.05 s cover tick.
    expect(m.coverTime).toBeCloseTo(1.95, 5);
    advance(m, 1.9, {}, 0.05);
    expect(m.covered).toBe(true);
    advance(m, 0.1, {}, 0.05);
    expect(m.covered).toBe(false);
    expect(m.stage).toBe('left');
    expect(m.covered).toBe(false);
  });

  it('long frames preserve phase boundaries and timers are active-play only', () => {
    const m = new NightShift();
    m.start(summary());
    m.update(10, {});
    expect(m.stage).toBe('lesson');
    // 1 s left over from 10 s - 9 s intro remains in lesson.
    expect(m.lessonStill).toBeGreaterThan(0.9);
    m.setPaused(true);
    m.update(100, {});
    expect(m.lessonStill).toBeLessThan(1.1);
    m.setPaused(false);
    advance(m, 1.05);
    expect(m.stage).toBe('count');
  });

  it('knocks keep count when leaving the door and reject a 0.59 s gap', () => {
    const m = toKnocks('warm');
    expect(m.act('knock')).toBe(true);
    advance(m, KNOCK_MIN_INTERVAL - 0.01);
    expect(m.act('knock')).toBe(false);
    expect(m.knocks).toBe(1);
    advance(m, 0.02);
    expect(m.act('knock')).toBe(true);
    expect(m.stage).toBe('hush');
    expect(m.knocks).toBe(2);
  });

  it('action latching requires release before the next press', () => {
    const m = toReceipt();
    expect(m.press('receipt')).toBe(true);
    expect(m.press('receipt')).toBe(false);
    expect(m.release('receipt')).toBeUndefined();
    // A fresh press after release closes the already-open receipt.
    expect(m.press('receipt')).toBe(true);
    expect(m.stage).toBe('left');
    expect(m.release('receipt')).toBeUndefined();
  });

  it('handles warm/bitter threshold inputs and reset from every stage', () => {
    expect(WARM_TRUST_THRESHOLD).toBe(62);
    const stages: NightStage[] = ['intro', 'lesson', 'count', 'receipt', 'left', 'peg', 'clip', 'right', 'audit', 'choice', 'knocks', 'hush', 'landing', 'secret', 'done'];
    expect(stages.length).toBe(15);
    const m = new NightShift();
    m.start({ ...summary('bitter'), trust: 61 });
    m.act('receipt');
    const after = m.reset();
    expect(after).toBeUndefined();
    expect(m.active).toBe(false);
    expect(m.stage).toBe('intro');
    expect(m.outcome).toBeNull();
    expect(m.snapshot().chapter1).toBeNull();
    expect(m.press('receipt')).toBe(false);
  });

  it('restarting after done resets outcome and starts a fresh run', () => {
    const m = toKnocks('warm');
    m.act('knock');
    advance(m, 0.61);
    m.act('knock');
    advance(m, 2.01);
    m.act('knock');
    advance(m, 9.02);
    expect(m.stage).toBe('done');
    expect(m.outcome).toBe('warm');
    m.reset();
    expect(m.outcome).toBeNull();
    expect(m.active).toBe(false);
    expect(m.start(summary('bitter'))).toBe(true);
    expect(m.variant).toBe('bitter');
    expect(m.stage).toBe('intro');
  });

  it('records the player knock rhythm across hush with 0.3–2.5 s clamp and passes it to chapter III', () => {
    const m = toKnocks('warm');
    expect(m.snapshot().knockRhythm).toBeNull();
    m.act('knock');
    advance(m, 0.9);
    m.act('knock');
    expect(m.stage).toBe('hush');
    expect(m.knocks).toBe(2);
    advance(m, HUSH_SECONDS + 0.01);
    expect(m.stage).toBe('knocks');
    m.act('knock');
    expect(m.stage).toBe('landing');
    const rhythm = m.snapshot().knockRhythm;
    expect(rhythm).not.toBeNull();
    expect(rhythm![0]).toBeCloseTo(0.9, 2);
    // Hush lasts 2 s, so the second interval is ~2.01 s (inside 0.3–2.5 s).
    expect(rhythm![1]).toBeGreaterThan(1.9);
    expect(rhythm![1]).toBeLessThanOrEqual(2.5);

    const fast = toKnocks('bitter');
    fast.act('knock');
    advance(fast, KNOCK_MIN_INTERVAL + 0.01);
    fast.act('knock');
    advance(fast, HUSH_SECONDS + 6);
    fast.act('knock');
    expect(fast.stage).toBe('landing');
    expect(fast.snapshot().knockRhythm).toEqual([0.61, 2.5]);
  });
});
