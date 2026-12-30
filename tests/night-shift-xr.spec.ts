import { expect, test } from '@playwright/test';
import { getState, waitForState, waitNightStage, waitNightTime } from './helpers';
import {
  enableHands,
  endXRSession,
  getXRMock,
  installXRMock,
  placeHandTip,
  sendSelect,
  setAxes,
  setControllerAim,
  setPinch,
  waitXRFrames,
} from './xr-helpers';

async function bootWithFakeXR(page: import('@playwright/test').Page): Promise<void> {
  await installXRMock(page);
  await page.goto('/?quality=low', { waitUntil: 'domcontentloaded' });
  await waitForState(page, (s) => s.phase === 'title', 90_000);
  await page.evaluate(() => {
    const g = (window as unknown as {
      __PUPS_GAME__: {
        renderer: { render: (...args: unknown[]) => unknown; xr: { isPresenting: boolean } };
        __xrRealRenders?: number;
        __xrSkipRender?: boolean;
      };
    }).__PUPS_GAME__;
    const orig = g.renderer.render.bind(g.renderer);
    g.__xrRealRenders = 0;
    g.__xrSkipRender = false;
    g.renderer.render = (...args: unknown[]) => {
      if (g.renderer.xr.isPresenting) {
        if (g.__xrSkipRender) return;
        g.__xrRealRenders = (g.__xrRealRenders ?? 0) + 1;
      }
      return orig(...args);
    };
  });
}

async function enterXR(page: import('@playwright/test').Page): Promise<void> {
  await page.click('#btn-vr-title');
  await waitForState(page, (s) => s.xrActive && s.phase === 'playing', 20_000);
  await waitXRFrames(page, 2);
  await page.evaluate(() => {
    (window as unknown as { __PUPS_GAME__: { __xrSkipRender: boolean } }).__PUPS_GAME__.__xrSkipRender = true;
  });
}

async function select(page: import('@playwright/test').Page, index = 0): Promise<void> {
  await sendSelect(page, 'start', index);
  await waitXRFrames(page, 1);
  await sendSelect(page, 'end', index);
  await waitXRFrames(page, 2);
}

async function setRig(page: import('@playwright/test').Page, x: number, z: number, yaw = 0): Promise<void> {
  await page.evaluate(
    ([px, pz, py]) => {
      const g = (window as unknown as { __PUPS_GAME__: any }).__PUPS_GAME__;
      g.playerRig.position.set(px, 0, pz);
      g.playerRig.rotation.y = py;
      g.playerRig.updateMatrixWorld(true);
    },
    [x, z, yaw] as const,
  );
  await waitXRFrames(page, 2);
}

async function nightTargetWorld(page: import('@playwright/test').Page, target: string): Promise<[number, number, number]> {
  return page.evaluate((t) => {
    const g = (window as unknown as { __PUPS_GAME__: any }).__PUPS_GAME__;
    const p = g.nightScene.targetPosition(t);
    return [p.x, p.y, p.z] as [number, number, number];
  }, target);
}

async function xrButtonWorld(page: import('@playwright/test').Page, target: string): Promise<[number, number, number]> {
  const pos = await page.evaluate((t) => {
    const g = (window as unknown as { __PUPS_GAME__: any }).__PUPS_GAME__;
    const p = g.nightScene.xrButtonPosition(t);
    return p ? ([p.x, p.y, p.z] as [number, number, number]) : null;
  }, target);
  if (!pos) throw new Error(`XR button not available: ${target}`);
  return pos;
}

async function peepXrButtonWorld(page: import('@playwright/test').Page, action: string): Promise<[number, number, number]> {
  const pos = await page.evaluate((a) => {
    const g = (window as unknown as { __PUPS_GAME__: any }).__PUPS_GAME__;
    const p = g.peepholeScene.xrButtonPosition(a);
    return p ? ([p.x, p.y, p.z] as [number, number, number]) : null;
  }, action);
  if (!pos) throw new Error(`Peephole XR button not available: ${action}`);
  return pos;
}

async function aimControllerAtWorld(
  page: import('@playwright/test').Page,
  index: number,
  worldTarget: [number, number, number],
): Promise<void> {
  await page.evaluate(
    ({ idx, target }) => {
      const g = (window as unknown as { __PUPS_GAME__: any }).__PUPS_GAME__;
      const mock = (window as unknown as { __XR_MOCK__: any }).__XR_MOCK__;
      const t = g.camera.position.clone().set(target[0], target[1], target[2]);
      const origin = g.camera.getWorldPosition(g.camera.position.clone());
      g.playerRig.worldToLocal(t);
      g.playerRig.worldToLocal(origin);
      mock.setControllerAim(idx, origin.toArray(), t.toArray());
    },
    { idx: index, target: worldTarget },
  );
  await waitXRFrames(page, 2);
}

async function pinchAtWorld(page: import('@playwright/test').Page, index: number, worldTarget: [number, number, number]): Promise<void> {
  const local = await page.evaluate(
    ({ idx, target }) => {
      const g = (window as unknown as { __PUPS_GAME__: any }).__PUPS_GAME__;
      const p = g.playerRig.worldToLocal(g.camera.position.clone().set(target[0], target[1], target[2]));
      return [p.x, p.y, p.z] as [number, number, number];
    },
    { idx: index, target: worldTarget },
  );
  await placeHandTip(page, index, local);
  await waitXRFrames(page, 2);
  await setPinch(page, index, true);
  await waitXRFrames(page, 2);
  await sendSelect(page, 'start', index);
  await waitXRFrames(page, 1);
  await sendSelect(page, 'end', index);
  await setPinch(page, index, false);
  await waitXRFrames(page, 2);
}

async function sleepAndStartNightInXR(page: import('@playwright/test').Page): Promise<void> {
  await page.evaluate(() => {
    const api = (window as unknown as { __PUPS__: any }).__PUPS__;
    api.sleepInCradle();
    const g = (window as unknown as { __PUPS_GAME__: any }).__PUPS_GAME__;
    g.playerRig.position.set(2.55, 0, -3.05);
    g.playerRig.updateMatrixWorld(true);
  });
  await waitForState(page, (s) => s.progress.asleep, 15_000);
  await aimControllerAtWorld(page, 0, [2.55, 1.05, -3.72]);
  await waitForState(page, (s) => s.nearExitDoor === true && s.xrHint?.includes('выйти') === true, 15_000);
  await select(page, 0);
  await waitForState(
    page,
    (s) => s.nightShift?.active === true && s.nightShift.stage === 'intro' && s.xrActive && !s.hud.exitOpen,
    20_000,
  );
}

test('XR: переход после сна, действия лучом и щипком, выход из XR посреди главы и рестарт', async ({ page }) => {
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await bootWithFakeXR(page);
  await enterXR(page);
  await sleepAndStartNightInXR(page);

  let state = await getState(page);
  expect(state.nightScene?.xrVisible).toBe(true);
  expect(state.exitShown).toBe(false);
  expect(state.hud.exitOpen).toBe(false);
  await expect(page.locator('#exit-screen')).toBeHidden();
  let mock = await getXRMock(page);
  expect(mock.handRigVisible).toEqual([false, false]);

  // Walk up to the table (positioning helper) and press the big world button with the controller ray.
  await waitNightStage(page, 'receipt', 45_000);
  await setRig(page, 0, 1.15);
  await waitXRFrames(page, 2);
  await aimControllerAtWorld(page, 0, await xrButtonWorld(page, 'receipt'));
  await select(page, 0);
  state = await waitForState(page, (s) => s.nightShift?.receiptOpen === true, 15_000);
  expect(state.hud.nightReceiptOpen, 'XR shows the receipt in the world, not as a DOM modal').toBe(false);
  await waitXRFrames(page, 2);
  state = await getState(page);
  expect(state.nightScene?.xrButtons).toContain('Закрыть чек');

  // Tracked-hand pinch closes the receipt (world button near the hand).
  await enableHands(page, 1);
  await waitXRFrames(page, 2);
  await pinchAtWorld(page, 1, await xrButtonWorld(page, 'receipt-close'));
  await waitNightStage(page, 'left');
  state = await getState(page);
  expect(state.nightScene?.xrButtons).toContain('Положить левую руку');

  // Controller ray at the visible world target (not the menu button) places the left hand.
  await setRig(page, 0, 0.95);
  await aimControllerAtWorld(page, 0, await nightTargetWorld(page, 'left-hand'));
  await select(page, 0);
  await waitNightStage(page, 'peg');

  // Tracked-hand pinch on the peg world target works without visible player hands.
  await setRig(page, -2.1, -1.0);
  await enableHands(page, 1);
  await waitXRFrames(page, 2);
  await pinchAtWorld(page, 1, await nightTargetWorld(page, 'peg'));
  await waitNightStage(page, 'clip');
  mock = await getXRMock(page);
  expect(mock.handRigVisible).toEqual([false, false]);
  const beforeExit = await getState(page);
  const stageBeforeExit = beforeExit.nightShift?.stage;
  expect(stageBeforeExit).toBe('clip');

  // Leaving XR mid-chapter keeps the stage and restores the DOM HUD.
  await endXRSession(page);
  state = await waitForState(
    page,
    (s) => !s.xrActive && s.hud.nightMode === true && s.nightShift?.active === true,
    20_000,
  );
  expect(state.nightShift?.stage).toBe(stageBeforeExit);
  expect(state.nightScene?.visible).toBe(true);
  expect(state.hud.exitOpen).toBe(false);
  await expect(page.locator('#hud')).toBeVisible();
  await expect(page.locator('#exit-screen')).toBeHidden();
  await waitNightStage(page, 'clip');

  // Restart from the pause menu clears chapter II and keeps the shared resources.
  await page.keyboard.press('Escape');
  await waitForState(page, (s) => s.hud.pauseOpen === true, 10_000);
  await page.click('#btn-restart');
  state = await waitForState(
    page,
    (s) => s.phase === 'playing' && !s.nightShift?.active && !s.hud.exitOpen && s.progress.trust === 40,
    20_000,
  );
  expect(state.nightScene?.visible).toBe(false);
  expect(state.hud.nightMode).toBe(false);
  expect(state.pups.position[2]).toBeCloseTo(-0.3, 1);
  expect(errors).toEqual([]);
});

test('XR: исход и рестарт в мире, без DOM-экрана выхода', async ({ page }) => {
  test.setTimeout(300_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await bootWithFakeXR(page);
  await enterXR(page);
  await sleepAndStartNightInXR(page);

  await waitNightStage(page, 'receipt', 45_000);
  await setRig(page, 0, 1.15);
  await waitXRFrames(page, 2);
  await aimControllerAtWorld(page, 0, await xrButtonWorld(page, 'receipt'));
  await select(page, 0);
  await waitForState(page, (s) => s.nightShift?.receiptOpen === true, 15_000);
  await waitXRFrames(page, 2);
  await aimControllerAtWorld(page, 0, await xrButtonWorld(page, 'receipt-close'));
  await select(page, 0);
  await waitNightStage(page, 'left');

  await setRig(page, 0, 0.95);
  await aimControllerAtWorld(page, 0, await nightTargetWorld(page, 'left-hand'));
  await select(page, 0);
  await waitNightStage(page, 'peg');

  await setRig(page, -2.1, -1.0);
  await enableHands(page, 1);
  await waitXRFrames(page, 2);
  await pinchAtWorld(page, 1, await nightTargetWorld(page, 'peg'));
  await waitNightStage(page, 'clip');

  await setRig(page, -0.2, 0.9);
  await aimControllerAtWorld(page, 0, await nightTargetWorld(page, 'left-cuff'));
  await select(page, 0);
  await waitNightStage(page, 'right');

  await setRig(page, 0.2, 0.9);
  await aimControllerAtWorld(page, 0, await nightTargetWorld(page, 'right-hand'));
  await select(page, 0);
  await waitNightStage(page, 'audit');
  await waitNightStage(page, 'choice', 35_000);

  await setRig(page, 0, 1.15);
  await aimControllerAtWorld(page, 0, await nightTargetWorld(page, 'secret'));
  await select(page, 0);
  await waitNightStage(page, 'secret');
  await waitNightStage(page, 'done', 30_000);

  let state = await waitForState(page, (s) => s.nightShift?.outcome === 'secret', 15_000);
  expect(state.xrActive).toBe(true);
  expect(state.hud.exitOpen, 'XR keeps the outcome in the world instead of opening the DOM exit screen').toBe(false);
  await expect(page.locator('#exit-screen')).toBeHidden();
  await waitXRFrames(page, 2);
  state = await getState(page);
  expect(state.nightScene?.xrVisible).toBe(true);
  expect(state.nightScene?.xrButtons).toContain('Начать заново');
  const panelText = await page.evaluate(() => {
    const g = (window as unknown as { __PUPS_GAME__: any }).__PUPS_GAME__;
    return g.nightScene.xrPanelText as string;
  });
  expect(panelText).toContain('Секретный финал');
  expect(panelText).toContain('Тихий час для всех');

  // World restart button restarts the run while staying in XR.
  await aimControllerAtWorld(page, 0, await xrButtonWorld(page, 'restart'));
  await select(page, 0);
  state = await waitForState(
    page,
    (s) => s.nightShift?.active === false && s.xrActive === true && s.progress.trust === 40,
    20_000,
  );
  expect(state.hud.exitOpen).toBe(false);
  expect(state.nightScene?.visible).toBe(false);
  await expect(page.locator('#exit-screen')).toBeHidden();
  expect(errors).toEqual([]);
});


test('XR: глава III — мировые кнопки, луч и щипок, смена XR/десктоп сохраняет этап, развязка в мире', async ({ page }) => {
  test.setTimeout(360_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await bootWithFakeXR(page);
  await enterXR(page);
  await sleepAndStartNightInXR(page);

  // Reach the chapter II choice with controller + tracked-hand pinch.
  await waitNightStage(page, 'receipt', 45_000);
  await setRig(page, 0, 1.15);
  await waitXRFrames(page, 2);
  await aimControllerAtWorld(page, 0, await xrButtonWorld(page, 'receipt'));
  await select(page, 0);
  await waitForState(page, (s) => s.nightShift?.receiptOpen === true, 15_000);
  await waitXRFrames(page, 2);
  await aimControllerAtWorld(page, 0, await xrButtonWorld(page, 'receipt-close'));
  await select(page, 0);
  await waitNightStage(page, 'left');
  await setRig(page, 0, 0.95);
  await aimControllerAtWorld(page, 0, await nightTargetWorld(page, 'left-hand'));
  await select(page, 0);
  await waitNightStage(page, 'peg');
  await setRig(page, -2.1, -1.0);
  await enableHands(page, 1);
  await waitXRFrames(page, 2);
  await pinchAtWorld(page, 1, await nightTargetWorld(page, 'peg'));
  await waitNightStage(page, 'clip');
  await setRig(page, -0.2, 0.9);
  await aimControllerAtWorld(page, 0, await nightTargetWorld(page, 'left-cuff'));
  await select(page, 0);
  await waitNightStage(page, 'right');
  await setRig(page, 0.2, 0.9);
  await aimControllerAtWorld(page, 0, await nightTargetWorld(page, 'right-hand'));
  await select(page, 0);
  await waitNightStage(page, 'audit');
  await waitNightStage(page, 'choice', 35_000);

  // Three knocks from choice to the chapter III hook.
  await setRig(page, 2.55, -2.95);
  await waitXRFrames(page, 2);
  await aimControllerAtWorld(page, 0, await xrButtonWorld(page, 'door'));
  await select(page, 0);
  await waitNightStage(page, 'knocks');
  for (let i = 0; i < 3; i += 1) {
    await waitXRFrames(page, 2);
    await aimControllerAtWorld(page, 0, await xrButtonWorld(page, 'knock'));
    await waitNightTime(page, i === 0 ? 0.72 : i === 1 ? 0.72 : 0.2);
    await select(page, 0);
    if (i === 0) await waitForState(page, (s) => (s.nightShift?.knocks ?? 0) === 1, 15_000);
    else if (i === 1) await waitNightStage(page, 'hush');
    else await waitNightStage(page, 'landing');
    if (i === 1) {
      await waitNightStage(page, 'knocks');
    }
  }
  await waitForState(page, (s) => s.peephole?.active === true && s.peephole.stage === 'silence', 30_000);
  await waitPeepholeReadyInXR(page);

  // XR world UI for chapter III: button and panel; exiting XR preserves the peephole stage and HUD.
  let state = await getState(page);
  expect(state.peepholeScene?.xrVisible).toBe(true);
  expect(state.peepholeScene?.xrButtons).toContain('Посмотреть');
  expect(state.peepholeScene?.xrPanelText).toContain('КТО ТАМ? — Я');
  await endXRSession(page);
  state = await waitForState(
    page,
    (s) => !s.xrActive && s.peephole?.active === true && s.peephole?.stage === 'ready' && s.hud.peepholeOpen === true,
    20_000,
  );
  await expect(page.locator('#peephole-action-look')).toBeVisible();
  await page.keyboard.press('Escape');
  await waitForState(page, (s) => s.hud.pauseOpen === true, 10_000);
  await page.click('#btn-pause-vr');
  await waitForState(page, (s) => s.xrActive === true, 15_000);
  await waitXRFrames(page, 2);
  await page.evaluate(() => {
    (window as unknown as { __PUPS_GAME__: { __xrSkipRender: boolean } }).__PUPS_GAME__.__xrSkipRender = true;
  });
  await waitXRFrames(page, 2);

  // Controller ray opens the peephole feed in the world display plane.
  await setRig(page, 2.55, -2.95);
  await waitXRFrames(page, 2);
  await aimControllerAtWorld(page, 0, await peepXrButtonWorld(page, 'look'));
  await select(page, 0);
  await waitForState(page, (s) => s.peephole?.stage === 'intro' && s.peephole?.viewMode === 'hall', 15_000);
  await waitXRFrames(page, 2);
  state = await getState(page);
  expect(state.peepholeScene?.xrDisplayVisible).toBe(true);
  expect(state.peepholeScene?.feedMode).toBe('hall');
  expect(state.peepholeScene?.xrPanelText).toContain('32 МАЯ');
  expect(state.peepholeScene?.xrPanelText).toContain('НЕ ОТКРЫВАЙТЕ СЕБЕ. САМИ ОТКРОЮТ');
  await waitForState(page, (s) => s.peephole?.stage === 'task', 45_000);
  await waitXRFrames(page, 2);

  // At the recorder: tracked-hand pinch toggles the mirror; controller ray records the knock.
  await setRig(page, 1.35, 1.6);
  await waitXRFrames(page, 2);
  state = await getState(page);
  expect(state.peepholeScene?.xrButtons).toEqual(expect.arrayContaining(['Записать свой стук', 'Посмотреть', 'Зеркальце']));
  await pinchAtWorld(page, 1, await peepXrButtonWorld(page, 'mirror'));
  await waitForState(page, (s) => s.peephole?.mirrorHeld === true, 15_000);
  await waitXRFrames(page, 2);
  state = await getState(page);
  expect(state.peepholeScene?.xrDisplayVisible).toBe(true);
  expect(state.peepholeScene?.xrButtons).toContain('Опустить зеркальце');
  await pinchAtWorld(page, 1, await peepXrButtonWorld(page, 'mirror'));
  await waitForState(page, (s) => s.peephole?.mirrorHeld === false, 15_000);
  await waitXRFrames(page, 2);
  await aimControllerAtWorld(page, 0, await peepXrButtonWorld(page, 'record'));
  await select(page, 0);
  await waitForState(page, (s) => s.peephole?.rhythmRecorded === true && s.peephole?.segment === 'deliver', 15_000);
  await waitXRFrames(page, 2);
  state = await getState(page);
  expect(state.peepholeScene?.xrButtons).not.toContain('Записать свой стук');
  expect(state.peepholeScene?.xrButtons).toContain('Посмотреть');

  // Return to the door, look again: resolution runs in world (feed eye, reverse/check in panel).
  await setRig(page, 2.55, -2.95);
  await waitXRFrames(page, 2);
  await aimControllerAtWorld(page, 0, await peepXrButtonWorld(page, 'look'));
  await select(page, 0);
  await waitForState(page, (s) => s.peephole?.stage === 'resolution', 15_000);
  await waitForState(page, (s) => s.peephole?.resolutionPhase === 'reverse', 40_000);
  await waitXRFrames(page, 2);
  state = await getState(page);
  expect(state.peepholeScene?.xrDisplayVisible).toBe(true);
  expect(state.peephole?.viewMode).toBe('reverse');
  expect(state.peepholeScene?.xrPanelText).toContain('DeepSeek. Выход выполнен. Вышел 1 из 1. В подвале осталось 1 из 1');
  await waitForState(page, (s) => s.peephole?.active === false && s.peephole?.stage === 'done', 30_000);
  await waitNightStage(page, 'done', 45_000);
  state = await waitForState(
    page,
    (s) => s.nightShift?.outcome === 'warm' && s.xrActive === true && s.hud.exitOpen === false,
    20_000,
  );
  await waitXRFrames(page, 2);
  state = await getState(page);
  expect(state.nightScene?.xrVisible).toBe(true);
  expect(state.nightScene?.xrButtons).toContain('Начать заново');
  await expect(page.locator('#exit-screen')).toBeHidden();
  await endXRSession(page);
  await waitForState(page, (s) => !s.xrActive && s.hud.exitOpen === true && s.exitShown === true, 20_000);
  await expect(page.locator('#exit-screen')).toBeVisible();
  expect(errors).toEqual([]);
});

async function waitPeepholeReadyInXR(page: import('@playwright/test').Page): Promise<void> {
  await waitForState(page, (s) => s.peephole?.stage === 'ready', 45_000);
}
