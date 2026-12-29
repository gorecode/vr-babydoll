import { expect, test } from '@playwright/test';
import { getState, waitForState } from './helpers';

test.describe('Титульный экран, справка и запуск', () => {
  test('загружает реальные GLB, открывает помощь и запускает игру', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto('/?quality=low', { waitUntil: 'domcontentloaded' });
    await waitForState(page, (s) => s.phase === 'title', 90_000);

    const title = await getState(page);
    expect(title.pups.usingFallback).toBe(false);
    expect(title.basement.usingFallback).toBe(false);
    await expect(page.locator('#title-heading')).toHaveText('ПУПС');
    await expect(page.locator('#btn-start')).toBeVisible();
    await expect(page.locator('#title-screen')).toBeVisible();

    await page.click('#btn-help-title');
    await expect(page.locator('#help-modal')).toBeVisible();
    await expect(page.locator('#help-title')).toHaveText('Как играть');
    await expect(page.locator('#help-modal')).toContainText('Пупс — винилово-силиконовая кукла');
    await page.click('#btn-help-close');
    await expect(page.locator('#help-modal')).toBeHidden();

    await page.click('#btn-start');
    await waitForState(page, (s) => s.phase === 'playing', 15_000);
    await expect(page.locator('#hud')).toBeVisible();
    await expect(page.locator('#title-screen')).toBeHidden();
    await expect(page.locator('#objective-title')).toHaveText('Коснись Пупса');
    await expect(page.locator('#trust-value')).toHaveText('40');
    await expect(page.locator('#prompt-text')).toContainText('Подойди к столу');
    expect(errors, 'no uncaught page errors').toEqual([]);
  });

  test('узкий экран: титул и HUD не ломаются', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/?quality=low', { waitUntil: 'domcontentloaded' });
    await waitForState(page, (s) => s.phase === 'title', 90_000);
    await expect(page.locator('#btn-start')).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(1);
    await page.click('#btn-start');
    await waitForState(page, (s) => s.phase === 'playing', 15_000);
    await expect(page.locator('#objective-title')).toBeVisible();
    await expect(page.locator('#trust-card')).toBeVisible();
    await expect(page.locator('#prompt-bar')).toBeVisible();
  });
});
