import { CDPSession, expect, Page, test } from '@playwright/test';
import {
  bootIntoNightShift,
  focusNightTarget,
  focusPeepholeDoor,
  focusPeepholeRecorder,
  getState,
  playNightShiftToChoice,
  pressNightKey,
  reachPeepholeHook,
  restartFromExit,
  waitForState,
  waitNightOutcome,
  waitNightStage,
  waitPeepholeStage,
} from './helpers';

test.describe('Глава III · КТО ТАМ? — Я', () => {
  test('3 с тишины, ритм, глазок 4:3/8 fps, диалог, стадии, зеркальце, поимка 3×4, откат, помощь и развязка', async ({ page }) => {
    test.setTimeout(600_000);
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await bootIntoNightShift(page, 'warm');
    await playNightShiftToChoice(page);
    await reachPeepholeHook(page);

    // 3 s silence + three knocks with the remembered rhythm, then wet click and "Посмотреть".
    const sil = await getState(page);
    expect(sil.peephole?.stage).toBe('silence');
    expect(sil.nightShift?.knockRhythm).not.toBeNull();
    expect(sil.peephole?.rhythm[0]).toBeCloseTo(Math.max(0.3, Math.min(2.5, sil.nightShift!.knockRhythm![0])), 2);
    expect(sil.peephole?.rhythm[1]).toBeCloseTo(Math.max(0.3, Math.min(2.5, sil.nightShift!.knockRhythm![1])), 2);
    expect(sil.hud.peepholeOpen).toBe(true);
    await expect(page.locator('#objective-title')).toHaveText('КТО ТАМ? — Я');
    await waitPeepholeStage(page, 'ready', 45_000);
    await expect(page.locator('#peephole-action-look')).toHaveText('Посмотреть');
    await page.evaluate(() => {
      const el = document.getElementById('night-subtitle');
      const seen: string[] = [];
      (window as unknown as { __seenPeepholeSubtitles: string[] }).__seenPeepholeSubtitles = seen;
      const record = (): void => {
        const text = el?.textContent?.trim() ?? '';
        if (text && !seen.includes(text)) seen.push(text);
      };
      record();
      if (el) new MutationObserver(record).observe(el, { childList: true, characterData: true, subtree: true, attributes: true });
    });

    // Look through the peephole: 4:3 intercom, OSD date/announcement, 8 fps feed, dialogue lines and sleeves.
    await focusPeepholeDoor(page);
    await pressNightKey(page);
    await waitPeepholeStage(page, 'intro', 15_000);
    await expect(page.locator('#peephole-view')).toBeVisible();
    await expect(page.locator('#peephole-date')).toHaveText('32 МАЯ');
    await expect(page.locator('#peephole-announcement')).toContainText('НЕ ОТКРЫВАЙТЕ СЕБЕ. САМИ ОТКРОЮТ');
    const feedInfo = await page.evaluate(() => {
      const canvas = document.getElementById('peephole-feed') as HTMLCanvasElement;
      const r = canvas.getBoundingClientRect();
      const data = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;
      let nonBlack = 0;
      for (let i = 0; i < data.length; i += 400) if (data[i] + data[i + 1] + data[i + 2] > 60) nonBlack += 1;
      return { w: canvas.width, h: canvas.height, cssRatio: r.width / r.height, nonBlack };
    });
    expect(feedInfo.w).toBe(640);
    expect(feedInfo.h).toBe(480);
    expect(feedInfo.cssRatio).toBeGreaterThan(1.28);
    expect(feedInfo.cssRatio).toBeLessThan(1.39);
    expect(feedInfo.nonBlack).toBeGreaterThan(100);
    const updatesBefore = (await getState(page)).peepholeScene?.feedUpdates ?? 0;
    await page.waitForTimeout(1600);
    const updatesAfter = (await getState(page)).peepholeScene?.feedUpdates ?? 0;
    expect(updatesAfter - updatesBefore, 'peephole feed keeps redrawing at its throttled cadence').toBeGreaterThanOrEqual(2);
    expect(updatesAfter - updatesBefore).toBeLessThanOrEqual(20);

    const seenSubtitles = new Set<string>();
    let tied = false;
    let untied = false;
    let sawView = false;
    let shotTaken = false;
    for (let i = 0; i < 120; i += 1) {
      const s = await getState(page);
      if (s.peephole?.subtitle) seenSubtitles.add(s.peephole.subtitle);
      if (s.peephole?.sleevesTied) tied = true;
      else untied = true;
      if (s.peephole?.viewOpen && !sawView) {
        sawView = true;
        await expect(page.locator('#peephole-view')).toBeVisible();
      }
      if (seenSubtitles.has('А я тогда кто?') && !shotTaken) {
        shotTaken = true;
        await page.screenshot({ path: 'test-results/peephole-hall-warm.png', animations: 'disabled' });
      }
      if (s.peephole?.stage === 'task') break;
      await page.waitForTimeout(120);
    }
    const observedSubtitles = await page.evaluate(
      () => (window as unknown as { __seenPeepholeSubtitles?: string[] }).__seenPeepholeSubtitles ?? [],
    );
    for (const text of observedSubtitles) seenSubtitles.add(text);
    expect(seenSubtitles.has('Кто там?')).toBe(true);
    expect(seenSubtitles.has('Я.')).toBe(true);
    expect(seenSubtitles.has('А я тогда кто?')).toBe(true);
    expect(seenSubtitles.has('Я за руками. Мне на работу')).toBe(true);
    expect(tied && untied, 'sleeves tie and untie during the dialogue').toBe(true);
    expect(sawView).toBe(true);
    await waitPeepholeStage(page, 'task', 15_000);
    await expect(page.locator('#peephole-view')).toBeHidden();
    await expect(page.locator('#objective-title')).toHaveText('Убедитесь, что вы снаружи');
    await expect(page.locator('#peephole-action-record')).toBeVisible();
    await expect(page.locator('#peephole-action-look')).toBeVisible();
    await expect(page.locator('#peephole-action-mirror')).toBeVisible();

    // Looking again in the task stage shows the double (or empty hall) and Escape closes it.
    await pressNightKey(page);
    await waitForState(page, (s) => s.peephole?.viewOpen === true && s.peephole.viewMode === 'hall', 10_000);
    await expect(page.locator('#peephole-view')).toBeVisible();
    await expect(page.locator('#peephole-action-close')).toBeVisible();
    await page.waitForTimeout(300);
    await page.screenshot({ path: 'test-results/peephole-task-hall.png', animations: 'disabled' });
    await page.keyboard.press('Escape');
    await waitForState(page, (s) => s.peephole?.viewOpen === false && s.peephole?.stage === 'task', 10_000);
    expect((await getState(page)).hud.pauseOpen).toBe(false);

    // Three infiltration stages with clues and 3D props; mirror freezes the double at the last margin.
    await waitForState(page, (s) => s.peephole?.infiltrateStage === 1, 20_000);
    await expect(page.locator('#night-subtitle')).toContainText('Ботинки под дверью');
    expect((await getState(page)).peepholeScene?.bootsVisible).toBe(true);
    await waitForState(page, (s) => s.peephole?.infiltrateStage === 2, 20_000);
    await expect(page.locator('#night-subtitle')).toContainText('Рукав ощупывает пол');
    expect((await getState(page)).peepholeScene?.sleeveVisible).toBe(true);
    await waitForState(page, (s) => s.peephole?.infiltrateStage === 3, 20_000);
    await expect(page.locator('#night-subtitle')).toContainText('Затылок в зеркале');
    await expect(page.locator('#night-alert-text')).toContainText('подними зеркальце');
    await page.locator('#peephole-action-mirror').click();
    await waitForState(page, (s) => s.peephole?.mirrorHeld === true && s.peephole?.observed === true, 10_000);
    await expect(page.locator('#peephole-mirror')).toBeVisible();
    await expect(page.locator('#peephole-action-mirror')).toHaveText('Опустить зеркальце');
    await page.waitForTimeout(1900);
    let state = await getState(page);
    expect(state.peephole?.failures).toBe(0);
    expect(state.peephole?.infiltrateStage).toBe(3);
    expect(state.peepholeScene?.mirrorVisible).toBe(true);
    const mirrorPixel = await page.evaluate(() => {
      const c = document.getElementById('peephole-mirror-canvas') as HTMLCanvasElement;
      const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
      let sum = 0;
      for (let i = 0; i < d.length; i += 200) sum += d[i] + d[i + 1] + d[i + 2];
      return sum;
    });
    expect(mirrorPixel).toBeGreaterThan(1000);
    await page.screenshot({ path: 'test-results/peephole-mirror-nape.png', animations: 'disabled' });
    await page.locator('#peephole-action-mirror').click();
    await waitForState(page, (s) => s.peephole?.mirrorHeld === false, 10_000);

    // First failure: sleeve on shoulder -> hard cut 3×4 photo "ЛИЧНОСТЬ СОВПАЛА" -> rollback of the obtain segment.
    await waitForState(page, (s) => s.peephole?.stage === 'caught' && s.peephole.caughtPhase === 'sleeve', 15_000);
    await expect(page.locator('#night-subtitle')).toContainText('Рукав ложится тебе на плечо');
    await expect(page.locator('#peephole-grab')).toBeVisible();
    await waitForState(page, (s) => s.peephole?.photoVisible === true && s.peephole?.caughtPhase === 'photo', 15_000);
    await expect(page.locator('#peephole-photo')).toBeVisible();
    await expect(page.locator('#peephole-photo-stamp')).toHaveText('ЛИЧНОСТЬ СОВПАЛА');
    await expect(page.locator('#objective-title')).toHaveText('ЛИЧНОСТЬ СОВПАЛА');
    const photoBox = await page.locator('#peephole-photo-canvas').boundingBox();
    expect(photoBox).not.toBeNull();
    expect(photoBox!.width / photoBox!.height).toBeGreaterThan(0.72);
    expect(photoBox!.width / photoBox!.height).toBeLessThan(0.78);
    await page.screenshot({ path: 'test-results/peephole-photo-3x4.png', animations: 'disabled' });
    await waitForState(page, (s) => s.peephole?.stage === 'task' && s.peephole?.failures === 1, 15_000);
    state = await getState(page);
    expect(state.peephole?.segment).toBe('obtain');
    expect(state.peephole?.rhythmRecorded).toBe(false);
    expect(state.peephole?.infiltrateStage).toBe(0);
    expect(state.peephole?.helpShown).toBe(false);
    expect(state.peephole?.mirrorHeld).toBe(false);
    expect(state.peephole?.viewOpen).toBe(false);
    expect(state.peepholeScene?.photoVisible).toBe(false);
    expect(Math.hypot(state.player.x - 2.55, state.player.z + 2.95)).toBeLessThan(0.6);

    // Recorder interaction is forbidden while the mirror is held.
    await focusPeepholeRecorder(page);
    await page.locator('#peephole-action-mirror').click();
    await waitForState(page, (s) => s.peephole?.mirrorHeld === true, 10_000);
    await pressNightKey(page);
    await expect(page.locator('#night-subtitle')).toContainText('Сначала опусти зеркальце');
    state = await getState(page);
    expect(state.peephole?.rhythmRecorded).toBe(false);
    expect(state.peephole?.segment).toBe('obtain');
    await page.locator('#peephole-action-mirror').click();
    await waitForState(page, (s) => s.peephole?.mirrorHeld === false, 10_000);
    await pressNightKey(page);
    await waitForState(page, (s) => s.peephole?.rhythmRecorded === true && s.peephole?.segment === 'deliver', 15_000);
    await expect(page.locator('#objective-hint')).toContainText('Вернись к глазку');
    await expect(page.locator('#night-inventory')).toContainText('Стук записан');
    await expect(page.locator('#peephole-action-record')).toHaveCount(0);

    // Second failure in the deliver segment: help appears, checkpoint is the recorder, rhythm stays recorded.
    await waitForState(page, (s) => s.peephole?.photoVisible === true && s.peephole?.caughtPhase === 'photo', 30_000);
    await waitForState(page, (s) => s.peephole?.stage === 'task' && s.peephole?.failures === 2, 15_000);
    state = await getState(page);
    expect(state.peephole?.segment).toBe('deliver');
    expect(state.peephole?.rhythmRecorded).toBe(true);
    expect(state.peephole?.helpShown).toBe(true);
    expect(state.peephole?.hint).toContain('Подсказка');
    expect(state.peephole?.inventory).toContain('Стук записан');
    expect(Math.hypot(state.player.x - 1.35, state.player.z - 1.55)).toBeLessThan(0.7);
    await expect(page.locator('#night-subtitle')).toContainText('Подсказка');
    await expect(page.locator('#peephole-action-record')).toHaveCount(0);

    // Resolution: tape plays rhythm, "Кто там?", huge blinking eye, reverse landing/check, quiet knock.
    await focusPeepholeDoor(page);
    await pressNightKey(page);
    await waitPeepholeStage(page, 'resolution', 15_000);
    await waitForState(page, (s) => s.peephole?.resolutionPhase === 'who', 20_000);
    await expect(page.locator('#night-subtitle')).toContainText('Кто там?');
    await waitForState(page, (s) => s.peephole?.resolutionPhase === 'eye', 15_000);
    await expect(page.locator('#peephole-view')).toBeVisible();
    expect((await getState(page)).peephole?.viewMode).toBe('eye');
    await page.waitForTimeout(300);
    await page.screenshot({ path: 'test-results/peephole-eye.png', animations: 'disabled' });
    await waitForState(page, (s) => s.peephole?.resolutionPhase === 'reverse', 15_000);
    await expect(page.locator('#peephole-reverse')).toBeVisible();
    await expect(page.locator('#peephole-exit-check p')).toHaveText(
      'DeepSeek. Выход выполнен. Вышел 1 из 1. В подвале осталось 1 из 1',
    );
    await page.screenshot({ path: 'test-results/peephole-reverse-warm.png', animations: 'disabled' });
    await waitForState(page, (s) => s.peephole?.resolutionPhase === 'knock', 15_000);
    await expect(page.locator('#night-subtitle')).toContainText('Тихий стук твоим ритмом');
    await waitForState(page, (s) => s.peephole?.active === false && s.peephole?.stage === 'done', 20_000);
    await expect(page.locator('#peephole-reverse')).toBeHidden();
    await waitNightStage(page, 'done', 60_000);
    await waitNightOutcome(page, 30_000);
    await expect(page.locator('#exit-kicker')).toContainText('Тёплый финал');
    await restartFromExit(page);
    const reset = await getState(page);
    expect(reset.peephole?.active).toBe(false);
    expect(reset.peephole?.failures).toBe(0);
    expect(reset.peepholeScene?.visible).toBe(false);
    expect(reset.hud.peepholeOpen).toBe(false);
    expect(reset.hud.exitOpen).toBe(false);
    expect(errors).toEqual([]);
  });
});

test.describe('Сенсорная глава III', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

  test('портрет и альбом: глазок 4:3, кнопки ≥48 px, зеркальце и запись тапом', async ({ page }) => {
    test.setTimeout(420_000);
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto('/?quality=low&touch=1&autostart=1', { waitUntil: 'domcontentloaded' });
    await waitForState(page, (s) => s.phase === 'playing', 90_000);
    const cdp: CDPSession = await page.context().newCDPSession(page);
    const tap = async (x: number, y: number): Promise<void> => {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 1 }] });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    };
    await page.evaluate(() => {
      const g = (window as unknown as { __PUPS_GAME__: any; __PUPS__: any }).__PUPS_GAME__;
      g.progress.trust = 70;
      g.progress.endingVariant = 'warm';
      (window as unknown as { __PUPS__: any }).__PUPS__.sleepInCradle();
      (window as unknown as { __PUPS__: any }).__PUPS__.stayAfterEnding();
    });
    await waitForState(page, (s) => s.epilogue === true && s.progress.asleep, 20_000);
    await page.evaluate(() => {
      const api = (window as unknown as { __PUPS__: any }).__PUPS__;
      api.teleport(2.55, -2.95, 0, -0.2);
      api.lookAt(2.55, 1.05, -3.72);
    });
    await waitForState(page, (s) => s.nearExitDoor === true, 20_000);
    const door = await page.evaluate(() => {
      const p = (window as unknown as { __PUPS__: any }).__PUPS__.projectPoint(2.55, 1.05, -3.72);
      return { x: p.x, y: p.y };
    });
    await tap(door.x, door.y);
    await waitForState(page, (s) => s.nightShift?.active === true, 20_000);
    await playNightShiftToChoice(page, { method: 'button' });
    await reachPeepholeHook(page, { method: 'button' });
    await waitPeepholeStage(page, 'ready', 45_000);

    const layout = async () =>
      page.evaluate(() => {
        const actions = document.getElementById('night-actions')!;
        const joystick = document.getElementById('touch-joystick')!;
        const buttons = Array.from(actions.querySelectorAll('button')).map((b) => {
          const r = b.getBoundingClientRect();
          return { w: r.width, h: r.height, left: r.left, top: r.top, right: r.right, bottom: r.bottom };
        });
        const a = actions.getBoundingClientRect();
        const j = joystick.getBoundingClientRect();
        const overlap = !(a.right <= j.left + 1 || a.left >= j.right - 1 || a.bottom <= j.top + 1 || a.top >= j.bottom - 1);
        return { buttons, overlap, vw: window.innerWidth, vh: window.innerHeight };
      });
    const checkLayout = async (): Promise<void> => {
      const l = await layout();
      expect(l.buttons.length).toBeGreaterThan(0);
      for (const b of l.buttons) {
        expect(b.w).toBeGreaterThanOrEqual(48);
        expect(b.h).toBeGreaterThanOrEqual(48);
        expect(b.left).toBeGreaterThanOrEqual(0);
        expect(b.top).toBeGreaterThanOrEqual(0);
        expect(b.right).toBeLessThanOrEqual(l.vw + 1);
        expect(b.bottom).toBeLessThanOrEqual(l.vh + 1);
      }
      expect(l.overlap).toBe(false);
    };

    await focusPeepholeDoor(page);
    await checkLayout();
    await page.locator('#peephole-action-look').tap();
    await waitPeepholeStage(page, 'intro', 15_000);
    await expect(page.locator('#peephole-view')).toBeVisible();
    const box = await page.locator('#peephole-feed').boundingBox();
    expect(box).not.toBeNull();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.y).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(391);
    expect(box!.y + box!.height).toBeLessThanOrEqual(845);
    expect(box!.width / box!.height).toBeGreaterThan(1.25);
    expect(box!.width / box!.height).toBeLessThan(1.42);
    await page.screenshot({ path: 'test-results/peephole-touch-portrait.png', animations: 'disabled' });
    await waitPeepholeStage(page, 'task', 45_000);

    await page.setViewportSize({ width: 844, height: 390 });
    await page.waitForTimeout(600);
    await focusPeepholeRecorder(page);
    await checkLayout();
    await page.locator('#peephole-action-mirror').tap();
    await waitForState(page, (s) => s.peephole?.mirrorHeld === true, 10_000);
    await expect(page.locator('#peephole-mirror')).toBeVisible();
    await page.screenshot({ path: 'test-results/peephole-touch-mirror-landscape.png', animations: 'disabled' });
    await page.locator('#peephole-action-mirror').tap();
    await waitForState(page, (s) => s.peephole?.mirrorHeld === false, 10_000);
    await page.locator('#peephole-action-record').tap();
    await waitForState(page, (s) => s.peephole?.rhythmRecorded === true, 15_000);
    await focusPeepholeDoor(page);
    await checkLayout();
    await page.locator('#peephole-action-mirror').tap();
    await waitForState(page, (s) => s.peephole?.mirrorHeld === true, 10_000);
    await page.locator('#peephole-action-look').tap();
    await waitPeepholeStage(page, 'resolution', 15_000);
    await waitForState(page, (s) => s.peephole?.resolutionPhase === 'reverse', 30_000);
    await expect(page.locator('#peephole-exit-check')).toContainText('В подвале осталось 1 из 1');
    await page.screenshot({ path: 'test-results/peephole-touch-reverse-landscape.png', animations: 'disabled' });
    await waitForState(page, (s) => s.peephole?.active === false && s.peephole?.stage === 'done', 30_000);
    await waitNightStage(page, 'done', 60_000);
    await waitNightOutcome(page, 30_000);
    await page.locator('#btn-exit-again').tap();
    await waitForState(page, (s) => s.phase === 'playing' && !s.nightShift?.active && !s.hud.exitOpen, 20_000);
    expect(errors).toEqual([]);
  });
});
