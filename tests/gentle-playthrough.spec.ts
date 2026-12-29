import { expect, test } from '@playwright/test';
import { aimAtAnchor, aimAtWorld, bootGame, getState, projectAnchor, stroke, teleport, waitForState } from './helpers';

test.describe('Нежный проход: от касания до тёплого финала', () => {
  test('касание → щекотка → руки → колыбель → колыбельная → финал → рестарт', async ({ page }) => {
    test.setTimeout(420_000);
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await bootGame(page);

    // ── 1. Подойти к столу и коснуться Пупса ──
    await teleport(page, 0, 0.92, 0, -0.5);
    await page.waitForTimeout(400);
    let torso = await aimAtAnchor(page, 'torso');
    await page.mouse.move(torso.x, torso.y, { steps: 6 });
    let state = await waitForState(page, (s) => s.progress.completed.includes('touch'), 20_000);
    expect(state.progress.trust).toBeGreaterThanOrEqual(42);
    expect(state.hoverAnchor).toMatch(/torso|head|hand|foot/);

    // ── 2. Пощекотать животик ──
    torso = await projectAnchor(page, 'torso');
    for (let i = 0; i < 24 && !(await getState(page)).progress.completed.includes('tickle'); i += 1) {
      await page.mouse.move(torso.x + (i % 2 === 0 ? 22 : -22), torso.y + ((i % 3) - 1) * 3, { steps: 2 });
      await page.waitForTimeout(45);
    }
    state = await waitForState(page, (s) => s.progress.completed.includes('tickle'), 20_000);
    expect(state.progress.trust).toBeGreaterThanOrEqual(50);
    await page.screenshot({ path: 'test-results/gentle-01-tickle.png' });

    // ── 3. Взять на руки и плавно покачать ──
    torso = await projectAnchor(page, 'torso');
    await page.mouse.move(torso.x, torso.y, { steps: 4 });
    await page.waitForTimeout(250);
    await page.mouse.down();
    for (let i = 1; i <= 9; i += 1) {
      await page.mouse.move(torso.x, torso.y - i * 10, { steps: 1 });
      await page.waitForTimeout(55);
    }
    await waitForState(page, (s) => s.pups.carried && s.grab?.lifted === true, 15_000);
    await page.waitForTimeout(500);

    const cx = torso.x;
    const cy = torso.y - 90;
    for (let k = 0; k < 5 && !(await getState(page)).progress.completed.includes('hold'); k += 1) {
      for (let i = 1; i <= 5; i += 1) {
        await page.mouse.move(cx + (k % 2 === 0 ? 1 : -1) * i * 14, cy, { steps: 1 });
        await page.waitForTimeout(55);
      }
      for (let i = 5; i >= 1; i -= 1) {
        await page.mouse.move(cx + (k % 2 === 0 ? 1 : -1) * i * 14, cy, { steps: 1 });
        await page.waitForTimeout(55);
      }
    }
    state = await waitForState(page, (s) => s.progress.completed.includes('hold'), 20_000);
    expect(state.pups.carried).toBe(true);
    expect(state.progress.trust).toBeGreaterThanOrEqual(52);
    await page.screenshot({ path: 'test-results/gentle-02-carry.png' });

    // ── 4. Аккуратно опустить обратно на стол (без штрафа) ──
    for (let i = 1; i <= 9; i += 1) {
      await page.mouse.move(torso.x, cy + i * 10, { steps: 1 });
      await page.waitForTimeout(55);
    }
    await page.waitForTimeout(550);
    await page.mouse.up();
    state = await waitForState(page, (s) => !s.pups.carried && s.grab === null, 15_000);
    await page.waitForTimeout(700);
    state = await getState(page);
    expect(state.progress.trust, 'lowering gently onto the table must not hurt trust').toBeGreaterThanOrEqual(52);
    expect(state.progress.completed).not.toContain('cradle');

    // ── 5. Снова взять и отнести к колыбели ──
    await aimAtAnchor(page, 'torso');
    torso = await projectAnchor(page, 'torso');
    await page.mouse.move(torso.x, torso.y, { steps: 5 });
    await page.waitForTimeout(300);
    await page.mouse.down();
    for (let i = 1; i <= 8; i += 1) {
      await page.mouse.move(torso.x, torso.y - i * 10, { steps: 1 });
      await page.waitForTimeout(55);
    }
    await waitForState(page, (s) => s.pups.carried, 15_000);
    await page.waitForTimeout(500);

    await teleport(page, -2.9, -1.5, 0, -0.5);
    await aimAtWorld(page, -2.9, 0.82, -2.4);
    state = await waitForState(
      page,
      (s) => s.pups.carried && Math.hypot(s.pups.position[0] + 2.9, s.pups.position[2] + 2.4) < 0.5,
      15_000,
    );
    await page.waitForTimeout(400);
    await page.screenshot({ path: 'test-results/gentle-03-cradle.png' });
    await page.mouse.up();
    state = await waitForState(page, (s) => s.progress.inCradle && s.progress.completed.includes('cradle'), 15_000);
    expect(state.pups.inCradle).toBe(true);
    expect(state.progress.completed).toEqual(['touch', 'tickle', 'hold', 'cradle']);
    expect(state.progress.trust).toBeGreaterThanOrEqual(55);

    // ── 6. Убаюкать в колыбели ──
    let head = await aimAtAnchor(page, 'head');
    await page.mouse.move(head.x, head.y, { steps: 5 });
    await page.waitForTimeout(400);
    for (let round = 0; round < 140; round += 1) {
      // The doll and camera settle in real browsers/CI at different speeds: track the head.
      if (round > 0 && round % 8 === 0) {
        head = await aimAtAnchor(page, 'head');
        await page.mouse.move(head.x, head.y, { steps: 3 });
        await page.waitForTimeout(120);
      }
      await stroke(page, head.x, head.y, 16, 4, 6, 55, round * 0.7);
      const s = await getState(page);
      if (s.progress.asleep) break;
    }
    state = await waitForState(page, (s) => s.progress.asleep && s.progress.completed.includes('lullaby'), 45_000);
    expect(state.progress.lullabyProgress).toBe(1);
    expect(state.progress.endingVariant).toBe('warm');
    await expect(page.locator('#objective-title')).toHaveText('Пупс уснул');
    await page.screenshot({ path: 'test-results/gentle-04-sleep.png' });

    // ── 7. Финал ──
    await waitForState(page, (s) => s.endingShown, 120_000);
    await expect(page.locator('#ending-screen')).toBeVisible();
    await expect(page.locator('#ending-title')).toHaveText('Пупс уснул');
    await expect(page.locator('#ending-kicker')).toHaveText('Тёплый финал');
    const finalTrust = Number(await page.locator('#ending-trust').textContent());
    expect(finalTrust).toBeGreaterThanOrEqual(62);
    await expect(page.locator('#ending-notes')).toHaveText('0 / 3');
    await page.screenshot({ path: 'test-results/gentle-05-ending.png' });

    // ── 8. «Осмотреться», затем рестарт из паузы ──
    await page.click('#btn-ending-stay');
    await expect(page.locator('#ending-screen')).toBeHidden();
    await expect(page.locator('#hud')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('#pause-menu')).toBeVisible();
    await page.click('#btn-restart');
    await waitForState(page, (s) => s.phase === 'playing' && s.progress.objectiveIndex === 0 && s.progress.trust === 40, 15_000);
    state = await getState(page);
    expect(state.progress.completed).toEqual([]);
    expect(state.pups.inCradle).toBe(false);
    expect(state.pups.asleep).toBe(false);
    expect(state.player.x).toBeCloseTo(0, 2);
    expect(state.player.z).toBeCloseTo(2.25, 2);
    expect(state.endingShown).toBe(false);
    expect(errors, 'no uncaught page errors during the whole run').toEqual([]);
  });
});
