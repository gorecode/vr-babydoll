import { expect, test } from '@playwright/test';
import { getState, waitForState } from './helpers';

test.describe('Итерация 8: лёгкий режим для мобильных и загрузка', () => {
  test('мобильный экран без ?quality получает low, явный ?quality=high переопределяет', async ({ page }) => {
    test.setTimeout(240_000);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/?autostart=1', { waitUntil: 'domcontentloaded' });
    const auto = await waitForState(page, (s) => s.phase === 'playing', 90_000);
    expect(auto.quality).toBe('low');
    expect(auto.pups.usingFallback).toBe(false);
    expect(auto.basement.usingFallback).toBe(false);
    expect(auto.hands.loaded).toBe(true);
    await expect(page.locator('#quality-icon')).toHaveText('LQ');

    await page.goto('/?quality=high&autostart=1', { waitUntil: 'domcontentloaded' });
    const forced = await waitForState(page, (s) => s.phase === 'playing', 90_000);
    expect(forced.quality).toBe('high');
    await expect(page.locator('#quality-icon')).toHaveText('HQ');
  });

  test('десктоп без ?quality остаётся в high', async ({ page }) => {
    test.setTimeout(180_000);
    await page.goto('/?autostart=1', { waitUntil: 'domcontentloaded' });
    const state = await waitForState(page, (s) => s.phase === 'playing', 90_000);
    expect(state.quality).toBe('high');
  });
});
