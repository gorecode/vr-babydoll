import { expect, test } from '@playwright/test';
import { aimAtAnchor, bootGame, getState, teleport, waitForState } from './helpers';

test.describe('UX-полировка: онбординг, доступность, раскладка', () => {
  test('приветственная подсказка видна после старта и закрывается кнопкой', async ({ page }) => {
    await page.goto('/?quality=low', { waitUntil: 'domcontentloaded' });
    await waitForState(page, (s) => s.phase === 'title', 90_000);
    await page.click('#btn-start');
    await waitForState(page, (s) => s.phase === 'playing', 15_000);

    const hint = page.locator('#onboarding-hint');
    await expect(hint).toBeVisible();
    await expect(hint).toContainText('С чего начать');
    await expect(hint).toContainText('Наведи руку на Пупса');
    await expect(hint).toContainText('без нажатия');
    await expect(hint).toContainText('ЛКМ');
    await expect(hint).toContainText('ПКМ');

    await page.click('#btn-onboarding-dismiss');
    await expect(hint).toBeHidden();
  });

  test('приветственная подсказка исчезает после первого действия', async ({ page }) => {
    await bootGame(page);
    await expect(page.locator('#onboarding-hint')).toBeVisible();

    await teleport(page, 0, 0.92, 0, -0.5);
    const torso = await aimAtAnchor(page, 'torso');
    await page.mouse.move(torso.x, torso.y, { steps: 5 });
    await waitForState(page, (s) => s.progress.completed.includes('touch'), 20_000);

    await expect(page.locator('#onboarding-hint')).toBeHidden();
  });

  test('справка содержит актуальные клавиши и честный VR-раздел', async ({ page }) => {
    await page.goto('/?quality=low', { waitUntil: 'domcontentloaded' });
    await waitForState(page, (s) => s.phase === 'title', 90_000);
    await page.click('#btn-help-title');
    const help = page.locator('#help-modal');
    await expect(help).toBeVisible();
    await expect(help).toContainText('Как играть');
    await expect(help).toContainText('стрелки');
    await expect(help).toContainText('Q');
    await expect(help).not.toContainText('Tab');
    await expect(help).toContainText('T');
    await expect(help).toContainText('R');
    await expect(help).toContainText('G');
    await expect(help).toContainText('M');
    await expect(help).toContainText('Esc');
    await expect(help).toContainText('WebXR-гарнитура');
    await expect(help).toContainText('hand-tracking');
    await expect(help).toContainText('Стик контроллера');
    await expect(help).toContainText('Пупс — винилово-силиконовая кукла');
  });

  test('фокус входит в модалку, удерживается в ней и возвращается', async ({ page }) => {
    await page.goto('/?quality=low', { waitUntil: 'domcontentloaded' });
    await waitForState(page, (s) => s.phase === 'title', 90_000);

    await page.focus('#btn-help-title');
    await page.click('#btn-help-title');
    await expect(page.locator('#help-modal')).toBeVisible();
    expect(await page.evaluate(() => document.activeElement?.id)).toBe('btn-help-close');
    expect(await page.getAttribute('#help-modal', 'aria-hidden')).toBeNull();
    expect(await page.getAttribute('#title-screen', 'aria-hidden')).toBe('true');

    // Tab stays inside the dialog.
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => !!document.activeElement?.closest('#help-modal'))).toBe(true);

    await page.click('#btn-help-close');
    await expect(page.locator('#help-modal')).toBeHidden();
    expect(await page.evaluate(() => document.activeElement?.id)).toBe('btn-help-title');
    expect(await page.getAttribute('#help-modal', 'aria-hidden')).toBe('true');
    expect(await page.getAttribute('#title-screen', 'aria-hidden')).toBeNull();

    await page.click('#btn-start');
    await waitForState(page, (s) => s.phase === 'playing', 15_000);
    await page.focus('#btn-menu');
    await page.click('#btn-menu');
    await expect(page.locator('#pause-menu')).toBeVisible();
    expect(await page.evaluate(() => document.activeElement?.id)).toBe('btn-resume');
    expect(await page.getAttribute('#hud', 'aria-hidden')).toBe('true');
    expect(await page.getAttribute('#pause-menu', 'aria-hidden')).toBeNull();

    await page.keyboard.press('Escape');
    await expect(page.locator('#pause-menu')).toBeHidden();
    expect(await page.evaluate(() => document.activeElement?.id)).toBe('btn-menu');
    expect(await page.getAttribute('#hud', 'aria-hidden')).toBeNull();
  });

  test('шкала сна и тосты доступны для скринридера', async ({ page }) => {
    await bootGame(page);
    const sleepTrack = page.locator('#sleep-bar-wrap');
    await expect(sleepTrack).toHaveAttribute('role', 'progressbar');
    await expect(sleepTrack).toHaveAttribute('aria-valuemin', '0');
    await expect(sleepTrack).toHaveAttribute('aria-valuemax', '100');
    await expect(sleepTrack).toHaveAttribute('aria-valuenow', /\d+/);
    await expect(page.locator('#toast-stack')).toHaveAttribute('aria-live', 'polite');
    await expect(page.locator('#trust-bar-wrap')).toHaveAttribute('aria-valuenow', '40');
    const state = await getState(page);
    expect(state.hud).toBeTruthy();
  });

  for (const viewport of [
    { width: 1920, height: 1080 },
    { width: 1366, height: 768 },
  ]) {
    test(`раскладка ${viewport.width}×${viewport.height}: без переполнения и критичных перекрытий`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await page.goto('/?quality=low', { waitUntil: 'domcontentloaded' });
      await waitForState(page, (s) => s.phase === 'title', 90_000);

      const titleLayout = await page.evaluate(() => {
        const panel = document.querySelector('.title-panel')?.getBoundingClientRect();
        return {
          overflow: document.documentElement.scrollWidth - window.innerWidth,
          panelTop: panel?.top ?? -1,
          panelBottom: panel?.bottom ?? -1,
          panelWidth: panel?.width ?? 0,
          viewportHeight: window.innerHeight,
        };
      });
      expect(titleLayout.overflow).toBeLessThanOrEqual(1);
      expect(titleLayout.panelTop).toBeGreaterThanOrEqual(-1);
      expect(titleLayout.panelBottom).toBeLessThanOrEqual(titleLayout.viewportHeight + 1);
      await expect(page.locator('#btn-start')).toBeVisible();

      await page.click('#btn-start');
      await waitForState(page, (s) => s.phase === 'playing', 15_000);
      await expect(page.locator('#onboarding-hint')).toBeVisible();
      await page.waitForTimeout(350);

      const layout = await page.evaluate(() => {
        const ids = [
          'objective-card',
          'onboarding-hint',
          'trust-card',
          'sleep-card',
          'prompt-bar',
          'controls-ribbon',
          'toast-stack',
        ];
        const boxes: Array<{ id: string; left: number; top: number; right: number; bottom: number }> = [];
        for (const id of ids) {
          const el = document.getElementById(id);
          if (!el) continue;
          const style = getComputedStyle(el);
          if (style.display === 'none' || style.visibility === 'hidden') continue;
          const r = el.getBoundingClientRect();
          if (r.width === 0 || r.height === 0) continue;
          if (id === 'toast-stack' && el.children.length === 0) continue;
          boxes.push({ id, left: r.left, top: r.top, right: r.right, bottom: r.bottom });
        }
        const buttons = document.querySelector('.hud-buttons')?.getBoundingClientRect();
        if (buttons && buttons.width > 0 && buttons.height > 0) {
          boxes.push({ id: 'hud-buttons', left: buttons.left, top: buttons.top, right: buttons.right, bottom: buttons.bottom });
        }
        const overlaps: string[] = [];
        for (let i = 0; i < boxes.length; i += 1) {
          for (let j = i + 1; j < boxes.length; j += 1) {
            const a = boxes[i];
            const b = boxes[j];
            const overlapX = Math.min(a.right, b.right) - Math.max(a.left, b.left);
            const overlapY = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
            if (overlapX > 2 && overlapY > 2) overlaps.push(`${a.id}×${b.id}`);
          }
        }
        return {
          overflow: document.documentElement.scrollWidth - window.innerWidth,
          boxes,
          overlaps,
          viewport: { width: window.innerWidth, height: window.innerHeight },
        };
      });

      expect(layout.overflow).toBeLessThanOrEqual(1);
      expect(layout.overlaps, `overlaps: ${layout.overlaps.join(', ')}`).toEqual([]);
      for (const box of layout.boxes) {
        expect(box.left, `${box.id} left`).toBeGreaterThanOrEqual(-1);
        expect(box.top, `${box.id} top`).toBeGreaterThanOrEqual(-1);
        expect(box.right, `${box.id} right`).toBeLessThanOrEqual(layout.viewport.width + 1);
        expect(box.bottom, `${box.id} bottom`).toBeLessThanOrEqual(layout.viewport.height + 1);
      }
    });
  }
});
