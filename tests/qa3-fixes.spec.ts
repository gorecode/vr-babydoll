import { expect, test } from '@playwright/test';
import { getState, waitForState } from './helpers';

test.describe('Исправления QA итерации 3', () => {
  test('справка поверх паузы делает нижнюю модалку inert и скрытой от скринридера', async ({ page }) => {
    await page.goto('/?quality=low&autostart=1', { waitUntil: 'domcontentloaded' });
    await waitForState(page, (s) => s.phase === 'playing', 90_000);
    await page.waitForTimeout(400);
    await page.keyboard.press('Escape');
    await expect(page.locator('#pause-menu')).toBeVisible();
    await page.click('#btn-pause-help');
    await expect(page.locator('#help-modal')).toBeVisible();
    let attrs = await page.evaluate(() => {
      const p = document.getElementById('pause-menu')!;
      return { ariaHidden: p.getAttribute('aria-hidden'), inert: p.hasAttribute('inert') };
    });
    expect(attrs.ariaHidden).toBe('true');
    expect(attrs.inert).toBe(true);
    await page.click('#btn-help-close');
    await expect(page.locator('#help-modal')).toBeHidden();
    await expect(page.locator('#pause-menu')).toBeVisible();
    attrs = await page.evaluate(() => {
      const p = document.getElementById('pause-menu')!;
      return { ariaHidden: p.getAttribute('aria-hidden'), inert: p.hasAttribute('inert') };
    });
    expect(attrs.ariaHidden).toBeNull();
    expect(attrs.inert).toBe(false);
    expect((await getState(page)).hud.pauseOpen).toBe(true);
    await page.keyboard.press('Escape');
    await expect(page.locator('#pause-menu')).toBeHidden();
  });

  test('на 390×844 стартовая подсказка скрыта и не закрывает Пупса', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/?quality=low', { waitUntil: 'domcontentloaded' });
    await waitForState(page, (s) => s.phase === 'title', 90_000);
    await page.click('#btn-start');
    await waitForState(page, (s) => s.phase === 'playing', 15_000);
    await page.waitForTimeout(500);
    const layout = await page.evaluate(() => {
      const hint = document.getElementById('onboarding-hint')!;
      const trust = document.getElementById('trust-card')!.getBoundingClientRect();
      return {
        onboardingDisplay: getComputedStyle(hint).display,
        trustBottom: Math.round(trust.bottom),
        height: window.innerHeight,
        overflow: document.documentElement.scrollWidth - window.innerWidth,
      };
    });
    expect(layout.onboardingDisplay).toBe('none');
    expect(layout.trustBottom).toBeLessThan(layout.height * 0.5);
    expect(layout.overflow).toBeLessThanOrEqual(1);
  });
});
