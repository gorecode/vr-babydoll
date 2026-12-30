import { expect, Page, test } from '@playwright/test';
import {
  aimAtAnchor,
  aimAtWorld,
  bootGame,
  getState,
  PupsState,
  teleport,
  waitForState,
} from './helpers';

interface LifeState extends PupsState {
  pups: PupsState['pups'] & {
    gaze: [number, number, number];
    gazeTarget: [number, number, number];
    sway: { amount: number; phase: number; bounce: number; step: number };
    breathing: number;
    lifePose: { yawn: number; murmur: number; squint: number };
  };
  tuck: { covered: boolean; progress: number; count: number; pulse: number; aim: boolean };
  life: {
    last: string | null;
    counts: { yawn: number; murmur: number; lamp: number };
    reaction: string | null;
    scheduler: { yawn: number; murmur: number; lamp: number };
  };
}

async function lifeState(page: Page): Promise<LifeState> {
  return (await getState(page)) as LifeState;
}

async function waitLife(
  page: Page,
  predicate: (state: LifeState) => boolean,
  timeout = 45_000,
): Promise<LifeState> {
  const result = await waitForState(page, predicate as (state: PupsState) => boolean, timeout);
  return result as unknown as LifeState;
}

async function snapCradleAndSleep(page: Page): Promise<void> {
  await page.evaluate(() => {
    (window as unknown as { __PUPS__: { sleepInCradle: () => void } }).__PUPS__.sleepInCradle();
  });
}

test.describe('Итерация 8: жизнь Пупса и ритуал одеяла', () => {
  test('взгляд на камеру во время переноски, ручная поза головы и покачивание при ходьбе', async ({ page }) => {
    test.setTimeout(300_000);
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await bootGame(page);
    await teleport(page, 0, 0.92, 0, -0.5);

    // Bend the left arm first: the pose must survive carrying and walking.
    await page.evaluate(() => {
      const g = (window as unknown as { __PUPS_GAME__: any }).__PUPS_GAME__;
      g.pups.debugBendLimb('armL', 0.025, 0.035, 0.012);
    });
    let state = await getState(page);
    expect(state.pups.limbs.armL.ik).toBe(true);
    expect(state.pups.limbs.armL.target).not.toBeNull();

    const torso = await aimAtAnchor(page, 'torso');
    await page.mouse.move(torso.x, torso.y, { steps: 4 });
    await waitForState(page, (s) => s.hoverAnchor === 'torso' || s.hoverAnchor === 'head' || s.hoverAnchor !== null, 20_000);
    await page.mouse.down();
    for (let i = 1; i <= 9; i += 1) {
      await page.mouse.move(torso.x, torso.y - i * 10, { steps: 1 });
      await page.waitForTimeout(70);
    }
    await waitForState(page, (s) => s.pups.carried && s.grab?.lifted === true, 30_000);

    // Preserve a manual head pose while the gaze follows the camera.
    await page.evaluate(() => {
      const g = (window as unknown as { __PUPS_GAME__: any }).__PUPS_GAME__;
      g.pups.debugSetHead(0.2, 0.15, 0);
    });
    state = await waitForState(
      page,
      (s) => {
        const ls = s as LifeState;
        const gaze = Math.hypot(ls.pups.gaze[0], ls.pups.gaze[1], ls.pups.gaze[2]);
        const target = Math.hypot(ls.pups.gazeTarget[0], ls.pups.gazeTarget[1], ls.pups.gazeTarget[2]);
        return (
          gaze > 0.04 &&
          target > 0.04 &&
          Math.abs(ls.pups.headEuler[0] - 0.2) < 0.06 &&
          Math.abs(ls.pups.headEuler[1] - 0.15) < 0.06
        );
      },
      45_000,
    );
    const ls = state as LifeState;
    expect(Math.abs(ls.pups.headEuler[0] - 0.2)).toBeLessThan(0.06);
    expect(Math.abs(ls.pups.headEuler[1] - 0.15)).toBeLessThan(0.06);

    // Walk sideways while carrying: the doll should sway and bounce gently.
    const targetBeforeWalk = ls.pups.limbs.armL.target;
    expect(targetBeforeWalk).not.toBeNull();
    await page.keyboard.down('KeyD');
    state = await waitForState(
      page,
      (s) => {
        const sw = (s as LifeState).pups.sway;
        return sw.amount > 0.12 && sw.phase > 0.25;
      },
      45_000,
    );
    await page.keyboard.up('KeyD');
    const sway = (state as LifeState).pups.sway;
    expect(Math.abs(sway.bounce)).toBeLessThan(0.03);
    expect(state.pups.limbs.armL.ik, 'IK bend pose keeps its target while walking with Pups').toBe(true);
    for (let i = 0; i < 3; i += 1) {
      // Root-local IK target round-trips through world space; allow sub-0.1 mm
      // float drift while still catching a reset or lost manual pose (cm scale).
      expect(state.pups.limbs.armL.target![i]).toBeCloseTo(targetBeforeWalk![i], 4);
    }

    // Stop moving: the carry sway settles back down.
    await waitForState(page, (s) => (s as LifeState).pups.sway.amount < 0.08, 45_000);

    await page.mouse.up();
    await waitForState(page, (s) => !s.pups.carried && s.grab === null, 20_000);
    expect(errors).toEqual([]);
  });

  test('редкие реакции (зевота, бормотание, лампа) и спокойное дыхание во сне', async ({ page }) => {
    test.setTimeout(240_000);
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await bootGame(page);

    await page.evaluate(() => {
      (window as unknown as { __PUPS__: { triggerLifeReaction: (kind: string) => void } }).__PUPS__.triggerLifeReaction('yawn');
    });
    let state = await waitForState(
      page,
      (s) => {
        const ls = s as LifeState;
        return ls.life.last === 'yawn' && ls.life.counts.yawn === 1 && ls.pups.reaction === 'yawn' && ls.pups.lifePose.yawn > 0.05;
      },
      20_000,
    );
    expect((state as LifeState).life.reaction).toBe('yawn');

    await page.evaluate(() => {
      (window as unknown as { __PUPS__: { triggerLifeReaction: (kind: string) => void } }).__PUPS__.triggerLifeReaction('murmur');
    });
    state = await waitForState(
      page,
      (s) => {
        const ls = s as LifeState;
        return ls.life.last === 'murmur' && ls.life.counts.murmur === 1 && ls.pups.reaction === 'murmur' && ls.pups.lifePose.murmur > 0.05;
      },
      20_000,
    );
    expect((state as LifeState).life.counts.murmur).toBe(1);

    await page.evaluate(() => {
      (window as unknown as { __PUPS__: { triggerLifeReaction: (kind: string) => void } }).__PUPS__.triggerLifeReaction('lamp');
    });
    await waitForState(
      page,
      (s) => {
        const ls = s as LifeState;
        return ls.life.last === 'lamp' && ls.life.counts.lamp === 1 && ls.pups.reaction === 'squint' && ls.pups.lifePose.squint > 0.05;
      },
      20_000,
    );

    // The blanket runtime mesh exists and the doll sleeps with calm visible breathing.
    const hasBlanket = await page.evaluate(() => {
      const g = (window as unknown as { __PUPS_GAME__: any }).__PUPS_GAME__;
      return !!g.scene.getObjectByName('Cradle_Blanket_Runtime');
    });
    expect(hasBlanket).toBe(true);

    await snapCradleAndSleep(page);
    state = await waitForState(page, (s) => s.pups.asleep && (s as LifeState).pups.breathing > 0.15, 20_000);
    const b1 = (state as LifeState).pups.breathing;
    const state2 = (await waitForState(
      page,
      (s, arg) => Math.abs((s as LifeState).pups.breathing - Number(arg)) > 0.01,
      45_000,
      b1,
    )) as LifeState;
    expect(state2.pups.breathing).toBeGreaterThanOrEqual(0);
    expect(state2.pups.breathing).toBeLessThanOrEqual(1);
    expect(Math.abs(state2.pups.breathing - b1)).toBeGreaterThan(0.005);

    // Reactions are refused while asleep.
    const refused = await page.evaluate(() => {
      const g = (window as unknown as { __PUPS_GAME__: any }).__PUPS_GAME__;
      return g.pups.reactLife('yawn');
    });
    expect(refused).toBe(false);
    expect((await lifeState(page)).pups.reaction).not.toBe('yawn');
    expect(errors).toEqual([]);
  });

  test('одеяло: укрыть во время отсчёта, финал не задержан, в эпилоге можно поправить и сбросить', async ({ page }) => {
    test.setTimeout(360_000);
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await bootGame(page);
    await snapCradleAndSleep(page);
    await teleport(page, -2.9, -1.5, 0, -0.4);

    let state = await lifeState(page);
    expect(state.progress.asleep).toBe(true);
    expect(state.tuck.covered).toBe(false);
    expect(state.tuck.count).toBe(0);
    const countdownBefore = await page.evaluate(() => (window as unknown as { __PUPS_GAME__: any }).__PUPS_GAME__.endingCountdown);
    expect(countdownBefore).toBeGreaterThan(4.5);

    await page.keyboard.press('KeyE');
    state = await waitLife(page, (s) => s.tuck.covered && s.tuck.count === 1, 20_000);
    const countdownAfter = await page.evaluate(() => (window as unknown as { __PUPS_GAME__: any }).__PUPS_GAME__.endingCountdown);
    expect(countdownAfter, 'tucking must not reset or delay the 5.2 s countdown').toBeLessThanOrEqual(countdownBefore);
    expect(countdownAfter).toBeGreaterThan(0);
    await waitLife(page, (s) => s.tuck.progress > 0.15, 20_000);
    const trustAfterFirstTuck = (await lifeState(page)).progress.trust;

    // Even after several tucks in the epilogue there is no trust farming.
    await page.evaluate(() => {
      const g = (window as unknown as { __PUPS_GAME__: any }).__PUPS_GAME__;
      g.endingCountdown = 0.15;
    });
    await waitForState(page, (s) => s.endingShown === true && s.hud.endingOpen === true, 20_000);
    await expect(page.locator('#ending-screen')).toBeVisible();
    await expect(page.locator('#ending-title')).toHaveText('Пупс уснул');
    state = await lifeState(page);
    expect(state.tuck.covered).toBe(true);
    expect(state.tuck.count).toBe(1);

    await page.click('#btn-ending-stay');
    await waitForState(page, (s) => s.epilogue === true, 20_000);
    await teleport(page, -2.9, -1.5, 0, -0.4);
    await aimAtWorld(page, -2.9, 0.7, -2.35);
    await waitForState(page, (s) => s.hud.prompt.includes('одеяло'), 20_000);

    // Repeat with E in the epilogue.
    await page.keyboard.press('KeyE');
    state = await waitLife(page, (s) => s.tuck.count === 2 && s.tuck.pulse > 0.1, 20_000);
    expect(state.progress.trust).toBe(trustAfterFirstTuck);
    expect(state.tuck.covered).toBe(true);

    // Repeat with a mouse click aimed at the blanket.
    await aimAtWorld(page, -2.9, 0.7, -2.35);
    await waitLife(page, (s) => s.tuck.aim === true, 20_000);
    const target = await page.evaluate(() => {
      return (window as unknown as { __PUPS__: { projectPoint: (x: number, y: number, z: number) => { x: number; y: number; visible: boolean } } }).__PUPS__.projectPoint(-2.9, 0.7, -2.35);
    });
    expect(target.visible).toBe(true);
    await page.mouse.move(target.x, target.y, { steps: 4 });
    await page.waitForTimeout(150);
    await page.mouse.down();
    await page.mouse.up();
    state = await waitLife(page, (s) => s.tuck.count === 3, 20_000);
    expect(state.progress.trust).toBe(trustAfterFirstTuck);

    // Restart resets the ritual and the blanket folds back.
    await page.keyboard.press('Escape');
    await page.click('#btn-restart');
    state = await waitLife(
      page,
      (s) =>
        s.phase === 'playing' &&
        s.progress.trust === 40 &&
        !s.tuck.covered &&
        s.tuck.count === 0 &&
        s.tuck.progress === 0 &&
        !s.pups.asleep,
      20_000,
    );
    expect(state.epilogue).toBe(false);
    expect(errors).toEqual([]);
  });

  test('взгляд гаснет, когда Пупс засыпает', async ({ page }) => {
    test.setTimeout(240_000);
    await bootGame(page);
    await teleport(page, 0, 0.92, 0, -0.5);
    const torso = await aimAtAnchor(page, 'torso');
    await page.mouse.move(torso.x, torso.y, { steps: 4 });
    await waitForState(page, (s) => s.hoverAnchor !== null, 20_000);
    await page.mouse.down();
    for (let i = 1; i <= 8; i += 1) {
      await page.mouse.move(torso.x, torso.y - i * 10, { steps: 1 });
      await page.waitForTimeout(70);
    }
    await waitForState(page, (s) => s.pups.carried, 30_000);
    await waitForState(
      page,
      (s) => Math.hypot(...(s as LifeState).pups.gaze) > 0.03 || Math.hypot(...(s as LifeState).pups.gazeTarget) > 0.03,
      45_000,
    );
    await page.mouse.up();
    await waitForState(page, (s) => !s.pups.carried, 20_000);
    await snapCradleAndSleep(page);
    const state = await waitForState(
      page,
      (s) => {
        const ls = s as LifeState;
        return (
          s.pups.asleep &&
          Math.hypot(...ls.pups.gaze) < 0.005 &&
          Math.hypot(...ls.pups.gazeTarget) < 0.005
        );
      },
      20_000,
    );
    expect((state as LifeState).pups.gaze[0]).toBe(0);
  });
});

test.describe('Итерация 8: одеяло в сенсорном режиме', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

  test('тап по колыбели укрывает и поправляет одеяло', async ({ page }) => {
    test.setTimeout(240_000);
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto('/?quality=low&touch=1&autostart=1', { waitUntil: 'domcontentloaded' });
    await waitForState(page, (s) => s.phase === 'playing', 90_000);
    await page.waitForTimeout(600);
    await snapCradleAndSleep(page);
    await teleport(page, -2.9, -1.5, 0, -0.4);
    await aimAtWorld(page, -2.9, 0.7, -2.35);
    const point = await page.evaluate(() => {
      return (window as unknown as { __PUPS__: { projectPoint: (x: number, y: number, z: number) => { x: number; y: number; visible: boolean } } }).__PUPS__.projectPoint(-2.9, 0.7, -2.35);
    });
    expect(point.visible).toBe(true);
    await page.touchscreen.tap(point.x, point.y);
    await waitForState(page, (s) => (s as LifeState).tuck.covered && (s as LifeState).tuck.count === 1, 20_000);
    await page.touchscreen.tap(point.x, point.y);
    const state = await waitLife(page, (s) => s.tuck.count === 2, 20_000);
    expect(state.tuck.covered).toBe(true);
    expect(errors).toEqual([]);
  });
});
