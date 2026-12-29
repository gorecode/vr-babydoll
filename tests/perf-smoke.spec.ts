import { expect, test } from '@playwright/test';

interface PerfPayload {
  fps: number;
  frameMs: number;
  calls: number;
  triangles: number;
  pixelRatio: number;
  autoScaled: boolean;
  quality: 'high' | 'low';
}

async function bootWithStats(page: import('@playwright/test').Page): Promise<void> {
  await page.goto('/?quality=low&stats=1&autostart=1', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(
    () => (window as unknown as { __PUPS__?: { getState: () => { phase: string } } }).__PUPS__?.getState().phase === 'playing',
    null,
    { timeout: 90_000, polling: 120 },
  );
  await page.waitForFunction(
    () => {
      const api = (window as unknown as { __PUPS__?: { getPerf?: () => PerfPayload } }).__PUPS__;
      const perf = api?.getPerf?.();
      return !!perf && perf.fps > 0 && perf.calls > 0 && perf.frameMs > 0;
    },
    null,
    { timeout: 30_000, polling: 120 },
  );
}

test.describe('Профилирование и оверлей статистики', () => {
  test('?stats=1: оверлей обновляется, getPerf отдаёт числа, G не ломает оверлей', async ({ page }) => {
    test.setTimeout(240_000);
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await bootWithStats(page);

    const overlay = page.locator('#perf-stats');
    await expect(overlay).toBeVisible();
    await expect(overlay).toHaveCSS('pointer-events', 'none');
    const firstText = (await overlay.textContent()) ?? '';
    expect(firstText).toMatch(/FPS\s+[\d.]+/);
    expect(firstText).toMatch(/calls\s+\d+/);
    expect(firstText).toContain('quality low');

    await page.waitForFunction(
      (prev) => {
        const el = document.getElementById('perf-stats');
        return !!el && (el.textContent ?? '') !== prev;
      },
      firstText,
      { timeout: 20_000, polling: 150 },
    );

    const perf = await page.evaluate(
      () => (window as unknown as { __PUPS__: { getPerf: () => PerfPayload } }).__PUPS__.getPerf(),
    );
    expect(Number.isFinite(perf.fps)).toBe(true);
    expect(perf.fps).toBeGreaterThan(0);
    expect(Number.isFinite(perf.frameMs)).toBe(true);
    expect(perf.frameMs).toBeGreaterThan(0);
    expect(perf.calls).toBeGreaterThan(0);
    expect(perf.triangles).toBeGreaterThan(0);
    expect(perf.pixelRatio).toBe(1);
    expect(perf.quality).toBe('low');
    expect(typeof perf.autoScaled).toBe('boolean');

    const statePerf = await page.evaluate(
      () => (window as unknown as { __PUPS__: { getState: () => { perf: PerfPayload } } }).__PUPS__.getState().perf,
    );
    expect(statePerf.quality).toBe('low');
    expect(typeof statePerf.fps).toBe('number');
    expect(typeof statePerf.calls).toBe('number');

    // Toggle quality with G: the overlay must survive and reflect the new mode.
    await page.keyboard.press('KeyG');
    await page.waitForFunction(
      () =>
        (window as unknown as { __PUPS__: { getState: () => { quality: string } } }).__PUPS__.getState().quality === 'high',
      null,
      { timeout: 15_000 },
    );
    await expect(overlay).toBeVisible();
    await expect
      .poll(async () => (await overlay.textContent()) ?? '', { timeout: 30_000, intervals: [250, 500, 1000] })
      .toContain('quality high');
    const highPerf = await page.evaluate(
      () => (window as unknown as { __PUPS__: { getPerf: () => PerfPayload } }).__PUPS__.getPerf(),
    );
    expect(highPerf.quality).toBe('high');
    expect(highPerf.pixelRatio).toBeGreaterThanOrEqual(1);
    expect(highPerf.calls).toBeGreaterThan(0);
    expect(highPerf.triangles).toBeGreaterThan(0);

    await page.keyboard.press('KeyG');
    await page.waitForFunction(
      () =>
        (window as unknown as { __PUPS__: { getState: () => { quality: string } } }).__PUPS__.getState().quality === 'low',
      null,
      { timeout: 15_000 },
    );
    await expect(overlay).toBeVisible();
    expect(errors).toEqual([]);
  });

  test('390×844: оверлей не вызывает горизонтального переполнения', async ({ page }) => {
    test.setTimeout(180_000);
    await page.setViewportSize({ width: 390, height: 844 });
    await bootWithStats(page);

    const overlay = page.locator('#perf-stats');
    await expect(overlay).toBeVisible();
    await expect(overlay).toContainText('FPS');
    await expect(overlay).toContainText('calls');
    await expect(overlay).toHaveCSS('pointer-events', 'none');

    const metrics = await page.evaluate(() => {
      const el = document.getElementById('perf-stats');
      if (!el) return null;
      const rect = el.getBoundingClientRect();
      return {
        overflow: document.documentElement.scrollWidth - window.innerWidth,
        left: rect.left,
        right: rect.right,
        viewport: window.innerWidth,
        pointerEvents: getComputedStyle(el).pointerEvents,
      };
    });
    expect(metrics).not.toBeNull();
    expect(metrics!.overflow).toBeLessThanOrEqual(1);
    expect(metrics!.left).toBeGreaterThanOrEqual(0);
    expect(metrics!.right).toBeLessThanOrEqual(metrics!.viewport + 0.5);
    expect(metrics!.pointerEvents).toBe('none');
  });
});
