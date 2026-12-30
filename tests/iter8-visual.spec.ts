import { expect, Page, test } from '@playwright/test';
import { readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { bootGame, getState as baseGetState, PupsState, waitForState as baseWaitForState } from './helpers';

interface PhotoState {
  fov: number;
  handsVisible: boolean;
  saveCount: number;
  lastFilename: string;
}

interface VisualState extends PupsState {
  photoMode: boolean;
  photo: PhotoState;
  hud: PupsState['hud'] & { photoOpen: boolean; photoHandsVisible: boolean };
}

function getState(page: Page): Promise<VisualState> {
  return baseGetState(page) as Promise<VisualState>;
}

function waitForState(
  page: Page,
  predicate: (state: VisualState, arg?: unknown) => boolean,
  timeout = 45_000,
  arg?: unknown,
): Promise<VisualState> {
  return baseWaitForState(page, predicate as (state: PupsState, arg?: unknown) => boolean, timeout, arg) as Promise<VisualState>;
}

async function handsVisibility(page: Page): Promise<boolean[]> {
  return page.evaluate(() => {
    const game = (window as unknown as { __PUPS_GAME__: { handRigs: Array<{ root: { visible: boolean } }> } }).__PUPS_GAME__;
    return game.handRigs.map((rig) => rig.root.visible);
  });
}

test.describe('Итерация 8 · визуальная полировка', () => {
  test.use({ viewport: { width: 1280, height: 800 }, hasTouch: false, isMobile: false });

  test('фоторежим: колесо меняет FOV в пределах clamp и сбрасывает его на выходе/рестарте', async ({ page }) => {
    test.setTimeout(240_000);
    await bootGame(page);
    // Wheel outside photo mode must not change FOV.
    await page.mouse.move(640, 400);
    await page.mouse.wheel(0, 800);
    await page.waitForTimeout(250);
    expect((await getState(page)).photo.fov).toBe(64);

    await page.keyboard.press('KeyP');
    let state = await waitForState(page, (s) => s.photoMode === true, 12_000);
    expect(state.photo.fov).toBe(64);
    expect(state.hud.photoOpen).toBe(true);

    // Zoom out clamps at 72.
    await page.mouse.wheel(0, 4000);
    state = await waitForState(page, (s) => s.photo.fov === 72, 12_000);
    expect(state.photoMode).toBe(true);
    // Zoom in clamps at 26.
    await page.mouse.wheel(0, -8000);
    state = await waitForState(page, (s) => s.photo.fov === 26, 12_000);
    expect(state.photo.fov).toBe(26);

    // Exiting photo mode resets FOV to default.
    await page.keyboard.press('KeyP');
    state = await waitForState(page, (s) => s.photoMode === false, 12_000);
    expect(state.photo.fov).toBe(64);

    // Re-entering starts at default and restart resets a zoomed photo session.
    await page.keyboard.press('KeyP');
    state = await waitForState(page, (s) => s.photoMode === true, 12_000);
    expect(state.photo.fov).toBe(64);
    await page.mouse.move(640, 400);
    await page.mouse.wheel(0, -700);
    await waitForState(page, (s) => s.photo.fov < 64, 12_000);
    await page.evaluate(() => {
      (window as unknown as { __PUPS__: { restart: () => void } }).__PUPS__.restart();
    });
    state = await waitForState(page, (s) => s.phase === 'playing' && s.photoMode === false, 15_000);
    expect(state.photo.fov).toBe(64);
    await page.keyboard.press('KeyP');
    state = await waitForState(page, (s) => s.photoMode === true, 12_000);
    expect(state.photo.fov).toBe(64);
  });

  test('фоторежим: руки по умолчанию скрыты, H/кнопка показывают и прячут их', async ({ page }) => {
    test.setTimeout(240_000);
    await bootGame(page);
    await page.keyboard.press('KeyP');
    let state = await waitForState(page, (s) => s.photoMode === true, 12_000);
    expect(state.photo.handsVisible).toBe(false);
    expect(state.hud.photoHandsVisible).toBe(false);
    expect(await handsVisibility(page)).toEqual([false, false]);
    await expect(page.locator('#btn-photo-hands')).toHaveAttribute('aria-pressed', 'false');

    // H toggles hands on in photo mode.
    await page.keyboard.press('KeyH');
    state = await waitForState(page, (s) => s.photoMode && s.photo.handsVisible === true, 12_000);
    expect(state.hud.photoHandsVisible).toBe(true);
    await page.waitForFunction(() => {
      const game = (window as unknown as { __PUPS_GAME__: { handRigs: Array<{ root: { visible: boolean } }> } }).__PUPS_GAME__;
      return game.handRigs.every((rig) => rig.root.visible);
    }, null, { timeout: 45_000 });
    await expect(page.locator('#btn-photo-hands')).toHaveAttribute('aria-pressed', 'true');

    // H again hides them.
    await page.keyboard.press('KeyH');
    state = await waitForState(page, (s) => s.photo.handsVisible === false, 12_000);
    expect(state.hud.photoHandsVisible).toBe(false);
    await page.waitForFunction(() => {
      const game = (window as unknown as { __PUPS_GAME__: { handRigs: Array<{ root: { visible: boolean } }> } }).__PUPS_GAME__;
      return game.handRigs.every((rig) => !rig.root.visible);
    }, null, { timeout: 45_000 });

    // The on-screen button toggles hands too.
    await page.click('#btn-photo-hands');
    state = await waitForState(page, (s) => s.photo.handsVisible === true, 12_000);
    expect(state.hud.photoHandsVisible).toBe(true);
    await page.click('#btn-photo-hands');
    await waitForState(page, (s) => s.photo.handsVisible === false, 12_000);

    // Showing hands then exiting resets to hidden on next photo entry.
    await page.keyboard.press('KeyH');
    await waitForState(page, (s) => s.photo.handsVisible === true, 12_000);
    await page.keyboard.press('KeyP');
    state = await waitForState(page, (s) => s.photoMode === false, 12_000);
    expect(state.photo.handsVisible).toBe(false);
    expect(state.photo.fov).toBe(64);
    await page.keyboard.press('KeyP');
    state = await waitForState(page, (s) => s.photoMode === true, 12_000);
    expect(state.photo.handsVisible).toBe(false);
    expect(await handsVisibility(page)).toEqual([false, false]);
  });

  test('фоторежим: сохранение кадра вызывает canvas.toBlob и скачивает PNG', async ({ page }) => {
    test.setTimeout(240_000);
    await bootGame(page);
    await page.evaluate(() => {
      const w = window as unknown as {
        __photoCaptures?: Array<{ type: string; width: number; height: number }>;
        __photoDownloads?: Array<{ download: string; href: string }>;
      };
      w.__photoCaptures = [];
      w.__photoDownloads = [];
      HTMLCanvasElement.prototype.toBlob = function (
        callback: BlobCallback,
        type?: string,
      ): void {
        w.__photoCaptures!.push({ type: type ?? '', width: this.width, height: this.height });
        callback(new Blob([new Uint8Array([137, 80, 78, 71])], { type: type ?? 'image/png' }));
      };
      HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement): void {
        w.__photoDownloads!.push({ download: this.download, href: this.href });
      };
      URL.createObjectURL = () => 'blob:pups-photo-stub';
      URL.revokeObjectURL = () => undefined;
    });

    // F in normal gameplay does nothing.
    await page.keyboard.press('KeyF');
    await page.waitForTimeout(400);
    expect((await getState(page)).photo.saveCount).toBe(0);

    await page.keyboard.press('KeyP');
    await waitForState(page, (s) => s.photoMode === true, 12_000);
    await expect(page.locator('#objective-card')).toBeHidden();
    await page.keyboard.press('KeyF');
    let state = await waitForState(page, (s) => s.photo.saveCount === 1, 45_000);
    expect(state.photo.lastFilename).toMatch(/^pups-photo-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}\.png$/);
    const first = await page.evaluate(() => {
      const w = window as unknown as {
        __photoCaptures: Array<{ type: string; width: number; height: number }>;
        __photoDownloads: Array<{ download: string; href: string }>;
      };
      return { captures: w.__photoCaptures, downloads: w.__photoDownloads };
    });
    expect(first.captures).toHaveLength(1);
    expect(first.captures[0].type).toBe('image/png');
    expect(first.captures[0].width).toBeGreaterThan(0);
    expect(first.captures[0].height).toBeGreaterThan(0);
    expect(first.downloads).toHaveLength(1);
    expect(first.downloads[0].download).toBe(state.photo.lastFilename);
    expect(first.downloads[0].href).toBe('blob:pups-photo-stub');

    // On-screen button saves again; UI remains hidden in photo mode.
    await page.click('#btn-photo-save');
    state = await waitForState(page, (s) => s.photo.saveCount === 2, 45_000);
    const second = await page.evaluate(() => {
      const w = window as unknown as {
        __photoCaptures: Array<{ type: string; width: number; height: number }>;
        __photoDownloads: Array<{ download: string; href: string }>;
      };
      return { captures: w.__photoCaptures, downloads: w.__photoDownloads };
    });
    expect(second.captures).toHaveLength(2);
    expect(second.downloads).toHaveLength(2);
    expect(second.downloads[1].download).toBe(state.photo.lastFilename);
    await expect(page.locator('#objective-card')).toBeHidden();

    // Restart resets photo filename/save state UI; save count is telemetry only.
    await page.keyboard.press('KeyP');
    await waitForState(page, (s) => s.photoMode === false, 12_000);
    await expect(page.locator('#btn-photo-save')).toContainText('Снимок');
  });

  test('контракт GLB: руки и Пупс соответствуют docs/CONTRACTS.md', () => {
    const root = resolve(import.meta.dirname, '..');
    function readGlb(relPath: string) {
      const path = resolve(root, relPath);
      const buf = readFileSync(path);
      expect(buf.toString('utf8', 0, 4)).toBe('glTF');
      let offset = 12;
      let json: {
        nodes?: Array<{ name?: string }>;
        animations?: Array<{ name?: string }>;
        meshes?: Array<{ name?: string; primitives?: Array<{ indices?: number; attributes?: { POSITION?: number } }> }>;
        accessors?: Array<{ count?: number }>;
        skins?: unknown[];
        materials?: Array<{ name?: string }>;
        images?: unknown[];
      } | null = null;
      while (offset < buf.length) {
        const chunkLength = buf.readUInt32LE(offset);
        const chunkType = buf.readUInt32LE(offset + 4);
        if (chunkType === 0x4e4f534a) {
          json = JSON.parse(buf.subarray(offset + 8, offset + 8 + chunkLength).toString('utf8').replace(/\0+$/, ''));
        }
        offset += 8 + chunkLength;
      }
      expect(json).not.toBeNull();
      const data = json!;
      const nodes = (data.nodes ?? []).map((n) => n.name).filter((n): n is string => !!n);
      const animations = (data.animations ?? []).map((a) => a.name).filter((n): n is string => !!n);
      const materials = (data.materials ?? []).map((m) => m.name).filter((n): n is string => !!n);
      let triangles = 0;
      for (const mesh of data.meshes ?? []) {
        for (const prim of mesh.primitives ?? []) {
          const count =
            prim.indices != null ? data.accessors?.[prim.indices]?.count ?? 0 : data.accessors?.[prim.attributes?.POSITION ?? -1]?.count ?? 0;
          triangles += Math.floor(count / 3);
        }
      }
      return {
        bytes: statSync(path).size,
        nodes: new Set(nodes),
        animations,
        meshNames: (data.meshes ?? []).map((m) => m.name),
        meshCount: (data.meshes ?? []).length,
        skins: (data.skins ?? []).length,
        materials: new Set(materials),
        images: (data.images ?? []).length,
        triangles,
      };
    }

    const hands = readGlb('public/models/hands.glb');
    for (const name of ['Hand_R_Rig', 'Hand_L_Rig', 'Hand_R_Mesh', 'Hand_L_Mesh']) {
      expect(hands.nodes.has(name), `hands.glb missing node ${name}`).toBe(true);
    }
    for (const side of ['R', 'L']) {
      for (const base of ['forearm', 'hand']) {
        expect(hands.nodes.has(`${base}_${side}`), `hands.glb missing bone ${base}_${side}`).toBe(true);
      }
      for (const finger of ['thumb', 'index', 'middle', 'ring', 'pinky']) {
        for (const joint of ['01', '02', '03']) {
          expect(hands.nodes.has(`${finger}_${joint}_${side}`), `hands.glb missing bone ${finger}_${joint}_${side}`).toBe(true);
        }
      }
    }
    expect(hands.skins).toBe(2);
    expect(hands.meshCount).toBe(2);
    expect([...hands.materials].sort()).toEqual(
      ['Hands_Cuff_Mat', 'Hands_Nail_Mat', 'Hands_Skin_Mat', 'Hands_Sleeve_Mat'],
    );
    expect(hands.images).toBeGreaterThanOrEqual(4);
    expect(hands.animations).toHaveLength(0);
    expect(hands.bytes).toBeLessThanOrEqual(8 * 1024 * 1024);
    expect(hands.triangles).toBeLessThanOrEqual(60_000);

    const pups = readGlb('public/models/pups.glb');
    for (const name of [
      'root', 'pelvis', 'spine_01', 'spine_02', 'chest', 'neck', 'head',
      'clavicle.L', 'upper_arm.L', 'forearm.L', 'hand.L',
      'clavicle.R', 'upper_arm.R', 'forearm.R', 'hand.R',
      'thigh.L', 'shin.L', 'foot.L', 'toe.L',
      'thigh.R', 'shin.R', 'foot.R', 'toe.R',
    ]) {
      expect(pups.nodes.has(name), `pups.glb missing node ${name}`).toBe(true);
    }
    for (const clip of ['idle', 'blink', 'giggle', 'cry', 'sleep', 'surprise']) {
      expect(pups.animations, `pups.glb missing clip ${clip}`).toContain(clip);
    }
    expect(pups.animations).toHaveLength(6);
    expect(pups.skins).toBeGreaterThanOrEqual(1);
    expect(pups.meshCount).toBe(5);
    for (const name of ['Pups_Body', 'Pups_Onesie', 'Pups_Eyes', 'Pups_Hair', 'Pups_Mouth']) {
      expect(pups.nodes.has(name), `pups.glb missing node ${name}`).toBe(true);
    }
    expect(pups.bytes).toBeLessThanOrEqual(15 * 1024 * 1024);
    expect(pups.triangles).toBeLessThanOrEqual(120_000);
  });
});
