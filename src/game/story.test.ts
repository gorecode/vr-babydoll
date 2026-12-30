import { describe, expect, it } from 'vitest';
import {
  DRAWING,
  EXIT_LORE_THRESHOLD,
  GameProgress,
  loreScore,
  NOTES,
  RADIO,
  resolveExitEpilogue,
} from './logic';

describe('Story lore: radio recording and child’s drawing', () => {
  it('radio transcript carries the existing basement lore and is accessible as text', () => {
    const text = RADIO.transcript.toLowerCase();
    for (const word of ['нянечк', 'подвал', 'свет', 'двер', 'пупс']) {
      expect(text, `transcript should mention «${word}»`).toContain(word);
    }
    expect(RADIO.durationSeconds).toBeGreaterThan(0);
    expect(RADIO.title.length).toBeGreaterThan(0);
    expect(DRAWING.title).toContain('Рисунок');
    expect(DRAWING.text.toLowerCase()).toContain('пупс');
    expect(DRAWING.text.toLowerCase()).toContain('нянечк');
  });

  it('radio and drawing do not change the three-note counter', () => {
    expect(NOTES).toHaveLength(3);
    const model = new GameProgress();
    model.startRadio();
    model.collectDrawing();
    const snap = model.snapshot();
    expect(snap.notesTotal).toBe(3);
    expect(snap.notesRead).toEqual([]);
    expect(snap.radioHeard).toBe(true);
    expect(snap.drawingCollected).toBe(true);
  });

  it('marks radio heard on start, supports replay, auto-stops and resets', () => {
    const model = new GameProgress();
    expect(model.startRadio()).toBe(true);
    expect(model.startRadio()).toBe(false);
    expect(model.radioHeard).toBe(true);
    expect(model.radioPlaying).toBe(true);
    expect(model.snapshot().radioPlaying).toBe(true);
    const events = model.drainEvents();
    expect(events.some((e) => e.type === 'lore' && e.id === 'radio' && e.first)).toBe(true);

    // Stopping and replaying keeps the find but reports first = false.
    model.stopRadio();
    expect(model.radioPlaying).toBe(false);
    expect(model.radioHeard).toBe(true);
    expect(model.startRadio()).toBe(true);
    const replay = model.drainEvents();
    expect(replay.some((e) => e.type === 'lore' && e.id === 'radio' && !e.first)).toBe(true);

    // The tape ends on its own after its duration.
    let ended = false;
    for (let i = 0; i < 400 && !ended; i += 1) ended = model.advanceRadio(0.1);
    expect(ended).toBe(true);
    expect(model.radioPlaying).toBe(false);
    expect(model.radioElapsed).toBe(RADIO.durationSeconds);

    model.reset();
    expect(model.radioHeard).toBe(false);
    expect(model.radioPlaying).toBe(false);
    expect(model.radioElapsed).toBe(0);
  });

  it('collects the drawing once and clears radio/drawing on reset', () => {
    const model = new GameProgress();
    expect(model.collectDrawing()).toBe(true);
    expect(model.collectDrawing()).toBe(false);
    expect(model.drawingCollected).toBe(true);
    const events = model.drainEvents();
    expect(events.filter((e) => e.type === 'lore' && e.id === 'drawing')).toHaveLength(1);

    model.startRadio();
    model.readNote('note1');
    model.reset();
    const snap = model.snapshot();
    expect(snap.radioHeard).toBe(false);
    expect(snap.drawingCollected).toBe(false);
    expect(snap.notesRead).toEqual([]);
    expect(snap.radioElapsed).toBe(0);
  });

  it('disallows radio and drawing after sleep', () => {
    const model = new GameProgress();
    model.asleep = true;
    expect(model.startRadio()).toBe(false);
    expect(model.collectDrawing()).toBe(false);
  });
});

describe('Exit epilogue variants', () => {
  const base = {
    trust: 70,
    notesRead: 0,
    notesTotal: 3,
    radioHeard: false,
    drawingCollected: false,
  };

  it('counts notes, tape and drawing as collected lore', () => {
    expect(loreScore({ notesRead: 2, notesTotal: 3, radioHeard: false, drawingCollected: false })).toBe(2);
    expect(loreScore({ notesRead: 0, notesTotal: 3, radioHeard: true, drawingCollected: true })).toBe(2);
    expect(loreScore({ notesRead: 3, notesTotal: 3, radioHeard: true, drawingCollected: true })).toBe(5);
  });

  it('returns four distinct variants for warm/bitter with and without lore', () => {
    const variants = [
      resolveExitEpilogue({ ...base, endingVariant: 'warm', notesRead: 3 }),
      resolveExitEpilogue({ ...base, endingVariant: 'warm' }),
      resolveExitEpilogue({ ...base, endingVariant: 'bitter', notesRead: 3 }),
      resolveExitEpilogue({ ...base, endingVariant: 'bitter' }),
    ];
    expect(variants.map((v) => v.variant)).toEqual(['warm-lore', 'warm-quiet', 'bitter-lore', 'bitter-quiet']);
    expect(new Set(variants.map((v) => v.kicker)).size).toBe(4);
    expect(new Set(variants.map((v) => v.text)).size).toBe(4);
    expect(new Set(variants.map((v) => v.afterword)).size).toBe(4);
  });

  it('switches to the lore variant at the threshold and explains what was found', () => {
    const below = resolveExitEpilogue({
      ...base,
      endingVariant: 'warm',
      trust: 65,
      notesRead: 1,
      radioHeard: false,
      drawingCollected: false,
    });
    expect(below.variant).toBe('warm-quiet');
    expect(below.afterword).toContain('65');

    const atThreshold = resolveExitEpilogue({
      ...base,
      endingVariant: 'warm',
      trust: 66,
      notesRead: 0,
      radioHeard: true,
      drawingCollected: true,
    });
    expect(EXIT_LORE_THRESHOLD).toBe(2);
    expect(atThreshold.variant).toBe('warm-lore');
    expect(atThreshold.afterword).toContain('плёнка');
    expect(atThreshold.afterword).toContain('рисунок');
    expect(atThreshold.afterword).toContain('66');

    const notesOnly = resolveExitEpilogue({
      ...base,
      endingVariant: 'bitter',
      trust: 41,
      notesRead: 2,
      radioHeard: false,
      drawingCollected: false,
    });
    expect(notesOnly.variant).toBe('bitter-lore');
    expect(notesOnly.afterword).toContain('записки 2/3');
    expect(notesOnly.afterword).toContain('41');
    // Two notes alone must never claim the tape or drawing was found.
    const notesText = `${notesOnly.kicker} ${notesOnly.text} ${notesOnly.afterword}`.toLowerCase();
    expect(notesText).not.toContain('плёнк');
    expect(notesText).not.toContain('рисун');
  });

  it('never mentions unfound lore across all ending/notes/radio/drawing combinations', () => {
    for (const endingVariant of ['warm', 'bitter'] as const) {
      for (let notesRead = 0; notesRead <= 3; notesRead += 1) {
        for (const radioHeard of [false, true]) {
          for (const drawingCollected of [false, true]) {
            const out = resolveExitEpilogue({
              endingVariant,
              trust: 50,
              notesRead,
              notesTotal: 3,
              radioHeard,
              drawingCollected,
            });
            const all = `${out.kicker} ${out.text} ${out.afterword}`.toLowerCase();
            const rich = notesRead + (radioHeard ? 1 : 0) + (drawingCollected ? 1 : 0) >= EXIT_LORE_THRESHOLD;
            expect(out.variant).toBe(`${endingVariant}-${rich ? 'lore' : 'quiet'}`);
            if (!radioHeard) expect(all).not.toContain('плёнк');
            if (!drawingCollected) expect(all).not.toContain('рисун');
            if (notesRead === 0) expect(all).not.toContain('записк');
            if (rich && radioHeard) expect(out.afterword).toContain('плёнка');
            if (rich && drawingCollected) expect(out.afterword).toContain('рисунок');
            if (rich && notesRead > 0) expect(out.afterword).toContain(`записки ${notesRead}/3`);
            // No false trust numbers in the afterword.
            expect(out.afterword).toContain('50');
            // Quiet variants must not imply uncollected lore either.
            if (!rich) expect(out.text.toLowerCase()).not.toMatch(/плёнк|рисун|записк/);
          }
        }
      }
    }
  });

  it('reports tucked state in the epilogue without changing trust or variant', () => {
    const baseInput = {
      endingVariant: 'warm' as const,
      trust: 70,
      notesRead: 2,
      notesTotal: 3,
      radioHeard: false,
      drawingCollected: false,
    };
    const tucked = resolveExitEpilogue({ ...baseInput, tucked: true });
    const notTucked = resolveExitEpilogue({ ...baseInput, tucked: false });
    expect(tucked.variant).toBe(notTucked.variant);
    expect(tucked.afterword).toContain('укрыл');
    expect(tucked.afterword).not.toContain('не укрывал');
    expect(notTucked.afterword).not.toContain('ты укрыл');
    expect(notTucked.afterword).toContain('Одеяло осталось сложенным');
  });

  it('radio timing runs on the active playback clock across low and high FPS', () => {
    for (const fps of [10, 15, 60]) {
      const model = new GameProgress();
      model.startRadio();
      const dt = 1 / fps;
      let frames = 0;
      let ended = false;
      while (!ended && frames < fps * 30) {
        ended = model.advanceRadio(dt);
        frames += 1;
      }
      expect(ended, `radio should end at ${fps} FPS`).toBe(true);
      expect(frames).toBeLessThanOrEqual(Math.ceil(RADIO.durationSeconds * fps) + 1);
      expect(model.radioElapsed).toBe(RADIO.durationSeconds);
    }
    // A slow frame burst (e.g. 5 FPS / 0.2 s) still tracks real time instead of stalling.
    const slow = new GameProgress();
    slow.startRadio();
    let ended = false;
    let frames = 0;
    while (!ended && frames < 120) {
      ended = slow.advanceRadio(0.2);
      frames += 1;
    }
    expect(ended).toBe(true);
    expect(frames).toBeLessThanOrEqual(62);
  });
});

describe('Gameplay hint: findings before sleep', () => {
  it('the lullaby objective gently mentions that lore is available before sleep', async () => {
    const { OBJECTIVES } = await import('./logic');
    const lullaby = OBJECTIVES.find((o) => o.id === 'lullaby');
    expect(lullaby).toBeTruthy();
    expect(lullaby!.hint.toLowerCase()).toContain('наход');
    expect(lullaby!.hint.toLowerCase()).toContain('до сна');
  });
});
