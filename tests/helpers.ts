import { expect, Page } from '@playwright/test';

export type NightStageName =
  | 'intro'
  | 'lesson'
  | 'count'
  | 'receipt'
  | 'left'
  | 'peg'
  | 'clip'
  | 'right'
  | 'audit'
  | 'choice'
  | 'knocks'
  | 'hush'
  | 'landing'
  | 'secret'
  | 'done';

export type NightTargetName =
  | 'receipt'
  | 'receipt-close'
  | 'left-hand'
  | 'peg'
  | 'left-cuff'
  | 'right-hand'
  | 'secret'
  | 'door'
  | 'knock'
  | 'cover';

export interface NightShiftState {
  active: boolean;
  stage: NightStageName;
  stageTime: number;
  totalTime: number;
  variant: 'warm' | 'bitter' | null;
  outcome: 'warm' | 'bitter' | 'secret' | null;
  paused: boolean;
  receiptOpen: boolean;
  covered: boolean;
  coverTime: number;
  lessonStill: number;
  lessonMoveHold: number;
  patrolActive: boolean;
  patrolPhase: 'off' | 'walk' | 'warn' | 'check';
  patrolTime: number;
  patrolMoveHold: number;
  failures: number;
  autoBrake: boolean;
  assists: number;
  leftOnBed: boolean;
  rightOnBed: boolean;
  pegTaken: boolean;
  clipApplied: boolean;
  knocks: number;
  knockRhythm: [number, number] | null;
  hushTime: number;
  hushWarning: boolean;
  landingTimer: number;
  peepholePending: boolean;
  choice: 'secret' | 'door' | null;
  secretTime: number;
  idleTime: number;
  idleHighlighted: boolean;
  routeVisible: boolean;
  availableTargets: NightTargetName[];
  hint: string;
  subtitle: string;
  chapter1: null | {
    variant: 'warm' | 'bitter';
    trust: number;
    notesRead: number;
    notesTotal: number;
    elapsedSeconds: number;
    radioHeard: boolean;
    drawingCollected: boolean;
  };
  tuckedCount: number;
  peepholeDone: boolean;
}

export interface NightSceneState {
  visible: boolean;
  handsAttached: boolean;
  sharedBones: number;
  nannyVisible: boolean;
  leftVisible: boolean;
  rightVisible: boolean;
  secondHandVisible: boolean;
  eyeVisible: boolean;
  nailVisible: boolean;
  portalVisible: boolean;
  secretVisible: boolean;
  xrVisible: boolean;
  xrButtons: string[];
  targets: Record<string, [number, number, number]>;
  clipVisible: boolean;
  bedVisible: boolean;
  receiptVisible: boolean;
  pegVisible: boolean;
  rugVisible: boolean;
  nannyPosition: [number, number, number] | null;
  boneOwners: number;
  reducedMotion: boolean;
  pupsVisible: boolean;
}

export interface PeepholeState {
  active: boolean;
  stage: 'silence' | 'knocking' | 'ready' | 'intro' | 'task' | 'caught' | 'resolution' | 'done';
  stageTime: number;
  totalTime: number;
  variant: 'warm' | 'bitter';
  rhythm: [number, number];
  paused: boolean;
  viewOpen: boolean;
  viewMode: 'closed' | 'hall' | 'empty' | 'eye' | 'reverse';
  mirrorHeld: boolean;
  rhythmRecorded: boolean;
  segment: 'obtain' | 'deliver';
  infiltrateStage: 0 | 1 | 2 | 3;
  unobservedTime: number;
  observed: boolean;
  safeRemaining: number;
  failures: number;
  helpShown: boolean;
  photoVisible: boolean;
  caughtPhase: 'sleeve' | 'photo' | null;
  reverseVisible: boolean;
  checkVisible: boolean;
  eyeBlink: number;
  sleevesTied: boolean;
  resolutionPhase: 'rhythm' | 'who' | 'eye' | 'reverse' | 'knock' | null;
  title: string;
  hint: string;
  subtitle: string;
  inventory: string;
  alertText: string;
  alertRatio: number;
  actions: Array<'look' | 'close' | 'mirror' | 'record'>;
  canMove: boolean;
  canPause: boolean;
}

export interface PeepholeSceneState {
  visible: boolean;
  bootsVisible: boolean;
  sleeveVisible: boolean;
  feedVisible: boolean;
  feedMode: string;
  feedUpdates: number;
  mirrorVisible: boolean;
  photoVisible: boolean;
  reverseVisible: boolean;
  checkVisible: boolean;
  xrVisible: boolean;
  xrDisplayVisible: boolean;
  xrButtons: string[];
  xrPanelText: string;
  peepholeMarkerVisible: boolean;
  recorderMarkerVisible: boolean;
  recorderPosition: [number, number, number];
  peepholePosition: [number, number, number];
  sleevesTied: boolean;
}

export interface PupsState {
  phase: 'loading' | 'title' | 'playing';
  photoMode: boolean;
  quality: string;
  muted: boolean;
  elapsedRun: number;
  player: { x: number; z: number; yaw: number; pitch: number; activeHand: 'R' | 'L' };
  progress: {
    trust: number;
    objectiveIndex: number;
    objective: { id: string; title: string };
    completed: string[];
    tickleEnergy: number;
    lullabyProgress: number;
    inCradle: boolean;
    carried: boolean;
    asleep: boolean;
    endingVariant: 'warm' | 'bitter' | null;
    notesRead: string[];
    notesTotal: number;
    rockHalfCycles: number;
    radioHeard: boolean;
    radioPlaying: boolean;
    radioElapsed: number;
    drawingCollected: boolean;
  };
  pups: {
    usingFallback: boolean;
    carried: boolean;
    inCradle: boolean;
    falling: boolean;
    asleep: boolean;
    grabMode: string | null;
    grabAnchor: string | null;
    position: [number, number, number];
    headEuler: [number, number, number];
    limbs: Record<string, { ik: boolean; target: [number, number, number] | null }>;
    baseClip: string;
    reaction: string | null;
  };
  basement: {
    usingFallback: boolean;
    lampLevel: number;
    doorProgress: number;
    hasRadio: boolean;
    radioActive: boolean;
    hasDrawing: boolean;
    drawingCollected: boolean;
  };
  hoverAnchor: string | null;
  hoverNote: string | null;
  hoverRadio: string | null;
  hoverDrawing: string | null;
  grab: { anchorId: string; mode: string; lifted: boolean; handSpeed: number } | null;
  hud: {
    noteOpen: boolean;
    drawingOpen: boolean;
    radioOpen: boolean;
    helpOpen: boolean;
    pauseOpen: boolean;
    endingOpen: boolean;
    exitOpen: boolean;
    prompt: string;
    nightReceiptOpen?: boolean;
    nightMode?: boolean;
    peepholeOpen?: boolean;
  };
  endingShown: boolean;
  epilogue: boolean;
  exitShown: boolean;
  nearExitDoor: boolean;
  hands: { loaded: boolean; usingFallback: boolean };
  nightShift?: NightShiftState;
  nightScene?: NightSceneState;
  peephole?: PeepholeState;
  peepholeScene?: PeepholeSceneState;
  xrActive: boolean;
  xrHint?: string;
  tuck?: {
    covered: boolean;
    progress: number;
    count: number;
    pulse: number;
    aim: boolean;
    highlight?: boolean;
  };
  life?: unknown;
}

export interface ProjectedPoint {
  x: number;
  y: number;
  visible: boolean;
  world?: number[];
}

export async function getState(page: Page): Promise<PupsState> {
  return page.evaluate(() => (window as unknown as { __PUPS__: { getState: () => PupsState } }).__PUPS__.getState());
}

export async function waitForState(
  page: Page,
  predicate: (state: PupsState, arg?: unknown) => boolean,
  timeout = 45_000,
  arg?: unknown,
): Promise<PupsState> {
  // Software WebGL on shared CI runners can render at <1 fps: never let a state
  // wait give up sooner than 45 s, even if a scenario passed a shorter timeout.
  const effectiveTimeout = Math.max(timeout, 45_000);
  await page.waitForFunction(
    ({ src, arg: a }) => {
      const api = (window as unknown as { __PUPS__?: { getState: () => PupsState } }).__PUPS__;
      if (!api) return false;
      // eslint-disable-next-line no-new-func
      const fn = new Function('s', 'arg', `return (${src})(s, arg)`) as (s: PupsState, a: unknown) => boolean;
      return fn(api.getState(), a);
    },
    { src: predicate.toString(), arg },
    { timeout: effectiveTimeout, polling: 120 },
  );
  return getState(page);
}

export async function bootGame(page: Page, query = '?quality=low&autostart=1'): Promise<void> {
  await page.goto(`/${query}`, { waitUntil: 'domcontentloaded' });
  await waitForState(page, (s) => s.phase === 'playing', 90_000);
  const state = await getState(page);
  expect(state.pups.usingFallback, 'Pups GLB must be loaded (not the fallback rig)').toBe(false);
  expect(state.basement.usingFallback, 'Basement GLB must be loaded (not the fallback room)').toBe(false);
  expect(state.hands.usingFallback, 'Hands GLB must be loaded (not a fallback)').toBe(false);
  expect(state.hands.loaded, 'Hands GLB must contain both rigs').toBe(true);
  await page.waitForTimeout(600);
}

export async function teleport(page: Page, x: number, z: number, yaw = 0, pitch = -0.4): Promise<void> {
  await page.evaluate(([px, pz, py, pp]) => {
    (window as unknown as { __PUPS__: { teleport: (x: number, z: number, yaw: number, pitch: number) => void } }).__PUPS__.teleport(px, pz, py, pp);
  }, [x, z, yaw, pitch] as const);
  await page.waitForTimeout(250);
}

async function waitForAnimationFrames(page: Page, count = 3): Promise<void> {
  await page.evaluate(
    (n) =>
      new Promise<void>((resolve) => {
        let left = n;
        const step = (): void => {
          left -= 1;
          if (left <= 0) resolve();
          else requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      }),
    count,
  );
}

export async function aimAtWorld(page: Page, x: number, y: number, z: number): Promise<void> {
  await page.evaluate(([px, py, pz]) => {
    (window as unknown as { __PUPS__: { lookAt: (x: number, y: number, z: number) => void } }).__PUPS__.lookAt(px, py, pz);
  }, [x, y, z] as const);
  // Software WebGL on shared runners can render slower than a fixed delay:
  // wait for real frames so lookAt reaches the camera before projecting/clicking.
  await waitForAnimationFrames(page);
  await page.waitForTimeout(650);
}

export async function projectAnchor(page: Page, id: string): Promise<ProjectedPoint> {
  const point = await page.evaluate((anchorId) => {
    return (window as unknown as { __PUPS__: { projectAnchor: (id: string) => ProjectedPoint | null } }).__PUPS__.projectAnchor(anchorId);
  }, id);
  if (!point) throw new Error(`Anchor ${id} is not projected`);
  return point;
}

export async function projectNote(page: Page, id: string): Promise<ProjectedPoint> {
  const point = await page.evaluate((noteId) => {
    return (window as unknown as { __PUPS__: { projectNote: (id: string) => ProjectedPoint | null } }).__PUPS__.projectNote(noteId);
  }, id);
  if (!point) throw new Error(`Note ${id} is not projected`);
  return point;
}

/** Aim the camera at an anchor and return its screen position. */
export async function aimAtAnchor(page: Page, id: string): Promise<ProjectedPoint> {
  const world = await page.evaluate((anchorId) => {
    const api = (window as unknown as {
      __PUPS__: { projectAnchor: (id: string) => ProjectedPoint | null; lookAt: (x: number, y: number, z: number) => void };
    }).__PUPS__;
    const anchor = api.projectAnchor(anchorId);
    if (anchor?.world) api.lookAt(anchor.world[0], anchor.world[1], anchor.world[2]);
    return anchor;
  }, id);
  if (!world) throw new Error(`Unknown anchor ${id}`);
  await waitForAnimationFrames(page);
  await page.waitForTimeout(650);
  return projectAnchor(page, id);
}

/** Small left-right stroke around a screen point. */
export async function stroke(
  page: Page,
  x: number,
  y: number,
  radiusX = 22,
  radiusY = 4,
  steps = 6,
  delayMs = 40,
  phase = 0,
): Promise<void> {
  for (let i = 0; i < steps; i += 1) {
    const px = x + Math.sin(phase + i * 1.05) * radiusX;
    const py = y + Math.cos(phase * 0.8 + i * 1.1) * radiusY;
    await page.mouse.move(px, py, { steps: 1 });
    await page.waitForTimeout(delayMs);
  }
}


// ─────────────────────────── chapter II helpers ───────────────────────────

const NIGHT_SPOTS: Record<string, { x: number; z: number }> = {
  receipt: { x: 0, z: 1.15 },
  secret: { x: 0, z: 1.15 },
  'left-hand': { x: -0.21, z: 0.9 },
  'left-cuff': { x: -0.2, z: 0.9 },
  'right-hand': { x: 0.21, z: 0.9 },
  peg: { x: -2.1, z: -1.0 },
  door: { x: 2.55, z: -2.95 },
  knock: { x: 2.55, z: -2.95 },
};

export async function lookAtWorld(page: Page, x: number, y: number, z: number): Promise<void> {
  await page.evaluate(([px, py, pz]) => {
    (window as unknown as { __PUPS__: { lookAt: (x: number, y: number, z: number) => void } }).__PUPS__.lookAt(px, py, pz);
  }, [x, y, z] as const);
  await waitForAnimationFrames(page, 2);
  await page.waitForTimeout(150);
}

/** Position the player at a valid interaction spot for a chapter II target and aim at it. */
export async function focusNightTarget(page: Page, target: NightTargetName): Promise<void> {
  const spot = NIGHT_SPOTS[target === 'receipt-close' || target === 'cover' ? 'receipt' : target];
  if (!spot) throw new Error(`No night spot for ${target}`);
  await page.evaluate(([x, z, t]) => {
    const api = (window as unknown as {
      __PUPS__: {
        teleport: (x: number, z: number, yaw?: number, pitch?: number) => void;
        lookAt: (x: number, y: number, z: number) => void;
        getState: () => PupsState;
      };
    }).__PUPS__;
    api.teleport(x, z);
    const pos = api.getState().nightScene?.targets[t];
    if (pos) api.lookAt(pos[0], pos[1], pos[2]);
  }, [spot.x, spot.z, target] as const);
  await waitForAnimationFrames(page, 2);
  await page.waitForTimeout(150);
}

export async function waitNightStage(page: Page, stage: NightStageName, timeout = 60_000): Promise<PupsState> {
  return waitForState(page, (s, st) => s.nightShift?.stage === st, timeout, stage);
}

export async function startNightShiftFromDoor(page: Page): Promise<void> {
  await page.keyboard.press('KeyE');
  await waitForState(page, (s) => s.nightShift?.active === true && s.exitShown === false, 20_000);
}

export interface NightInputOptions {
  method?: 'key' | 'button';
}

/** Play chapter II with real inputs (E or the HUD/touch buttons) up to the final choice. */
export async function playNightShiftToChoice(page: Page, options: NightInputOptions = {}): Promise<void> {
  const method = options.method ?? 'key';
  await waitNightStage(page, 'lesson');
  await waitNightStage(page, 'count');
  await waitNightStage(page, 'receipt');
  await focusNightTarget(page, 'receipt');
  if (method === 'button') await page.locator('#night-action-receipt').click();
  else await page.keyboard.press('KeyE');
  await waitForState(page, (s) => s.hud.nightReceiptOpen === true, 20_000);
  if (method === 'button') await page.locator('#btn-night-receipt-close').click();
  else await page.keyboard.press('KeyE');
  await waitNightStage(page, 'left');

  await focusNightTarget(page, 'left-hand');
  if (method === 'button') await page.locator('#night-action-left-hand').click();
  else await page.keyboard.press('KeyE');
  await waitNightStage(page, 'peg');

  await focusNightTarget(page, 'peg');
  if (method === 'button') await page.locator('#night-action-peg').click();
  else await page.keyboard.press('KeyE');
  await waitNightStage(page, 'clip');

  await focusNightTarget(page, 'left-cuff');
  if (method === 'button') await page.locator('#night-action-left-cuff').click();
  else await page.keyboard.press('KeyE');
  await waitNightStage(page, 'right');

  await focusNightTarget(page, 'right-hand');
  if (method === 'button') await page.locator('#night-action-right-hand').click();
  else await page.keyboard.press('KeyE');
  await waitNightStage(page, 'audit');
  await waitNightStage(page, 'choice');
}

/** Wait for chapter II model time to advance by delta (robust under slow rendering). */
export async function waitNightTime(page: Page, delta: number): Promise<void> {
  const t = (await getState(page)).nightShift?.totalTime ?? 0;
  await waitForState(page, (s, arg) => (s.nightShift?.totalTime ?? 0) >= (arg as number), 15_000, t + delta);
}

/** Choose the secret path or knock at the door and reach the outcome screen. */
export async function playNightShiftOutcome(
  page: Page,
  path: 'secret' | 'door',
  options: NightInputOptions = {},
): Promise<void> {
  const method = options.method ?? 'key';
  if (path === 'secret') {
    await focusNightTarget(page, 'secret');
    if (method === 'button') await page.locator('#night-action-secret').click();
    else await page.keyboard.press('KeyE');
    await waitNightStage(page, 'secret');
    await waitNightStage(page, 'done', 60_000);
  } else {
    await focusNightTarget(page, 'door');
    if (method === 'button') await page.locator('#night-action-door').click();
    else await page.keyboard.press('KeyE');
    await waitNightStage(page, 'knocks');
    await focusNightTarget(page, 'knock');
    await waitNightTime(page, 0.72);
    if (method === 'button') await page.locator('#night-action-knock').click();
    else await page.keyboard.press('KeyE');
    await waitForState(page, (s) => (s.nightShift?.knocks ?? 0) === 1, 15_000);
    await waitNightTime(page, 0.72);
    if (method === 'button') await page.locator('#night-action-knock').click();
    else await page.keyboard.press('KeyE');
    await waitNightStage(page, 'hush');
    await waitNightStage(page, 'knocks');
    await focusNightTarget(page, 'knock');
    await waitNightTime(page, 0.2);
    if (method === 'button') await page.locator('#night-action-knock').click();
    else await page.keyboard.press('KeyE');
    await waitNightStage(page, 'landing');
    await completePeepholeArc(page, { method });
    await waitNightStage(page, 'done', 60_000);
  }
  await waitForState(page, (s) => s.hud.exitOpen === true && s.exitShown === true, 20_000);
}

/** Full chapter II warm/bitter door ending from an active intro. */
export async function finishNightShift(page: Page, path: 'warm' | 'bitter' | 'secret', options: NightInputOptions = {}): Promise<void> {
  await playNightShiftToChoice(page, options);
  await playNightShiftOutcome(page, path === 'secret' ? 'secret' : 'door', options);
}

/** Rotate the camera using the ordinary right-mouse drag look control. */
export async function mouseLookTo(page: Page, targetYaw: number, targetPitch: number): Promise<void> {
  const viewport = page.viewportSize() ?? { width: 1024, height: 640 };
  const cx = Math.round(viewport.width / 2);
  const cy = Math.round(viewport.height / 2);
  const norm = (a: number): number => {
    let v = a;
    while (v > Math.PI) v -= Math.PI * 2;
    while (v < -Math.PI) v += Math.PI * 2;
    return v;
  };
  for (let i = 0; i < 8; i += 1) {
    const s = await getState(page);
    const dyaw = norm(targetYaw - s.player.yaw);
    const dpitch = Math.max(-1.15, Math.min(0.62, targetPitch)) - s.player.pitch;
    if (Math.abs(dyaw) < 0.012 && Math.abs(dpitch) < 0.012) return;
    let dx = -dyaw / 0.0032;
    let dy = -dpitch / (0.0032 * 0.9);
    dx = Math.max(-Math.min(240, cx - 8), Math.min(240, cx - 8, dx));
    dy = Math.max(-Math.min(150, cy - 8), Math.min(150, cy - 8, dy));
    await page.mouse.move(cx, cy);
    await page.mouse.down({ button: 'right' });
    const steps = 4;
    for (let step = 1; step <= steps; step += 1) {
      await page.mouse.move(cx + (dx * step) / steps, cy + (dy * step) / steps, { steps: 1 });
      await page.waitForTimeout(12);
    }
    await page.mouse.up({ button: 'right' });
    await page.waitForTimeout(60);
  }
}

/** Walk with real WASD input; pauses on patrol warnings/checks like a careful player. */
export async function walkWithKeys(
  page: Page,
  targetX: number,
  targetZ: number,
  options: { tolerance?: number; timeoutMs?: number; patrolAware?: boolean; pitch?: number } = {},
): Promise<void> {
  const tolerance = options.tolerance ?? 0.3;
  const timeoutMs = options.timeoutMs ?? 70_000;
  const patrolAware = options.patrolAware ?? true;
  const pitch = options.pitch ?? -0.25;
  const started = Date.now();
  let held = false;
  const release = async (): Promise<void> => {
    if (held) {
      await page.keyboard.up('KeyW');
      held = false;
    }
  };
  try {
    while (Date.now() - started < timeoutMs) {
      const s = await getState(page);
      const dx = targetX - s.player.x;
      const dz = targetZ - s.player.z;
      const dist = Math.hypot(dx, dz);
      if (dist <= tolerance) {
        await release();
        return;
      }
      const ns = s.nightShift;
      if (patrolAware && ns?.active && ns.patrolActive && ns.patrolPhase !== 'walk') {
        await release();
        await waitForState(
          page,
          (st) => {
            const n = st.nightShift;
            return !n || !n.patrolActive || n.patrolPhase === 'walk';
          },
          15_000,
        );
        continue;
      }
      if (ns?.covered) {
        await release();
        throw new Error('Player was covered by the rug while walking');
      }
      const yaw = Math.atan2(-dx, -dz);
      let err = yaw - s.player.yaw;
      while (err > Math.PI) err -= Math.PI * 2;
      while (err < -Math.PI) err += Math.PI * 2;
      if (Math.abs(err) > 0.03) {
        await release();
        await mouseLookTo(page, yaw, pitch);
      }
      if (!held) {
        await page.keyboard.down('KeyW');
        held = true;
      }
      const stallStart = { x: s.player.x, z: s.player.z };
      let afterPoll = s;
      for (let poll = 0; poll < 6; poll += 1) {
        await page.waitForTimeout(60);
        afterPoll = await getState(page);
        if (Math.hypot(targetX - afterPoll.player.x, targetZ - afterPoll.player.z) <= tolerance) break;
        if (afterPoll.nightShift?.covered) break;
        if (patrolAware && afterPoll.nightShift?.active && afterPoll.nightShift.patrolActive && afterPoll.nightShift.patrolPhase !== 'walk') break;
      }
      if (Math.hypot(afterPoll.player.x - stallStart.x, afterPoll.player.z - stallStart.z) < 0.015) {
        // A window blur or dropped key can clear WASD: re-send the key before continuing.
        await page.keyboard.up('KeyW');
        held = false;
        await page.keyboard.down('KeyW');
        held = true;
      }
    }
    await release();
    const s = await getState(page);
    throw new Error(
      `walkWithKeys did not reach (${targetX}, ${targetZ}); player at (${s.player.x.toFixed(2)}, ${s.player.z.toFixed(2)})`,
    );
  } finally {
    await release();
  }
}

export async function walkPath(
  page: Page,
  points: Array<[number, number]>,
  options: { tolerance?: number; patrolAware?: boolean } = {},
): Promise<void> {
  for (const [x, z] of points) {
    await walkWithKeys(page, x, z, options);
  }
}

/** Standard test setup: chapter I asleep, stay after ending, leave through the door. */
export async function bootIntoNightShift(page: Page, variant: 'warm' | 'bitter' = 'warm'): Promise<void> {
  await bootGame(page);
  await page.evaluate((v) => {
    const g = (window as unknown as { __PUPS_GAME__: any; __PUPS__: any }).__PUPS_GAME__;
    g.progress.trust = v === 'warm' ? 70 : 40;
    g.progress.endingVariant = v;
    (window as unknown as { __PUPS__: any }).__PUPS__.sleepInCradle();
    (window as unknown as { __PUPS__: any }).__PUPS__.stayAfterEnding();
  }, variant);
  await waitForState(page, (s) => s.epilogue === true && s.progress.asleep, 20_000);
  await teleport(page, 2.55, -2.95, 0, -0.2);
  await lookAtWorld(page, 2.55, 1.05, -3.72);
  await waitForState(page, (s) => s.nearExitDoor === true, 20_000);
  await page.keyboard.press('KeyE');
  await waitForState(
    page,
    (s) => s.nightShift?.active === true && s.nightShift.stage === 'intro' && s.exitShown === false,
    20_000,
  );
}

/** Play real chapter II actions up to the start of the `left` patrol stage. */
export async function playNightShiftToPatrol(page: Page, options: NightInputOptions = {}): Promise<void> {
  const method = options.method ?? 'key';
  await waitNightStage(page, 'lesson');
  await waitNightStage(page, 'count');
  await waitNightStage(page, 'receipt');
  await focusNightTarget(page, 'receipt');
  if (method === 'button') await page.locator('#night-action-receipt').click();
  else await page.keyboard.press('KeyE');
  await waitForState(page, (s) => s.hud.nightReceiptOpen === true, 20_000);
  if (method === 'button') await page.locator('#btn-night-receipt-close').click();
  else await page.keyboard.press('KeyE');
  await waitNightStage(page, 'left');
}

export async function enterNightAtDoorFromEpilogue(page: Page): Promise<void> {
  await page.keyboard.press('KeyE');
  await waitForState(page, (s) => s.nightShift?.active === true && s.exitShown === false, 20_000);
}

export async function pressNightKey(page: Page): Promise<void> {
  await page.keyboard.press('KeyE');
  await page.waitForTimeout(140);
}

export async function waitNightOutcome(page: Page, timeout = 60_000): Promise<void> {
  await waitForState(page, (s) => s.hud.exitOpen === true && s.exitShown === true, timeout);
}

export async function restartFromExit(page: Page): Promise<void> {
  await page.click('#btn-exit-again');
  await waitForState(
    page,
    (s) => s.phase === 'playing' && !s.nightShift?.active && !s.hud.exitOpen && s.progress.trust === 40,
    20_000,
  );
}


// ─────────────────────────── chapter III helpers ───────────────────────────

export async function focusPeepholeDoor(page: Page): Promise<void> {
  await page.evaluate(() => {
    const api = (window as unknown as {
      __PUPS__: {
        teleport: (x: number, z: number, yaw?: number, pitch?: number) => void;
        lookAt: (x: number, y: number, z: number) => void;
      };
    }).__PUPS__;
    api.teleport(2.55, -2.95);
    api.lookAt(2.55, 1.15, -3.72);
  });
  await waitForAnimationFrames(page, 2);
  await page.waitForTimeout(150);
}

export async function focusPeepholeRecorder(page: Page): Promise<void> {
  await page.evaluate(() => {
    const api = (window as unknown as {
      __PUPS__: {
        teleport: (x: number, z: number, yaw?: number, pitch?: number) => void;
        lookAt: (x: number, y: number, z: number) => void;
        projectPeepholeTarget: (action: string) => { world?: number[] } | null;
      };
    }).__PUPS__;
    const pos = api.projectPeepholeTarget('record')?.world;
    api.teleport(1.35, 1.55);
    if (pos) api.lookAt(pos[0], pos[1], pos[2]);
  });
  await waitForAnimationFrames(page, 2);
  await page.waitForTimeout(150);
}

export interface PeepholeArcOptions {
  method?: 'key' | 'button';
  useTap?: boolean;
  /** Optional hook called while the reverse landing view/check is on screen. */
  onReverse?: () => Promise<void>;
}

/** Complete the embedded chapter III from the peephole hook up to its completion (chapter II landing resumes). */
export async function completePeepholeArc(page: Page, options: PeepholeArcOptions = {}): Promise<void> {
  const method = options.method ?? 'key';
  const act = async (action: 'look' | 'record' | 'mirror'): Promise<void> => {
    if (method === 'button') {
      const locator = page.locator(`#peephole-action-${action}`);
      if (options.useTap) await locator.tap();
      else await locator.click();
    } else {
      await page.keyboard.press('KeyE');
    }
    await page.waitForTimeout(120);
  };
  await waitForState(
    page,
    (s) =>
      s.peephole?.active === true &&
      (s.peephole.stage === 'silence' || s.peephole.stage === 'knocking' || s.peephole.stage === 'ready'),
    30_000,
  );
  await waitForState(page, (s) => s.peephole?.stage === 'ready', 45_000);
  await focusPeepholeDoor(page);
  await act('look');
  await waitForState(page, (s) => s.peephole?.stage === 'intro', 15_000);
  await waitForState(page, (s) => s.peephole?.stage === 'task', 45_000);
  await focusPeepholeRecorder(page);
  await act('record');
  await waitForState(page, (s) => s.peephole?.rhythmRecorded === true, 15_000);
  await focusPeepholeDoor(page);
  await act('look');
  await waitForState(page, (s) => s.peephole?.stage === 'resolution', 15_000);
  if (options.onReverse) {
    await waitForState(page, (s) => s.peephole?.resolutionPhase === 'reverse', 30_000);
    await options.onReverse();
  }
  await waitForState(page, (s) => s.peephole?.active === false && s.peephole?.stage === 'done', 60_000);
}

export async function waitPeepholeStage(page: Page, stage: PeepholeState['stage'], timeout = 45_000): Promise<PupsState> {
  return waitForState(page, (s, st) => s.peephole?.stage === st, timeout, stage);
}

/** From chapter II choice, knock three times (rhythm) and wait for chapter III silence. */
export async function reachPeepholeHook(page: Page, options: NightInputOptions = {}): Promise<void> {
  const method = options.method ?? 'key';
  const act = async (target: 'door' | 'knock'): Promise<void> => {
    if (method === 'button') await page.locator(`#night-action-${target}`).click();
    else await page.keyboard.press('KeyE');
    await page.waitForTimeout(120);
  };
  await focusNightTarget(page, 'door');
  await act('door');
  await waitNightStage(page, 'knocks');
  await focusNightTarget(page, 'knock');
  await waitNightTime(page, 0.72);
  await act('knock');
  await waitForState(page, (s) => (s.nightShift?.knocks ?? 0) === 1, 15_000);
  await waitNightTime(page, 0.72);
  await act('knock');
  await waitNightStage(page, 'hush');
  await waitNightStage(page, 'knocks');
  await waitNightTime(page, 0.2);
  await act('knock');
  await waitNightStage(page, 'landing');
  await waitForState(
    page,
    (s) => s.peephole?.active === true && s.peephole.stage === 'silence',
    30_000,
  );
}
