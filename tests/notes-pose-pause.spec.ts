import { expect, test } from '@playwright/test';
import { aimAtAnchor, aimAtWorld, bootGame, getState, projectAnchor, projectNote, teleport, waitForState } from './helpers';

test.describe('Записки, позы, пауза и звук', () => {
  test('три записки читаются кликом и клавишей E', async ({ page }) => {
    test.setTimeout(180_000);
    await bootGame(page);

    // note1: click on the paper on the shelf
    await teleport(page, -3.45, -1.55, 0, 0);
    await aimAtWorld(page, -4.125, 1.135, -1.9);
    let note = await projectNote(page, 'note1');
    await page.mouse.move(note.x, note.y, { steps: 5 });
    await page.waitForTimeout(500);
    await waitForState(page, (s) => s.hoverNote === 'note1', 12_000);
    await page.mouse.down();
    await page.mouse.up();
    await waitForState(page, (s) => s.hud.noteOpen && s.progress.notesRead.includes('note1'), 12_000);
    await expect(page.locator('#note-title')).toHaveText('«Пяточки»');
    await expect(page.locator('#note-text')).toContainText('Нянечка');
    await page.click('#btn-note-close');
    await waitForState(page, (s) => !s.hud.noteOpen, 10_000);

    // note2: E on the windowsill
    await teleport(page, 3.45, 0.42, 0, 0);
    await aimAtWorld(page, 4.2, 0.96, 0.42);
    await page.waitForTimeout(500);
    await page.keyboard.press('KeyE');
    await waitForState(page, (s) => s.hud.noteOpen && s.progress.notesRead.includes('note2'), 12_000);
    await expect(page.locator('#note-title')).toHaveText('«Свет»');
    await page.keyboard.press('KeyE');
    await waitForState(page, (s) => !s.hud.noteOpen, 10_000);

    // note3: E near the crate
    await teleport(page, -1.9, 1.72, 0, 0);
    await aimAtWorld(page, -2.6, 0.735, 1.72);
    await page.waitForTimeout(700);
    await page.keyboard.press('KeyE');
    await waitForState(page, (s) => s.hud.noteOpen && s.progress.notesRead.includes('note3'), 12_000);
    await expect(page.locator('#note-title')).toHaveText('«Дверь»');
    await page.keyboard.press('KeyE');

    const state = await getState(page);
    expect(state.progress.notesRead).toEqual(['note1', 'note2', 'note3']);
    expect(state.progress.trust).toBe(52);
    await expect(page.locator('#notes-counter')).toHaveText('Записки: 3 / 3');
  });

  test('ручки, ножки и голова гнутся, поза сохраняется, R сбрасывает', async ({ page }) => {
    test.setTimeout(180_000);
    await bootGame(page);
    await teleport(page, 0, 0.92, 0, -0.5);
    await page.waitForTimeout(400);

    // bend left arm by dragging its hand
    let hand = await aimAtAnchor(page, 'hand.L');
    await page.mouse.move(hand.x, hand.y, { steps: 5 });
    await page.waitForTimeout(400);
    await waitForState(page, (s) => s.hoverAnchor?.startsWith('hand.L') || s.hoverAnchor === 'forearm.L', 12_000);
    await page.mouse.down();
    for (let i = 1; i <= 6; i += 1) {
      await page.mouse.move(hand.x - i * 6, hand.y - i * 7, { steps: 1 });
      await page.waitForTimeout(50);
    }
    await page.waitForTimeout(350);
    let state = await getState(page);
    expect(state.grab?.anchorId === 'hand.L' || state.grab?.anchorId === 'forearm.L').toBe(true);
    await page.mouse.up();
    await page.waitForTimeout(500);
    state = await getState(page);
    expect(state.pups.limbs.armL.ik, 'bent arm keeps its pose after release').toBe(true);
    expect(state.grab).toBeNull();

    // bend right leg by dragging its foot
    hand = await aimAtAnchor(page, 'foot.R');
    await page.mouse.move(hand.x, hand.y, { steps: 5 });
    await page.waitForTimeout(400);
    await waitForState(page, (s) => s.hoverAnchor?.startsWith('foot.R') || s.hoverAnchor === 'shin.R', 12_000);
    await page.mouse.down();
    for (let i = 1; i <= 6; i += 1) {
      await page.mouse.move(hand.x + i * 5, hand.y - i * 8, { steps: 1 });
      await page.waitForTimeout(50);
    }
    await page.waitForTimeout(350);
    await page.mouse.up();
    await page.waitForTimeout(500);
    state = await getState(page);
    expect(state.pups.limbs.legR.ik, 'bent leg keeps its pose after release').toBe(true);

    // tilt the head
    hand = await aimAtAnchor(page, 'head');
    await page.mouse.move(hand.x, hand.y, { steps: 5 });
    await page.waitForTimeout(400);
    await waitForState(page, (s) => s.hoverAnchor === 'head', 12_000);
    await page.mouse.down();
    for (let i = 1; i <= 5; i += 1) {
      await page.mouse.move(hand.x + i * 7, hand.y - i * 4, { steps: 1 });
      await page.waitForTimeout(55);
    }
    await page.waitForTimeout(350);
    await page.mouse.up();
    await page.waitForTimeout(500);
    state = await getState(page);
    expect(Math.abs(state.pups.headEuler[0]) + Math.abs(state.pups.headEuler[1])).toBeGreaterThan(0.1);

    // reset pose
    await page.keyboard.press('KeyR');
    await page.waitForTimeout(600);
    state = await waitForState(
      page,
      (s) =>
        !s.pups.limbs.armL.ik &&
        !s.pups.limbs.legR.ik &&
        Math.abs(s.pups.headEuler[0]) + Math.abs(s.pups.headEuler[1]) < 0.05,
      12_000,
    );
    expect(state.pups.limbs.armL.ik).toBe(false);
    expect(state.pups.limbs.legR.ik).toBe(false);
    expect(Math.abs(state.pups.headEuler[0]) + Math.abs(state.pups.headEuler[1])).toBeLessThan(0.05);
  });

  test('пауза, справка из паузы, звук и рестарт', async ({ page }) => {
    await bootGame(page);
    await page.keyboard.press('Escape');
    await expect(page.locator('#pause-menu')).toBeVisible();
    await page.click('#btn-pause-help');
    await expect(page.locator('#help-modal')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('#help-modal')).toBeHidden();
    await expect(page.locator('#pause-menu')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('#pause-menu')).toBeHidden();
    expect((await getState(page)).hud.pauseOpen).toBe(false);

    await page.keyboard.press('KeyM');
    await page.waitForTimeout(250);
    expect((await getState(page)).muted).toBe(true);
    await expect(page.locator('#btn-pause-sound')).toHaveText('Звук: выкл');
    await page.keyboard.press('KeyM');
    await page.waitForTimeout(250);
    expect((await getState(page)).muted).toBe(false);

    await page.keyboard.press('KeyG');
    await page.waitForTimeout(400);
    expect((await getState(page)).quality).toBe('high');
    await page.keyboard.press('KeyG');
    await page.waitForTimeout(400);
    expect((await getState(page)).quality).toBe('low');

    // make some progress, then restart from pause
    await teleport(page, 0, 0.92, 0, -0.5);
    const torso = await aimAtAnchor(page, 'torso');
    await page.mouse.move(torso.x, torso.y, { steps: 5 });
    await waitForState(page, (s) => s.progress.completed.includes('touch'), 20_000);
    await page.keyboard.press('Escape');
    await expect(page.locator('#pause-menu')).toBeVisible();
    await page.click('#btn-restart');
    await waitForState(page, (s) => s.progress.trust === 40 && s.progress.completed.length === 0, 15_000);
    await expect(page.locator('#pause-menu')).toBeHidden();
    await expect(page.locator('#objective-title')).toHaveText('Коснись Пупса');
  });
});
