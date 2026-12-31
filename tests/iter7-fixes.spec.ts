import { expect, test } from '@playwright/test';
import { aimAtAnchor, aimAtWorld, bootGame, finishNightShift, getState, teleport, waitForState } from './helpers';

test.describe('Итерация 7: Blender-руки, ПКМ в переноске и выход через дверь', () => {
  test('руки загружаются из hands.glb с арматурой и гнутся костями пальцев', async ({ page }) => {
    test.setTimeout(240_000);
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await bootGame(page);

    const state = await getState(page);
    expect(state.hands.usingFallback).toBe(false);
    expect(state.hands.loaded).toBe(true);

    const info = await page.evaluate(() => {
      const g = (window as unknown as { __PUPS_GAME__: any }).__PUPS_GAME__;
      const rig = g.hands.R;
      let skinned = 0;
      let textured = 0;
      let normalMapped = 0;
      const bones: string[] = [];
      rig.root.traverse((o: any) => {
        if (o.isSkinnedMesh) {
          skinned += 1;
          const mats = Array.isArray(o.material) ? o.material : [o.material];
          for (const m of mats) {
            if (m?.map) textured += 1;
            if (m?.normalMap) normalMapped += 1;
          }
        }
        if (o.isBone) bones.push(o.name);
      });
      const bone = rig.root.getObjectByName('index_01_R');
      const q0 = bone ? bone.quaternion.toArray() : null;
      rig.setCurl(0.05, 1);
      rig.update(0.6);
      const qOpen = bone ? bone.quaternion.toArray() : null;
      rig.setCurl(0.95, 1);
      rig.update(0.6);
      const qGrip = bone ? bone.quaternion.toArray() : null;
      const diff = (a: number[] | null, b: number[] | null) =>
        a && b ? Math.hypot(...a.map((v, i) => v - b[i])) : 0;
      return {
        skinned,
        textured,
        normalMapped,
        boneCount: bones.length,
        hasIndex: bones.includes('index_01_R'),
        hasThumb: bones.includes('thumb_03_R'),
        hasLeft: !!g.hands.L.root.getObjectByName('pinky_03_L'),
        diff: diff(qOpen, qGrip),
      };
    });
    expect(info.skinned).toBeGreaterThan(0);
    expect(info.boneCount).toBeGreaterThanOrEqual(17);
    expect(info.hasIndex).toBe(true);
    expect(info.hasThumb).toBe(true);
    expect(info.hasLeft).toBe(true);
    expect(info.textured).toBeGreaterThan(0);
    expect(info.normalMapped).toBeGreaterThan(0);
    expect(info.diff, 'finger bones must bend between open and grip curl').toBeGreaterThan(0.15);

    // Hand is visible in first person when hovering Pups.
    await teleport(page, 0, 0.92, 0, -0.5);
    const torso = await aimAtAnchor(page, 'torso');
    await page.mouse.move(torso.x, torso.y, { steps: 4 });
    await page.waitForTimeout(500);
    const visible = await page.evaluate(() => {
      const g = (window as unknown as { __PUPS_GAME__: any }).__PUPS_GAME__;
      return g.handRigs.every((r: any) => r.root.visible && r.root.children.length > 0);
    });
    expect(visible).toBe(true);
    expect(errors).toEqual([]);
  });

  test('ПКМ вращает камеру во время переноски Пупса и не отпускает захват', async ({ page }) => {
    test.setTimeout(240_000);
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await bootGame(page);
    await teleport(page, 0, 0.92, 0, -0.5);
    const torso = await aimAtAnchor(page, 'torso');
    await page.mouse.move(torso.x, torso.y, { steps: 4 });
    await page.waitForTimeout(250);
    await page.mouse.down();
    for (let i = 1; i <= 8; i += 1) {
      await page.mouse.move(torso.x, torso.y - i * 10, { steps: 1 });
      await page.waitForTimeout(55);
    }
    await waitForState(page, (s) => s.pups.carried && s.grab !== null, 20_000);
    const before = await getState(page);

    // Secondary button while primary is still held (arrives as mousedown, not pointerdown).
    await page.mouse.down({ button: 'right' });
    for (let i = 1; i <= 6; i += 1) {
      await page.mouse.move(torso.x + i * 18, torso.y - 80 + i * 4, { steps: 1 });
      await page.waitForTimeout(45);
    }
    const during = await getState(page);
    expect(during.pups.carried, 'Pups must stay in the hands while looking with RMB').toBe(true);
    expect(during.grab?.anchorId).toBe(before.grab?.anchorId);
    expect(Math.abs(during.player.yaw - before.player.yaw)).toBeGreaterThan(0.1);
    expect(Math.abs(during.player.pitch - before.player.pitch)).toBeGreaterThan(0.02);
    await page.mouse.up({ button: 'right' });
    await page.waitForTimeout(250);
    const releasedLook = await getState(page);
    expect(releasedLook.pups.carried).toBe(true);
    const yawAfterLook = releasedLook.player.yaw;

    // Plain mouse move with RMB up must not rotate any more.
    await page.mouse.move(torso.x + 140, torso.y - 60, { steps: 2 });
    await page.waitForTimeout(200);
    const still = await getState(page);
    expect(Math.abs(still.player.yaw - yawAfterLook)).toBeLessThan(0.01);

    // Releasing LMB still ends the carry normally.
    await page.mouse.up();
    await waitForState(page, (s) => !s.pups.carried && s.grab === null, 15_000);
    const after = await getState(page);
    expect(after.pups.carried).toBe(false);
    expect(errors).toEqual([]);
  });

  test('после финала «Осмотреться»: обзор, подход к двери, выход через E и рестарт', async ({ page }) => {
    test.setTimeout(300_000);
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await bootGame(page);

    await page.evaluate(() => {
      const g = (window as unknown as { __PUPS_GAME__: any; __PUPS__: any }).__PUPS_GAME__;
      g.progress.asleep = true;
      g.progress.endingVariant = 'warm';
      g.basement.setDoorTarget(true);
      g.basement.doorOpenProgress = 1;
      (window as unknown as { __PUPS__: { stayAfterEnding: () => void } }).__PUPS__.stayAfterEnding();
    });
    let state = await waitForState(page, (s) => s.epilogue === true && s.progress.asleep, 15_000);
    expect(state.hud.endingOpen).toBe(false);
    await waitForState(page, (s) => s.hud.prompt.includes('Подойди к двери'), 15_000);

    // Epilogue still allows mouse look.
    const yawBefore = (await getState(page)).player.yaw;
    await page.mouse.move(500, 300);
    await page.mouse.down({ button: 'right' });
    for (let i = 1; i <= 5; i += 1) {
      await page.mouse.move(500 + i * 16, 300, { steps: 1 });
      await page.waitForTimeout(40);
    }
    await page.mouse.up({ button: 'right' });
    await page.waitForTimeout(250);
    expect(Math.abs((await getState(page)).player.yaw - yawBefore)).toBeGreaterThan(0.08);

    // E away from the door does nothing.
    await page.keyboard.press('KeyE');
    await page.waitForTimeout(250);
    expect((await getState(page)).exitShown).toBe(false);

    // Walk zone at the open doorway.
    await teleport(page, 2.55, -3.05, 0, -0.2);
    await aimAtWorld(page, 2.55, 1.05, -3.72);
    state = await waitForState(page, (s) => s.nearExitDoor === true, 15_000);
    await waitForState(page, (s) => s.hud.prompt.includes('выйти'), 15_000);
    await expect(page.locator('#prompt-text')).toContainText('выйти');

    await page.keyboard.press('KeyE');
    state = await waitForState(
      page,
      (s) => s.nightShift?.active === true && s.exitShown === false && s.nightShift.stage === 'intro',
      15_000,
    );
    expect(state.hud.exitOpen).toBe(false);
    await expect(page.locator('#exit-screen')).toBeHidden();

    // Finish chapter II in the warm branch, then check Esc and restart on the real final screen.
    await finishNightShift(page, 'warm');
    state = await waitForState(page, (s) => s.exitShown === true && s.hud.exitOpen === true, 20_000);
    await expect(page.locator('#exit-screen')).toBeVisible();
    await expect(page.locator('#exit-title')).toHaveText('Ты вышел из подвала');
    await expect(page.locator('#exit-trust')).not.toHaveText('');

    // Escape must not dismiss the final exit screen.
    await page.keyboard.press('Escape');
    await page.waitForTimeout(250);
    await expect(page.locator('#exit-screen')).toBeVisible();

    await page.click('#btn-exit-again');
    state = await waitForState(
      page,
      (s) =>
        s.exitShown === false &&
        s.epilogue === false &&
        !s.nightShift?.active &&
        s.progress.trust === 40 &&
        s.progress.objectiveIndex === 0,
      20_000,
    );
    expect(state.hud.exitOpen).toBe(false);
    await expect(page.locator('#exit-screen')).toBeHidden();
    await expect(page.locator('#hud')).toBeVisible();
    expect(errors).toEqual([]);
  });
});
