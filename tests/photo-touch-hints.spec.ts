import { CDPSession, expect, Page, test } from '@playwright/test';
import {
  aimAtAnchor,
  bootGame,
  getState as baseGetState,
  PupsState,
  teleport,
  waitForState as baseWaitForState,
} from './helpers';

interface PhotoState extends PupsState {
  photoMode: boolean;
  hud: PupsState['hud'] & { photoOpen: boolean };
  touch?: {
    mode: boolean;
    handMode: 'stroke' | 'grab';
    move: { forward: number; strafe: number };
  };
}

function getState(page: Page): Promise<PhotoState> {
  return baseGetState(page) as Promise<PhotoState>;
}

function waitForState(
  page: Page,
  predicate: (state: PhotoState, arg?: unknown) => boolean,
  timeout = 45_000,
  arg?: unknown,
): Promise<PhotoState> {
  return baseWaitForState(page, predicate as (state: PupsState, arg?: unknown) => boolean, timeout, arg) as Promise<PhotoState>;
}

async function bootTouch(page: Page): Promise<void> {
  await page.goto('/?quality=low&touch=1&autostart=1', { waitUntil: 'domcontentloaded' });
  await waitForState(page, (s) => s.phase === 'playing', 90_000);
  const state = await getState(page);
  expect(state.pups.usingFallback).toBe(false);
  expect(state.basement.usingFallback).toBe(false);
  await page.waitForTimeout(600);
}

test.describe('Фоторежим (десктоп)', () => {
  test.use({ viewport: { width: 1280, height: 800 }, hasTouch: false, isMobile: false });

  test('P скрывает HUD, руки и указатель; ходьба и обзор работают, взаимодействие отключено', async ({ page }) => {
    test.setTimeout(240_000);
    await bootGame(page);

    await expect(page.locator('#objective-hint')).toContainText('ЛКМ');
    expect((await getState(page)).photoMode).toBe(false);

    // WASD works in photo mode.
    const beforeMove = await getState(page);
    await page.keyboard.press('KeyP');
    await waitForState(page, (s) => s.photoMode === true, 12_000);
    expect(await page.evaluate(() => document.body.classList.contains('photo-mode'))).toBe(true);

    // HUD, hands and pointer are hidden; only the tiny exit hint remains.
    await expect(page.locator('#objective-card')).toBeHidden();
    await expect(page.locator('#trust-card')).toBeHidden();
    await expect(page.locator('#prompt-bar')).toBeHidden();
    await expect(page.locator('#controls-ribbon')).toBeHidden();
    await expect(page.locator('#toast-stack')).toBeHidden();
    await expect(page.locator('#pointer-ring')).toBeHidden();
    await expect(page.locator('#hover-label')).toBeHidden();
    await expect(page.locator('#photo-exit-hint')).toBeVisible();
    await expect(page.locator('#photo-exit-hint')).toContainText('Фоторежим');
    expect(await page.locator('#photo-exit-hint').evaluate((el) => getComputedStyle(el).pointerEvents)).toBe('none');
    const handsHidden = await page.evaluate(() => {
      const game = (window as unknown as { __PUPS_GAME__: { handRigs: Array<{ root: { visible: boolean } }> } }).__PUPS_GAME__;
      return game.handRigs.every((rig) => !rig.root.visible);
    });
    expect(handsHidden, '3D hands must be hidden in photo mode').toBe(true);

    await page.keyboard.down('KeyW');
    const moved = await waitForState(
      page,
      (s, arg) => {
        const a = arg as { x: number; z: number };
        return Math.hypot(s.player.x - a.x, s.player.z - a.z) > 0.15;
      },
      20_000,
      { x: beforeMove.player.x, z: beforeMove.player.z },
    );
    await page.keyboard.up('KeyW');
    expect(moved.player.x !== beforeMove.player.x || moved.player.z !== beforeMove.player.z).toBe(true);

    // RMB look still changes yaw.
    const yawBefore = (await getState(page)).player.yaw;
    await page.mouse.move(640, 360);
    await page.mouse.down({ button: 'right' });
    for (let i = 1; i <= 5; i += 1) {
      await page.mouse.move(640 + i * 18, 360 + i * 2, { steps: 1 });
      await page.waitForTimeout(35);
    }
    await page.mouse.up({ button: 'right' });
    await page.waitForTimeout(200);
    const yawAfter = (await getState(page)).player.yaw;
    expect(Math.abs(yawAfter - yawBefore)).toBeGreaterThan(0.08);

    // LMB on Pups does not grab or tickle/stroke.
    await teleport(page, 0, 0.92, 0, -0.5);
    const torso = await aimAtAnchor(page, 'torso');
    await page.mouse.move(torso.x, torso.y, { steps: 3 });
    await page.mouse.down();
    await page.waitForTimeout(350);
    const whileClick = await getState(page);
    expect(whileClick.grab).toBeNull();
    expect(whileClick.pups.carried).toBe(false);
    expect(whileClick.hoverAnchor).toBeNull();
    await page.mouse.up();
    await page.waitForTimeout(200);
    expect((await getState(page)).progress.completed).not.toContain('touch');

    // P again returns the HUD.
    await page.keyboard.press('KeyP');
    await waitForState(page, (s) => s.photoMode === false, 12_000);
    expect(await page.evaluate(() => document.body.classList.contains('photo-mode'))).toBe(false);
    await expect(page.locator('#objective-card')).toBeVisible();
    await expect(page.locator('#controls-ribbon')).toBeVisible();
    await expect(page.locator('#photo-exit-hint')).toBeHidden();
  });

  test('Esc выходит без паузы; #btn-photo переключает; пауза, blur и рестарт сбрасывают фоторежим', async ({ page }) => {
    test.setTimeout(240_000);
    await bootGame(page);

    const btn = page.locator('#btn-photo');
    await expect(btn).toBeVisible();
    await expect(btn).toHaveAttribute('aria-label', 'Фоторежим');
    await expect(btn).toHaveAttribute('aria-pressed', 'false');

    await btn.click();
    await waitForState(page, (s) => s.photoMode === true, 12_000);
    await expect(btn).toHaveAttribute('aria-pressed', 'true');
    await btn.click();
    await waitForState(page, (s) => s.photoMode === false, 12_000);
    await expect(btn).toHaveAttribute('aria-pressed', 'false');

    // Esc exits photo mode first and must not open pause.
    await page.keyboard.press('KeyP');
    await waitForState(page, (s) => s.photoMode === true, 12_000);
    await page.keyboard.press('Escape');
    let state = await waitForState(page, (s) => s.photoMode === false, 12_000);
    expect(state.hud.pauseOpen).toBe(false);
    await expect(page.locator('#pause-menu')).toBeHidden();

    // Losing focus resets photo mode.
    await page.keyboard.press('KeyP');
    await waitForState(page, (s) => s.photoMode === true, 12_000);
    await page.evaluate(() => window.dispatchEvent(new Event('blur')));
    await waitForState(page, (s) => s.photoMode === false, 12_000);

    // Opening pause resets photo mode and shows the menu.
    await page.keyboard.press('KeyP');
    await waitForState(page, (s) => s.photoMode === true, 12_000);
    await page.evaluate(() => {
      (window as unknown as { __PUPS__: { openPause: () => void } }).__PUPS__.openPause();
    });
    state = await waitForState(page, (s) => s.hud.pauseOpen === true, 12_000);
    expect(state.photoMode).toBe(false);
    await expect(page.locator('#pause-menu')).toBeVisible();
    await page.keyboard.press('Escape');
    await waitForState(page, (s) => s.hud.pauseOpen === false, 12_000);

    // Restart resets photo mode and restores the HUD.
    await page.keyboard.press('KeyP');
    await waitForState(page, (s) => s.photoMode === true, 12_000);
    await page.evaluate(() => {
      (window as unknown as { __PUPS__: { restart: () => void } }).__PUPS__.restart();
    });
    state = await waitForState(page, (s) => s.photoMode === false && s.phase === 'playing', 15_000);
    expect(state.hud.photoOpen).toBe(false);
    expect(await page.evaluate(() => document.body.classList.contains('photo-mode'))).toBe(false);
    await expect(page.locator('#objective-card')).toBeVisible();
  });

  test('вход в фоторежим во время захвата блокируется тостом', async ({ page }) => {
    test.setTimeout(240_000);
    await bootGame(page);
    await teleport(page, 0, 0.92, 0, -0.5);
    const torso = await aimAtAnchor(page, 'torso');
    await page.mouse.move(torso.x, torso.y, { steps: 4 });
    await page.waitForTimeout(250);
    await page.mouse.down();
    for (let i = 1; i <= 9; i += 1) {
      await page.mouse.move(torso.x, torso.y - i * 10, { steps: 1 });
      await page.waitForTimeout(55);
    }
    await waitForState(page, (s) => s.pups.carried && s.grab?.lifted === true, 15_000);

    await page.keyboard.press('KeyP');
    await page.waitForTimeout(250);
    const blocked = await getState(page);
    expect(blocked.photoMode).toBe(false);
    expect(await page.evaluate(() => document.body.classList.contains('photo-mode'))).toBe(false);
    await expect(page.locator('#toast-stack')).toContainText('Сначала отпусти Пупса');

    // Lower Pups gently and release so the test leaves a clean state.
    const topY = torso.y - 90;
    for (let i = 1; i <= 9; i += 1) {
      await page.mouse.move(torso.x, topY + i * 10, { steps: 1 });
      await page.waitForTimeout(55);
    }
    await page.waitForTimeout(400);
    await page.mouse.up();
    await waitForState(page, (s) => !s.pups.carried && s.grab === null, 15_000);
  });
});

test.describe('Touch-подсказки целей и кнопка фото', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

  test('objective-hint без ЛКМ/ПКМ, кнопка фото ≥44px и переключает режим; обзор в фоторежиме работает', async ({ page }) => {
    test.setTimeout(240_000);
    await bootTouch(page);
    const state = await getState(page);
    expect(state.touch?.mode).toBe(true);

    const hint = page.locator('#objective-hint');
    await expect(hint).toContainText('Рука');
    expect(await hint.textContent()).toMatch(/пальц|палец/i);
    expect(await hint.textContent()).not.toMatch(/ЛКМ|ПКМ|мышь/i);

    // Hint updates for the next objective without desktop mouse wording.
    await page.evaluate(() => {
      const game = (window as unknown as {
        __PUPS_GAME__: { progress: { complete: (id: string) => void } };
      }).__PUPS_GAME__;
      game.progress.complete('touch');
    });
    await expect(hint).toContainText('пяточкам');
    expect(await hint.textContent()).not.toMatch(/ЛКМ|ПКМ|мышь/i);

    const photoBtn = page.locator('#btn-photo');
    await expect(photoBtn).toBeVisible();
    await expect(photoBtn).toHaveAttribute('aria-label', 'Фоторежим');
    await expect(photoBtn).toHaveAttribute('aria-pressed', 'false');
    const box = await photoBtn.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.width).toBeGreaterThanOrEqual(44);
    expect(box!.height).toBeGreaterThanOrEqual(44);

    await photoBtn.tap();
    await waitForState(page, (s) => s.photoMode === true, 12_000);
    await expect(photoBtn).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#objective-card')).toBeHidden();
    await expect(page.locator('#prompt-bar')).toBeHidden();
    await expect(page.locator('#touch-controls-ribbon')).toBeHidden();
    await expect(page.locator('#photo-exit-hint')).toBeHidden();
    await expect(page.locator('#touch-joystick')).toBeVisible();
    const photoBox = await photoBtn.boundingBox();
    expect(photoBox).not.toBeNull();
    expect(photoBox!.width).toBeGreaterThanOrEqual(44);
    expect(photoBox!.height).toBeGreaterThanOrEqual(44);

    // Touch look drag in photo mode rotates the camera.
    const cdp: CDPSession = await page.context().newCDPSession(page);
    const yawBefore = (await getState(page)).player.yaw;
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 22, y: 470, id: 1 }] });
    for (let i = 1; i <= 5; i += 1) {
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x: 22 + i * 18, y: 470 + i * 2, id: 1 }],
      });
      await page.waitForTimeout(45);
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await page.waitForTimeout(250);
    const yawAfter = (await getState(page)).player.yaw;
    expect(yawAfter - yawBefore).toBeLessThan(-0.15);

    await photoBtn.tap();
    await waitForState(page, (s) => s.photoMode === false, 12_000);
    await expect(photoBtn).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('#objective-card')).toBeVisible();
    await expect(page.locator('#prompt-bar')).toBeVisible();
    expect(await hint.textContent()).not.toMatch(/ЛКМ|ПКМ|мышь/i);
  });
});
