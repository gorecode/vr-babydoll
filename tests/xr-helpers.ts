import { Page } from '@playwright/test';

export interface XRMockSnapshot {
  frames: number;
  isPresenting: boolean;
  hasSession: boolean;
  selecting: number | null;
  connected: [boolean, boolean];
  xrActive: boolean;
  bodyClass: string;
  phase: string;
  playerRig: [number, number, number];
  cameraLocal: [number, number, number];
  cameraFov: number;
  handRigVisible: [boolean, boolean];
  gripWrapVisible: [boolean, boolean];
  gripLineVisible: [boolean, boolean];
  trackedVisible: [boolean, boolean];
  trackedQuat: [[number, number, number, number], [number, number, number, number]];
  trackedCurl: [number, number];
  handSpacesHaveJoints: [boolean, boolean];
  canvasSize: [number, number];
  cameraAspect: number;
}

const XR_MOCK_INIT = String.raw`
(() => {
  const mock = {
    supported: true,
    frames: 0,
    session: null,
    frame: null,
    sources: [],
    poses: new Map(),
    jointOffsets: {
      wrist: [0, 0, 0],
      'index-finger-metacarpal': [-0.03, 0, -0.09],
      'pinky-finger-metacarpal': [0.03, 0, -0.09],
      'index-finger-phalanx-proximal': [-0.032, 0, -0.13],
      'index-finger-tip': [-0.035, 0, -0.17],
      'thumb-tip': [-0.075, 0, -0.09],
      'thumb-metacarpal': [-0.04, 0, -0.02],
    },
    handRoots: [
      { pos: [-0.2, 1.1, -0.6], quat: [0, 0, 0, 1] },
      { pos: [0.2, 1.1, -0.6], quat: [0, 0, 0, 1] },
    ],
    handMaps: [],
    handJointTokens: [],
    thumbTipOffset: [
      [-0.075, 0, -0.09],
      [-0.075, 0, -0.09],
    ],
    head: { pos: [0, 1.6, 0], quat: [0, 0, 0, 1] },
    refSpace: { __refSpace: true },
    animate: null,
  };

  const rotate = (v, q) => {
    const [x, y, z] = v;
    const [qx, qy, qz, qw] = q;
    const ix = qw * x + qy * z - qz * y;
    const iy = qw * y + qz * x - qx * z;
    const iz = qw * z + qx * y - qy * x;
    const iw = -qx * x - qy * y - qz * z;
    return [
      ix * qw + iw * -qx + iy * -qz - iz * -qy,
      iy * qw + iw * -qy + iz * -qx - ix * -qz,
      iz * qw + iw * -qz + ix * -qy - iy * -qx,
    ];
  };

  const matrixFrom = (pos, quat) => {
    const [x, y, z, w] = quat;
    const x2 = x + x, y2 = y + y, z2 = z + z;
    const xx = x * x2, xy = x * y2, xz = x * z2;
    const yy = y * y2, yz = y * z2, zz = z * z2;
    const wx = w * x2, wy = w * y2, wz = w * z2;
    return [
      1 - (yy + zz), xy + wz, xz - wy, 0,
      xy - wz, 1 - (xx + zz), yz + wx, 0,
      xz + wy, yz - wx, 1 - (xx + yy), 0,
      pos[0], pos[1], pos[2], 1,
    ];
  };

  const perspective = (fovDeg, aspect, near, far) => {
    const f = 1 / Math.tan((fovDeg * Math.PI) / 360);
    const nf = 1 / (near - far);
    return [
      f / aspect, 0, 0, 0,
      0, f, 0, 0,
      0, 0, (far + near) * nf, -1,
      0, 0, 2 * far * near * nf, 0,
    ];
  };

  const quatAim = (pos, target) => {
    const dx = target[0] - pos[0];
    const dy = target[1] - pos[1];
    const dz = target[2] - pos[2];
    const len = Math.hypot(dx, dy, dz) || 1;
    const d = [dx / len, dy / len, dz / len];
    // Rotate (0,0,-1) onto d.
    const vx = 0, vy = 0, vz = -1;
    const crx = vy * d[2] - vz * d[1];
    const cry = vz * d[0] - vx * d[2];
    const crz = vx * d[1] - vy * d[0];
    const dot = vx * d[0] + vy * d[1] + vz * d[2];
    let qx = crx, qy = cry, qz = crz, qw = 1 + dot;
    let ql = Math.hypot(qx, qy, qz, qw);
    if (ql < 1e-6) {
      qx = 1; qy = 0; qz = 0; qw = 0; ql = 1;
    }
    return [qx / ql, qy / ql, qz / ql, qw / ql];
  };

  const makeSource = (i) => {
    const targetRaySpace = { __space: 'ray' + i };
    const gripSpace = { __space: 'grip' + i };
    const pose = { pos: [i === 0 ? -0.25 : 0.25, 1.15, -0.35], quat: [0, 0, 0, 1] };
    mock.poses.set(targetRaySpace, pose);
    mock.poses.set(gripSpace, { pos: pose.pos.slice(), quat: pose.quat.slice() });
    const gamepad = { axes: [0, 0, 0, 0], buttons: [], connected: true, mapping: 'xr-standard', id: 'xr-mock', index: i, timestamp: 0 };
    const source = {
      handedness: i === 0 ? 'left' : 'right',
      targetRayMode: 'tracked-pointer',
      targetRaySpace,
      gripSpace,
      profiles: ['generic-controller'],
      gamepad,
      hand: null,
    };
    const handMap = new Map();
    for (const name of Object.keys(mock.jointOffsets)) {
      const token = { jointName: name, __owner: i };
      handMap.set(name, token);
      mock.handJointTokens.push(token);
    }
    mock.handMaps.push(handMap);
    return source;
  };

  mock.sources.push(makeSource(0), makeSource(1));

  const jointLocal = (owner, name) => {
    const root = mock.handRoots[owner];
    const off = name === 'thumb-tip' ? mock.thumbTipOffset[owner] : mock.jointOffsets[name];
    const r = rotate(off, root.quat);
    return { pos: [root.pos[0] + r[0], root.pos[1] + r[1], root.pos[2] + r[2]], quat: root.quat };
  };

  const makeFrame = (session) => ({
    session,
    getViewerPose() {
      if (session.visibilityState !== 'visible') return null;
      const m = matrixFrom(mock.head.pos, mock.head.quat);
      const proj = perspective(90, 1024 / 640, 0.03, 60);
      return {
        views: [
          { eye: 'left', projectionMatrix: proj.slice(), transform: { matrix: m.slice() } },
          { eye: 'right', projectionMatrix: proj.slice(), transform: { matrix: m.slice() } },
        ],
      };
    },
    getPose(space) {
      const pose = mock.poses.get(space);
      if (!pose) return null;
      return { transform: { matrix: matrixFrom(pose.pos, pose.quat) } };
    },
    getJointPose(joint) {
      if (!joint || joint.__owner === undefined) return null;
      const p = jointLocal(joint.__owner, joint.jointName);
      return { transform: { matrix: matrixFrom(p.pos, p.quat) }, radius: 0.012 };
    },
  });

  const createSession = () => {
    const listeners = new Map();
    const pending = new Set();
    let ended = false;
    let inputsDispatched = false;

    const session = {
      visibilityState: 'visible',
      environmentBlendMode: 'opaque',
      enabledFeatures: [],
      inputSources: mock.sources.slice(),
      renderState: { depthNear: 0.1, depthFar: 1000, baseLayer: null },
      addEventListener(type, fn) {
        let set = listeners.get(type);
        if (!set) { set = new Set(); listeners.set(type, set); }
        set.add(fn);
      },
      removeEventListener(type, fn) {
        const set = listeners.get(type);
        if (set) set.delete(fn);
      },
      dispatchEvent(ev) {
        const set = listeners.get(ev.type);
        if (set) for (const fn of [...set]) fn(ev);
        return true;
      },
      updateRenderState(partial) {
        Object.assign(session.renderState, partial || {});
      },
      requestReferenceSpace() {
        return Promise.resolve(mock.refSpace);
      },
      requestAnimationFrame(cb) {
        const id = setTimeout(() => {
          pending.delete(id);
          if (ended) return;
          if (!inputsDispatched) {
            inputsDispatched = true;
            session.dispatchEvent({ type: 'inputsourceschange', added: mock.sources.slice(), removed: [] });
          }
          mock.frames += 1;
          const time = typeof performance !== 'undefined' ? performance.now() : Date.now();
          if (typeof mock.animate === 'function') mock.animate(time);
          cb(time, frame);
        }, 16);
        pending.add(id);
        return id;
      },
      cancelAnimationFrame(id) {
        pending.delete(id);
        clearTimeout(id);
      },
      end() {
        if (ended) return;
        ended = true;
        for (const id of pending) clearTimeout(id);
        pending.clear();
        session._ended = true;
        session.dispatchEvent({ type: 'end' });
      },
    };
    const frame = makeFrame(session);
    session._ended = false;
    mock.session = session;
    mock.frame = frame;
    return session;
  };

  const xrSystem = {
    isSessionSupported(mode) {
      return Promise.resolve(mock.supported && mode === 'immersive-vr');
    },
    requestSession(mode) {
      if (!mock.supported || mode !== 'immersive-vr') {
        return Promise.reject(new Error('XR mock: immersive-vr is not supported'));
      }
      if (!mock.session || mock.session._ended) createSession();
      return Promise.resolve(mock.session);
    },
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() { return false; },
  };

  try {
    Object.defineProperty(navigator, 'xr', { value: xrSystem, configurable: true });
  } catch {
    navigator.xr = xrSystem;
  }

  class MockXRWebGLLayer {
    constructor(session, gl) {
      this.session = session;
      this.gl = gl;
      // A small stereo-agnostic swapchain keeps SwiftShader frames fast in tests.
      this.framebufferWidth = 256;
      this.framebufferHeight = 160;
      this.framebuffer = null;
      this.ignoreDepthValues = false;
      this.fixedFoveation = undefined;
    }
    getViewport() {
      return { x: 0, y: 0, width: this.framebufferWidth, height: this.framebufferHeight };
    }
  }
  try {
    Object.defineProperty(window, 'XRWebGLLayer', { value: MockXRWebGLLayer, configurable: true, writable: true });
  } catch {
    window.XRWebGLLayer = MockXRWebGLLayer;
  }
  try {
    Object.defineProperty(window, 'XRWebGLBinding', { value: undefined, configurable: true, writable: true });
  } catch {
    try { window.XRWebGLBinding = undefined; } catch {}
  }
  for (const Ctor of [window.WebGL2RenderingContext, window.WebGLRenderingContext]) {
    if (Ctor && Ctor.prototype) {
      try {
        Ctor.prototype.makeXRCompatible = function makeXRCompatible() { return Promise.resolve(); };
      } catch {}
    }
  }

  mock.setControllerPose = (i, pos, quat) => {
    const src = mock.sources[i];
    const ray = mock.poses.get(src.targetRaySpace);
    const grip = mock.poses.get(src.gripSpace);
    ray.pos = pos.slice();
    ray.quat = (quat || [0, 0, 0, 1]).slice();
    grip.pos = ray.pos.slice();
    grip.quat = ray.quat.slice();
  };
  mock.setControllerAim = (i, pos, target) => {
    mock.setControllerPose(i, pos, quatAim(pos, target));
  };
  mock.getControllerPose = (i) => {
    const ray = mock.poses.get(mock.sources[i].targetRaySpace);
    return { pos: ray.pos.slice(), quat: ray.quat.slice() };
  };
  mock.setAxes = (i, axes) => {
    mock.sources[i].gamepad.axes = axes.slice();
  };
  mock.setHeadPose = (pos, quat) => {
    mock.head.pos = pos.slice();
    mock.head.quat = (quat || [0, 0, 0, 1]).slice();
  };
  mock.sendSelectStart = (i) => {
    if (!mock.session) throw new Error('XR mock: no active session');
    mock.session.dispatchEvent({ type: 'selectstart', inputSource: mock.sources[i], frame: mock.frame });
  };
  mock.sendSelectEnd = (i) => {
    if (!mock.session) throw new Error('XR mock: no active session');
    mock.session.dispatchEvent({ type: 'selectend', inputSource: mock.sources[i], frame: mock.frame });
  };
  mock.endSession = () => {
    if (mock.session) mock.session.end();
  };
  mock.enableHands = (i) => {
    mock.sources[i].hand = mock.handMaps[i];
    if (mock.session) {
      mock.session.dispatchEvent({
        type: 'inputsourceschange',
        added: [mock.sources[i]],
        removed: [mock.sources[i]],
      });
    }
  };
  mock.setHandRoot = (i, pos, quat) => {
    mock.handRoots[i] = { pos: pos.slice(), quat: (quat || [0, 0, 0, 1]).slice() };
  };
  mock.placeHandTip = (i, tipPos) => {
    const off = mock.jointOffsets['index-finger-tip'];
    mock.handRoots[i] = {
      pos: [tipPos[0] - off[0], tipPos[1] - off[1], tipPos[2] - off[2]],
      quat: [0, 0, 0, 1],
    };
  };
  mock.setPinch = (i, pinched) => {
    if (pinched) {
      mock.thumbTipOffset[i] = [-0.027, 0, -0.162];
    } else {
      mock.thumbTipOffset[i] = [-0.075, 0, -0.09];
    }
  };
  mock.getHandRoot = (i) => mock.handRoots[i];

  window.__XR_MOCK__ = mock;
})();
`;

export async function installXRMock(page: Page): Promise<void> {
  await page.addInitScript({ content: XR_MOCK_INIT });
}

export async function getXRMock(page: Page): Promise<XRMockSnapshot> {
  return page.evaluate(() => {
    const g = (window as unknown as {
      __PUPS_GAME__: {
        phase: string;
        xrActive: boolean;
        xr: {
          selecting: number | null;
          connected: [boolean, boolean];
          handSpaces: Array<{ joints?: Record<string, unknown> }>;
          gripRigs: Array<{ wrap: { visible: boolean }; line: { visible: boolean } }>;
          trackedRigs: Array<{ root: { visible: boolean; quaternion: { toArray: () => number[] } }; curlValue: number }>;
        };
        renderer: {
          xr: { isPresenting: boolean };
          domElement: HTMLCanvasElement;
        };
        playerRig: { position: { toArray: () => number[] } };
        camera: {
          position: { toArray: () => number[] };
          fov: number;
          aspect: number;
        };
        handRigs: Array<{ root: { visible: boolean } }>;
      };
    }).__PUPS_GAME__;
    return {
      frames: (window as unknown as { __XR_MOCK__: { frames: number; session: unknown } }).__XR_MOCK__.frames,
      isPresenting: g.renderer.xr.isPresenting,
      hasSession: !!(window as unknown as { __XR_MOCK__: { session: unknown } }).__XR_MOCK__.session,
      selecting: g.xr ? g.xr.selecting : null,
      connected: g.xr ? g.xr.connected : [false, false],
      xrActive: g.xrActive,
      bodyClass: document.body.className,
      phase: g.phase,
      playerRig: g.playerRig.position.toArray() as [number, number, number],
      cameraLocal: g.camera.position.toArray() as [number, number, number],
      cameraFov: g.camera.fov,
      handRigVisible: [g.handRigs[0].root.visible, g.handRigs[1].root.visible],
      gripWrapVisible: [g.xr.gripRigs[0].wrap.visible, g.xr.gripRigs[1].wrap.visible],
      gripLineVisible: [g.xr.gripRigs[0].line.visible, g.xr.gripRigs[1].line.visible],
      trackedVisible: [g.xr.trackedRigs[0].root.visible, g.xr.trackedRigs[1].root.visible],
      trackedQuat: [
        g.xr.trackedRigs[0].root.quaternion.toArray() as [number, number, number, number],
        g.xr.trackedRigs[1].root.quaternion.toArray() as [number, number, number, number],
      ],
      trackedCurl: [g.xr.trackedRigs[0].curlValue, g.xr.trackedRigs[1].curlValue],
      handSpacesHaveJoints: [
        !!(g.xr.handSpaces[0].joints && g.xr.handSpaces[0].joints.wrist),
        !!(g.xr.handSpaces[1].joints && g.xr.handSpaces[1].joints.wrist),
      ],
      canvasSize: [g.renderer.domElement.width, g.renderer.domElement.height],
      cameraAspect: g.camera.aspect,
    };
  });
}

export async function waitXRFrames(page: Page, count = 2): Promise<void> {
  const start = await page.evaluate(() => (window as unknown as { __XR_MOCK__: { frames: number } }).__XR_MOCK__.frames);
  await page.waitForFunction(
    (min) => (window as unknown as { __XR_MOCK__?: { frames: number } }).__XR_MOCK__!.frames >= min,
    start + count,
    { timeout: 10_000, polling: 30 },
  );
}

export async function setControllerPose(
  page: Page,
  index: number,
  pos: [number, number, number],
  quat?: [number, number, number, number],
): Promise<void> {
  await page.evaluate(
    ([i, p, q]) => {
      const mock = (window as unknown as { __XR_MOCK__: { setControllerPose: (...args: unknown[]) => void } }).__XR_MOCK__;
      mock.setControllerPose(i, p, q);
    },
    [index, pos, quat ?? [0, 0, 0, 1]] as const,
  );
}

export async function setControllerAim(
  page: Page,
  index: number,
  pos: [number, number, number],
  target: [number, number, number],
): Promise<void> {
  await page.evaluate(
    ([i, p, t]) => {
      const mock = (window as unknown as { __XR_MOCK__: { setControllerAim: (i: number, p: number[], t: number[]) => void } }).__XR_MOCK__;
      mock.setControllerAim(i, p, t);
    },
    [index, pos, target] as const,
  );
}

export async function sendSelect(page: Page, phase: 'start' | 'end', index: number): Promise<void> {
  await page.evaluate(
    ([ph, i]) => {
      const mock = (window as unknown as {
        __XR_MOCK__: { sendSelectStart: (n: number) => void; sendSelectEnd: (n: number) => void };
      }).__XR_MOCK__;
      if (ph === 'start') mock.sendSelectStart(i);
      else mock.sendSelectEnd(i);
    },
    [phase, index] as const,
  );
}

export async function endXRSession(page: Page): Promise<void> {
  await page.evaluate(() => {
    (window as unknown as { __XR_MOCK__: { endSession: () => void } }).__XR_MOCK__.endSession();
  });
}

export async function setAxes(page: Page, index: number, axes: number[]): Promise<void> {
  await page.evaluate(
    ([i, a]) => {
      (window as unknown as { __XR_MOCK__: { setAxes: (i: number, a: number[]) => void } }).__XR_MOCK__.setAxes(i, a);
    },
    [index, axes] as const,
  );
}

export async function enableHands(page: Page, index: number): Promise<void> {
  await page.evaluate((i) => {
    (window as unknown as { __XR_MOCK__: { enableHands: (n: number) => void } }).__XR_MOCK__.enableHands(i);
  }, index);
}

export async function placeHandTip(page: Page, index: number, tip: [number, number, number]): Promise<void> {
  await page.evaluate(
    ([i, p]) => {
      (window as unknown as { __XR_MOCK__: { placeHandTip: (n: number, p: number[]) => void } }).__XR_MOCK__.placeHandTip(i, p);
    },
    [index, tip] as const,
  );
}

export async function setPinch(page: Page, index: number, pinched: boolean): Promise<void> {
  await page.evaluate(
    ([i, p]) => {
      (window as unknown as { __XR_MOCK__: { setPinch: (n: number, p: boolean) => void } }).__XR_MOCK__.setPinch(i, p);
    },
    [index, pinched] as const,
  );
}
