import { CDPSession, expect, Page, test } from '@playwright/test';
import {
  aimAtAnchor,
  aimAtWorld,
  getState,
  projectAnchor,
  projectNote,
  PupsState,
  teleport,
  waitForState,
} from './helpers';

interface TouchState extends PupsState {
  touch?: {
    mode: boolean;
    handMode: 'stroke' | 'grab';
    move: { forward: number; strafe: number };
  };
}

async function bootTouch(page: Page): Promise<void> {
  await page.goto('/?quality=low&touch=1&autostart=1', { waitUntil: 'domcontentloaded' });
  await waitForState(page, (s) => s.phase === 'playing', 90_000);
  const state = await getState(page);
  expect(state.pups.usingFallback).toBe(false);
  expect(state.basement.usingFallback).toBe(false);
  await page.waitForTimeout(600);
}

async function newCdp(page: Page): Promise<CDPSession> {
  return page.context().newCDPSession(page);
}

async function touchStart(cdp: CDPSession, x: number, y: number, id = 1): Promise<void> {
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [{ x, y, id }],
  });
}

async function touchMove(cdp: CDPSession, x: number, y: number, id = 1): Promise<void> {
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchMove',
    touchPoints: [{ x, y, id }],
  });
}

async function touchEnd(cdp: CDPSession): Promise<void> {
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchEnd',
    touchPoints: [],
  });
}

function overlaps(
  a: { left: number; right: number; top: number; bottom: number },
  b: { left: number; right: number; top: number; bottom: number },
): boolean {
  return !(a.right <= b.left + 1 || a.left >= b.right - 1 || a.bottom <= b.top + 1 || a.top >= b.bottom - 1);
}

test.describe('Сенсорное управление (телефон/планшет)', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

  test('джойстик двигает игрока', async ({ page }) => {
    test.setTimeout(180_000);
    await bootTouch(page);
    const cdp = await newCdp(page);
    const joystick = page.locator('#touch-joystick');
    await expect(joystick).toBeVisible();
    const box = await joystick.boundingBox();
    expect(box).not.toBeNull();
    const cx = box!.x + box!.width / 2;
    const cy = box!.y + box!.height / 2;
    const before = await getState(page);
    const start = { x: before.player.x, z: before.player.z };

    await touchStart(cdp, cx, cy);
    await touchMove(cdp, cx, cy - 38);
    const state = await waitForState(
      page,
      (s, arg) => {
        const a = arg as { x: number; z: number };
        return Math.hypot(s.player.x - a.x, s.player.z - a.z) > 0.25;
      },
      15_000,
      start,
    );
    expect((state as TouchState).touch?.move.forward).toBeGreaterThan(0.5);
    await touchEnd(cdp);

    await page.waitForTimeout(250);
    const after = await getState(page);
    expect((after as TouchState).touch?.move.forward).toBe(0);
    const rest = { x: after.player.x, z: after.player.z };
    await page.waitForTimeout(300);
    const settled = await getState(page);
    expect(Math.hypot(settled.player.x - rest.x, settled.player.z - rest.z)).toBeLessThan(0.05);
  });

  test('драг по пустому месту меняет yaw', async ({ page }) => {
    test.setTimeout(180_000);
    await bootTouch(page);
    const cdp = await newCdp(page);
    const before = await getState(page);

    // Left middle of the scene at spawn looks at empty wall, clear of HUD controls.
    await touchStart(cdp, 22, 470);
    for (let i = 1; i <= 5; i += 1) {
      await touchMove(cdp, 22 + i * 18, 470 + i * 2);
      await page.waitForTimeout(45);
    }
    await touchEnd(cdp);
    await page.waitForTimeout(250);

    const after = await getState(page);
    expect(after.player.yaw - before.player.yaw).toBeLessThan(-0.15);
    expect(after.hud.noteOpen).toBe(false);
    expect(after.grab).toBeNull();
  });

  test('режим «гладить»: касание и щекотка торса дают touch и giggle', async ({ page }) => {
    test.setTimeout(180_000);
    await bootTouch(page);
    const cdp = await newCdp(page);
    await teleport(page, 0, 0.92, 0, -0.5);
    const torso = await aimAtAnchor(page, 'torso');
    expect(torso.visible).toBe(true);

    await touchStart(cdp, torso.x, torso.y);
    let state = await waitForState(page, (s) => s.progress.completed.includes('touch'), 15_000);
    expect(state.progress.completed).toContain('touch');
    expect(state.hoverAnchor).toMatch(/torso|head|hand|foot/);

    for (let i = 0; i < 24; i += 1) {
      const px = torso.x + (i % 2 === 0 ? 18 : -18);
      const py = torso.y + ((i % 3) - 1) * 3;
      await touchMove(cdp, px, py);
      await page.waitForTimeout(45);
      if ((await getState(page)).progress.completed.includes('tickle')) break;
    }
    state = await waitForState(page, (s) => s.progress.completed.includes('tickle'), 15_000);
    expect(state.progress.completed).toEqual(expect.arrayContaining(['touch', 'tickle']));
    expect(state.pups.reaction).toBe('giggle');
    expect(state.pups.carried).toBe(false);
    expect(state.grab).toBeNull();
    await touchEnd(cdp);
    await page.waitForTimeout(300);
    const after = await getState(page);
    expect(after.grab).toBeNull();
    expect(after.pups.carried).toBe(false);
  });

  test('режим «хватать»: драг торса поднимает Пупса, отпускание опускает; рестарт сбрасывает режим', async ({ page }) => {
    test.setTimeout(180_000);
    await bootTouch(page);
    const cdp = await newCdp(page);
    await teleport(page, 0, 0.92, 0, -0.5);

    const btn = page.locator('#btn-hand-mode');
    await expect(btn).toBeVisible();
    await expect(btn).toHaveText('Рука: гладить');
    await expect(btn).toHaveAttribute('aria-pressed', 'false');
    await btn.tap();
    await expect(btn).toHaveText('Рука: хватать');
    await expect(btn).toHaveAttribute('aria-pressed', 'true');
    expect((await getState(page) as TouchState).touch?.handMode).toBe('grab');

    const torso = await aimAtAnchor(page, 'torso');
    await touchStart(cdp, torso.x, torso.y);
    let state = await waitForState(page, (s) => s.grab !== null, 12_000);
    expect((state as TouchState).touch?.handMode).toBe('grab');
    expect(state.grab?.mode).toBe('body');

    for (let i = 1; i <= 10; i += 1) {
      await touchMove(cdp, torso.x, torso.y - i * 11);
      await page.waitForTimeout(55);
    }
    state = await waitForState(page, (s) => s.pups.carried && s.grab?.lifted === true, 15_000);
    expect(state.pups.carried).toBe(true);

    await touchEnd(cdp);
    state = await waitForState(page, (s) => !s.pups.carried && s.grab === null, 15_000);
    expect(state.grab).toBeNull();

    // Reset through the pause menu must put the hand back into stroke mode.
    await page.locator('#btn-menu').tap();
    await expect(page.locator('#pause-menu')).toBeVisible();
    await page.locator('#btn-restart').tap();
    await waitForState(page, (s) => s.progress.trust === 40 && s.progress.completed.length === 0, 15_000);
    await expect(btn).toHaveText('Рука: гладить');
    await expect(btn).toHaveAttribute('aria-pressed', 'false');
    expect((await getState(page) as TouchState).touch?.handMode).toBe('stroke');
  });

  test('тап по записке открывает модалку', async ({ page }) => {
    test.setTimeout(180_000);
    await bootTouch(page);
    await teleport(page, -1.9, 1.72, 0, 0);
    await aimAtWorld(page, -2.6, 0.735, 1.72);
    const note = await projectNote(page, 'note3');
    expect(note.visible).toBe(true);
    expect(note.x).toBeGreaterThan(0);
    expect(note.x).toBeLessThan(390);
    expect(note.y).toBeGreaterThan(0);
    expect(note.y).toBeLessThan(844);

    await page.touchscreen.tap(note.x, note.y);
    await waitForState(page, (s) => s.hud.noteOpen && s.progress.notesRead.includes('note3'), 12_000);
    await expect(page.locator('#note-modal')).toBeVisible();
    await expect(page.locator('#note-title')).toHaveText('«Дверь»');
    await page.locator('#btn-note-close').tap();
    await waitForState(page, (s) => !s.hud.noteOpen, 10_000);
  });

  test('раскладка 390×844 и 844×390: без переполнения, джойстик не перекрывает prompt-bar и кнопки', async ({ page }) => {
    test.setTimeout(180_000);
    await bootTouch(page);

    for (const viewport of [
      { width: 390, height: 844 },
      { width: 844, height: 390 },
    ]) {
      await page.setViewportSize(viewport);
      await page.waitForTimeout(450);
      const layout = await page.evaluate(() => {
        const rect = (id: string) => {
          const el = document.getElementById(id);
          if (!el) return null;
          const r = el.getBoundingClientRect();
          return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height };
        };
        const hand = document.getElementById('btn-hand-mode');
        const icons = Array.from(document.querySelectorAll('.hud-buttons .icon-btn'))
          .filter((el) => getComputedStyle(el).display !== 'none')
          .map((el) => {
            const r = el.getBoundingClientRect();
            return { width: r.width, height: r.height };
          });
        const onboarding = document.getElementById('onboarding-hint');
        return {
          overflow: document.documentElement.scrollWidth - window.innerWidth,
          joystick: rect('touch-joystick'),
          prompt: rect('prompt-bar'),
          hand: rect('btn-hand-mode'),
          buttons: rect('btn-sound'),
          handHeight: hand?.getBoundingClientRect().height ?? 0,
          handWidth: hand?.getBoundingClientRect().width ?? 0,
          icons,
          onboardingDisplay: onboarding ? getComputedStyle(onboarding).display : 'none',
          innerWidth: window.innerWidth,
          innerHeight: window.innerHeight,
        };
      });
      expect(layout.overflow, `no horizontal overflow at ${viewport.width}×${viewport.height}`).toBeLessThanOrEqual(1);
      expect(layout.joystick).not.toBeNull();
      expect(layout.prompt).not.toBeNull();
      expect(layout.hand).not.toBeNull();
      expect(layout.buttons).not.toBeNull();
      expect(overlaps(layout.joystick!, layout.prompt!), 'joystick must not overlap prompt-bar').toBe(false);
      expect(overlaps(layout.joystick!, layout.buttons!), 'joystick must not overlap HUD buttons').toBe(false);
      expect(layout.joystick!.left).toBeGreaterThanOrEqual(0);
      expect(layout.joystick!.bottom).toBeLessThanOrEqual(layout.innerHeight);
      expect(layout.prompt!.left).toBeGreaterThanOrEqual(0);
      expect(layout.prompt!.right).toBeLessThanOrEqual(layout.innerWidth + 0.5);
      expect(layout.prompt!.bottom).toBeLessThanOrEqual(layout.innerHeight);
      expect(layout.handHeight).toBeGreaterThanOrEqual(44);
      expect(layout.handWidth).toBeGreaterThanOrEqual(44);
      for (const icon of layout.icons) {
        expect(icon.width).toBeGreaterThanOrEqual(44);
        expect(icon.height).toBeGreaterThanOrEqual(44);
      }
      expect(layout.onboardingDisplay).toBe('none');
    }
  });

  test('справка содержит раздел «Телефон / планшет» и touch-подсказки', async ({ page }) => {
    test.setTimeout(120_000);
    await page.goto('/?quality=low&touch=1', { waitUntil: 'domcontentloaded' });
    await waitForState(page, (s) => s.phase === 'title', 90_000);
    await expect(page.locator('.title-meta-touch')).toBeVisible();
    await expect(page.locator('.title-meta-touch')).toContainText('Джойстик');
    await page.locator('#btn-help-title').tap();
    const help = page.locator('#help-modal');
    await expect(help).toBeVisible();
    await expect(help).toContainText('Телефон / планшет');
    await expect(help).toContainText('Рука: гладить');
    await expect(help).toContainText('Рука: хватать');
    await expect(help).toContainText('записки');
  });
});

test.describe('Десктоп без touch-режима', () => {
  test.use({ hasTouch: false, isMobile: false, viewport: { width: 1024, height: 640 } });

  test('touch-кнопка и джойстик скрыты, разметка не перехватывает мышь', async ({ page }) => {
    test.setTimeout(180_000);
    await page.goto('/?quality=low&autostart=1', { waitUntil: 'domcontentloaded' });
    await waitForState(page, (s) => s.phase === 'playing', 90_000);
    await page.waitForTimeout(400);
    const info = await page.evaluate(() => {
      const display = (id: string) => getComputedStyle(document.getElementById(id)!).display;
      return {
        touchClass: document.body.classList.contains('touch-mode'),
        joystick: display('touch-joystick'),
        handMode: display('btn-hand-mode'),
        touchRibbon: display('touch-controls-ribbon'),
        joystickPointerEvents: getComputedStyle(document.getElementById('touch-joystick')!).pointerEvents,
      };
    });
    expect(info.touchClass).toBe(false);
    expect(info.joystick).toBe('none');
    expect(info.handMode).toBe('none');
    expect(info.touchRibbon).toBe('none');
    expect(info.joystickPointerEvents).toBe('none');
    // Desktop controls remain unchanged.
    await expect(page.locator('#controls-ribbon')).toBeVisible();
    await page.locator('#btn-menu').click();
    await expect(page.locator('#pause-menu')).toBeVisible();
  });
});
