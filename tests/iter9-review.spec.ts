import { CDPSession, expect, Page, test } from '@playwright/test';
import { aimAtWorld, bootGame, finishNightShift, getState, teleport, waitForState } from './helpers';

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

async function touchTap(cdp: CDPSession, x: number, y: number): Promise<void> {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 1 }] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

async function touchSwipe(cdp: CDPSession, x0: number, y0: number, x1: number, y1: number): Promise<void> {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x0, y: y0, id: 1 }] });
  for (let i = 1; i <= 5; i += 1) {
    const t = i / 5;
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ x: x0 + (x1 - x0) * t, y: y0 + (y1 - y0) * t, id: 1 }],
    });
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

async function enterEpilogueNearDoor(page: Page): Promise<void> {
  await page.evaluate(() => {
    const g = (window as unknown as { __PUPS_GAME__: any }).__PUPS_GAME__;
    g.progress.asleep = true;
    g.progress.endingVariant = 'warm';
    g.basement.setDoorTarget(true);
    g.basement.doorOpenProgress = 1;
    (window as unknown as { __PUPS__: any }).__PUPS__.teleport(2.55, -3.05, 0, -0.2);
    (window as unknown as { __PUPS__: any }).__PUPS__.lookAt(2.55, 1.05, -3.72);
    (window as unknown as { __PUPS__: any }).__PUPS__.stayAfterEnding();
  });
  await waitForState(page, (s) => s.epilogue === true && s.progress.asleep && s.nearExitDoor === true, 20_000);
}

async function doorPoint(page: Page): Promise<{ x: number; y: number }> {
  await page.evaluate(() => {
    const api = (window as unknown as { __PUPS__: any }).__PUPS__;
    api.lookAt(2.55, 1.05, -3.72);
  });
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        let left = 3;
        const step = (): void => {
          left -= 1;
          if (left <= 0) resolve();
          else requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      }),
  );
  await page.waitForTimeout(150);
  return page.evaluate(() => {
    const p = (window as unknown as { __PUPS__: any }).__PUPS__.projectPoint(2.55, 1.05, -3.72);
    return { x: p.x, y: p.y };
  });
}

function rectsOverlap(
  a: { left: number; top: number; right: number; bottom: number },
  b: { left: number; top: number; right: number; bottom: number },
): boolean {
  return !(a.right <= b.left + 1 || a.left >= b.right - 1 || a.bottom <= b.top + 1 || a.top >= b.bottom - 1);
}

test.describe('Итерация 9: исправления по ревью Фантазёра', () => {
  test.describe('Сенсорный фоторежим и мобильная вёрстка', () => {
    test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

    test('P1: в touch-фоторежиме тап по двери и свайп не завершают игру; после выхода тап работает', async ({ page }) => {
      test.setTimeout(260_000);
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await bootTouch(page);
      const cdp = await newCdp(page);
      await enterEpilogueNearDoor(page);
      await page.keyboard.press('KeyP');
      await waitForState(page, (s) => s.photoMode === true, 15_000);
      await expect(page.locator('#photo-ui')).toHaveAttribute('aria-hidden', 'false');

      let door = await doorPoint(page);
      await touchTap(cdp, door.x, door.y);
      await page.waitForTimeout(500);
      let state = await getState(page);
      expect(state.exitShown, 'photo mode tap on door must not exit').toBe(false);
      expect(state.photoMode).toBe(true);
      expect(state.hud.exitOpen).toBe(false);

      // Swipe in photo mode still rotates the camera and never triggers world actions.
      const yawBefore = state.player.yaw;
      await touchSwipe(cdp, 120, 420, 230, 430);
      await page.waitForTimeout(300);
      state = await getState(page);
      expect(Math.abs(state.player.yaw - yawBefore)).toBeGreaterThan(0.08);
      expect(state.exitShown).toBe(false);
      expect(state.photoMode).toBe(true);

      // Leave photo mode; a normal tap on the door now starts chapter II (not the old exit screen).
      await page.locator('#btn-photo').tap();
      await waitForState(page, (s) => s.photoMode === false, 15_000);
      door = await doorPoint(page);
      await touchTap(cdp, door.x, door.y);
      await waitForState(
        page,
        (s) => s.nightShift?.active === true && s.nightShift.stage === 'intro' && s.exitShown === false && s.hud.exitOpen === false,
        20_000,
      );
      await expect(page.locator('#exit-screen')).toBeHidden();
      expect(errors).toEqual([]);
    });

    test('P2: панель плёнки на телефоне не перекрывает цель и подсказку, текст прокручивается, тоста нет, kbd E скрыт; расшифровка открывается повторно', async ({ page }) => {
      test.setTimeout(280_000);
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await bootTouch(page);
      const cdp = await newCdp(page);
      await teleport(page, 1.35, 1.78, 0, -0.8);
      const radioWorld = await page.evaluate(() => {
        const api = (window as unknown as { __PUPS__: any }).__PUPS__;
        const p = api.projectRadio();
        if (p?.world) api.lookAt(p.world[0], p.world[1], p.world[2]);
        return p;
      });
      await page.evaluate(
        () =>
          new Promise<void>((resolve) => {
            let left = 3;
            const step = (): void => {
              left -= 1;
              if (left <= 0) resolve();
              else requestAnimationFrame(step);
            };
            requestAnimationFrame(step);
          }),
      );
      await page.waitForTimeout(200);
      const radio = await page.evaluate(() => (window as unknown as { __PUPS__: any }).__PUPS__.projectRadio());
      expect(radioWorld.visible).toBe(true);
      await touchTap(cdp, radio.x, radio.y);
      await waitForState(page, (s) => s.progress.radioPlaying && s.hud.radioOpen, 20_000);

      let layout = await page.evaluate(() => {
        const rect = (sel: string) => {
          const el = document.querySelector(sel);
          if (!el) return null;
          const r = el.getBoundingClientRect();
          return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
        };
        const panel = document.getElementById('radio-panel') as HTMLElement;
        const hint = document.getElementById('objective-hint');
        const kbd = document.querySelector('#btn-radio-stop kbd') as HTMLElement | null;
        const toasts = Array.from(document.querySelectorAll('.toast')).map((el) => el.textContent ?? '');
        return {
          panel: rect('#radio-panel'),
          prompt: rect('#prompt-bar'),
          objective: rect('#objective-card'),
          panelStyle: {
            overflowY: getComputedStyle(panel).overflowY,
            pointerEvents: getComputedStyle(panel).pointerEvents,
            maxHeight: getComputedStyle(panel).maxHeight,
          },
          hintDisplay: hint ? getComputedStyle(hint).display : 'none',
          kbdDisplay: kbd ? getComputedStyle(kbd).display : 'block',
          toasts,
          radioOpenClass: document.body.classList.contains('radio-open'),
          vw: window.innerWidth,
          vh: window.innerHeight,
        };
      });
      expect(layout.radioOpenClass).toBe(true);
      expect(layout.toasts.join(' ')).not.toContain('слушай или читай');
      expect(layout.hintDisplay).toBe('none');
      expect(layout.kbdDisplay).toBe('none');
      expect(layout.panelStyle.overflowY).toBe('auto');
      expect(layout.panelStyle.pointerEvents).toBe('auto');
      expect(layout.panel).not.toBeNull();
      expect(layout.prompt).not.toBeNull();
      expect(rectsOverlap(layout.panel!, layout.prompt!), 'radio panel overlaps prompt bar in portrait').toBe(false);
      expect(layout.panel!.left).toBeGreaterThanOrEqual(0);
      expect(layout.panel!.right).toBeLessThanOrEqual(layout.vw + 0.5);
      expect(layout.panel!.top).toBeGreaterThanOrEqual(0);
      expect(layout.panel!.bottom).toBeLessThanOrEqual(layout.vh + 0.5);
      const objectiveBottom = layout.objective!.bottom;
      expect(layout.panel!.top).toBeGreaterThanOrEqual(objectiveBottom - 1);

      // Landscape: still within viewport / no overlap with prompt, long transcript scrolls.
      await page.setViewportSize({ width: 844, height: 390 });
      await page.waitForTimeout(500);
      const landscape = await page.evaluate(() => {
        const rect = (sel: string) => {
          const el = document.querySelector(sel);
          if (!el) return null;
          const r = el.getBoundingClientRect();
          return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
        };
        const panel = document.getElementById('radio-panel') as HTMLElement;
        const before = panel.scrollTop;
        panel.scrollTop = 48;
        const after = panel.scrollTop;
        return {
          panel: rect('#radio-panel'),
          prompt: rect('#prompt-bar'),
          objective: rect('#objective-card'),
          scrollHeight: panel.scrollHeight,
          clientHeight: panel.clientHeight,
          before,
          after,
          vw: window.innerWidth,
          vh: window.innerHeight,
        };
      });
      expect(landscape.panel).not.toBeNull();
      expect(rectsOverlap(landscape.panel!, landscape.prompt!), 'radio panel overlaps prompt bar in landscape').toBe(false);
      expect(landscape.panel!.left).toBeGreaterThanOrEqual(0);
      expect(landscape.panel!.right).toBeLessThanOrEqual(landscape.vw + 0.5);
      expect(landscape.panel!.top).toBeGreaterThanOrEqual(0);
      expect(landscape.panel!.bottom).toBeLessThanOrEqual(landscape.vh + 0.5);
      expect(landscape.panel!.top).toBeGreaterThanOrEqual(landscape.objective!.bottom - 1);
      expect(landscape.scrollHeight).toBeGreaterThan(landscape.clientHeight);
      expect(landscape.after).toBeGreaterThan(landscape.before);

      // Stop tap closes panel and removes radio-open; the dedicated text button stays available.
      await page.locator('#btn-radio-stop').tap();
      await waitForState(page, (s) => !s.progress.radioPlaying && !s.hud.radioOpen, 15_000);
      expect(await page.evaluate(() => document.body.classList.contains('radio-open'))).toBe(false);
      await expect(page.locator('#radio-panel')).toBeHidden();
      await page.setViewportSize({ width: 390, height: 844 });
      await page.waitForTimeout(350);
      await expect(page.locator('#btn-radio-text')).toBeVisible();
      await page.locator('#btn-radio-text').tap();
      await waitForState(page, (s) => s.hud.radioOpen && !s.progress.radioPlaying, 15_000);
      await expect(page.locator('#radio-transcript')).toContainText('Нянечка');
      await expect(page.locator('#radio-stop-label')).toHaveText('Закрыть');
      await page.locator('#btn-radio-stop').tap();
      await waitForState(page, (s) => !s.hud.radioOpen, 15_000);
      expect(errors).toEqual([]);
    });
  });

  test('P2: Tab возвращает фокус кнопкам, Q меняет руку, фоторежим даёт явный фокус и возврат; reduced-motion отключает тряску и вспышки', async ({ page }) => {
    test.setTimeout(260_000);
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await bootGame(page);
    const initial = await getState(page);
    const activeHand = initial.player.activeHand;
    await page.keyboard.press('Tab');
    await page.waitForTimeout(150);
    const tabInfo = await page.evaluate(() => ({
      tag: document.activeElement?.tagName ?? '',
      id: (document.activeElement as HTMLElement | null)?.id ?? '',
      hand: (window as unknown as { __PUPS__: any }).__PUPS__.getState().player.activeHand,
    }));
    expect(tabInfo.hand, 'Tab must not switch the active hand').toBe(activeHand);
    expect(tabInfo.tag).toBe('BUTTON');
    expect(tabInfo.id.length).toBeGreaterThan(0);
    await page.keyboard.press('Shift+Tab');
    expect((await getState(page)).player.activeHand).toBe(activeHand);
    await page.keyboard.press('KeyQ');
    await waitForState(page, (s, arg) => s.player.activeHand !== arg, 10_000, activeHand);

    // Photo mode explicit focus, Tab/Shift+Tab between photo actions, restore on exit.
    await page.locator('#btn-photo').click();
    await waitForState(page, (s) => s.photoMode === true, 15_000);
    expect(await page.evaluate(() => document.activeElement?.id)).toBe('btn-photo-hands');
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => document.activeElement?.id)).toBe('btn-photo-save');
    await page.keyboard.press('Shift+Tab');
    expect(await page.evaluate(() => document.activeElement?.id)).toBe('btn-photo-hands');
    await page.keyboard.press('Escape');
    await waitForState(page, (s) => s.photoMode === false, 15_000);
    expect(await page.evaluate(() => document.activeElement?.id)).toBe('btn-photo');

    // Reduced motion suppresses camera shake and lamp flicker bursts.
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const reduced = await page.evaluate(() => {
      const g = (window as unknown as { __PUPS_GAME__: any }).__PUPS_GAME__;
      g.onPupsLanded(true);
      return { shake: g.shakeTime, burst: g.basement.burst };
    });
    expect(reduced.shake).toBe(0);
    expect(reduced.burst).toBe(0);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    const normal = await page.evaluate(() => {
      const g = (window as unknown as { __PUPS_GAME__: any }).__PUPS_GAME__;
      g.onPupsLanded(true);
      return { shake: g.shakeTime, burst: g.basement.burst };
    });
    expect(normal.shake).toBeGreaterThan(0);
    expect(normal.burst).toBeGreaterThan(0);

    // Reduced motion also removes the periodic deep lamp dropout (not only trigger bursts).
    const sampleDropout = () =>
      page.evaluate(() => {
        const g = (window as unknown as { __PUPS_GAME__: any }).__PUPS_GAME__;
        let t = 0;
        for (; t < 200; t += 0.005) {
          const slow = Math.sin(t * 0.61 + 0.7) * Math.sin(t * 2.17);
          const n1 =
            Math.sin(t * 8.3) * 0.045 +
            Math.sin(t * 21.7 + 1.3) * 0.02 +
            Math.sin(t * 1.7) * 0.035;
          if (slow > 0.78 && Math.sin(t * 39) < -0.85 && n1 > -0.01) break;
        }
        g.basement.burst = 0;
        g.basement.update(0, t);
        return { t, flicker: g.basement.getDebugState().flicker, reduced: g.basement.reducedMotion as boolean };
      });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.waitForFunction(
      () => (window as unknown as { __PUPS_GAME__: any }).__PUPS_GAME__.basement.reducedMotion === true,
      null,
      { timeout: 15_000, polling: 100 },
    );
    const reducedDrop = await sampleDropout();
    expect(reducedDrop.reduced).toBe(true);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.waitForFunction(
      () => (window as unknown as { __PUPS_GAME__: any }).__PUPS_GAME__.basement.reducedMotion === false,
      null,
      { timeout: 15_000, polling: 100 },
    );
    const normalDrop = await sampleDropout();
    expect(normalDrop.reduced).toBe(false);
    expect(reducedDrop.flicker).toBeGreaterThan(0.9);
    expect(reducedDrop.flicker).toBeGreaterThan(normalDrop.flicker + 0.15);
    expect(errors).toEqual([]);
  });

  test('P2: одеяло подсвечивается после сна, укрывание отражается в эпилоге и не штрафует', async ({ page }) => {
    test.setTimeout(220_000);
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await bootGame(page);
    await page.evaluate(() => {
      const api = (window as unknown as { __PUPS__: any }).__PUPS__;
      api.sleepInCradle();
    });
    await waitForState(page, (s) => s.progress.asleep && s.tuck?.highlight === true, 20_000);
    const before = await getState(page);
    const trustBefore = before.progress.trust;
    await page.evaluate(() => {
      const api = (window as unknown as { __PUPS__: any }).__PUPS__;
      api.tuckPups();
    });
    await waitForState(page, (s) => s.tuck?.covered === true && s.tuck?.highlight === false, 20_000);
    const after = await getState(page);
    expect(after.progress.trust).toBe(trustBefore);
    // Enter epilogue and exit through the door; afterword mentions the blanket.
    await page.evaluate(() => {
      const api = (window as unknown as { __PUPS__: any }).__PUPS__;
      const g = (window as unknown as { __PUPS_GAME__: any }).__PUPS_GAME__;
      g.basement.setDoorTarget(true);
      g.basement.doorOpenProgress = 1;
      api.teleport(2.55, -3.05, 0, -0.2);
      api.lookAt(2.55, 1.05, -3.72);
      api.stayAfterEnding();
    });
    await waitForState(page, (s) => s.epilogue && s.nearExitDoor, 20_000);
    await page.keyboard.press('KeyE');
    await waitForState(page, (s) => s.nightShift?.active === true && s.exitShown === false, 20_000);
    await finishNightShift(page, 'warm');
    await waitForState(page, (s) => s.exitShown && s.hud.exitOpen, 20_000);
    await expect(page.locator('#exit-afterword')).toContainText('укрыл');
    expect(errors).toEqual([]);
  });
});
