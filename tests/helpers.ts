import { expect, Page } from '@playwright/test';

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
  };
  endingShown: boolean;
  epilogue: boolean;
  exitShown: boolean;
  nearExitDoor: boolean;
  hands: { loaded: boolean; usingFallback: boolean };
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
