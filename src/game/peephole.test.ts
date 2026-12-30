import { describe, expect, it } from 'vitest';
import {
  PEEPHOLE_CATCH_MARGIN_SECONDS,
  PEEPHOLE_CATCH_PHOTO_SECONDS,
  PEEPHOLE_CATCH_SLEEVE_SECONDS,
  PEEPHOLE_CHECK_TEXT,
  PEEPHOLE_DIALOGUE,
  PEEPHOLE_HELP_AFTER,
  PEEPHOLE_HELP_TEXT,
  PEEPHOLE_INTRO_END,
  PEEPHOLE_KNOCK_TAIL,
  PEEPHOLE_PHOTO_STAMP,
  PEEPHOLE_RHYTHM_MAX,
  PEEPHOLE_RHYTHM_MIN,
  PEEPHOLE_SAFE_STAGE_SECONDS,
  PEEPHOLE_SILENCE_SECONDS,
  PEEPHOLE_TASK_TITLE,
  Peephole,
  PeepholeAction,
  PeepholeEvent,
  peepholeActionLabel,
} from './peephole';

function advance(m: Peephole, seconds: number, step = 0.05): PeepholeEvent[] {
  const out: PeepholeEvent[] = [];
  let left = seconds;
  let guard = 0;
  while (left > 1e-9 && guard < 20000) {
    guard += 1;
    const dt = Math.min(step, left);
    out.push(...m.update(dt));
    left -= dt;
  }
  return out;
}

function drainAct(m: Peephole, action: PeepholeAction): PeepholeEvent[] {
  const before = m.drainEvents();
  m.act(action);
  return [...before, ...m.drainEvents()];
}

function toReady(rhythm: [number, number] = [0.8, 1.5]): Peephole {
  const m = new Peephole();
  expect(m.start({ rhythm, variant: 'warm' })).toBe(true);
  advance(m, PEEPHOLE_SILENCE_SECONDS + 0.01);
  expect(m.stage).toBe('knocking');
  advance(m, rhythm[0] + rhythm[1] + PEEPHOLE_KNOCK_TAIL + 0.02);
  expect(m.stage).toBe('ready');
  return m;
}

function toTask(rhythm: [number, number] = [0.8, 1.5]): Peephole {
  const m = toReady(rhythm);
  m.act('look');
  expect(m.stage).toBe('intro');
  advance(m, PEEPHOLE_INTRO_END + 0.02);
  expect(m.stage).toBe('task');
  m.drainEvents();
  return m;
}

function toCaught(m: Peephole): PeepholeEvent[] {
  const events = advance(m, PEEPHOLE_SAFE_STAGE_SECONDS * 3 + PEEPHOLE_CATCH_MARGIN_SECONDS + 0.4);
  expect(m.stage).toBe('caught');
  return events;
}

describe('Peephole · chapter III state machine', () => {
  it('clamps the remembered rhythm, waits 3 s of silence and repeats three knocks with it', () => {
    const m = new Peephole();
    expect(m.start({ rhythm: [0.05, 9], variant: 'warm' })).toBe(true);
    expect(m.rhythm).toEqual([PEEPHOLE_RHYTHM_MIN, PEEPHOLE_RHYTHM_MAX]);
    expect(m.active).toBe(true);
    expect(m.stage).toBe('silence');
    expect(m.snapshot().actions).toEqual([]);
    advance(m, PEEPHOLE_SILENCE_SECONDS - 0.01);
    expect(m.stage).toBe('silence');
    const knockStart = advance(m, 0.02);
    expect(knockStart.some((e) => e.type === 'knock' && e.count === 1)).toBe(true);
    expect(m.stage).toBe('knocking');
    expect(m.snapshot().subtitle).toContain('повторяют');
    // No second knock before the first remembered interval (clamped to 0.3 s minimum).
    const tooEarly = advance(m, 0.2);
    expect(tooEarly.some((e) => e.type === 'sfx' && e.name === 'knock-2')).toBe(false);
    const k2 = advance(m, 0.15);
    expect(k2.some((e) => e.type === 'sfx' && e.name === 'knock-2')).toBe(true);
    advance(m, 0.3);
    expect(m.stage).toBe('knocking');
    // Third knock arrives after the second interval (clamped to max 2.5 s).
    const k3 = advance(m, 2.3);
    expect(k3.some((e) => e.type === 'sfx' && e.name === 'knock-3')).toBe(true);
    const readyEvents = advance(m, PEEPHOLE_KNOCK_TAIL + 0.04);
    expect(m.stage).toBe('ready');
    expect(m.snapshot().actions).toEqual(['look']);
    expect(readyEvents.some((e) => e.type === 'sfx' && e.name === 'peephole-click')).toBe(true);
    expect(m.snapshot().hint).toContain('глазке');
  });

  it('plays the dialogue in order with a pause, ties/untie sleeves and opens the task', () => {
    const m = toReady([0.6, 1.2]);
    m.act('look');
    expect(m.stage).toBe('intro');
    expect(m.viewOpen).toBe(true);
    expect(m.viewMode).toBe('hall');
    expect(m.snapshot().actions).toEqual([]);
    expect(m.snapshot().canMove).toBe(false);
    const events: PeepholeEvent[] = [];
    const lines: Array<{ text: string; at: number }> = [];
    let sawTied = false;
    let sawUntied = false;
    let elapsed = 0;
    for (let i = 0; i < Math.ceil((PEEPHOLE_INTRO_END + 0.2) / 0.05); i += 1) {
      const ev = m.update(0.05);
      elapsed += 0.05;
      for (const e of ev) {
        if (e.type === 'subtitle') lines.push({ text: e.text, at: elapsed });
      }
      events.push(...ev);
      if (m.snapshot().sleevesTied) sawTied = true;
      else if (elapsed > 0.8) sawUntied = true;
    }
    expect(sawTied).toBe(true);
    expect(sawUntied).toBe(true);
    const dialogueTexts = lines.filter((l) => PEEPHOLE_DIALOGUE.some((d) => d.text === l.text));
    expect(dialogueTexts.map((l) => l.text)).toEqual([
      'Кто там?',
      'Я.',
      'А я тогда кто?',
      'Я за руками. Мне на работу',
    ]);
    // Pause between the third line and the final line.
    expect(dialogueTexts[3].at - dialogueTexts[2].at).toBeGreaterThan(2.0);
    expect(m.stage).toBe('task');
    expect(m.viewOpen).toBe(false);
    expect(m.viewMode).toBe('closed');
    expect(m.snapshot().title).toBe(PEEPHOLE_TASK_TITLE);
    expect(m.snapshot().actions).toEqual(['record', 'look', 'mirror']);
    expect(events.some((e) => e.type === 'segment' && e.segment === 'obtain')).toBe(true);
    expect(m.snapshot().canMove).toBe(true);
  });

  it('looking through the peephole freezes the double and closing returns movement', () => {
    const m = toTask();
    expect(drainAct(m, 'look').some((e) => e.type === 'view' && e.mode === 'hall')).toBe(true);
    expect(m.viewOpen).toBe(true);
    expect(m.snapshot().observed).toBe(true);
    expect(m.snapshot().canMove).toBe(false);
    expect(m.snapshot().actions).toEqual(['close']);
    advance(m, 20);
    expect(m.infiltrateStage).toBe(0);
    expect(m.failures).toBe(0);
    drainAct(m, 'close');
    expect(m.viewOpen).toBe(false);
    expect(m.snapshot().canMove).toBe(true);
    const ev = advance(m, PEEPHOLE_SAFE_STAGE_SECONDS + 0.02);
    expect(ev.some((e) => e.type === 'stage-clue' && e.stage === 1)).toBe(true);
    expect(m.infiltrateStage).toBe(1);
    // Reopening after infiltration shows an empty hallway.
    drainAct(m, 'look');
    expect(m.viewMode).toBe('empty');
  });

  it('portable mirror freezes the double, blocks the tape recorder, and toggling releases it', () => {
    const m = toTask();
    expect(drainAct(m, 'mirror').some((e) => e.type === 'sfx')).toBe(true);
    expect(m.mirrorHeld).toBe(true);
    expect(m.snapshot().observed).toBe(true);
    expect(peepholeActionLabel('mirror', m.snapshot())).toBe('Опустить зеркальце');
    advance(m, 12);
    expect(m.infiltrateStage).toBe(0);
    const rejected = drainAct(m, 'record');
    expect(rejected.some((e) => e.type === 'sfx' && e.name === 'error')).toBe(true);
    expect(m.rhythmRecorded).toBe(false);
    expect(m.segment).toBe('obtain');
    expect(m.snapshot().subtitle).toContain('опусти зеркальце');
    drainAct(m, 'mirror');
    expect(m.mirrorHeld).toBe(false);
    const recorded = drainAct(m, 'record');
    expect(recorded.some((e) => e.type === 'recorded')).toBe(true);
    expect(recorded.some((e) => e.type === 'segment' && e.segment === 'deliver')).toBe(true);
    expect(m.rhythmRecorded).toBe(true);
    expect(m.segment).toBe('deliver');
    expect(m.snapshot().actions).toEqual(['look', 'mirror']);
    expect(m.snapshot().inventory).toContain('плёнку');
  });

  it('three infiltration stages show clues, the final margin warns, catch cuts to the 3×4 photo and rolls back with rhythm kept', () => {
    const m = toTask();
    m.act('record');
    m.drainEvents();
    const ev1 = advance(m, PEEPHOLE_SAFE_STAGE_SECONDS + 0.06);
    expect(ev1.some((e) => e.type === 'stage-clue' && e.stage === 1)).toBe(true);
    expect(m.snapshot().subtitle).toContain('Ботинки под дверью');
    expect(m.snapshot().hint).toContain('Ботинки под дверью');
    advance(m, PEEPHOLE_SAFE_STAGE_SECONDS + 0.05);
    expect(m.infiltrateStage).toBe(2);
    expect(m.snapshot().subtitle).toContain('Рукав ощупывает пол');
    advance(m, PEEPHOLE_SAFE_STAGE_SECONDS + 0.05);
    expect(m.infiltrateStage).toBe(3);
    expect(m.snapshot().subtitle).toContain('Затылок в зеркале');
    expect(m.snapshot().alertText).toContain('подними зеркальце');
    const margin = m.snapshot().safeRemaining;
    expect(margin).toBeGreaterThan(1.1);
    advance(m, 0.5);
    expect(m.snapshot().safeRemaining).toBeLessThan(margin);
    // Observation at stage 3 freezes the last margin.
    m.act('mirror');
    expect(m.mirrorHeld).toBe(true);
    advance(m, 5);
    expect(m.failures).toBe(0);
    m.act('mirror');
    // Trigger the catch.
    const caughtEvents = advance(m, PEEPHOLE_CATCH_MARGIN_SECONDS + 0.1);
    expect(caughtEvents.some((e) => e.type === 'caught' && e.phase === 'sleeve')).toBe(true);
    expect(m.stage).toBe('caught');
    expect(m.caughtPhase).toBe('sleeve');
    expect(m.snapshot().subtitle).toContain('Рукав ложится тебе на плечо');
    expect(m.snapshot().photoVisible).toBe(false);
    advance(m, PEEPHOLE_CATCH_SLEEVE_SECONDS + 0.02);
    expect(m.photoVisible).toBe(true);
    expect(m.caughtPhase).toBe('photo');
    expect(m.snapshot().title).toBe(PEEPHOLE_PHOTO_STAMP);
    expect(m.snapshot().canMove).toBe(false);
    const rbEvents = advance(m, PEEPHOLE_CATCH_PHOTO_SECONDS + 0.02);
    expect(rbEvents.some((e) => e.type === 'photo' && e.visible === false)).toBe(true);
    expect(rbEvents.some((e) => e.type === 'rollback' && e.segment === 'deliver' && e.failures === 1)).toBe(true);
    expect(m.stage).toBe('task');
    expect(m.failures).toBe(1);
    expect(m.infiltrateStage).toBe(0);
    expect(m.rhythmRecorded).toBe(true);
    expect(m.segment).toBe('deliver');
    expect(m.helpShown).toBe(false);
    expect(m.photoVisible).toBe(false);
    expect(m.mirrorHeld).toBe(false);
    expect(m.viewOpen).toBe(false);
  });

  it('second failure shows help while keeping the recorded rhythm; obtain rollback happens before recording', () => {
    const m = toTask();
    // Catch before recording -> obtain rollback, rhythm still absent.
    toCaught(m);
    const rb = advance(m, PEEPHOLE_CATCH_SLEEVE_SECONDS + PEEPHOLE_CATCH_PHOTO_SECONDS + 0.02);
    expect(rb.some((e) => e.type === 'rollback' && e.segment === 'obtain' && e.failures === 1)).toBe(true);
    expect(m.rhythmRecorded).toBe(false);
    expect(m.segment).toBe('obtain');
    // Record, then catch twice: help appears on the second failure with rhythm kept.
    m.act('record');
    m.drainEvents();
    toCaught(m);
    advance(m, PEEPHOLE_CATCH_SLEEVE_SECONDS + PEEPHOLE_CATCH_PHOTO_SECONDS + 0.02);
    expect(m.failures).toBe(2);
    expect(m.helpShown).toBe(true);
    expect(m.snapshot().hint).toContain(PEEPHOLE_HELP_TEXT);
    expect(m.rhythmRecorded).toBe(true);
    if (PEEPHOLE_HELP_AFTER <= 2) {
      toCaught(m);
      const ev = advance(m, PEEPHOLE_CATCH_SLEEVE_SECONDS + PEEPHOLE_CATCH_PHOTO_SECONDS + 0.02);
      expect(ev.some((e) => e.type === 'rollback' && e.failures === 3)).toBe(true);
      expect(m.snapshot().hint).toContain(PEEPHOLE_HELP_TEXT);
    }
  });

  it('resolution plays the recorded rhythm, asks «Кто там?», shows the eye, reverse view, check and quiet knock', () => {
    const m = toTask([0.6, 1.3]);
    m.act('record');
    m.drainEvents();
    // Walk to the door immediately (paused observation trick not needed: act look immediately).
    const started = drainAct(m, 'look');
    expect(started.some((e) => e.type === 'view')).toBe(true);
    expect(m.stage).toBe('resolution');
    expect(m.resolutionPhase).toBe('rhythm');
    expect(m.snapshot().actions).toEqual([]);
    expect(m.snapshot().canMove).toBe(false);
    const seen: PeepholeEvent[] = [];
    let sawEye = false;
    let sawEyeClosed = false;
    let sawEyeOpen = false;
    let sawReverse = false;
    let sawCheck = false;
    let checkText = '';
    let completed = false;
    let elapsed = 0;
    while (elapsed < 30 && !completed) {
      const ev = m.update(0.05);
      elapsed += 0.05;
      seen.push(...ev);
      const snap = m.snapshot();
      if (snap.viewMode === 'eye') {
        sawEye = true;
        if (snap.eyeBlink === 0) sawEyeClosed = true;
        if (snap.eyeBlink === 1) sawEyeOpen = true;
      }
      if (snap.viewMode === 'reverse' && snap.reverseVisible && snap.checkVisible) {
        sawReverse = true;
        checkText = PEEPHOLE_CHECK_TEXT;
      }
      if (ev.some((e) => e.type === 'check' && e.visible)) sawCheck = true;
      if (ev.some((e) => e.type === 'complete')) completed = true;
    }
    expect(completed).toBe(true);
    expect(sawEye).toBe(true);
    expect(sawEyeClosed && sawEyeOpen).toBe(true);
    expect(sawReverse).toBe(true);
    expect(sawCheck).toBe(true);
    expect(checkText).toBe('DeepSeek. Выход выполнен. Вышел 1 из 1. В подвале осталось 1 из 1');
    expect(seen.some((e) => e.type === 'subtitle' && e.text === 'Кто там?')).toBe(true);
    expect(seen.some((e) => e.type === 'subtitle' && e.text.includes('глаз'))).toBe(true);
    expect(seen.some((e) => e.type === 'subtitle' && e.text === 'Тихий стук твоим ритмом')).toBe(true);
    const knocks = seen.filter((e) => e.type === 'knock');
    expect(knocks.length).toBeGreaterThanOrEqual(6);
    const quiet = knocks.filter((e) => e.type === 'knock' && e.quiet);
    expect(quiet.length).toBe(3);
    expect(m.stage).toBe('done');
    expect(m.active).toBe(false);
  });

  it('pause stops all clocks and reset/stop clears state for a fresh run', () => {
    const m = toTask();
    const beforePause = m.totalTime;
    m.setPaused(true);
    advance(m, 60);
    expect(m.infiltrateStage).toBe(0);
    expect(m.totalTime).toBe(beforePause);
    m.setPaused(false);
    advance(m, PEEPHOLE_SAFE_STAGE_SECONDS + 0.06);
    expect(m.infiltrateStage).toBe(1);
    m.stop();
    expect(m.active).toBe(false);
    expect(m.viewOpen).toBe(false);
    expect(m.photoVisible).toBe(false);
    expect(m.reverseVisible).toBe(false);
    expect(m.start({ rhythm: [0.5, 0.5], variant: 'bitter' })).toBe(true);
    expect(m.variant).toBe('bitter');
    expect(m.stage).toBe('silence');
    expect(m.failures).toBe(0);
  });
});
