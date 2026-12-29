import { expect, test } from '@playwright/test';
import { aimAtAnchor, bootGame, getState, projectAnchor, teleport, waitForState } from './helpers';

test.describe('Регрессии по QA-отчёту', () => {
  test('повторная щекотка после кулдауна, H во время захвата и blur не роняют Пупса', async ({ page }) => {
    test.setTimeout(240_000);
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await bootGame(page);
    await teleport(page, 0, 0.92, 0, -0.5);
    await page.waitForTimeout(400);

    // ── D1: cooldowns must tick, so a second tickle gives a second giggle ──
    let torso = await aimAtAnchor(page, 'torso');
    await page.mouse.move(torso.x, torso.y, { steps: 5 });
    await waitForState(page, (s) => s.progress.completed.includes('touch'), 20_000);
    torso = await projectAnchor(page, 'torso');
    let wiggleDir = 1;
    let wiggleStep = 0;
    const wiggle = async (): Promise<void> => {
      wiggleDir = -wiggleDir;
      wiggleStep += 1;
      await page.mouse.move(torso.x + wiggleDir * 22, torso.y + ((wiggleStep % 3) - 1) * 3, { steps: 2 });
      await page.waitForTimeout(45);
    };
    for (let i = 0; i < 60 && !(await getState(page)).progress.completed.includes('tickle'); i += 1) await wiggle();
    let state = await waitForState(page, (s) => s.progress.completed.includes('tickle'), 20_000);
    const trustAfterFirstGiggle = state.progress.trust;
    expect(trustAfterFirstGiggle).toBeGreaterThanOrEqual(50);

    // Wait out the 1.3 s tickle cooldown in game time (headless frames are slow), then tickle again.
    await page.waitForFunction(
      () => {
        const g = (window as unknown as { __PUPS_GAME__: { progress: { tickleCooldown: number } } }).__PUPS_GAME__;
        return g.progress.tickleCooldown <= 0.05;
      },
      null,
      { timeout: 30_000, polling: 150 },
    );
    for (let i = 0; i < 140; i += 1) {
      await wiggle();
      if ((await getState(page)).progress.trust > trustAfterFirstGiggle) break;
    }
    state = await waitForState(page, (s, minTrust) => s.progress.trust > Number(minTrust), 25_000, trustAfterFirstGiggle);
    expect(state.progress.trust).toBeGreaterThanOrEqual(trustAfterFirstGiggle + 8);

    // ── D2: H during a carry is blocked; releasing the mouse afterwards must not drop the doll ──
    torso = await projectAnchor(page, 'torso');
    await page.mouse.move(torso.x, torso.y, { steps: 4 });
    await page.waitForTimeout(250);
    await page.mouse.down();
    for (let i = 1; i <= 9; i += 1) {
      await page.mouse.move(torso.x, torso.y - i * 10, { steps: 1 });
      await page.waitForTimeout(55);
    }
    await waitForState(page, (s) => s.pups.carried && s.grab?.lifted === true, 15_000);
    await page.waitForTimeout(400);
    await page.keyboard.press('KeyH');
    await page.waitForTimeout(350);
    state = await getState(page);
    expect(state.hud.helpOpen, 'H must not open help while holding Pups').toBe(false);
    expect(state.pups.carried, 'Pups stays safely in hands').toBe(true);
    const trustBeforeRelease = state.progress.trust;

    // lower Pups back onto the table before releasing
    const cy = torso.y - 90;
    for (let i = 1; i <= 9; i += 1) {
      await page.mouse.move(torso.x, cy + i * 10, { steps: 1 });
      await page.waitForTimeout(55);
    }
    await page.waitForTimeout(500);
    await page.mouse.up();
    await waitForState(page, (s) => !s.pups.carried && s.grab === null, 15_000);
    await page.waitForTimeout(600);
    state = await getState(page);
    expect(state.progress.trust, 'no drop penalty from the blocked H press').toBeGreaterThanOrEqual(trustBeforeRelease);

    // ── D3: window blur mid-carry lowers Pups gently without losing trust ──
    torso = await aimAtAnchor(page, 'torso');
    await page.mouse.move(torso.x, torso.y, { steps: 5 });
    await page.waitForTimeout(300);
    await page.mouse.down();
    for (let i = 1; i <= 8; i += 1) {
      await page.mouse.move(torso.x, torso.y - i * 10, { steps: 1 });
      await page.waitForTimeout(55);
    }
    await waitForState(page, (s) => s.pups.carried, 15_000);
    await page.waitForTimeout(400);
    const trustBeforeBlur = (await getState(page)).progress.trust;
    await page.evaluate(() => window.dispatchEvent(new Event('blur')));
    await page.waitForTimeout(600);
    state = await getState(page);
    expect(state.grab).toBeNull();
    expect(state.pups.carried).toBe(false);
    expect(state.progress.trust, 'blur must not count as a drop').toBeGreaterThanOrEqual(trustBeforeBlur);
    expect(state.pups.reaction).not.toBe('cry');
    await page.mouse.up();
    expect(errors).toEqual([]);
  });
});
