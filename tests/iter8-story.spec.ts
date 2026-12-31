import { CDPSession, expect, Page, test } from '@playwright/test';
import { aimAtWorld, bootGame, finishNightShift, getState, PupsState, teleport, waitForState } from './helpers';

type LorePoint = { x: number; y: number; visible: boolean; world?: number[] };

async function projectLore(page: Page, kind: 'radio' | 'drawing'): Promise<LorePoint> {
  return page.evaluate((k) => {
    const api = (window as unknown as {
      __PUPS__: { projectRadio: () => LorePoint | null; projectDrawing: () => LorePoint | null };
    }).__PUPS__;
    const p = k === 'radio' ? api.projectRadio() : api.projectDrawing();
    if (!p) throw new Error(`${k} is not available`);
    return p;
  }, kind);
}

async function waitFrames(page: Page, count = 3): Promise<void> {
  await page.evaluate(
    (n) =>
      new Promise<void>((resolve) => {
        let left = n;
        const step = (): void => {
          left -= 1;
          if (left <= 0) resolve();
          else requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      }),
    count,
  );
}

async function aimAtLore(page: Page, kind: 'radio' | 'drawing'): Promise<LorePoint> {
  const world = await projectLore(page, kind);
  if (!world.world) throw new Error(`${kind} has no world position`);
  await page.evaluate(([x, y, z]) => {
    (window as unknown as { __PUPS__: { lookAt: (x: number, y: number, z: number) => void } }).__PUPS__.lookAt(x, y, z);
  }, world.world);
  // Software WebGL on shared runners can render slower than the default helper delay:
  // wait for real animation frames so projection matches the updated camera.
  await waitFrames(page, 3);
  await page.waitForTimeout(150);
  return projectLore(page, kind);
}

async function bootTouch(page: Page): Promise<void> {
  await page.goto('/?quality=low&touch=1&autostart=1', { waitUntil: 'domcontentloaded' });
  await waitForState(page, (s) => s.phase === 'playing', 90_000);
  const state = await getState(page);
  expect(state.pups.usingFallback).toBe(false);
  expect(state.basement.usingFallback).toBe(false);
  await page.waitForTimeout(600);
}

test.describe('Итерация 8: история подвала — радио, рисунок, эпилог', () => {
  test('магнитофон: E/клик включают запись, панель показывает расшифровку, E/пауза/справка/blur останавливают', async ({ page }) => {
    test.setTimeout(260_000);
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await bootGame(page);

    const initial = await getState(page);
    expect(initial.basement.hasRadio).toBe(true);
    expect(initial.basement.hasDrawing).toBe(true);
    expect(initial.progress.radioHeard).toBe(false);
    expect(initial.progress.radioPlaying).toBe(false);
    expect(initial.progress.drawingCollected).toBe(false);

    await teleport(page, 1.35, 1.78, 0, -0.8);
    const radio = await aimAtLore(page, 'radio');
    expect(radio.visible).toBe(true);
    await page.mouse.move(radio.x, radio.y, { steps: 5 });
    await waitForState(page, (s) => s.hoverRadio === 'radio', 20_000);
    await waitForState(page, (s) => s.hud.prompt.includes('включить'), 15_000);

    // E starts the tape and opens the accessible transcript panel.
    await page.keyboard.press('KeyE');
    let state = await waitForState(
      page,
      (s) => s.progress.radioPlaying && s.progress.radioHeard && s.hud.radioOpen,
      20_000,
    );
    expect(state.basement.radioActive).toBe(true);
    expect(state.progress.notesRead).toEqual([]);
    await expect(page.locator('#radio-panel')).toBeVisible();
    await expect(page.locator('#radio-kicker')).toContainText('Плёнка');
    await expect(page.locator('#radio-transcript')).toContainText('Нянечка');
    await expect(page.locator('#radio-transcript')).toContainText('подвал');
    await expect(page.locator('#radio-transcript')).toContainText('Пупс');
    await expect(page.locator('#radio-transcript')).toContainText('дверь');

    // E again stops the recording and hides the panel.
    await page.keyboard.press('KeyE');
    state = await waitForState(page, (s) => !s.progress.radioPlaying && !s.hud.radioOpen, 15_000);
    expect(state.progress.radioHeard).toBe(true);
    expect(state.basement.radioActive).toBe(false);
    await expect(page.locator('#radio-panel')).toBeHidden();

    // Replay with a click on the device; stop with the panel button.
    await page.mouse.move(radio.x, radio.y, { steps: 4 });
    await waitForState(page, (s) => s.hoverRadio === 'radio', 15_000);
    await page.mouse.down();
    await page.mouse.up();
    await waitForState(page, (s) => s.progress.radioPlaying && s.hud.radioOpen, 15_000);
    await page.click('#btn-radio-stop');
    await waitForState(page, (s) => !s.progress.radioPlaying && !s.hud.radioOpen, 15_000);
    await expect(page.locator('#radio-panel')).toBeHidden();

    // Replay with E (near the radio), then pause must stop playback.
    await page.keyboard.press('KeyE');
    await waitForState(page, (s) => s.progress.radioPlaying, 15_000);
    await page.keyboard.press('Escape');
    await waitForState(page, (s) => s.hud.pauseOpen && !s.progress.radioPlaying && !s.hud.radioOpen, 15_000);
    await expect(page.locator('#radio-panel')).toBeHidden();
    await page.keyboard.press('Escape');
    await waitForState(page, (s) => !s.hud.pauseOpen, 15_000);

    // Help modal also stops the tape.
    await page.keyboard.press('KeyE');
    await waitForState(page, (s) => s.progress.radioPlaying, 15_000);
    await page.keyboard.press('KeyH');
    await waitForState(page, (s) => s.hud.helpOpen && !s.progress.radioPlaying && !s.hud.radioOpen, 15_000);
    await page.keyboard.press('Escape');
    await waitForState(page, (s) => !s.hud.helpOpen, 15_000);

    // Window blur stops the tape too.
    await page.evaluate(() => {
      (window as unknown as { __PUPS__: { toggleRadio: () => void } }).__PUPS__.toggleRadio();
    });
    await waitForState(page, (s) => s.progress.radioPlaying, 15_000);
    await page.evaluate(() => window.dispatchEvent(new Event('blur')));
    await waitForState(page, (s) => !s.progress.radioPlaying && !s.hud.radioOpen, 15_000);
    await expect(page.locator('#radio-panel')).toBeHidden();
    expect(errors).toEqual([]);
  });

  test('детский рисунок: E/клик открывают крупный план, находка сохраняется до рестарта', async ({ page }) => {
    test.setTimeout(260_000);
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await bootGame(page);

    await teleport(page, 0.35, 1.3, 0, -0.9);
    let drawing = await aimAtLore(page, 'drawing');
    expect(drawing.visible).toBe(true);
    await page.mouse.move(drawing.x, drawing.y, { steps: 5 });
    await waitForState(page, (s) => s.hoverDrawing === 'drawing', 20_000);
    await waitForState(page, (s) => s.hud.prompt.includes('рисунок'), 15_000);

    await page.keyboard.press('KeyE');
    let state = await waitForState(
      page,
      (s) => s.hud.drawingOpen && s.progress.drawingCollected,
      20_000,
    );
    expect(state.basement.drawingCollected).toBe(true);
    expect(state.progress.notesRead).toEqual([]);
    await expect(page.locator('#drawing-modal')).toBeVisible();
    await expect(page.locator('#drawing-title')).toContainText('Рисунок');
    await expect(page.locator('#drawing-text')).toContainText('нянечк');
    await expect(page.locator('#drawing-canvas')).toBeVisible();
    const canvasInk = await page.evaluate(() => {
      const canvas = document.getElementById('drawing-canvas') as HTMLCanvasElement | null;
      if (!canvas) return 0;
      const ctx = canvas.getContext('2d');
      if (!ctx) return 0;
      const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      let dark = 0;
      for (let i = 0; i < data.length; i += 4 * 97) {
        if (data[i] < 180 && data[i + 1] < 170 && data[i + 2] < 150) dark += 1;
      }
      return dark;
    });
    expect(canvasInk, 'drawing canvas must contain visible strokes').toBeGreaterThan(20);

    await page.click('#btn-drawing-close');
    await waitForState(page, (s) => !s.hud.drawingOpen, 15_000);
    await expect(page.locator('#drawing-modal')).toBeHidden();

    // Re-open by clicking the paper; lore stays collected but the modal is readable again.
    drawing = await aimAtLore(page, 'drawing');
    await page.mouse.move(drawing.x, drawing.y, { steps: 4 });
    await waitForState(page, (s) => s.hoverDrawing === 'drawing', 15_000);
    await page.mouse.down();
    await page.mouse.up();
    await waitForState(page, (s) => s.hud.drawingOpen && s.progress.drawingCollected, 15_000);
    await expect(page.locator('#drawing-modal')).toBeVisible();
    await page.keyboard.press('KeyE');
    await waitForState(page, (s) => !s.hud.drawingOpen, 15_000);

    // Collect the radio too, then restart via pause and verify both lore finds reset.
    await teleport(page, 1.35, 1.78, 0, -0.8);
    const radio = await aimAtLore(page, 'radio');
    await page.mouse.move(radio.x, radio.y, { steps: 4 });
    await waitForState(page, (s) => s.hoverRadio === 'radio', 15_000);
    await page.keyboard.press('KeyE');
    await waitForState(page, (s) => s.progress.radioPlaying && s.progress.radioHeard, 15_000);

    await page.keyboard.press('Escape');
    await waitForState(page, (s) => s.hud.pauseOpen && !s.progress.radioPlaying, 15_000);
    await page.click('#btn-restart');
    state = await waitForState(
      page,
      (s) =>
        s.phase === 'playing' &&
        s.progress.trust === 40 &&
        !s.progress.radioHeard &&
        !s.progress.radioPlaying &&
        !s.progress.drawingCollected,
      20_000,
    );
    expect(state.basement.radioActive).toBe(false);
    expect(state.basement.drawingCollected).toBe(false);
    await expect(page.locator('#radio-panel')).toBeHidden();
    await expect(page.locator('#drawing-modal')).toBeHidden();
    expect(errors).toEqual([]);
  });

  test('эпилог: подсказка про дверь, варианты финала с учётом находок и сброс', async ({ page }) => {
    test.setTimeout(480_000);
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await bootGame(page);

    const enterEpilogue = async (variant: 'warm' | 'bitter', trust: number): Promise<void> => {
      await page.evaluate(([v, t]) => {
        const g = (window as unknown as { __PUPS_GAME__: any }).__PUPS_GAME__;
        g.progress.trust = t;
        g.progress.asleep = true;
        g.progress.endingVariant = v;
        g.basement.setDoorTarget(true);
        g.basement.doorOpenProgress = 1;
        (window as unknown as { __PUPS__: { stayAfterEnding: () => void } }).__PUPS__.stayAfterEnding();
      }, [variant, trust] as const);
      await waitForState(page, (s) => s.epilogue === true && s.progress.asleep, 20_000);
    };

    const walkOut = async (variant: 'warm' | 'bitter'): Promise<void> => {
      await teleport(page, 2.55, -3.05, 0, -0.2);
      await aimAtWorld(page, 2.55, 1.05, -3.72);
      await waitForState(page, (s) => s.nearExitDoor === true, 20_000);
      await page.keyboard.press('KeyE');
      await waitForState(page, (s) => s.nightShift?.active === true && s.exitShown === false, 20_000);
      await finishNightShift(page, variant);
      await waitForState(page, (s) => s.exitShown === true && s.hud.exitOpen === true, 20_000);
      await expect(page.locator('#exit-screen')).toBeVisible();
      await expect(page.locator('#exit-title')).toHaveText('Ты вышел из подвала');
    };

    // Warm ending without lore -> quiet variant.
    await enterEpilogue('warm', 70);
    await expect(page.locator('#epilogue-hint')).toBeVisible();
    await expect(page.locator('#epilogue-hint')).toContainText('E');
    await expect(page.locator('#epilogue-hint')).toContainText('клик');
    await waitForState(page, (s) => s.hud.prompt.includes('Подойди к двери'), 15_000);
    await walkOut('warm');
    const quietKicker = await page.locator('#exit-kicker').textContent();
    const quietText = await page.locator('#exit-text').textContent();
    const quietAfterword = await page.locator('#exit-afterword').textContent();
    const quietSummary = await page.locator('#exit-night-summary').textContent();
    expect(quietKicker).toContain('Тёплый финал');
    expect(quietText).toContain('луком');
    expect(quietAfterword).toContain('Тёплый свет остался позади');
    expect(quietAfterword).toContain('70');
    expect(quietSummary).toContain('тихий шаг');
    await expect(page.locator('#exit-notes')).toHaveText('0 / 3');

    // Restart, collect drawing + one note, warm ending -> lore variant.
    await page.click('#btn-exit-again');
    await waitForState(
      page,
      (s) => s.phase === 'playing' && !s.exitShown && s.progress.trust === 40 && s.progress.notesRead.length === 0,
      20_000,
    );
    await page.evaluate(() => {
      const api = (window as unknown as { __PUPS__: { readDrawing: () => void; closeDrawing: () => void; readNote: (id: string) => void; closeNote: () => void } }).__PUPS__;
      api.readDrawing();
      api.closeDrawing();
      api.readNote('note1');
      api.closeNote();
    });
    await waitForState(page, (s) => s.progress.drawingCollected && s.progress.notesRead.includes('note1'), 15_000);
    await enterEpilogue('warm', 75);
    await expect(page.locator('#epilogue-hint')).toBeVisible();
    await walkOut('warm');
    const loreKicker = await page.locator('#exit-kicker').textContent();
    const loreSummary = await page.locator('#exit-night-summary').textContent();
    const loreAfterword = await page.locator('#exit-afterword').textContent();
    expect(loreKicker).toContain('Тёплый финал');
    expect(loreSummary).toContain('история услышана');
    expect(loreSummary).not.toBe(quietSummary);
    expect(loreAfterword).not.toBe(quietAfterword);
    expect(loreAfterword).toContain('рисунок');
    expect(loreAfterword).toContain('записки 1/3');
    expect(loreAfterword).toContain('75');
    await expect(page.locator('#exit-notes')).toHaveText('1 / 3');

    // Restart, collect radio + drawing, bitter ending -> bitter lore variant.
    await page.click('#btn-exit-again');
    await waitForState(
      page,
      (s) => s.phase === 'playing' && !s.exitShown && !s.progress.drawingCollected && !s.progress.radioHeard,
      20_000,
    );
    await page.evaluate(() => {
      const api = (window as unknown as { __PUPS__: { readDrawing: () => void; closeDrawing: () => void; toggleRadio: () => void; stopRadio: () => void } }).__PUPS__;
      api.readDrawing();
      api.closeDrawing();
      api.toggleRadio();
      api.stopRadio();
    });
    await waitForState(page, (s) => s.progress.drawingCollected && s.progress.radioHeard, 15_000);
    await enterEpilogue('bitter', 44);
    await walkOut('bitter');
    await expect(page.locator('#exit-kicker')).toContainText('Горький финал');
    await expect(page.locator('#exit-night-summary')).toContainText('голоса подвала');
    await expect(page.locator('#exit-text')).toContainText('ботинок');
    await expect(page.locator('#exit-afterword')).toContainText('услышал плёнку');
    await expect(page.locator('#exit-afterword')).toContainText('рассмотрел рисунок');
    await expect(page.locator('#exit-afterword')).not.toContainText('записки');
    await expect(page.locator('#exit-afterword')).toContainText('44');

    // Final restart clears lore progress after the exit screen.
    await page.click('#btn-exit-again');
    const reset = await waitForState(
      page,
      (s) => s.phase === 'playing' && !s.progress.radioHeard && !s.progress.drawingCollected && s.progress.notesRead.length === 0,
      20_000,
    );
    expect(reset.basement.drawingCollected).toBe(false);
    expect(reset.basement.radioActive).toBe(false);
    await expect(page.locator('#epilogue-hint')).toBeHidden();
    expect(errors).toEqual([]);
  });
});

test.describe('Итерация 8: сенсорное управление историей', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

  test('тап по рисунку открывает модалку, тап по магнитофону запускает запись, подсказка двери — под палец', async ({ page }) => {
    test.setTimeout(260_000);
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await bootTouch(page);
    const cdp: CDPSession = await page.context().newCDPSession(page);
    const tap = async (x: number, y: number): Promise<void> => {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 1 }] });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    };

    await teleport(page, 0.35, 1.3, 0, -0.9);
    const drawing = await aimAtLore(page, 'drawing');
    expect(drawing.visible).toBe(true);
    expect(drawing.x).toBeGreaterThan(0);
    expect(drawing.x).toBeLessThan(390);
    await tap(drawing.x, drawing.y);
    await waitForState(page, (s) => s.hud.drawingOpen && s.progress.drawingCollected, 20_000);
    await expect(page.locator('#drawing-modal')).toBeVisible();
    await page.locator('#btn-drawing-close').tap();
    await waitForState(page, (s) => !s.hud.drawingOpen, 15_000);

    await teleport(page, 1.35, 1.78, 0, -0.8);
    const radio = await aimAtLore(page, 'radio');
    expect(radio.visible).toBe(true);
    await tap(radio.x, radio.y);
    await waitForState(page, (s) => s.progress.radioPlaying && s.progress.radioHeard && s.hud.radioOpen, 20_000);
    await expect(page.locator('#radio-panel')).toBeVisible();
    await expect(page.locator('#radio-transcript')).toContainText('Нянечка');
    await page.locator('#btn-radio-stop').tap();
    await waitForState(page, (s) => !s.progress.radioPlaying && !s.hud.radioOpen, 15_000);

    // Touch epilogue hint mentions tapping the door.
    await page.evaluate(() => {
      const g = (window as unknown as { __PUPS_GAME__: any }).__PUPS_GAME__;
      g.progress.trust = 70;
      g.progress.asleep = true;
      g.progress.endingVariant = 'warm';
      g.basement.setDoorTarget(true);
      g.basement.doorOpenProgress = 1;
      (window as unknown as { __PUPS__: { stayAfterEnding: () => void } }).__PUPS__.stayAfterEnding();
    });
    await waitForState(page, (s) => s.epilogue === true && s.progress.asleep, 20_000);
    await expect(page.locator('#epilogue-hint')).toBeVisible();
    await expect(page.locator('#epilogue-hint')).toContainText('коснись');
    expect(errors).toEqual([]);
  });
});
