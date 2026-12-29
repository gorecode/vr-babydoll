import { CDPSession, expect, Page, test } from '@playwright/test';
import { aimAtAnchor, getState, teleport, waitForState } from './helpers';

async function bootTouch(page: Page, extraQuery = ''): Promise<void> {
  await page.goto(`/?quality=low&touch=1&autostart=1${extraQuery}`, { waitUntil: 'domcontentloaded' });
  await waitForState(page, (s) => s.phase === 'playing', 90_000);
  await page.waitForTimeout(600);
}

async function touch(cdp: CDPSession, type: 'touchStart' | 'touchMove' | 'touchEnd' | 'touchCancel', x?: number, y?: number): Promise<void> {
  await cdp.send('Input.dispatchTouchEvent', {
    type,
    touchPoints: type === 'touchEnd' || type === 'touchCancel' ? [] : [{ x: x!, y: y!, id: 1 }],
  });
}

function overlaps(
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number },
): boolean {
  return !(a.x + a.width <= b.x + 1 || a.x >= b.x + b.width - 1 || a.y + a.height <= b.y + 1 || a.y >= b.y + b.height - 1);
}

test.describe('Исправления QA итерации 4', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

  test('pointercancel во время touch-переноски бережно опускает Пупса без штрафа', async ({ page }) => {
    test.setTimeout(180_000);
    await bootTouch(page);
    const cdp = await page.context().newCDPSession(page);
    await teleport(page, 0, 0.92, 0, -0.5);
    await page.waitForTimeout(400);
    await page.click('#btn-hand-mode');
    await waitForState(page, (s) => (s as unknown as { touch?: { handMode: string } }).touch?.handMode === 'grab', 10_000);
    const torso = await aimAtAnchor(page, 'torso');
    await page.waitForTimeout(400);
    const before = await getState(page);
    await touch(cdp, 'touchStart', torso.x, torso.y);
    await page.waitForTimeout(150);
    for (let i = 1; i <= 8; i += 1) {
      await touch(cdp, 'touchMove', torso.x, torso.y - i * 9);
      await page.waitForTimeout(60);
    }
    const lifted = await waitForState(page, (s) => s.pups.carried && s.grab?.lifted === true, 15_000);
    expect(lifted.progress.trust).toBeGreaterThanOrEqual(before.progress.trust);

    // The OS/browser cancels the gesture (notification, edge swipe, call): must not count as a drop.
    await touch(cdp, 'touchCancel');
    const after = await waitForState(page, (s) => s.grab === null && !s.pups.carried, 15_000);
    await page.waitForTimeout(500);
    const settled = await getState(page);
    expect(settled.progress.trust, 'cancelled touch carry must not lose trust').toBeGreaterThanOrEqual(before.progress.trust);
    expect(settled.pups.reaction).not.toBe('cry');
    expect(after.grab).toBeNull();
  });

  test('оверлей ?stats=1 не перекрывает джойстик на телефоне (portrait и landscape)', async ({ page }) => {
    test.setTimeout(120_000);
    await bootTouch(page, '&stats=1');
    await expect(page.locator('#perf-stats')).toBeVisible();
    let stats = await page.locator('#perf-stats').boundingBox();
    let joystick = await page.locator('#touch-joystick').boundingBox();
    expect(stats).not.toBeNull();
    expect(joystick).not.toBeNull();
    expect(overlaps(stats!, joystick!), 'portrait: stats must not cover joystick').toBe(false);

    await page.setViewportSize({ width: 844, height: 390 });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitForState(page, (s) => s.phase === 'playing', 90_000);
    await page.waitForTimeout(700);
    stats = await page.locator('#perf-stats').boundingBox();
    joystick = await page.locator('#touch-joystick').boundingBox();
    expect(stats).not.toBeNull();
    expect(joystick).not.toBeNull();
    expect(overlaps(stats!, joystick!), 'landscape: stats must not cover joystick').toBe(false);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(1);
  });
});
