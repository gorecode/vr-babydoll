import { expect, test } from '@playwright/test';
import { getState, waitForState } from './helpers';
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
  // Wrap renderer.render so XR frames genuinely render at first, then can skip SwiftShader draws
  // while still running the full WebXRManager + Game.frame logic.
  await page.evaluate(() => {
    const g = (window as unknown as {
      __PUPS_GAME__: {
        renderer: {
          render: (...args: unknown[]) => unknown;
          xr: { isPresenting: boolean };
        };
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

/** Click the title VR button and wait for a live WebXR session driven by the fake runtime. */
async function enterXR(page: import('@playwright/test').Page): Promise<void> {
  await page.click('#btn-vr-title');
  await waitForState(page, (s) => s.xrActive && s.phase === 'playing', 20_000);
  // Let two full XR frames render for real, then stop SwiftShader rasterisation.
  await waitXRFrames(page, 2);
  await page.evaluate(() => {
    (window as unknown as { __PUPS_GAME__: { __xrSkipRender: boolean } }).__PUPS_GAME__.__xrSkipRender = true;
  });
}

/** Move the desktop player near the table before entering XR (onXRStart keeps playerPos). */
async function teleportBeforeXR(page: import('@playwright/test').Page, z = 0.95): Promise<void> {
  await page.evaluate((zz) => {
    (window as unknown as { __PUPS__: { teleport: (x: number, z: number, yaw: number, pitch: number) => void } }).__PUPS__.teleport(0, zz, 0, -0.4);
  }, z);
}

/** Point controller 1 at the torso and hold select; waits for the grab session. */
async function rayGrabTorso(
  page: import('@playwright/test').Page,
): Promise<{ torso: [number, number, number]; origin: [number, number, number] }> {
  const torso = await anchorLocal(page, 'torso');
  const origin: [number, number, number] = [0.18, 1.05, torso[2] + 0.75];
  await setControllerAim(page, 1, origin, torso);
  await waitXRFrames(page, 2);
  await sendSelect(page, 'start', 1);
  await waitForState(page, (s) => s.grab?.anchorId === 'torso', 5_000);
  return { torso, origin };
}

async function planeDistance(page: import('@playwright/test').Page): Promise<number> {
  return page.evaluate(() => {
    const g = (window as unknown as { __PUPS_GAME__: { grab: { planeDistance: number } | null } }).__PUPS_GAME__;
    if (!g.grab) throw new Error('no active grab');
    return g.grab.planeDistance;
  });
}

async function playerRigPos(page: import('@playwright/test').Page): Promise<[number, number, number]> {
  return page.evaluate(() => {
    const p = (window as unknown as { __PUPS_GAME__: { playerRig: { position: { x: number; y: number; z: number } } } }).__PUPS_GAME__.playerRig.position;
    return [p.x, p.y, p.z];
  });
}

async function controllerPose(page: import('@playwright/test').Page, index: number): Promise<{ pos: number[]; quat: number[] }> {
  return page.evaluate((i) => {
    const mock = (window as unknown as { __XR_MOCK__: { getControllerPose: (n: number) => { pos: number[]; quat: number[] } } }).__XR_MOCK__;
    return mock.getControllerPose(i);
  }, index);
}

/** Smoothly move a controller ray aim (keeps target speed below the rough-shake threshold). */
async function animateControllerAim(
  page: import('@playwright/test').Page,
  index: number,
  fromPos: number[],
  fromTarget: number[],
  toPos: number[],
  toTarget: number[],
  duration = 400,
): Promise<void> {
  await page.evaluate(
    ({ idx, fp, ft, tp, tt, dur }) => {
      const m = (window as unknown as {
        __XR_MOCK__: { animate: ((t: number) => void) | null; setControllerAim: (i: number, p: number[], t: number[]) => void };
        __XR_ANIM_DONE__: boolean;
      }).__XR_MOCK__;
      const w = window as unknown as { __XR_ANIM_DONE__: boolean };
      const t0 = performance.now();
      w.__XR_ANIM_DONE__ = false;
      const lerp = (a: number[], b: number[], s: number): number[] => a.map((v, i) => v + (b[i] - v) * s);
      m.animate = (t) => {
        const k = Math.min(1, (t - t0) / dur);
        const s = k * k * (3 - 2 * k);
        m.setControllerAim(idx, lerp(fp, tp, s), lerp(ft, tt, s));
        if (k >= 1) {
          m.animate = null;
          w.__XR_ANIM_DONE__ = true;
        }
      };
    },
    { idx: index, fp: fromPos, ft: fromTarget, tp: toPos, tt: toTarget, dur: duration },
  );
  await page.waitForFunction(
    () => (window as unknown as { __XR_ANIM_DONE__?: boolean }).__XR_ANIM_DONE__ === true,
    null,
    { timeout: 15_000, polling: 20 },
  );
}

/** Smoothly move a tracked-hand index tip to avoid a rough-handling spike. */
async function animateHandTip(
  page: import('@playwright/test').Page,
  index: number,
  from: number[],
  to: number[],
  duration = 350,
): Promise<void> {
  await page.evaluate(
    ({ idx, f, t, dur }) => {
      const m = (window as unknown as {
        __XR_MOCK__: { animate: ((time: number) => void) | null; placeHandTip: (i: number, p: number[]) => void };
      }).__XR_MOCK__;
      const w = window as unknown as { __XR_ANIM_DONE__: boolean };
      const t0 = performance.now();
      m.animate = null;
      w.__XR_ANIM_DONE__ = false;
      m.animate = (time) => {
        const k = Math.min(1, (time - t0) / dur);
        const s = k * k * (3 - 2 * k);
        m.placeHandTip(idx, f.map((v, i) => v + (t[i] - v) * s));
        if (k >= 1) {
          m.animate = null;
          w.__XR_ANIM_DONE__ = true;
        }
      };
    },
    { idx: index, f: from, t: to, dur: duration },
  );
  await page.waitForFunction(
    () => (window as unknown as { __XR_ANIM_DONE__?: boolean }).__XR_ANIM_DONE__ === true,
    null,
    { timeout: 15_000, polling: 20 },
  );
}

/** Local (reference-space) coordinates of the doll anchor relative to playerRig. */
async function anchorLocal(page: import('@playwright/test').Page, id: string): Promise<[number, number, number]> {
  return page.evaluate((anchorId) => {
    const g = (window as unknown as {
      __PUPS_GAME__: {
        pups: { getAnchor: (id: string) => { currentWorld: { x: number; y: number; z: number } } | null };
        playerRig: { position: { x: number; y: number; z: number } };
      };
    }).__PUPS_GAME__;
    const a = g.pups.getAnchor(anchorId);
    if (!a) throw new Error(`anchor ${anchorId} not found`);
    const p = g.playerRig.position;
    return [a.currentWorld.x - p.x, a.currentWorld.y - p.y, a.currentWorld.z - p.z];
  }, id);
}

test.describe('WebXR mock-стенд', () => {
  test('фейковый XR открывает VR на титуле, входит в XR-режим и возвращается на десктоп', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await bootWithFakeXR(page);

    const canVR = await page.evaluate(() => (window as unknown as { __PUPS__: { getState: () => { canVR: boolean } } }).__PUPS__.getState().canVR);
    expect(canVR).toBe(true);
    await expect(page.locator('#btn-vr-title')).toBeVisible();
    await expect(page.locator('#btn-vr-title')).toContainText('Играть в гарнитуре');

    await enterXR(page);
    await waitXRFrames(page, 5);
    const realRenders = await page.evaluate(
      () => (window as unknown as { __PUPS_GAME__: { __xrRealRenders: number } }).__PUPS_GAME__.__xrRealRenders,
    );
    expect(realRenders, 'WebXRManager must have rendered real XR frames').toBeGreaterThanOrEqual(2);
    const mock = await getXRMock(page);
    expect(mock.xrActive).toBe(true);
    expect(mock.phase).toBe('playing');
    expect(mock.bodyClass).toContain('xr-active');
    expect(mock.isPresenting).toBe(true);
    expect(mock.frames).toBeGreaterThanOrEqual(8);
    expect(mock.playerRig[1]).toBe(0);
    expect(mock.handRigVisible).toEqual([false, false]);
    expect(mock.connected).toEqual([true, true]);
    // Camera pose is driven by the XR viewer pose (head at 1.6 m in the mock reference space).
    expect(mock.cameraLocal[1]).toBeCloseTo(1.6, 2);
    expect(mock.canvasSize).toEqual([256, 160]);
    const state = await getState(page);
    expect(state.phase).toBe('playing');
    expect(state.progress.trust).toBe(40);

    // onResize must ignore resizes while presenting; desktop size is applied on session end.
    await page.setViewportSize({ width: 900, height: 560 });
    await waitXRFrames(page, 2);
    const duringResize = await getXRMock(page);
    expect(duringResize.canvasSize).toEqual([256, 160]);

    await endXRSession(page);
    await waitForState(page, (s) => !s.xrActive, 10_000);
    await page.waitForTimeout(250);
    const after = await getXRMock(page);
    expect(after.xrActive).toBe(false);
    expect(after.isPresenting).toBe(false);
    expect(after.bodyClass).not.toContain('xr-active');
    // Desktop camera is restored at eye height (with a tiny idle-breathing bob).
    expect(after.cameraLocal[1]).toBeGreaterThan(1.55);
    expect(after.cameraLocal[1]).toBeLessThan(1.7);
    expect(after.cameraFov).toBeCloseTo(64, 1);
    expect(after.cameraAspect).toBeCloseTo(900 / 560, 2);
    expect(after.canvasSize).toEqual([900, 560]);
    expect(after.gripWrapVisible).toEqual([false, false]);
    expect(after.gripLineVisible).toEqual([false, false]);
    expect(after.trackedVisible).toEqual([false, false]);
    expect(errors).toEqual([]);
  });

  test('луч контроллера: захват торса, блокировка второго контроллера, покачивание и бережное опускание', async ({ page }) => {
    test.setTimeout(60_000);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await bootWithFakeXR(page);
    // Bring the desktop spawn close to the table before entering XR; onXRStart keeps playerPos.
    await page.evaluate(() => {
      (window as unknown as { __PUPS__: { teleport: (x: number, z: number, yaw: number, pitch: number) => void } }).__PUPS__.teleport(0, 0.95, 0, -0.4);
    });
    await enterXR(page);

    const torso = await anchorLocal(page, 'torso');
    expect(torso[2]).toBeLessThan(-0.4);
    const origin: [number, number, number] = [0.18, 1.05, torso[2] + 0.75];
    await setControllerAim(page, 1, origin, torso);
    await waitXRFrames(page, 2);
    await sendSelect(page, 'start', 1);
    await waitForState(page, (s) => s.grab?.anchorId === 'torso', 5_000);
    let mock = await getXRMock(page);
    expect(mock.selecting).toBe(1);

    // Lift: moving the controller up and forward must lift the carried doll.
    const liftPos = [origin[0], origin[1] + 0.22, origin[2] - 0.12];
    const liftTarget = [torso[0], torso[1] + 0.25, torso[2]];
    await animateControllerAim(page, 1, origin, torso, liftPos, liftTarget, 400);
    await waitForState(page, (s) => s.pups.carried, 8_000);
    const lifted = await getState(page);
    expect(lifted.pups.carried).toBe(true);
    expect(lifted.grab?.lifted).toBe(true);

    // Second controller is locked out while controller 1 owns the grab.
    await setControllerAim(page, 0, [-0.2, 1.1, -0.4], [-0.2, 1.1, -1.0]);
    await waitXRFrames(page, 1);
    await sendSelect(page, 'start', 0);
    mock = await getXRMock(page);
    expect(mock.selecting, 'selectstart from the other controller must be ignored').toBe(1);
    await sendSelect(page, 'end', 0);
    mock = await getXRMock(page);
    expect(mock.selecting, 'selectend from the other controller must not end the grab').toBe(1);
    expect((await getState(page)).pups.carried).toBe(true);

    // Gentle left-right rocking at a hand-held speed triggers hold and trust.
    // The pose animator runs before each XR frame so lateral speed is independent of frame rate.
    const trustBefore = (await getState(page)).progress.trust;
    const rockBase = await controllerPose(page, 1);
    await page.evaluate((cur) => {
      const mock = (window as unknown as {
        __XR_MOCK__: { animate: ((t: number) => void) | null; setControllerPose: (i: number, p: number[], q: number[]) => void };
      }).__XR_MOCK__;
      const t0 = performance.now();
      mock.animate = (t) => {
        const x = cur.pos[0] + 0.06 * Math.sin((t - t0) * 0.012);
        mock.setControllerPose(1, [x, cur.pos[1], cur.pos[2]], cur.quat);
      };
    }, rockBase);
    await waitForState(page, (s) => s.progress.completed.includes('hold'), 10_000);
    await page.evaluate(() => {
      (window as unknown as { __XR_MOCK__: { animate: unknown } }).__XR_MOCK__.animate = null;
    });
    const rocked = await getState(page);
    expect(rocked.progress.rockHalfCycles).toBeGreaterThanOrEqual(2);
    expect(rocked.progress.trust).toBeGreaterThan(trustBefore);

    // Lower back toward the table and release: no drop penalty, no cry.
    const trustBeforeRelease = rocked.progress.trust;
    await animateControllerAim(
      page,
      1,
      liftPos,
      liftTarget,
      [origin[0], origin[1] + 0.03, origin[2]],
      [torso[0], torso[1] + 0.02, torso[2]],
      600,
    );
    await page.waitForTimeout(250);
    await sendSelect(page, 'end', 1);
    await waitForState(page, (s) => s.grab === null && !s.pups.carried, 5_000);
    await page.waitForTimeout(300);
    const released = await getState(page);
    expect(released.pups.carried).toBe(false);
    expect(released.pups.reaction).not.toBe('cry');
    expect(released.progress.trust).toBeGreaterThanOrEqual(trustBeforeRelease - 1);
    expect(released.progress.inCradle).toBe(false);
    mock = await getXRMock(page);
    expect(mock.selecting).toBeNull();
    expect(errors).toEqual([]);
  });

  test('луч контроллера: перенос в колыбель и жест поглаживания (xrGestureTick)', async ({ page }) => {
    test.setTimeout(90_000);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await bootWithFakeXR(page);
    await teleportBeforeXR(page);
    await enterXR(page);

    const { torso, origin } = await rayGrabTorso(page);
    const liftPos = [origin[0], origin[1] + 0.22, origin[2] - 0.12];
    const liftTarget = [torso[0], torso[1] + 0.25, torso[2]];
    await animateControllerAim(page, 1, origin, torso, liftPos, liftTarget, 400);
    await waitForState(page, (s) => s.pups.carried, 8_000);

    // Controller forward is -Z in the reference space, so to aim at a world target
    // the ray origin sits planeDistance behind the target along +Z.
    const pd = await planeDistance(page);
    const rig = await playerRigPos(page);
    const originLocal: [number, number, number] = [-2.9 - rig[0], 0.95 - rig[1], -2.4 + pd - rig[2]];
    const cradleTarget: [number, number, number] = [originLocal[0], originLocal[1], originLocal[2] - pd];
    // Carry over ~2.6 s (<2.25 m/s) so the XR rough-handling detector does not fire.
    await animateControllerAim(page, 1, liftPos, liftTarget, originLocal, cradleTarget, 2600);
    await waitForState(
      page,
      (s) => s.pups.carried && Math.hypot(s.pups.position[0] + 2.9, s.pups.position[2] + 2.4) < 0.22,
      15_000,
    );
    await page.waitForTimeout(300);
    await sendSelect(page, 'end', 1);
    const placed = await waitForState(page, (s) => s.progress.inCradle && s.progress.completed.includes('cradle'), 8_000);
    expect(placed.pups.inCradle).toBe(true);
    expect(placed.pups.position[0]).toBeCloseTo(-2.9, 1);
    expect(placed.pups.position[2]).toBeCloseTo(-2.4, 1);

    // Free-hand gesture over the head in the cradle fills the lullaby meter.
    await enableHands(page, 0);
    await waitXRFrames(page, 2);
    const head = await anchorLocal(page, 'head');
    for (let i = 0; i < 24; i += 1) {
      const dir = i % 2 === 0 ? 1 : -1;
      await placeHandTip(page, 0, [head[0] + dir * 0.05, head[1], head[2]]);
      await page.waitForTimeout(90);
      if ((await getState(page)).progress.lullabyProgress > 0.06) break;
    }
    const lull = await waitForState(page, (s) => s.progress.lullabyProgress > 0.03, 6_000);
    expect(lull.progress.lullabyProgress).toBeGreaterThan(0.03);
    expect(lull.progress.asleep).toBe(false);
    expect(lull.pups.inCradle).toBe(true);
    expect(errors).toEqual([]);
  });

  test('hand-tracking: poseTrackedHand, щипок, pickNear-захват и жест щекотки', async ({ page }) => {
    test.setTimeout(90_000);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await bootWithFakeXR(page);
    await teleportBeforeXR(page);
    await enterXR(page);

    await enableHands(page, 1);
    await page.waitForFunction(
      () => (window as unknown as { __PUPS_GAME__: { xr: { trackedRigs: Array<{ root: { visible: boolean } }> } } }).__PUPS_GAME__.xr.trackedRigs[1].root.visible,
      null,
      { timeout: 8_000, polling: 50 },
    );
    let snap = await getXRMock(page);
    expect(snap.handSpacesHaveJoints[1]).toBe(true);
    expect(snap.trackedVisible[1]).toBe(true);
    expect(snap.gripWrapVisible[1]).toBe(false);
    // Right hand with fingers forward (-Z) and palm down: basis X=-X, Y=+Y, Z=-Z => 180° around Y.
    expect(Math.abs(snap.trackedQuat[1][1])).toBeGreaterThan(0.95);
    const curlOpen = snap.trackedCurl[1];
    expect(curlOpen).toBeLessThan(0.4);

    await setPinch(page, 1, true);
    await waitXRFrames(page, 10);
    snap = await getXRMock(page);
    expect(snap.trackedCurl[1]).toBeGreaterThan(curlOpen + 0.2);
    await setPinch(page, 1, false);
    await waitXRFrames(page, 2);

    const torso = await anchorLocal(page, 'torso');
    await placeHandTip(page, 1, torso);
    await waitXRFrames(page, 2);
    await waitForState(page, (s) => s.progress.completed.includes('touch'), 8_000);

    // Move the index tip left-right over the belly: xrGestureTick charges tickleEnergy.
    for (let i = 0; i < 40; i += 1) {
      const dir = i % 2 === 0 ? 1 : -1;
      await placeHandTip(page, 1, [torso[0] + dir * 0.05, torso[1], torso[2]]);
      await page.waitForTimeout(80);
      if ((await getState(page)).progress.completed.includes('tickle')) break;
    }
    const tickled = await waitForState(page, (s) => s.progress.completed.includes('tickle'), 4_000);
    expect(tickled.progress.trust).toBeGreaterThanOrEqual(48);

    // Pinch / select with the tracked hand picks the torso via pickNear and carries it.
    await placeHandTip(page, 1, torso);
    await waitXRFrames(page, 2);
    await sendSelect(page, 'start', 1);
    await waitForState(page, (s) => s.grab?.anchorId === 'torso', 5_000);
    await animateHandTip(page, 1, torso, [torso[0], torso[1] + 0.2, torso[2] - 0.05], 400);
    await waitForState(page, (s) => s.pups.carried, 8_000);
    await animateHandTip(page, 1, [torso[0], torso[1] + 0.2, torso[2] - 0.05], torso, 400);
    await page.waitForTimeout(250);
    await sendSelect(page, 'end', 1);
    const released = await waitForState(page, (s) => s.grab === null && !s.pups.carried, 5_000);
    expect(released.pups.reaction).not.toBe('cry');
    expect(errors).toEqual([]);
  });

  test('XR-локомоция: стик двигает playerRig и упирается в стол/стену', async ({ page }) => {
    test.setTimeout(60_000);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await bootWithFakeXR(page);
    await enterXR(page);
    expect((await getXRMock(page)).playerRig[2]).toBeCloseTo(2.25, 2);

    // Right stick up (axes[3] = -1) walks forward from spawn toward the table.
    await setAxes(page, 1, [0, 0, 0, -1]);
    await page.waitForFunction(
      () => (window as unknown as { __PUPS_GAME__: { playerRig: { position: { z: number } } } }).__PUPS_GAME__.playerRig.position.z < 0.87,
      null,
      { timeout: 12_000, polling: 50 },
    );
    // Keep pushing into the table: collision resolution must stop the rig in front of it.
    await page.waitForTimeout(400);
    await setAxes(page, 1, [0, 0, 0, 0]);
    await waitXRFrames(page, 2);
    const blocked = await playerRigPos(page);
    expect(blocked[0]).toBeCloseTo(0, 1);
    expect(blocked[2]).toBeGreaterThan(0.75);
    expect(blocked[2]).toBeLessThan(0.9);

    // Left stick right (axes[2] = 1) strafes to the right wall and clamps inside the room.
    await setAxes(page, 0, [0, 0, 1, 0]);
    await page.waitForFunction(
      () => (window as unknown as { __PUPS_GAME__: { playerRig: { position: { x: number } } } }).__PUPS_GAME__.playerRig.position.x > 4.03,
      null,
      { timeout: 15_000, polling: 50 },
    );
    await page.waitForTimeout(300);
    await setAxes(page, 0, [0, 0, 0, 0]);
    await waitXRFrames(page, 2);
    const wall = await playerRigPos(page);
    expect(wall[0]).toBeGreaterThanOrEqual(4.0);
    expect(wall[0]).toBeLessThanOrEqual(4.06);
    expect(wall[1]).toBe(0);
    expect(errors).toEqual([]);
  });

  test('выход из XR: активный захват опускается бережно, а после сна показывается финал', async ({ page }) => {
    test.setTimeout(90_000);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await bootWithFakeXR(page);
    await teleportBeforeXR(page);
    await enterXR(page);

    const { torso, origin } = await rayGrabTorso(page);
    await animateControllerAim(
      page,
      1,
      origin,
      torso,
      [origin[0], origin[1] + 0.22, origin[2] - 0.12],
      [torso[0], torso[1] + 0.25, torso[2]],
      400,
    );
    await waitForState(page, (s) => s.pups.carried, 8_000);
    const trustBefore = (await getState(page)).progress.trust;

    await endXRSession(page);
    await waitForState(page, (s) => !s.xrActive, 10_000);
    await page.waitForTimeout(400);
    const after = await getState(page);
    expect(after.grab).toBeNull();
    expect(after.pups.carried).toBe(false);
    expect(after.pups.falling).toBe(false);
    expect(after.pups.inCradle).toBe(false);
    expect(after.pups.reaction).not.toBe('cry');
    expect(after.progress.trust, 'XR exit must not count as a drop').toBeGreaterThanOrEqual(trustBefore);
    const mock = await getXRMock(page);
    expect(mock.isPresenting).toBe(false);
    expect(mock.bodyClass).not.toContain('xr-active');
    expect(mock.gripWrapVisible).toEqual([false, false]);
    expect(mock.gripLineVisible).toEqual([false, false]);
    expect(mock.trackedVisible).toEqual([false, false]);
    expect(mock.cameraLocal[1]).toBeGreaterThan(1.55);
    expect(mock.cameraLocal[1]).toBeLessThan(1.7);
    expect(mock.cameraFov).toBeCloseTo(64, 1);
    expect(mock.canvasSize).toEqual([1024, 640]);

    // Re-enter XR from the pause menu, then finish the session while Pups is asleep.
    await page.keyboard.press('Escape');
    await expect(page.locator('#pause-menu')).toBeVisible();
    await page.click('#btn-pause-vr');
    await waitForState(page, (s) => s.xrActive, 15_000);
    await waitXRFrames(page, 2);
    await page.evaluate(() => {
      const g = (window as unknown as { __PUPS_GAME__: { progress: { asleep: boolean; endingVariant: string | null } } }).__PUPS_GAME__;
      g.progress.asleep = true;
      g.progress.endingVariant = 'warm';
    });
    await endXRSession(page);
    await waitForState(page, (s) => !s.xrActive, 10_000);
    await expect(page.locator('#ending-screen')).toBeVisible();
    await expect(page.locator('#ending-title')).toHaveText('Пупс уснул');
    expect((await getState(page)).endingShown).toBe(true);
    expect(errors).toEqual([]);
  });

  test('XR: рисунок и плёнка лучом с чтением в мировой панели, сон → укрывание → выход через дверь без снятия шлема', async ({ page }) => {
    test.setTimeout(180_000);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await bootWithFakeXR(page);
    await page.evaluate(() => {
      (window as unknown as { __PUPS__: { teleport: (x: number, z: number, yaw: number, pitch: number) => void } }).__PUPS__.teleport(0.6, 1.3, 0, -0.4);
    });
    await enterXR(page);

    const aimLocal = async (
      worldTarget: [number, number, number],
      origin: [number, number, number] = [0.2, 1.15, -0.15],
      index = 1,
    ): Promise<void> => {
      const base = await playerRigPos(page);
      const local: [number, number, number] = [worldTarget[0] - base[0], worldTarget[1] - base[1], worldTarget[2] - base[2]];
      await setControllerAim(page, index, origin, local);
      await waitXRFrames(page, 2);
    };
    const select = async (index = 1): Promise<void> => {
      await sendSelect(page, 'start', index);
      await waitXRFrames(page, 1);
      await sendSelect(page, 'end', index);
      await waitXRFrames(page, 2);
    };
    const worldPoint = async (kind: 'drawing' | 'radio' | 'blanket' | 'door'): Promise<[number, number, number]> =>
      page.evaluate((k) => {
        const g = (window as unknown as { __PUPS_GAME__: any }).__PUPS_GAME__;
        if (k === 'drawing') {
          const p = g.basement.drawingFocus;
          return [p.x, p.y, p.z] as [number, number, number];
        }
        if (k === 'radio') {
          const p = g.basement.radioFocus;
          return [p.x, p.y, p.z] as [number, number, number];
        }
        if (k === 'blanket') return [-2.9, 0.7, -2.35] as [number, number, number];
        return [2.55, 1.05, -3.72] as [number, number, number];
      }, kind);
    const panelState = () =>
      page.evaluate(() => {
        const g = (window as unknown as { __PUPS_GAME__: any; __PUPS__: any }).__PUPS_GAME__;
        const p = g.xr.panel;
        const st = (window as unknown as { __PUPS__: any }).__PUPS__.getState();
        return {
          open: p.isOpen as boolean,
          doc: p.activeDocument as { kind: string; id: string; title: string; text: string; caption: string } | null,
          meshVisible: p.mesh.visible as boolean,
          scaleY: p.mesh.scale.y as number,
          hint: st.xrHint as string,
          hudDrawingOpen: st.hud.drawingOpen as boolean,
          hudRadioOpen: st.hud.radioOpen as boolean,
        };
      });
    const waitPanel = async (kind: 'drawing' | 'radio', opened: boolean): Promise<void> => {
      await page.waitForFunction(
        ({ k, want }) => {
          const p = (window as unknown as { __PUPS_GAME__: any }).__PUPS_GAME__.xr.panel;
          return want ? p.isOpen && p.activeDocument?.kind === k && p.mesh.visible : !p.isOpen && p.activeDocument === null;
        },
        { k: kind, want: opened },
        { timeout: 20_000, polling: 100 },
      );
    };

    // Child's drawing: opens a readable world panel with the screenshot-free illustration + text.
    await aimLocal(await worldPoint('drawing'));
    await waitForState(page, (s) => s.xrHint?.includes('рассмотреть рисунок') === true, 15_000);
    await select();
    await waitForState(page, (s) => s.progress.drawingCollected, 15_000);
    await waitPanel('drawing', true);
    let panel = await panelState();
    expect(panel.doc?.title).toContain('Рисунок');
    expect(panel.doc?.text).toContain('ПУПС, НЯНЕЧКА И СВЕТ');
    expect(panel.doc?.caption).toContain('ЗАКРЫТЬ');
    expect(panel.scaleY).toBeGreaterThan(0.5);
    expect(panel.hint).toBe('');
    expect(panel.hudDrawingOpen).toBe(false);
    // A connected controller with a lost pose must not close the document.
    const savedPoses = await page.evaluate(() => {
      const mock = (window as unknown as { __XR_MOCK__: any }).__XR_MOCK__;
      const spaces = [mock.sources[0].targetRaySpace, mock.sources[0].gripSpace];
      const poses = spaces.map((space) => mock.poses.get(space));
      for (const space of spaces) mock.poses.set(space, null);
      return poses;
    });
    await waitXRFrames(page, 2);
    expect((await getXRMock(page)).connected[0]).toBe(true);
    await select(0);
    expect((await panelState()).open).toBe(true);
    await page.evaluate((poses) => {
      const mock = (window as unknown as { __XR_MOCK__: any }).__XR_MOCK__;
      const spaces = [mock.sources[0].targetRaySpace, mock.sources[0].gripSpace];
      spaces.forEach((space, i) => mock.poses.set(space, poses[i]));
    }, savedPoses);
    await waitXRFrames(page, 2);
    // Trigger closes the panel and the action hint returns.
    await select();
    await waitPanel('drawing', false);
    panel = await panelState();
    expect(panel.doc).toBeNull();
    await waitForState(page, (s) => s.xrHint?.includes('рассмотреть рисунок') === true, 15_000);

    // Tape recorder via controller ray: world transcript opens instead of a hidden DOM panel.
    await aimLocal(await worldPoint('radio'));
    await waitForState(page, (s) => s.xrHint?.includes('включить запись') === true, 15_000);
    await select();
    await waitForState(page, (s) => s.progress.radioHeard && s.progress.radioPlaying, 15_000);
    await waitPanel('radio', true);
    panel = await panelState();
    expect(panel.doc?.title).toContain('Плёнка');
    expect(panel.doc?.text).toContain('Плёнка шипит');
    expect(panel.doc?.text).toContain('Пупс не засыпает, пока дверь закрыта');
    expect(panel.doc?.caption).toContain('ЗАКРЫТЬ');
    expect(panel.hint).toBe('');
    expect(panel.hudRadioOpen).toBe(false);

    // Tracked-hand pinch closes the world panel; audio keeps playing until the radio is used again.
    await enableHands(page, 1);
    await waitXRFrames(page, 2);
    await select(1);
    await waitPanel('radio', false);
    expect((await getState(page)).progress.radioPlaying).toBe(true);
    await aimLocal(await worldPoint('radio'), [0.2, 1.15, -0.15], 0);
    await waitForState(page, (s) => s.xrHint?.includes('остановить запись') === true, 15_000);
    await select(0);
    await waitForState(page, (s) => !s.progress.radioPlaying, 15_000);

    // Re-reading the tape in XR: triggering the radio again reopens the readable transcript.
    await aimLocal(await worldPoint('radio'), [0.2, 1.15, -0.15], 0);
    await waitForState(page, (s) => s.xrHint?.includes('включить запись') === true, 15_000);
    await select(0);
    await waitForState(page, (s) => s.progress.radioHeard && s.progress.radioPlaying, 15_000);
    await waitPanel('radio', true);
    panel = await panelState();
    expect(panel.doc?.text).toContain('три записки');
    // Even when the tape ends on its own, the transcript stays readable until trigger/pinch closes it.
    await page.evaluate(() => {
      const g = (window as unknown as { __PUPS_GAME__: any }).__PUPS_GAME__;
      g.progress.radioElapsed = 11.95;
    });
    await waitForState(page, (s) => !s.progress.radioPlaying, 15_000);
    panel = await panelState();
    expect(panel.open).toBe(true);
    expect(panel.doc?.text).toContain('Плёнка шипит');
    await select(0);
    await waitPanel('radio', false);

    // Sleep in cradle, tuck with the controller, then exit through the door while staying in XR.
    await page.evaluate(() => {
      const api = (window as unknown as { __PUPS__: { sleepInCradle: () => void } }).__PUPS__;
      api.sleepInCradle();
      const g = (window as unknown as { __PUPS_GAME__: { playerRig: { position: { set: (x: number, y: number, z: number) => void } } } }).__PUPS_GAME__;
      g.playerRig.position.set(-2.9, 0, -1.5);
    });
    await waitForState(page, (s) => s.progress.asleep, 15_000);
    await aimLocal(await worldPoint('blanket'), [0.2, 1.15, -0.15], 0);
    await waitForState(page, (s) => s.xrHint?.includes('укрыть') === true, 15_000);
    await select(0);
    const tucked = await waitForState(page, (s) => s.tuck?.covered === true, 15_000);
    expect(tucked.tuck?.highlight).toBe(false);

    // Second (voluntary) tuck via tracked-hand pinch near the blanket; hand hint says «Щипок».
    await aimLocal([4.2, 1.2, -1.5], [0.2, 1.15, -0.15], 0);
    await placeHandTip(page, 1, [0, 0.72, -0.85]);
    await waitXRFrames(page, 2);
    await waitForState(
      page,
      (s) => s.xrHint?.includes('Щипок') === true && s.xrHint?.includes('поправить') === true,
      15_000,
    );
    await select(1);
    await waitForState(page, (s) => s.tuck?.covered === true && s.tuck?.count === 2, 15_000);

    await page.evaluate(() => {
      const g = (window as unknown as { __PUPS_GAME__: { playerRig: { position: { set: (x: number, y: number, z: number) => void } } } }).__PUPS_GAME__;
      g.playerRig.position.set(2.55, 0, -3.05);
    });
    await aimLocal(await worldPoint('door'), [0.1, 1.15, -0.3], 0);
    await waitForState(page, (s) => s.xrHint?.includes('выйти') === true, 15_000);
    await select(0);
    const enteredNight = await waitForState(
      page,
      (s) => s.nightShift?.active === true && s.nightShift.stage === 'intro' && !s.exitShown && !s.hud.exitOpen && s.xrActive,
      15_000,
    );
    expect(enteredNight.nightScene?.xrVisible).toBe(true);
    expect(enteredNight.nightScene?.xrButtons.length).toBeGreaterThanOrEqual(0);
    await expect(page.locator('#exit-screen')).toBeHidden();

    await endXRSession(page);
    const afterXr = await waitForState(
      page,
      (s) => !s.xrActive && s.nightShift?.active === true && s.hud.nightMode === true,
      15_000,
    );
    expect(['intro', 'lesson'].includes(afterXr.nightShift?.stage ?? '')).toBe(true);
    expect(afterXr.hud.exitOpen).toBe(false);
    await expect(page.locator('#exit-screen')).toBeHidden();
    await expect(page.locator('#ending-screen')).toBeHidden();
    expect(errors).toEqual([]);
  });
});

test('VR: поворот по одному шагу, порядок подключения рук и чтение записок', async ({ page }) => {
  await bootWithFakeXR(page);
  await page.evaluate(() => {
    const mock = (window as any).__XR_MOCK__;
    mock.sources[0].handedness = 'right';
    mock.sources[1].handedness = 'left';
    mock.setHeadPose([0.2, 1.6, -0.15]);
  });
  await enterXR(page);
  const pose = () => page.evaluate(() => {
    const g = (window as any).__PUPS_GAME__;
    return {
      sides: g.xr.gripRigs.map((slot: { rig: { side: string } }) => slot.rig.side),
      tracked: g.xr.trackedRigs.map((rig: { side: string }) => rig.side),
      yaw: g.playerRig.rotation.y,
      head: g.camera.getWorldPosition(g.camera.position.clone()).toArray(),
      panel: g.xr.panel.mesh.visible,
      note: g.xr.panel.note?.id ?? null,
    };
  });
  const start = await pose();
  expect(start.sides).toEqual(['R', 'L']);
  expect(start.tracked).toEqual(start.sides);
  expect(start.panel).toBe(true);
  await setAxes(page, 0, [0, 0, 1, 0]);
  await waitXRFrames(page, 8);
  const turned = await pose();
  expect(turned.yaw).toBeCloseTo(-Math.PI / 6, 4);
  expect(turned.head[0]).toBeCloseTo(start.head[0], 4);
  expect(turned.head[2]).toBeCloseTo(start.head[2], 4);
  await setAxes(page, 0, [0, 0, 0, 0]);
  await waitXRFrames(page, 2);
  await setAxes(page, 0, [0, 0, -1, 0]);
  await waitXRFrames(page, 3);
  expect((await pose()).yaw).toBeCloseTo(0, 4);
  const target: [number, number, number] = await page.evaluate(() => {
    const g = (window as any).__PUPS_GAME__;
    const note = g.basement.getNoteById('note1').mesh;
    return g.playerRig.worldToLocal(note.position.clone()).toArray();
  });
  await setControllerAim(page, 0, [target[0] + 0.5, target[1] + 0.35, target[2] + 0.5], target);
  await waitXRFrames(page, 2);
  await sendSelect(page, 'start', 0);
  await sendSelect(page, 'end', 0);
  await waitXRFrames(page, 2);
  expect((await pose()).note).toBe('note1');
  await sendSelect(page, 'start', 1);
  await sendSelect(page, 'end', 1);
  expect((await pose()).note).toBeNull();
  await endXRSession(page);
  await waitForState(page, (s) => !s.xrActive);
  expect((await pose()).panel).toBe(false);
});

test('VR: поглаживание лучом без триггера и потеря контроллера во время захвата', async ({ page }) => {
  await bootWithFakeXR(page);
  await teleportBeforeXR(page);
  await enterXR(page);
  const torso = await anchorLocal(page, 'torso');
  const origin: [number, number, number] = [0.18, 1.05, torso[2] + 0.75];
  await setControllerAim(page, 1, origin, torso);
  await waitForState(page, (s) => s.progress.completed.includes('touch'), 6000);
  await page.evaluate(({ torso, origin }) => {
    const mock = (window as any).__XR_MOCK__;
    mock.animate = (t: number) => {
      mock.setControllerAim(1, origin, [torso[0] + 0.06 * Math.sin(t * 0.018), torso[1], torso[2]]);
    };
  }, { torso, origin });
  await waitForState(page, (s) => s.progress.completed.includes('tickle'), 8000);
  await page.evaluate(() => { (window as any).__XR_MOCK__.animate = null; });
  await rayGrabTorso(page);
  await animateControllerAim(page, 1, origin, torso,
    [origin[0], origin[1] + 0.2, origin[2]], [torso[0], torso[1] + 0.2, torso[2]]);
  const lifted = await waitForState(page, (s) => s.pups.carried, 8000);
  await page.evaluate(() => {
    const mock = (window as any).__XR_MOCK__;
    mock.session.dispatchEvent({ type: 'inputsourceschange', removed: [mock.sources[1]], added: [] });
  });
  const released = await waitForState(page, (s) => !s.grab && !s.pups.carried);
  expect(released.pups.falling).toBe(false);
  expect(released.progress.trust).toBeGreaterThanOrEqual(lifted.progress.trust);
  expect((await getXRMock(page)).selecting).toBeNull();
});

test('VR: ошибка входа видна на титуле, повторный вход доступен', async ({ page }) => {
  await bootWithFakeXR(page);
  await page.evaluate(() => { (window as any).__XR_MOCK__.supported = false; });
  await page.click('#btn-vr-title');
  await expect(page.locator('#vr-error')).toBeVisible();
  await expect(page.locator('#vr-error')).toContainText('Не удалось войти в VR');
  await page.evaluate(() => { (window as any).__XR_MOCK__.supported = true; });
  await enterXR(page);
  await expect(page.locator('#vr-error')).toBeEmpty();
});

test('XR room-scale: дверь и колыбель считаются по мировой позиции головы при разных смещениях и повороте', async ({ page }) => {
  test.setTimeout(150_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await bootWithFakeXR(page);
  await enterXR(page);
  await page.evaluate(() => {
    (window as unknown as { __PUPS__: { sleepInCradle: () => void } }).__PUPS__.sleepInCradle();
  });
  await waitForState(page, (s) => s.progress.asleep, 15_000);

  const configure = async (config: {
    rig: [number, number, number];
    yaw: number;
    headLocal: [number, number, number];
    headQuat?: [number, number, number, number];
    controllerOriginWorld: [number, number, number];
    controllerTargetWorld: [number, number, number];
    index?: number;
  }): Promise<void> => {
    await page.evaluate((cfg) => {
      const g = (window as unknown as { __PUPS_GAME__: any }).__PUPS_GAME__;
      const mock = (window as unknown as {
        __XR_MOCK__: {
          setHeadPose: (p: number[], q?: number[]) => void;
          setControllerAim: (i: number, p: number[], t: number[]) => void;
        };
      }).__XR_MOCK__;
      g.playerRig.position.set(cfg.rig[0], cfg.rig[1], cfg.rig[2]);
      g.playerRig.rotation.y = cfg.yaw;
      g.playerRig.updateMatrixWorld(true);
      mock.setHeadPose(cfg.headLocal, cfg.headQuat);
      const origin = g.camera.position.clone().set(...cfg.controllerOriginWorld);
      const target = g.camera.position.clone().set(...cfg.controllerTargetWorld);
      g.playerRig.worldToLocal(origin);
      g.playerRig.worldToLocal(target);
      mock.setControllerAim(cfg.index ?? 0, origin.toArray(), target.toArray());
      // Let WebXRManager consume the new viewer pose in real XR renders.
      g.__xrSkipRender = false;
    }, config);
    await waitXRFrames(page, 2);
    await page.evaluate(() => {
      (window as unknown as { __PUPS_GAME__: { __xrSkipRender: boolean } }).__PUPS_GAME__.__xrSkipRender = true;
    });
    await waitXRFrames(page, 1);
  };
  const hintProjection = () =>
    page.evaluate(() => {
      const g = (window as unknown as { __PUPS_GAME__: any; __PUPS__: any }).__PUPS_GAME__;
      const sprite = g.xrHintSprite;
      if (!sprite) return null;
      const world = g.camera.position.clone();
      sprite.getWorldPosition(world);
      const local = g.camera.worldToLocal(world.clone());
      const ndc = world.clone().project(g.camera);
      return {
        visible: sprite.visible as boolean,
        text: (window as unknown as { __PUPS__: any }).__PUPS__.getState().xrHint as string,
        local: local.toArray() as [number, number, number],
        ndc: ndc.toArray() as [number, number, number],
      };
    });
  const expectHintInView = async (textPart: string): Promise<void> => {
    const view = await hintProjection();
    expect(view).not.toBeNull();
    expect(view!.visible).toBe(true);
    expect(view!.text).toContain(textPart);
    // Camera looks down local -Z: the hint must be in front, not behind or sideways.
    expect(view!.local[2]).toBeLessThan(-0.3);
    expect(Math.abs(view!.ndc[0])).toBeLessThan(0.9);
    expect(Math.abs(view!.ndc[1])).toBeLessThan(0.9);
    expect(view!.ndc[2]).toBeGreaterThan(-1);
    expect(view!.ndc[2]).toBeLessThan(1);
  };
  const yawQuat = (yaw: number): [number, number, number, number] => [0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)];
  const worldHead = (): Promise<[number, number, number]> =>
    page.evaluate(() => {
      const g = (window as unknown as { __PUPS_GAME__: any }).__PUPS_GAME__;
      const p = g.camera.getWorldPosition(g.camera.position.clone());
      return [p.x, p.y, p.z] as [number, number, number];
    });
  const select = async (index = 0): Promise<void> => {
    await sendSelect(page, 'start', index);
    await waitXRFrames(page, 1);
    await sendSelect(page, 'end', index);
    await waitXRFrames(page, 2);
  };

  // Cradle: viewer head is close enough to the cradle, though the rig origin is 0.9 m farther away.
  await configure({
    rig: [-2.9, 0, 0.5],
    yaw: 0,
    headLocal: [0, 1.6, -1.0],
    controllerOriginWorld: [-2.9, 1.25, -0.5],
    controllerTargetWorld: [-2.9, 0.702, -2.35],
  });
  let head = await worldHead();
  expect(head[0]).toBeCloseTo(-2.9, 2);
  expect(head[2]).toBeCloseTo(-0.5, 2);
  await waitForState(page, (s) => s.xrHint?.includes('укрыть') === true, 15_000);
  await expectHintInView('укрыть');

  // Door: same world head (2.55, 1.6, -3.2) with different rig/head offsets and yaw.
  const doorCases: Array<{ rig: [number, number, number]; yaw: number; headLocal: [number, number, number] }> = [
    { rig: [2.55, 0, -2.8], yaw: 0, headLocal: [0, 1.6, -0.4] },
    { rig: [2.55, 0, -3.2], yaw: 0, headLocal: [0, 1.6, 0] },
    { rig: [2.95, 0, -3.2], yaw: Math.PI / 2, headLocal: [0, 1.6, -0.4] },
    { rig: [2.55, 0, -2.8], yaw: Math.PI, headLocal: [0, 1.6, 0.4] },
  ];
  for (const cfg of doorCases) {
    await configure({
      ...cfg,
      // Turn the head so the physical gaze looks along world -Z at the door.
      headQuat: yawQuat(-cfg.yaw),
      controllerOriginWorld: [2.55, 1.25, -3.05],
      controllerTargetWorld: [2.55, 1.25, -3.8],
    });
    head = await worldHead();
    expect(head[0]).toBeCloseTo(2.55, 2);
    expect(head[2]).toBeCloseTo(-3.2, 2);
    await waitForState(page, (s) => s.nearExitDoor === true && s.xrHint?.includes('выйти') === true, 15_000);
    await expectHintInView('выйти');
  }
  // The last configuration actually leaves chapter I while the headset stays on: chapter II starts in XR.
  await select(0);
  await waitForState(
    page,
    (s) => s.nightShift?.active === true && s.nightShift.stage === 'intro' && !s.exitShown && !s.hud.exitOpen && s.xrActive,
    15_000,
  );
  await expectHintInView('закрывается');
  await endXRSession(page);
  await waitForState(page, (s) => !s.xrActive && s.nightShift?.active === true && s.hud.nightMode === true, 15_000);
  await expect(page.locator('#exit-screen')).toBeHidden();
  await expect(page.locator('#ending-screen')).toBeHidden();
  expect(errors).toEqual([]);
});

test('XR: потеря наведённого контроллера не перекрывает подсказку активной руки, для руки — «Щипок»', async ({ page }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await bootWithFakeXR(page);
  await teleportBeforeXR(page);
  await enterXR(page);

  const aimLocal = async (index: number, worldTarget: [number, number, number]): Promise<void> => {
    const base = await playerRigPos(page);
    const local: [number, number, number] = [worldTarget[0] - base[0], worldTarget[1] - base[1], worldTarget[2] - base[2]];
    await setControllerAim(page, index, [0.2, 1.15, -0.15], local);
    await waitXRFrames(page, 2);
  };
  const drawing = await page.evaluate(() => {
    const p = (window as unknown as { __PUPS_GAME__: any }).__PUPS_GAME__.basement.drawingFocus;
    return [p.x, p.y, p.z] as [number, number, number];
  });
  await aimLocal(0, drawing);
  await waitForState(page, (s) => s.xrHint?.includes('Курок — рассмотреть рисунок') === true, 15_000);

  await enableHands(page, 1);
  await waitXRFrames(page, 2);
  const handLocal = await page.evaluate(() => {
    const g = (window as unknown as { __PUPS_GAME__: any }).__PUPS_GAME__;
    const p = g.basement.radioFocus.clone();
    g.playerRig.worldToLocal(p);
    return [p.x, p.y, p.z] as [number, number, number];
  });
  await placeHandTip(page, 1, handLocal);
  await waitXRFrames(page, 2);
  // Controller 0 still wins while alive; disconnect it and the tracked hand's hint must surface.
  await page.evaluate(() => {
    const mock = (window as unknown as { __XR_MOCK__: any }).__XR_MOCK__;
    mock.session.dispatchEvent({ type: 'inputsourceschange', removed: [mock.sources[0]], added: [] });
  });
  const hinted = await waitForState(
    page,
    (s) => s.xrHint?.includes('Щипок') === true && s.xrHint?.includes('запись') === true,
    15_000,
  );
  expect(hinted.xrHint).toBe('Щипок — включить запись');
  expect((await getXRMock(page)).connected[0]).toBe(false);
  expect(errors).toEqual([]);
});

test('XR: панель документа выбирает незаслонённую позицию над столом вблизи и вдали', async ({ page }) => {
  test.setTimeout(150_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await bootWithFakeXR(page);
  await enterXR(page);
  await page.evaluate(() => {
    const g = (window as unknown as { __PUPS_GAME__: any }).__PUPS_GAME__;
    g.playerRig.position.set(0, 0, 0);
    g.playerRig.rotation.y = 0;
    g.playerRig.updateMatrixWorld(true);
  });

  const viewAt = async (head: [number, number, number], target: [number, number, number]): Promise<void> => {
    await page.evaluate(({ head, target }) => {
      const g = (window as unknown as { __PUPS_GAME__: any }).__PUPS_GAME__;
      const mock = (window as unknown as { __XR_MOCK__: any }).__XR_MOCK__;
      const dx = target[0] - head[0];
      const dy = target[1] - head[1];
      const dz = target[2] - head[2];
      const len = Math.hypot(dx, dy, dz) || 1;
      const d = [dx / len, dy / len, dz / len];
      // Rotate (0, 0, -1) onto the gaze direction for the mock viewer pose.
      const vx = 0;
      const vy = 0;
      const vz = -1;
      const crx = vy * d[2] - vz * d[1];
      const cry = vz * d[0] - vx * d[2];
      const crz = vx * d[1] - vy * d[0];
      const dot = vx * d[0] + vy * d[1] + vz * d[2];
      let qx = crx;
      let qy = cry;
      let qz = crz;
      let qw = 1 + dot;
      let ql = Math.hypot(qx, qy, qz, qw);
      if (ql < 1e-6) {
        qx = 1;
        qy = 0;
        qz = 0;
        qw = 0;
        ql = 1;
      }
      mock.setHeadPose(head, [qx / ql, qy / ql, qz / ql, qw / ql]);
      g.__xrSkipRender = false;
    }, { head, target });
    await waitXRFrames(page, 2);
    await page.evaluate(() => {
      (window as unknown as { __PUPS_GAME__: { __xrSkipRender: boolean } }).__PUPS_GAME__.__xrSkipRender = true;
    });
    await waitXRFrames(page, 1);
  };

  const drawing = await page.evaluate(() => {
    const p = (window as unknown as { __PUPS_GAME__: any }).__PUPS_GAME__.basement.drawingFocus;
    return [p.x, p.y, p.z] as [number, number, number];
  });

  const openDrawingAndCheck = async (): Promise<void> => {
    await page.evaluate(() => {
      const g = (window as unknown as { __PUPS_GAME__: any }).__PUPS_GAME__;
      g.xr.panel.close();
      (window as unknown as { __PUPS__: any }).__PUPS__.readDrawing();
    });
    await page.waitForFunction(
      () => {
        const g = (window as unknown as { __PUPS_GAME__: any }).__PUPS_GAME__;
        return g.xr.panel.isOpen && g.xr.panel.activeDocument?.kind === 'drawing' && g.xr.panel.mesh.visible;
      },
      null,
      { timeout: 20_000, polling: 100 },
    );
    await waitXRFrames(page, 2);
    const check = await page.evaluate(() => {
      const g = (window as unknown as { __PUPS_GAME__: any }).__PUPS_GAME__;
      const mesh = g.xr.panel.mesh;
      mesh.updateMatrixWorld(true);
      g.camera.updateMatrixWorld(true);
      const center = mesh.position.clone();
      const camPos = g.camera.getWorldPosition(g.camera.position.clone());
      let blocked = 0;
      let outside = 0;
      for (const lx of [-0.35, 0, 0.35]) {
        for (const ly of [-0.35, 0, 0.35]) {
          const point = center.clone().set(lx, ly, 0);
          mesh.localToWorld(point);
          const rayDir = point.clone().sub(camPos);
          const dist = rayDir.length();
          rayDir.normalize();
          g.raycaster.set(camPos, rayDir);
          g.raycaster.near = 0.01;
          g.raycaster.far = dist - 0.05;
          const hit = g.raycaster
            .intersectObject(g.basement.occluderRoot, true)
            .some((h: any) => h.object?.isMesh && h.object.visible && h.distance < dist - 0.05);
          if (hit) blocked += 1;
          const sampleNdc = point.clone().project(g.camera);
          if (sampleNdc.z < -1 || sampleNdc.z > 1 || Math.abs(sampleNdc.x) > 1 || Math.abs(sampleNdc.y) > 1) {
            outside += 1;
          }
        }
      }
      const local = g.camera.worldToLocal(center.clone());
      const ndc = center.clone().project(g.camera);
      return {
        center: center.toArray() as [number, number, number],
        blocked,
        outside,
        localZ: local.z,
        ndc: ndc.toArray() as [number, number, number],
      };
    });
    expect(check.center[1], 'document panel must be above the tabletop').toBeGreaterThan(0.84);
    expect(check.blocked, 'document center and text samples must be unobstructed').toBe(0);
    expect(check.outside, 'document center and text samples must stay inside the view').toBe(0);
    expect(check.localZ).toBeLessThan(-0.3);
    expect(Math.abs(check.ndc[0])).toBeLessThan(0.95);
    expect(Math.abs(check.ndc[1])).toBeLessThan(0.95);
  };

  // Near the table looking down at the drawing: the old placement landed under the tabletop.
  await viewAt([0.27, 1.6, 0.82], drawing);
  await openDrawingAndCheck();
  // Farther back, same downward gaze at the drawing.
  await viewAt([0.27, 1.6, 1.8], drawing);
  await openDrawingAndCheck();
  expect(errors).toEqual([]);
});

test('XR: записка II у правой стены читается вплотную и с отступом', async ({ page }) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await bootWithFakeXR(page);
  await enterXR(page);
  await page.evaluate(() => {
    const g = (window as unknown as { __PUPS_GAME__: any }).__PUPS_GAME__;
    g.playerRig.position.set(0, 0, 0);
    g.playerRig.rotation.y = 0;
    g.playerRig.updateMatrixWorld(true);
  });
  const notePos = await page.evaluate(() => {
    const n = (window as unknown as { __PUPS_GAME__: any }).__PUPS_GAME__.basement.getNoteById('note2').mesh.position;
    return [n.x, n.y, n.z] as [number, number, number];
  });

  const viewAt = async (head: [number, number, number]): Promise<void> => {
    await page.evaluate(({ head, target }) => {
      const g = (window as unknown as { __PUPS_GAME__: any }).__PUPS_GAME__;
      const mock = (window as unknown as { __XR_MOCK__: any }).__XR_MOCK__;
      const dx = target[0] - head[0];
      const dy = target[1] - head[1];
      const dz = target[2] - head[2];
      const len = Math.hypot(dx, dy, dz) || 1;
      const d = [dx / len, dy / len, dz / len];
      const vx = 0;
      const vy = 0;
      const vz = -1;
      const crx = vy * d[2] - vz * d[1];
      const cry = vz * d[0] - vx * d[2];
      const crz = vx * d[1] - vy * d[0];
      const dot = vx * d[0] + vy * d[1] + vz * d[2];
      let qx = crx;
      let qy = cry;
      let qz = crz;
      let qw = 1 + dot;
      let ql = Math.hypot(qx, qy, qz, qw);
      if (ql < 1e-6) {
        qx = 1;
        qy = 0;
        qz = 0;
        qw = 0;
        ql = 1;
      }
      mock.setHeadPose(head, [qx / ql, qy / ql, qz / ql, qw / ql]);
      g.__xrSkipRender = false;
    }, { head, target: notePos });
    await waitXRFrames(page, 2);
    await page.evaluate(() => {
      (window as unknown as { __PUPS_GAME__: { __xrSkipRender: boolean } }).__PUPS_GAME__.__xrSkipRender = true;
    });
    await waitXRFrames(page, 1);
  };

  const openNoteAndCheck = async () => {
    await page.evaluate(() => {
      const g = (window as unknown as { __PUPS_GAME__: any; __PUPS__: any }).__PUPS_GAME__;
      g.xr.panel.close();
      // Fresh note state so readNote(id) opens the note again from the second viewpoint.
      g.progress.reset();
      g.basement.restoreNotes();
      (window as unknown as { __PUPS__: any }).__PUPS__.readNote('note2');
    });
    await page.waitForFunction(
      () => {
        const g = (window as unknown as { __PUPS_GAME__: any }).__PUPS_GAME__;
        return g.xr.panel.isOpen && g.xr.panel.activeDocument?.id === 'note2' && g.xr.panel.mesh.visible;
      },
      null,
      { timeout: 20_000, polling: 100 },
    );
    await waitXRFrames(page, 2);
    return page.evaluate(() => {
      const g = (window as unknown as { __PUPS_GAME__: any }).__PUPS_GAME__;
      const p = g.xr.panel;
      const mesh = p.mesh;
      mesh.updateMatrixWorld(true);
      g.camera.updateMatrixWorld(true);
      const center = mesh.position.clone();
      const camPos = g.camera.getWorldPosition(g.camera.position.clone());
      let blocked = 0;
      let outside = 0;
      for (const lx of [-0.35, 0, 0.35]) {
        for (const ly of [-0.35, 0, 0.35]) {
          const point = center.clone().set(lx, ly, 0);
          mesh.localToWorld(point);
          const local = g.camera.worldToLocal(point.clone());
          if (local.z > -0.25) outside += 1;
          const ndcSample = point.clone().project(g.camera);
          if (ndcSample.z < -1 || ndcSample.z > 1 || Math.abs(ndcSample.x) > 0.98 || Math.abs(ndcSample.y) > 0.98) {
            outside += 1;
          }
          const rayDir = point.clone().sub(camPos);
          const dist = rayDir.length();
          rayDir.normalize();
          g.raycaster.set(camPos, rayDir);
          g.raycaster.near = 0.01;
          g.raycaster.far = dist - 0.05;
          const hit = g.raycaster
            .intersectObject(g.basement.occluderRoot, true)
            .some((h: any) => h.object?.isMesh && h.object.visible && h.distance < dist - 0.05);
          if (hit) blocked += 1;
        }
      }
      const local = g.camera.worldToLocal(center.clone());
      const ndc = center.clone().project(g.camera);
      const material = mesh.material as { depthTest: boolean };
      const state = (window as unknown as { __PUPS__: any }).__PUPS__.getState();
      return {
        mode: p.placementMode as string,
        depthTest: material.depthTest,
        renderOrder: mesh.renderOrder,
        center: center.toArray() as [number, number, number],
        localZ: local.z,
        ndc: ndc.toArray() as [number, number, number],
        blocked,
        outside,
        title: p.activeDocument?.title as string,
        text: p.activeDocument?.text as string,
        hudNoteOpen: state.hud.noteOpen as boolean,
      };
    });
  };

  const check = (result: Awaited<ReturnType<typeof openNoteAndCheck>>): void => {
    expect(result.title).toContain('Записка II');
    expect(result.text).toContain('отключили свет');
    expect(result.hudNoteOpen).toBe(false);
    expect(result.localZ).toBeLessThan(-0.3);
    expect(Math.abs(result.ndc[0])).toBeLessThan(0.95);
    expect(Math.abs(result.ndc[1])).toBeLessThan(0.95);
    expect(result.outside, 'note center/text samples must be in front and inside the view').toBe(0);
    if (result.mode === 'world') {
      expect(result.depthTest).toBe(true);
      expect(result.blocked).toBe(0);
    } else {
      expect(result.mode).toBe('overlay');
      expect(result.depthTest).toBe(false);
      expect(result.renderOrder).toBeGreaterThan(0);
    }
  };

  // Directly at the right wall: no physical room for a world panel, so it must overlay readably.
  await viewAt([3.95, 1.6, 0.42]);
  const nearWall = await openNoteAndCheck();
  check(nearWall);
  expect(nearWall.mode).toBe('overlay');

  // Stepped back: the note is readable as well (world placement or overlay fallback).
  await viewAt([3.2, 1.6, 0.42]);
  const steppedBack = await openNoteAndCheck();
  check(steppedBack);
  expect(errors).toEqual([]);
});
