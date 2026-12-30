import { CDPSession, expect, Page, test } from '@playwright/test';
import {
  aimAtAnchor,
  aimAtWorld,
  bootGame,
  bootIntoNightShift,
  completePeepholeArc,
  focusNightTarget,
  getState,
  lookAtWorld,
  mouseLookTo,
  playNightShiftOutcome,
  playNightShiftToChoice,
  playNightShiftToPatrol,
  pressNightKey,
  projectAnchor,
  restartFromExit,
  stroke,
  teleport,
  waitForState,
  waitNightOutcome,
  waitNightStage,
  waitNightTime,
  walkPath,
  walkWithKeys,
} from './helpers';

test.setTimeout(600_000);

test('полный тёплый прогон от титула обычным вводом', async ({ page }) => {
  test.setTimeout(900_000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });

  // Start from the title screen with an ordinary click.
  await page.goto('/?quality=low', { waitUntil: 'domcontentloaded' });
  await waitForState(page, (s) => s.phase === 'title', 90_000);
  await expect(page.locator('#btn-start')).toBeVisible();
  await page.click('#btn-start');
  await waitForState(page, (s) => s.phase === 'playing', 30_000);
  const boot = await getState(page);
  expect(boot.pups.usingFallback).toBe(false);
  expect(boot.basement.usingFallback).toBe(false);
  expect(boot.hands.loaded).toBe(true);

  // ── Chapter I via real mouse/keyboard interactions ──
  await teleport(page, 0, 0.92, 0, -0.5);
  await page.waitForTimeout(400);
  let torso = await aimAtAnchor(page, 'torso');
  await page.mouse.move(torso.x, torso.y, { steps: 6 });
  let state = await waitForState(page, (s) => s.progress.completed.includes('touch'), 30_000);
  expect(state.progress.trust).toBeGreaterThanOrEqual(42);

  torso = await projectAnchor(page, 'torso');
  for (let i = 0; i < 24 && !(await getState(page)).progress.completed.includes('tickle'); i += 1) {
    await page.mouse.move(torso.x + (i % 2 === 0 ? 22 : -22), torso.y + ((i % 3) - 1) * 3, { steps: 2 });
    await page.waitForTimeout(45);
  }
  await waitForState(page, (s) => s.progress.completed.includes('tickle'), 30_000);

  torso = await projectAnchor(page, 'torso');
  await page.mouse.move(torso.x, torso.y, { steps: 4 });
  await page.waitForTimeout(250);
  await page.mouse.down();
  for (let i = 1; i <= 9; i += 1) {
    await page.mouse.move(torso.x, torso.y - i * 10, { steps: 1 });
    await page.waitForTimeout(55);
  }
  await waitForState(page, (s) => s.pups.carried && s.grab?.lifted === true, 20_000);
  await page.waitForTimeout(500);
  const cx = torso.x;
  const cy = torso.y - 90;
  for (let k = 0; k < 5 && !(await getState(page)).progress.completed.includes('hold'); k += 1) {
    for (let i = 1; i <= 5; i += 1) {
      await page.mouse.move(cx + (k % 2 === 0 ? 1 : -1) * i * 14, cy, { steps: 1 });
      await page.waitForTimeout(55);
    }
    for (let i = 5; i >= 1; i -= 1) {
      await page.mouse.move(cx + (k % 2 === 0 ? 1 : -1) * i * 14, cy, { steps: 1 });
      await page.waitForTimeout(55);
    }
  }
  await waitForState(page, (s) => s.progress.completed.includes('hold'), 30_000);

  await teleport(page, -2.9, -1.5, 0, -0.5);
  await aimAtWorld(page, -2.9, 0.82, -2.4);
  await waitForState(
    page,
    (s) => s.pups.carried && Math.hypot(s.pups.position[0] + 2.9, s.pups.position[2] + 2.4) < 0.5,
    20_000,
  );
  await page.waitForTimeout(350);
  await page.mouse.up();
  await waitForState(page, (s) => s.progress.inCradle && s.progress.completed.includes('cradle'), 20_000);

  let head = await aimAtAnchor(page, 'head');
  await page.mouse.move(head.x, head.y, { steps: 5 });
  await page.waitForTimeout(400);
  for (let round = 0; round < 160; round += 1) {
    if (round > 0 && round % 8 === 0) {
      head = await aimAtAnchor(page, 'head');
      await page.mouse.move(head.x, head.y, { steps: 3 });
      await page.waitForTimeout(120);
    }
    await stroke(page, head.x, head.y, 16, 4, 6, 55, round * 0.7);
    if ((await getState(page)).progress.asleep) break;
  }
  state = await waitForState(page, (s) => s.progress.asleep && s.progress.lullabyProgress === 1, 60_000);
  expect(state.progress.endingVariant).toBe('warm');
  await waitForState(page, (s) => s.endingShown, 150_000);
  await expect(page.locator('#ending-screen')).toBeVisible();
  await page.click('#btn-ending-stay');
  await waitForState(page, (s) => s.epilogue === true, 20_000);

  // Walk from the cradle to the door using real mouse look + WASD.
  await walkPath(page, [[-1.2, -1.6], [1.5, -1.8]], { patrolAware: false });
  await walkWithKeys(page, 2.55, -3.05, { tolerance: 0.12, patrolAware: false });
  await waitForState(page, (s) => s.nearExitDoor === true, 20_000);
  await pressNightKey(page);
  await waitForState(
    page,
    (s) => s.nightShift?.active === true && s.nightShift.stage === 'intro' && s.exitShown === false,
    20_000,
  );
  await expect(page.locator('#night-false')).toBeVisible();
  await waitForState(page, (s) => s.nightShift?.stageTime !== undefined && (s.nightShift?.stageTime ?? 0) >= 3.1, 30_000);
  await expect(page.locator('#night-false')).toBeHidden();
  await expect(page.locator('#exit-screen')).toBeHidden();

  // ── Chapter II warm run via real input: walk, E, receipt, patrol, knocks ──
  await waitNightStage(page, 'receipt');
  await walkPath(page, [[2.6, 1.1], [0, 1.15]]);
  await pressNightKey(page);
  await waitForState(page, (s) => s.hud.nightReceiptOpen === true, 20_000);
  await expect(page.locator('#night-receipt-modal')).toBeVisible();
  await pressNightKey(page);
  await waitNightStage(page, 'left');

  await walkWithKeys(page, -0.21, 0.9);
  await pressNightKey(page);
  await waitNightStage(page, 'peg');
  await walkPath(page, [[-1.2, 0.9], [-2.1, -1.0]]);
  await pressNightKey(page);
  await waitNightStage(page, 'clip');
  await walkPath(page, [[-1.2, 0.9], [-0.2, 0.9]]);
  await pressNightKey(page);
  await waitNightStage(page, 'right');
  await walkWithKeys(page, 0.21, 0.9);
  await pressNightKey(page);
  await waitNightStage(page, 'audit');
  await waitNightStage(page, 'choice', 60_000);

  await walkWithKeys(page, 1.2, 0.9);
  await walkWithKeys(page, 2.55, -3.05, { tolerance: 0.12, patrolAware: false });
  await pressNightKey(page);
  await waitNightStage(page, 'knocks');
  await waitNightTime(page, 0.72);
  await pressNightKey(page);
  await waitNightTime(page, 0.72);
  await pressNightKey(page);
  await waitNightStage(page, 'hush');
  await waitNightStage(page, 'knocks');
  await waitNightTime(page, 0.2);
  await pressNightKey(page);
  await waitNightStage(page, 'landing');

  // ── Chapter III via ordinary input: quiet 4th knock hook, peephole, mirror, recorder ──
  await waitForState(
    page,
    (s) => s.peephole?.active === true && s.peephole.stage === 'silence',
    30_000,
  );
  await waitForState(page, (s) => s.peephole?.stage === 'ready', 45_000);
  await expect(page.locator('#peephole-action-look')).toHaveText('Посмотреть');
  await pressNightKey(page);
  await waitForState(page, (s) => s.peephole?.stage === 'intro', 15_000);
  await expect(page.locator('#peephole-view')).toBeVisible();
  await expect(page.locator('#peephole-date')).toHaveText('32 МАЯ');
  await expect(page.locator('#peephole-announcement')).toContainText('НЕ ОТКРЫВАЙТЕ СЕБЕ. САМИ ОТКРОЮТ');
  await page.waitForTimeout(700);
  await page.screenshot({ path: 'test-results/peephole-hall-warm.png', animations: 'disabled' });
  await waitForState(page, (s) => s.peephole?.stage === 'task', 45_000);
  await expect(page.locator('#peephole-view')).toBeHidden();
  await expect(page.locator('#objective-title')).toHaveText('Убедитесь, что вы снаружи');
  await expect(page.locator('#peephole-action-record')).toBeVisible();
  await expect(page.locator('#peephole-action-mirror')).toBeVisible();

  // Raise the portable mirror, walk to the recorder, lower it and record the knock.
  await page.locator('#peephole-action-mirror').click();
  await waitForState(page, (s) => s.peephole?.mirrorHeld === true, 10_000);
  await expect(page.locator('#peephole-mirror')).toBeVisible();
  await walkPath(page, [[2.3, 0.9], [1.35, 1.5]], { patrolAware: false });
  await expect(page.locator('#peephole-action-record')).toBeVisible();
  await page.locator('#peephole-action-mirror').click();
  await waitForState(page, (s) => s.peephole?.mirrorHeld === false, 10_000);
  await pressNightKey(page);
  await waitForState(page, (s) => s.peephole?.rhythmRecorded === true, 15_000);
  await expect(page.locator('#objective-hint')).toContainText('Вернись к глазку');
  await page.locator('#peephole-action-mirror').click();
  await waitForState(page, (s) => s.peephole?.mirrorHeld === true, 10_000);
  await walkWithKeys(page, 2.3, 0.9, { patrolAware: false });
  await walkWithKeys(page, 2.55, -3.05, { tolerance: 0.12, patrolAware: false });
  await pressNightKey(page);
  await waitForState(page, (s) => s.peephole?.stage === 'resolution', 15_000);
  await waitForState(page, (s) => s.peephole?.resolutionPhase === 'who', 20_000);
  await expect(page.locator('#night-subtitle')).toContainText('Кто там?');
  await waitForState(page, (s) => s.peephole?.resolutionPhase === 'eye', 15_000);
  await expect(page.locator('#peephole-view')).toBeVisible();
  await waitForState(page, (s) => s.peephole?.resolutionPhase === 'reverse', 15_000);
  await expect(page.locator('#peephole-reverse')).toBeVisible();
  await expect(page.locator('#peephole-exit-check')).toContainText(
    'DeepSeek. Выход выполнен. Вышел 1 из 1. В подвале осталось 1 из 1',
  );
  await page.screenshot({ path: 'test-results/peephole-reverse-warm.png', animations: 'disabled' });
  await waitForState(page, (s) => s.peephole?.resolutionPhase === 'knock', 15_000);
  await expect(page.locator('#night-subtitle')).toContainText('Тихий стук твоим ритмом');
  await waitForState(page, (s) => s.peephole?.active === false && s.peephole?.stage === 'done', 30_000);
  await expect(page.locator('#peephole-reverse')).toBeHidden();
  await expect(page.locator('#objective-title')).toHaveText('Ответный стук');
  await waitForState(page, (s) => (s.nightShift?.landingTimer ?? 0) >= 3.6, 30_000);
  await page.screenshot({ path: 'test-results/night-warm-landing.png', animations: 'disabled' });
  await waitNightStage(page, 'done', 60_000);
  await waitNightOutcome(page, 30_000);

  await expect(page.locator('#exit-screen')).toBeVisible();
  await expect(page.locator('#exit-kicker')).toContainText('Тёплый финал');
  await expect(page.locator('#exit-title')).toHaveText('Ты вышел из подвала');
  await expect(page.locator('#exit-text')).toContainText('луком');
  await expect(page.locator('#exit-afterword')).toContainText('Руки заберёшь после четырёх');
  await expect(page.locator('#exit-night-summary')).toContainText('Тёплый финал');
  await expect(page.locator('#exit-night-summary')).toContainText('Глава II:');
  await expect(page.locator('#exit-night-summary')).toContainText('укрытий: 0');
  await page.screenshot({ path: 'test-results/night-warm-exit.png', animations: 'disabled' });

  // Restart clears every chapter II resource and returns the basement.
  const beforeRestart = await getState(page);
  expect(beforeRestart.nightShift?.outcome).toBe('warm');
  await restartFromExit(page);
  const reset = await getState(page);
  expect(reset.hud.exitOpen).toBe(false);
  expect(reset.nightScene?.visible).toBe(false);
  expect(reset.peephole?.active).toBe(false);
  expect(reset.peepholeScene?.visible).toBe(false);
  expect(reset.hud.peepholeOpen).toBe(false);
  expect(reset.hud.nightMode).toBe(false);
  expect(reset.epilogue).toBe(false);
  expect(reset.exitShown).toBe(false);
  await waitForState(page, (s) => s.basement.doorProgress < 0.05, 20_000);
  expect(reset.hud.nightReceiptOpen).toBe(false);
  await expect(page.locator('#exit-screen')).toBeHidden();
  await expect(page.locator('#hud')).toBeVisible();
  expect(errors).toEqual([]);
});

test('патруль: провал, ковёр, сброс, второй провал, автоторможение и продолжение при mute', async ({ page }) => {
  test.setTimeout(420_000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await bootIntoNightShift(page, 'warm');
  await page.keyboard.press('KeyM');
  await waitForState(page, (s) => s.muted === true, 10_000);
  await playNightShiftToPatrol(page);
  await focusNightTarget(page, 'left-hand');
  await expect(page.locator('#night-action-left-hand')).toBeVisible();

  // First failure: movement during the check.
  await waitForState(page, (s) => s.nightShift?.patrolPhase === 'check', 30_000);
  await page.keyboard.down('KeyW');
  let state = await waitForState(page, (s) => s.nightShift?.covered === true, 15_000);
  await page.keyboard.up('KeyW');
  expect(state.nightShift?.failures).toBe(1);
  expect(state.nightShift?.autoBrake).toBe(false);
  expect(state.nightShift?.stage).toBe('left');
  expect(state.nightScene?.rugVisible).toBe(true);
  await expect(page.locator('#night-action-cover')).toBeVisible();
  await expect(page.locator('#night-subtitle')).toContainText('Вам удобно');
  await page.screenshot({ path: 'test-results/night-patrol-covered.png', animations: 'disabled' });

  // Action clears the rug early and returns to the same stage with a fresh cycle.
  await pressNightKey(page);
  await waitForState(page, (s) => s.nightShift?.covered === false, 10_000);
  state = await getState(page);
  expect(state.nightShift?.stage).toBe('left');
  expect(state.nightShift?.failures).toBe(1);
  expect(state.nightShift?.assists).toBe(0);

  // Second failure on the same stage enables the auto-brake.
  await waitForState(page, (s) => s.nightShift?.patrolPhase === 'check', 30_000);
  await page.keyboard.down('KeyW');
  state = await waitForState(page, (s) => s.nightShift?.covered === true, 15_000);
  await page.keyboard.up('KeyW');
  expect(state.nightShift?.failures).toBe(2);
  expect(state.nightShift?.autoBrake).toBe(true);
  expect(state.nightShift?.assists).toBe(1);
  await expect(page.locator('#night-alert-text')).toContainText('Няня придерживает тебя');
  await pressNightKey(page);
  await waitForState(page, (s) => s.nightShift?.covered === false, 10_000);

  // With the auto-brake, movement during the next check no longer fails.
  await waitForState(page, (s) => s.nightShift?.patrolPhase === 'check', 30_000);
  await page.keyboard.down('KeyW');
  await page.waitForTimeout(650);
  await expect(page.locator('#night-alert-text')).toContainText('Няня придерживает тебя');
  await waitForState(page, (s) => s.nightShift?.patrolPhase === 'walk', 20_000);
  await page.keyboard.up('KeyW');
  state = await getState(page);
  expect(state.nightShift?.covered).toBe(false);
  expect(state.nightShift?.failures).toBe(2);
  expect(state.nightShift?.stage).toBe('left');

  // Progress is kept: the stage action still works after the assists.
  await focusNightTarget(page, 'left-hand');
  await pressNightKey(page);
  await waitNightStage(page, 'peg');
  expect(errors).toEqual([]);
});

test('горькая ветка: перчатка в hush, ковёр, повтор hush и горькая площадка', async ({ page }) => {
  test.setTimeout(420_000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await bootIntoNightShift(page, 'bitter');
  const start = await getState(page);
  expect(start.nightShift?.variant).toBe('bitter');
  expect(start.nightShift?.chapter1?.variant).toBe('bitter');
  await playNightShiftToChoice(page);

  await focusNightTarget(page, 'door');
  await pressNightKey(page);
  await waitNightStage(page, 'knocks');
  await waitNightTime(page, 0.72);
  await pressNightKey(page);
  await waitNightTime(page, 0.72);
  await pressNightKey(page);
  await waitNightStage(page, 'hush');
  await waitForState(page, (s) => s.nightShift?.hushWarning === true, 20_000);
  await expect(page.locator('#night-alert-text')).toContainText('Перчатка шевелится');

  // Moving during the warning covers the player and repeats hush, keeping two knocks.
  await page.keyboard.down('KeyW');
  let state = await waitForState(page, (s) => s.nightShift?.covered === true, 15_000);
  await page.keyboard.up('KeyW');
  await page.screenshot({ path: 'test-results/night-bitter-hush-covered.png', animations: 'disabled' });
  expect(state.nightShift?.failures).toBe(1);
  expect(state.nightShift?.knocks).toBe(2);
  expect(state.nightShift?.stage).toBe('hush');
  expect(state.nightShift?.hushWarning).toBe(false);
  await pressNightKey(page);
  await waitForState(page, (s) => s.nightShift?.covered === false, 10_000);
  state = await getState(page);
  expect(state.nightShift?.stage).toBe('hush');
  expect(state.nightShift?.knocks).toBe(2);

  // Stay still through the repeated hush, then make the third knock.
  await waitNightStage(page, 'knocks', 30_000);
  state = await getState(page);
  expect(state.nightShift?.knocks).toBe(2);
  await waitNightTime(page, 0.2);
  await pressNightKey(page);
  await waitNightStage(page, 'landing');
  await completePeepholeArc(page, {
    onReverse: async () => {
      await expect(page.locator('#peephole-reverse')).toBeVisible();
      await expect(page.locator('#peephole-exit-check')).toContainText(
        'DeepSeek. Выход выполнен. Вышел 1 из 1. В подвале осталось 1 из 1',
      );
      await page.screenshot({ path: 'test-results/peephole-reverse-bitter.png', animations: 'disabled' });
    },
  });
  state = await getState(page);
  expect(state.peephole?.variant).toBe('bitter');
  expect(state.peephole?.active).toBe(false);
  await waitForState(page, (s) => (s.nightShift?.landingTimer ?? 0) >= 3.8, 30_000);
  state = await getState(page);
  expect(state.nightScene?.portalVisible).toBe(true);
  await expect(page.locator('#night-subtitle')).toContainText('Дверь открывается');
  await page.screenshot({ path: 'test-results/night-bitter-landing.png', animations: 'disabled' });
  await waitNightStage(page, 'done', 60_000);
  await waitNightOutcome(page, 30_000);
  await expect(page.locator('#exit-kicker')).toContainText('Горький финал');
  await expect(page.locator('#exit-text')).toContainText('ботинок');
  await expect(page.locator('#exit-text')).toContainText('ЭТИ ДВЕ ЗАБРАЛИ РОДИТЕЛИ');
  await expect(page.locator('#exit-afterword')).toContainText('На улице тебя уже встречают');
  await expect(page.locator('#exit-night-summary')).toContainText('Горький финал');
  await page.screenshot({ path: 'test-results/night-bitter-exit.png', animations: 'disabled' });
  await restartFromExit(page);
  const reset = await getState(page);
  expect(reset.nightShift?.active).toBe(false);
  expect(reset.nightShift?.outcome).toBe(null);
  expect(errors).toEqual([]);
});

test('секрет: «А ты?», вторая кисть, ковёр, посадка Пупса и достижение', async ({ page }) => {
  test.setTimeout(420_000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await bootIntoNightShift(page, 'warm');
  await playNightShiftToChoice(page);
  expect((await getState(page)).nightShift?.availableTargets).toEqual(expect.arrayContaining(['secret', 'door']));

  await focusNightTarget(page, 'secret');
  await pressNightKey(page);
  const chosen = await waitNightStage(page, 'secret');
  expect(chosen.nightShift?.choice).toBe('secret');
  expect(chosen.nightShift?.knocks).toBe(0);
  await waitForState(page, (s) => (s.nightShift?.secretTime ?? 0) >= 4.7, 20_000);
  let state = await getState(page);
  expect(state.nightScene?.secondHandVisible).toBe(true);
  expect(state.nightScene?.secretVisible).toBe(true);
  expect(state.nightScene?.portalVisible).toBe(false);
  expect(state.nightShift?.subtitle).toContain('манжет');
  await page.screenshot({ path: 'test-results/night-secret-cover.png', animations: 'disabled' });
  await waitForState(page, (s) => (s.nightShift?.secretTime ?? 0) >= 10.2, 20_000);
  state = await getState(page);
  expect(state.nightShift?.stage).toBe('secret');
  await page.screenshot({ path: 'test-results/night-secret-pups.png', animations: 'disabled' });
  await waitNightStage(page, 'done', 30_000);
  await waitNightOutcome(page, 20_000);
  await expect(page.locator('#exit-kicker')).toContainText('Секретный финал');
  await expect(page.locator('#exit-night-summary')).toContainText('Уложил разработчика');
  const afterword = await page.locator('#exit-afterword').textContent();
  expect(afterword).toContain('Уложил разработчика');
  expect(afterword).not.toContain('Ты ушёл тихо');
  await expect(page.locator('#exit-title')).toHaveText('Тихий час для всех');
  await page.screenshot({ path: 'test-results/night-secret-exit.png', animations: 'disabled' });
  await restartFromExit(page);
  expect(errors).toEqual([]);
});

test('фото, пауза, справка, потеря фокуса и mute останавливают часы главы II', async ({ page }) => {
  test.setTimeout(260_000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await bootIntoNightShift(page, 'warm');
  await waitNightStage(page, 'lesson', 30_000);

  // Photo mode: HUD/player hands hidden, world gloves and Nanny stay in frame, timers and movement blocked.
  await page.keyboard.press('KeyP');
  await waitForState(page, (s) => s.photoMode === true, 10_000);
  await expect(page.locator('#photo-ui')).toHaveAttribute('aria-hidden', 'false');
  const photo = await getState(page);
  expect(photo.nightScene?.visible).toBe(true);
  expect(photo.nightScene?.nannyVisible).toBe(true);
  expect(photo.nightScene?.leftVisible).toBe(true);
  const playerBefore = await page.evaluate(() => {
    const g = (window as unknown as { __PUPS_GAME__: any }).__PUPS_GAME__;
    return g.handRigs.every((r: any) => !r.root.visible);
  });
  expect(playerBefore).toBe(true);
  const timeBefore = (await getState(page)).nightShift!.stageTime;
  const posBefore = { x: (await getState(page)).player.x, z: (await getState(page)).player.z };
  await page.keyboard.down('KeyW');
  await page.waitForTimeout(1100);
  await page.keyboard.up('KeyW');
  const duringPhoto = await getState(page);
  expect(Math.abs(duringPhoto.nightShift!.stageTime - timeBefore)).toBeLessThan(0.05);
  expect(Math.hypot(duringPhoto.player.x - posBefore.x, duringPhoto.player.z - posBefore.z)).toBeLessThan(0.05);
  await page.keyboard.press('KeyP');
  await waitForState(page, (s) => s.photoMode === false, 10_000);

  // Losing focus freezes the chapter without accumulating a jump on return.
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await page.waitForTimeout(150);
  const blurredAt = (await getState(page)).nightShift!.stageTime;
  await page.waitForTimeout(900);
  expect((await getState(page)).nightShift!.stageTime).toBeCloseTo(blurredAt, 1);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await waitForState(page, (s, arg) => s.nightShift!.stageTime > (arg as number) + 0.5, 15_000, blurredAt);

  // Pause and help stop the clocks.
  await page.keyboard.press('Escape');
  await waitForState(page, (s) => s.hud.pauseOpen === true, 10_000);
  const pausedAt = (await getState(page)).nightShift!.stageTime;
  await page.waitForTimeout(800);
  expect((await getState(page)).nightShift!.stageTime).toBeCloseTo(pausedAt, 1);
  await expect(page.locator('#pause-menu')).toBeVisible();
  await page.click('#btn-resume');
  await waitForState(page, (s) => s.hud.pauseOpen === false, 10_000);
  await page.keyboard.press('KeyH');
  await waitForState(page, (s) => s.hud.helpOpen === true, 10_000);
  const helpAt = (await getState(page)).nightShift!.stageTime;
  await page.waitForTimeout(700);
  expect((await getState(page)).nightShift!.stageTime).toBeCloseTo(helpAt, 1);
  await page.keyboard.press('KeyH');
  await waitForState(page, (s) => s.hud.helpOpen === false, 10_000);

  // Mute does not stop progression: waiting through lesson/count still works.
  await page.keyboard.press('KeyM');
  await waitForState(page, (s) => s.muted === true, 10_000);
  await waitNightStage(page, 'count', 40_000);
  await waitNightStage(page, 'receipt', 40_000);
  expect(errors).toEqual([]);
});

test('reduced motion: падение в ковёр без рывка в лицо', async ({ page }) => {
  test.setTimeout(260_000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await bootIntoNightShift(page, 'warm');
  await waitForState(page, (s) => s.nightScene?.reducedMotion === true, 10_000);
  await playNightShiftToPatrol(page);
  await focusNightTarget(page, 'left-hand');
  await waitForState(page, (s) => s.nightShift?.patrolPhase === 'check', 30_000);
  const before = await getState(page);
  await page.keyboard.down('KeyW');
  const covered = await waitForState(page, (s) => s.nightShift?.covered === true, 15_000);
  await page.keyboard.up('KeyW');
  expect(covered.nightScene?.rugVisible).toBe(true);
  const nanny = covered.nightScene?.nannyPosition;
  expect(nanny).not.toBeNull();
  const nannyDist = Math.hypot((nanny?.[0] ?? 0) - before.player.x, (nanny?.[2] ?? 0) - before.player.z);
  expect(nannyDist, 'Nanny must not lunge into the face under reduced motion').toBeGreaterThan(1.1);
  await pressNightKey(page);
  await waitForState(page, (s) => s.nightShift?.covered === false, 10_000);
  expect(errors).toEqual([]);
});

test.describe('Сенсорная глава II', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

  test('портрет и альбом: кнопки ≥48 px, без перекрытия джойстика, тёплый исход кнопками', async ({ page }) => {
    test.setTimeout(600_000);
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto('/?quality=low&touch=1&autostart=1', { waitUntil: 'domcontentloaded' });
    await waitForState(page, (s) => s.phase === 'playing', 90_000);
    const cdp: CDPSession = await page.context().newCDPSession(page);
    const tap = async (x: number, y: number): Promise<void> => {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 1 }] });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    };

    await page.evaluate(() => {
      const g = (window as unknown as { __PUPS_GAME__: any; __PUPS__: any }).__PUPS_GAME__;
      g.progress.trust = 70;
      g.progress.endingVariant = 'warm';
      (window as unknown as { __PUPS__: any }).__PUPS__.sleepInCradle();
      (window as unknown as { __PUPS__: any }).__PUPS__.stayAfterEnding();
    });
    await waitForState(page, (s) => s.epilogue === true && s.progress.asleep, 20_000);
    await teleport(page, 2.55, -2.95, 0, -0.2);
    await lookAtWorld(page, 2.55, 1.05, -3.72);
    await waitForState(page, (s) => s.nearExitDoor === true, 20_000);
    const door = await page.evaluate(() => {
      const p = (window as unknown as { __PUPS__: any }).__PUPS__.projectPoint(2.55, 1.05, -3.72);
      return { x: p.x, y: p.y };
    });
    await tap(door.x, door.y);
    await waitForState(
      page,
      (s) => s.nightShift?.active === true && s.nightShift.stage === 'intro' && s.exitShown === false,
      20_000,
    );

    await waitNightStage(page, 'lesson', 30_000);
    await waitNightStage(page, 'count', 30_000);
    await waitNightStage(page, 'receipt', 30_000);
    await focusNightTarget(page, 'receipt');
    await page.locator('#night-action-receipt').tap();
    await waitForState(page, (s) => s.hud.nightReceiptOpen === true, 15_000);
    await expect(page.locator('#btn-night-receipt-close')).toBeVisible();
    await page.screenshot({ path: 'test-results/night-touch-receipt-portrait.png', animations: 'disabled' });
    await page.locator('#btn-night-receipt-close').tap();
    await waitNightStage(page, 'left');

    const checkActionLayout = async (): Promise<void> => {
      const layout = await page.evaluate(() => {
        const actions = document.getElementById('night-actions')!;
        const joystick = document.getElementById('touch-joystick')!;
        const buttons = Array.from(actions.querySelectorAll('button')).map((b) => {
          const r = b.getBoundingClientRect();
          return { w: r.width, h: r.height, left: r.left, top: r.top, right: r.right, bottom: r.bottom };
        });
        const j = joystick.getBoundingClientRect();
        const a = actions.getBoundingClientRect();
        return {
          buttons,
          actions: { left: a.left, top: a.top, right: a.right, bottom: a.bottom },
          joystick: { left: j.left, top: j.top, right: j.right, bottom: j.bottom },
          vw: window.innerWidth,
          vh: window.innerHeight,
        };
      });
      expect(layout.buttons.length).toBeGreaterThan(0);
      for (const b of layout.buttons) {
        expect(b.w).toBeGreaterThanOrEqual(48);
        expect(b.h).toBeGreaterThanOrEqual(48);
        expect(b.left).toBeGreaterThanOrEqual(0);
        expect(b.top).toBeGreaterThanOrEqual(0);
        expect(b.right).toBeLessThanOrEqual(layout.vw + 1);
        expect(b.bottom).toBeLessThanOrEqual(layout.vh + 1);
      }
      const overlap = !(
        layout.actions.right <= layout.joystick.left + 1 ||
        layout.actions.left >= layout.joystick.right - 1 ||
        layout.actions.bottom <= layout.joystick.top + 1 ||
        layout.actions.top >= layout.joystick.bottom - 1
      );
      expect(overlap, 'context action buttons must not overlap the joystick').toBe(false);
    };

    await checkActionLayout();
    await page.screenshot({ path: 'test-results/night-touch-patrol-portrait.png', animations: 'disabled' });
    await page.locator('#night-action-left-hand').tap();
    await waitNightStage(page, 'peg');

    // Rotate to landscape and continue with touch buttons.
    await page.setViewportSize({ width: 844, height: 390 });
    await page.waitForTimeout(600);
    await focusNightTarget(page, 'peg');
    await checkActionLayout();
    await page.screenshot({ path: 'test-results/night-touch-patrol-landscape.png', animations: 'disabled' });
    await page.locator('#night-action-peg').tap();
    await waitNightStage(page, 'clip');
    await focusNightTarget(page, 'left-cuff');
    await checkActionLayout();
    await page.locator('#night-action-left-cuff').tap();
    await waitNightStage(page, 'right');
    await focusNightTarget(page, 'right-hand');
    await page.locator('#night-action-right-hand').tap();
    await waitNightStage(page, 'audit');
    await waitNightStage(page, 'choice', 60_000);

    await focusNightTarget(page, 'door');
    await checkActionLayout();
    await page.locator('#night-action-door').tap();
    await waitNightStage(page, 'knocks');
    await focusNightTarget(page, 'knock');
    await waitNightTime(page, 0.72);
    await page.locator('#night-action-knock').tap();
    await waitForState(page, (s) => (s.nightShift?.knocks ?? 0) === 1, 15_000);
    await waitNightTime(page, 0.72);
    await page.locator('#night-action-knock').tap();
    await waitNightStage(page, 'hush');
    await waitNightStage(page, 'knocks');
    await waitNightTime(page, 0.2);
    await page.locator('#night-action-knock').tap();
    await waitNightStage(page, 'landing');
    // Chapter III on touch: peek through the peephole, tap record and look again.
    await waitForState(page, (s) => s.peephole?.active === true, 30_000);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(500);
    await waitForState(page, (s) => s.peephole?.stage === 'ready', 45_000);
    await focusNightTarget(page, 'door');
    await checkActionLayout();
    await page.screenshot({ path: 'test-results/night-touch-peephole-portrait.png', animations: 'disabled' });
    await page.setViewportSize({ width: 844, height: 390 });
    await page.waitForTimeout(500);
    await completePeepholeArc(page, { method: 'button', useTap: true });
    await waitForState(page, (s) => (s.nightShift?.landingTimer ?? 0) >= 3.4, 30_000);
    await page.screenshot({ path: 'test-results/night-touch-landing-landscape.png', animations: 'disabled' });
    await waitNightStage(page, 'done', 60_000);
    await waitNightOutcome(page, 30_000);
    await expect(page.locator('#exit-kicker')).toContainText('Тёплый финал');
    await page.locator('#btn-exit-again').tap();
    await waitForState(page, (s) => s.phase === 'playing' && !s.nightShift?.active && !s.hud.exitOpen, 20_000);
    expect(errors).toEqual([]);
  });
});
