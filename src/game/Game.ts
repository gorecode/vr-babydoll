import {
  ACESFilmicToneMapping,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Clock,
  DoubleSide,
  Euler,
  Group,
  Line,
  LineBasicMaterial,
  MathUtils,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PCFSoftShadowMap,
  PerspectiveCamera,
  Plane,
  Quaternion,
  Raycaster,
  Scene,
  ShaderMaterial,
  Sprite,
  SpriteMaterial,
  SRGBColorSpace,
  Vector2,
  Vector3,
  WebGLRenderer,
  Object3D,
} from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { audio } from '../audio/AudioEngine';
import { XrPanel } from '../ui/XrPanel';
import { EndingSummary, Hud, QualityMode } from '../ui/Hud';
import { Basement, DrawingMarker, NoteMarker, RadioMarker } from './Basement';
import { actionHint, resolveWorldAction, WorldActionKind, WorldActionFlags } from './actions';
import { HandRig, HandsAsset, loadHandsAsset, orientHand } from './Hands';
import { bootProgress, bootText } from './boot';
import type { LoadProgress } from './loadProgress';
import { applyLookDelta, isAtExitDoor, MOUSE_LOOK_SENSITIVITY, rayHitsDoorPlane, TOUCH_LOOK_SENSITIVITY } from './navigation';
import { resolveQuality } from './quality';
import {
  DRAWING,
  GameEvent,
  GameProgress,
  LifeReactionKind,
  LifeReactions,
  LULLABY_SECONDS,
  NOTES,
  RADIO,
  TuckRitual,
} from './logic';
import { Pups, PupsAnchor } from './Pups';
import { NightShift, NightShiftEvent, NightShiftSummary, NightTarget, NIGHT_RECEIPT_TEXT } from './nightShift';
import { NightShiftScene } from './nightShiftScene';
import { Peephole, PeepholeAction, PeepholeEvent } from './peephole';
import { PeepholeScene } from './peepholeScene';
import {
  clampToRoom,
  CRADLE,
  CRADLE_POSITION,
  DOOR,
  HOME_TRANSFORM,
  overCradle,
  resolvePlayerMove,
  ROOM,
  SPAWN,
  TABLE,
} from './world';

type Phase = 'loading' | 'title' | 'playing';

const PHOTO_FOV_DEFAULT = 64;
const PHOTO_FOV_MIN = 26;
const PHOTO_FOV_MAX = 72;
const PHOTO_ZOOM_STEP = 0.035;

interface GrabSession {
  anchorId: string;
  mode: 'body' | 'head' | 'limb';
  planeDistance: number;
  lastTarget: Vector3;
  handSpeed: number;
  fastTime: number;
  rockDir: number;
  rockTravel: number;
  lastFlipAt: number;
  startedAt: number;
}

interface XRPointInfo {
  point: Vector3;
  forward: Vector3;
  origin: Vector3;
  isHands: boolean;
}

interface PerfState {
  fps: number;
  frameMs: number;
  calls: number;
  triangles: number;
  pixelRatio: number;
  autoScaled: boolean;
  quality: QualityMode;
}

interface XRState {
  controllers: Object3D[];
  grips: Object3D[];
  handSpaces: Object3D[];
  gripRigs: Array<{ wrap: Group; rig: HandRig; line: Line }>;
  trackedRigs: HandRig[];
  connected: [boolean, boolean];
  selecting: number | null;
  panel: XrPanel;
  turnReady: boolean;
  prevPoint: Vector3;
  handSpeed: number;
  gestureSource: number | null;
}

const CINEMATIC_SHADER = {
  uniforms: {
    tDiffuse: { value: null as unknown },
    uTime: { value: 0 },
    uGrain: { value: 0.012 },
    uVignette: { value: 0.34 },
    uSaturation: { value: 1.02 },
    uAberration: { value: 0.0012 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uTime;
    uniform float uGrain;
    uniform float uVignette;
    uniform float uSaturation;
    uniform float uAberration;
    varying vec2 vUv;

    float hash(vec2 p) {
      p = fract(p * vec2(123.34, 456.21));
      p += dot(p, p + 45.32);
      return fract(p.x * p.y);
    }

    void main() {
      vec2 centered = vUv - 0.5;
      float r2 = dot(centered, centered);
      vec2 offset = centered * r2 * uAberration * 4.0;
      vec3 col;
      col.r = texture2D(tDiffuse, vUv + offset).r;
      col.g = texture2D(tDiffuse, vUv).g;
      col.b = texture2D(tDiffuse, vUv - offset).b;

      float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = mix(vec3(luma), col, uSaturation);
      // subtle warm highlights, cool shadows
      col += vec3(0.018, 0.008, -0.012) * smoothstep(0.35, 0.95, luma);
      col += vec3(-0.008, 0.0, 0.014) * (1.0 - smoothstep(0.0, 0.35, luma));

      float vig = smoothstep(0.98, 0.28, length(centered * vec2(1.08, 1.0)));
      col *= mix(1.0, vig, uVignette);

      float grain = hash(vUv * vec2(1920.0, 1080.0) + fract(uTime) * 431.0) - 0.5;
      col += grain * uGrain;

      gl_FragColor = vec4(max(col, 0.0), 1.0);
    }
  `,
};

function approach(current: number, target: number, speed: number, dt: number): number {
  return MathUtils.lerp(current, target, 1 - Math.exp(-speed * dt));
}

export class Game {
  readonly progress = new GameProgress();
  readonly hud: Hud;
  readonly pups = new Pups();
  readonly basement = new Basement();
  readonly nightShift = new NightShift();
  readonly peephole = new Peephole();
  private nightScene!: NightShiftScene;
  private peepholeScene!: PeepholeScene;
  private peepholeDropFrame = false;
  private peepholeCheckpoints: Record<'obtain' | 'deliver', { x: number; z: number; yaw: number; pitch: number }> = {
    obtain: { x: 2.55, z: -2.95, yaw: 0, pitch: -0.2 },
    deliver: { x: 1.35, z: 1.45, yaw: 0, pitch: -0.2 },
  };

  private readonly renderer: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly camera: PerspectiveCamera;
  private readonly playerRig = new Group();
  private readonly composer: EffectComposer;
  private readonly bloom: UnrealBloomPass;
  private readonly cinematic: ShaderPass;
  private readonly clock = new Clock();

  private phase: Phase = 'loading';
  private canVR = false;
  private vrChecked = false;
  private xrPending = false;
  private photoMode = false;
  private photoFov = PHOTO_FOV_DEFAULT;
  private photoHandsVisible = false;
  private photoSaveCount = 0;
  private lastPhotoFilename = '';
  private pendingPhotoSave = false;

  // player / desktop camera
  private playerPos = new Vector3(SPAWN.x, 0, SPAWN.z);
  private yaw: number = SPAWN.yaw;
  private pitch: number = SPAWN.pitch;
  private readonly keys = new Set<string>();
  private bobTime = 0;
  private bobAmp = 0;
  private visualTime = 0;
  private elapsedRun = 0;

  // pointer
  private readonly pointerNdc = new Vector2(0, 0);
  private readonly pointerClient = new Vector2(0, 0);
  private pointerInside = false;
  private looking = false;
  private lastLookX = 0;
  private lastLookY = 0;
  private activeHand: 'R' | 'L' = 'R';
  private readonly hands: Record<'R' | 'L', HandRig>;
  private readonly handRigs: HandRig[];
  private readonly handVisualPos: Record<'R' | 'L', Vector3>;
  private readonly handVisualQuat: Record<'R' | 'L', Quaternion>;
  private readonly handTargetPos: Record<'R' | 'L', Vector3>;
  private readonly handTargetQuat: Record<'R' | 'L', Quaternion>;
  private readonly handCurl: Record<'R' | 'L', number>;
  private hoverAnchor: PupsAnchor | null = null;
  private hoverPoint = new Vector3();
  private hoverNote: NoteMarker | null = null;
  private hoverRadio: RadioMarker | null = null;
  private hoverDrawing: DrawingMarker | null = null;
  private hasHover = false;
  private hoverPickDistance = 0;
  private prevGesturePoint = new Vector3();
  private hasPrevGesturePoint = false;
  private gestureSpeed = 0;
  private grab: GrabSession | null = null;
  private readonly raycaster = new Raycaster();
  private readonly dragPlane = new Plane();
  private lastTrust = 40;

  // touch controls
  private readonly touchMode: boolean;
  private handMode: 'stroke' | 'grab' = 'stroke';
  private readonly touchMove = { forward: 0, strafe: 0 };
  private touchPointerId: number | null = null;
  private touchKind: 'look' | 'stroke' | 'grab' | null = null;
  private touchHoverActive = false;
  private hoverFromMouse = false;
  private joystickPointerId: number | null = null;
  private joystickEl: HTMLElement | null = null;
  private joystickKnob: HTMLElement | null = null;

  // camera shake
  private shakeTime = 0;
  private shakeDuration = 0;
  private shakeIntensity = 0;

  // ending
  private endingCountdown: number | null = null;
  private endingShown = false;
  private endingSummary: {
    variant: 'warm' | 'bitter';
    trust: number;
    notesRead: number;
    notesTotal: number;
    elapsedSeconds: number;
    radioHeard: boolean;
    drawingCollected: boolean;
    tucked: boolean;
  } | null = null;
  private epilogue = false;
  private exitShown = false;
  private pendingExitSummary: EndingSummary | null = null;
  private nightOutcomeShown = false;
  private nightDropFrame = false;
  private nightWasFrozen = false;
  private nightXrMove = { x: 0, z: 0 };
  private nightLastSnapshotKey = '';
  private nightFocusLost = false;

  // life reactions, breathing and the cradle blanket ritual
  private readonly lifeReactions = new LifeReactions();
  private readonly tuckRitual = new TuckRitual();
  private readonly blanket: CradleBlanket;
  private tuckAim = false;
  private playerMoving = false;
  private sleepBreathTimer = 0;
  private lastLifeReaction: LifeReactionKind | null = null;
  private readonly lifeCounts = { yawn: 0, murmur: 0, lamp: 0 };

  // rigged Blender hands asset
  private handsAsset: HandsAsset | null = null;
  private handsUsingFallback = false;

  // XR world-space action hint (in-world menu for controller/hand users)
  private xrHintText = '';
  private xrHintSprite: Sprite | null = null;
  private xrHintCanvas: HTMLCanvasElement | null = null;
  private xrHintTexture: CanvasTexture | null = null;

  // quality / audio
  private quality: QualityMode = 'high';
  private muted = false;
  private audioUnlocked = false;
  private lampOverride: number | null = null;
  private reducedMotionQuery: MediaQueryList | null = null;

  // footsteps (desktop/touch and XR locomotion)
  private stepAccum = 0;
  private stepSide = -1;
  private xrStepAccum = 0;

  // adaptive render scale + perf stats
  private basePixelRatio = 1;
  private highPixelRatio = 1;
  private autoScaled = false;
  private adaptiveEnabled = true;
  private adaptiveEmaMs = 0;
  private adaptiveSlowMs = 0;
  private adaptiveFresh = true;
  private adaptiveToastShown = false;
  private perf: PerfState = {
    fps: 0,
    frameMs: 0,
    calls: 0,
    triangles: 0,
    pixelRatio: 1,
    autoScaled: false,
    quality: 'high',
  };
  private perfFrames = 0;
  private perfElapsed = 0;
  private statsEl: HTMLDivElement | null = null;
  private statsStyle: HTMLStyleElement | null = null;
  private statsAccum = 0;

  // XR
  private xrActive = false;
  private xr: XRState | null = null;

  // reusable maths
  private readonly _v1 = new Vector3();
  private readonly _v2 = new Vector3();
  private readonly _v3 = new Vector3();
  private readonly _v4 = new Vector3();
  private readonly _v5 = new Vector3();
  private readonly _q1 = new Quaternion();
  private readonly _q2 = new Quaternion();
  private readonly _e1 = new Euler();
  private readonly _panPos = new Vector3();
  private readonly _panDir = new Vector3();
  private readonly _panRight = new Vector3();
  private readonly _panQ = new Quaternion();

  // reusable camera basis / desktop hand / XR scratch objects
  private readonly _camPos = new Vector3();
  private readonly _camDir = new Vector3();
  private readonly _camRight = new Vector3();
  private readonly _camUp = new Vector3();
  private readonly _camQ = new Quaternion();
  private readonly _handForward = new Vector3();
  private readonly _handUp = new Vector3();
  private readonly _handDir = new Vector3();
  private readonly _handBack = new Vector3();
  private readonly _gesturePoint = new Vector3();
  private readonly _xrV1 = new Vector3();
  private readonly _xrV2 = new Vector3();
  private readonly _xrV3 = new Vector3();
  private readonly _xrV4 = new Vector3();
  private readonly _xrV5 = new Vector3();
  private readonly _xrV6 = new Vector3();
  private readonly _xrV7 = new Vector3();
  private readonly _xrV8 = new Vector3();
  private readonly _xrHeadWorld = new Vector3();
  private readonly _xrHintOrigin = new Vector3();
  private readonly _xrHintDir = new Vector3();
  private readonly _xrHintUp = new Vector3();
  private readonly _xrInfoA: XRPointInfo = {
    point: new Vector3(),
    forward: new Vector3(),
    origin: new Vector3(),
    isHands: false,
  };
  private readonly _xrInfoB: XRPointInfo = {
    point: new Vector3(),
    forward: new Vector3(),
    origin: new Vector3(),
    isHands: false,
  };

  constructor(container: HTMLElement) {
    const canvasHost = container;
    const params = new URLSearchParams(window.location.search);
    this.touchMode =
      params.get('touch') === '1' || (window.matchMedia?.('(pointer: coarse)').matches ?? false);
    document.body.classList.toggle('touch-mode', this.touchMode);
    this.renderer = new WebGLRenderer({ antialias: true, powerPreference: 'high-performance', alpha: false });
    this.renderer.setClearColor(0x070806, 1);
    this.renderer.outputColorSpace = SRGBColorSpace;
    this.renderer.toneMapping = ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFSoftShadowMap;
    this.renderer.info.autoReset = false;
    this.basePixelRatio = Math.min(window.devicePixelRatio || 1, 2);
    this.highPixelRatio = this.basePixelRatio;
    this.renderer.setPixelRatio(this.basePixelRatio);
    canvasHost.appendChild(this.renderer.domElement);
    this.renderer.domElement.setAttribute('aria-label', 'Сцена подвала с Пупсом');
    this.renderer.domElement.tabIndex = -1;

    this.scene.background = null;
    this.camera = new PerspectiveCamera(64, window.innerWidth / window.innerHeight, 0.03, 60);
    this.camera.position.set(0, SPAWN.eyeHeight, 0);
    this.playerRig.add(this.camera);
    this.scene.add(this.playerRig);

    this.scene.add(this.pups.root);
    this.scene.add(this.basement.root);
    this.nightScene = new NightShiftScene(this.scene, this.pups);
    this.peepholeScene = new PeepholeScene(this.scene, this.basement);
    this.blanket = new CradleBlanket();
    this.scene.add(this.blanket.mesh);
    this.pups.callbacks = {
      onBodyCarryStart: (wasInCradle) => this.onBodyCarryStart(wasInCradle),
      onBodyRelease: (placed, dropHeight) => this.onBodyRelease(placed, dropHeight),
      onLanded: (hard) => this.onPupsLanded(hard),
    };

    // 3D desktop hands
    this.hands = { R: new HandRig('R'), L: new HandRig('L') };
    this.handRigs = [this.hands.R, this.hands.L];
    this.handVisualPos = { R: new Vector3(), L: new Vector3() };
    this.handVisualQuat = { R: new Quaternion(), L: new Quaternion() };
    this.handTargetPos = { R: new Vector3(), L: new Vector3() };
    this.handTargetQuat = { R: new Quaternion(), L: new Quaternion() };
    this.handCurl = { R: 0.24, L: 0.25 };
    for (const rig of this.handRigs) {
      rig.root.visible = false;
      this.scene.add(rig.root);
    }

    // postprocessing
    this.composer = new EffectComposer(this.renderer);
    this.composer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.composer.setSize(window.innerWidth, window.innerHeight);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new UnrealBloomPass(new Vector2(window.innerWidth, window.innerHeight), 0.16, 0.5, 0.95);
    this.composer.addPass(this.bloom);
    this.cinematic = new ShaderPass(CINEMATIC_SHADER as never);
    this.composer.addPass(this.cinematic);
    this.composer.addPass(new OutputPass());

    this.loadQualityFromUrl();

    this.hud = new Hud({
      onStart: () => void this.handleStart(),
      onVR: () => void this.enterVR(),
      onHelpOpen: () => this.hud.openHelp(),
      onHelpClose: () => this.hud.closeHelp(),
      onPause: () => this.openPause(),
      onResume: () => this.closePause(),
      onRestart: () => this.restartRun(),
      onClearPose: () => {
        this.closePause();
        this.clearPose(false);
      },
      onSoundToggle: () => this.toggleSound(),
      onQualityToggle: () => this.toggleQuality(),
      onNoteClose: () => this.closeNote(),
      onEndingStay: () => this.stayAfterEnding(),
      onHandModeToggle: () => this.toggleHandMode(),
      onPhotoToggle: () => this.togglePhotoMode(),
      onDrawingClose: () => this.closeDrawing(),
      onRadioStop: () => this.stopRadio(),
      onRadioTranscript: () => this.toggleRadioTranscriptRead(),
      onPhotoHandsToggle: () => this.togglePhotoHands(),
      onPhotoSave: () => this.requestPhotoSave(),
      onNightAction: (target) => this.handleNightAction(target),
      onNightReceiptClose: () => this.handleNightReceiptClose(),
      onPeepholeAction: (action) => this.handlePeepholeAction(action),
    });
    this.hud.setHandMode(this.handMode);
    this.bindReducedMotion();

    this.bindInput();
    this.setupXR();
    this.applyQuality();
    if (new URLSearchParams(window.location.search).get('stats') === '1') this.setupStatsOverlay();
    window.addEventListener('resize', () => this.onResize());
  }

  // ─────────────────────────── init ───────────────────────────

  private reportBoot(stage: Parameters<typeof bootProgress>[0], fraction: number): void {
    this.hud.setBoot(bootProgress(stage, fraction), bootText(stage, fraction));
  }

  async init(): Promise<void> {
    this.reportBoot('basement', 0);
    await this.basement.load(`${import.meta.env.BASE_URL}models/basement.glb`, (f) => this.reportBoot('basement', f));
    this.reportBoot('pups', 0);
    await this.pups.load(`${import.meta.env.BASE_URL}models/pups.glb`, (f) => this.reportBoot('pups', f));
    this.pups.setCamera(this.camera);
    this.reportBoot('hands', 0);
    await this.loadHands((f) => this.reportBoot('hands', f));
    // Re-apply quality now that the basement lights, dust and shadows exist.
    this.applyQuality();
    this.reportBoot('finish', 1);

    // VR capability probe
    try {
      const xr = (navigator as Navigator & { xr?: XRSystem }).xr;
      this.canVR = xr ? await xr.isSessionSupported('immersive-vr').catch(() => false) : false;
    } catch {
      this.canVR = false;
    }
    this.vrChecked = true;
    this.hud.setVRAvailable(this.canVR);

    this.phase = 'title';
    this.setupTitleCamera();
    this.updateTitleCamera(0);

    this.exposeDebugApi();
    this.renderer.setAnimationLoop((time) => this.frame(time));
    this.hud.finishBoot();
    this.hud.showTitle(this.canVR);
    this.hud.setMuted(this.muted);
    this.hud.setQuality(this.quality);

    if (new URLSearchParams(window.location.search).has('autostart')) {
      await this.handleStart();
    }
  }

  private async loadHands(onProgress?: LoadProgress): Promise<void> {
    try {
      this.handsAsset = await loadHandsAsset(`${import.meta.env.BASE_URL}models/hands.glb`, onProgress);
      const rigs: HandRig[] = [...this.handRigs];
      if (this.xr) {
        for (const grip of this.xr.gripRigs) rigs.push(grip.rig);
        for (const tracked of this.xr.trackedRigs) rigs.push(tracked);
      }
      let allOk = rigs.length > 0;
      for (const rig of rigs) {
        if (!rig.attachAsset(this.handsAsset)) allOk = false;
      }
      this.handsUsingFallback = !allOk;
      if (this.handsAsset) this.nightScene.attachHands(this.handsAsset);
      if (!allOk) console.warn('[Hands] hands.glb loaded without the expected rig');
    } catch (error) {
      console.warn('[Hands] GLB failed to load:', error);
      this.handsUsingFallback = true;
    }
  }

  private bindInput(): void {
    const canvas = this.renderer.domElement;
    window.addEventListener('keydown', (e) => this.onKeyDown(e));
    window.addEventListener('keyup', (e) => this.onKeyUp(e));
    window.addEventListener('blur', () => this.onBlur());
    window.addEventListener('focus', () => {
      this.nightFocusLost = false;
      this.nightDropFrame = true;
    });
    window.addEventListener('pointermove', (e) => this.onPointerMove(e));
    window.addEventListener('pointerup', (e) => this.onPointerUp(e));
    window.addEventListener('pointercancel', (e) => this.onPointerCancel(e));
    canvas.addEventListener('pointerdown', (e) => this.onPointerDown(e));
    // Pointer Events only fire pointerdown for the first pressed button: a
    // secondary (RMB) press while LMB is held mid-carry arrives as mousedown.
    canvas.addEventListener('mousedown', (e) => {
      if (e.button === 2) this.beginMouseLook(e.clientX, e.clientY);
    });
    window.addEventListener('mouseup', (e) => {
      if (e.button === 2) this.endMouseLook();
    });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    canvas.addEventListener('wheel', (e) => this.onWheel(e), { passive: false });
    canvas.addEventListener('pointerleave', () => {
      if (!this.grab && !this.looking) {
        this.pointerInside = false;
      }
    });
    canvas.addEventListener('pointerenter', () => {
      this.pointerInside = true;
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        this.nightFocusLost = true;
        this.onBlur();
        this.resetAdaptive();
      } else {
        this.nightFocusLost = false;
        this.nightDropFrame = true;
      }
      this.adaptiveFresh = true;
    });
    const joystick = document.getElementById('touch-joystick');
    const knob = document.getElementById('touch-joystick-knob');
    this.joystickEl = joystick;
    this.joystickKnob = knob;
    if (joystick && knob) {
      joystick.addEventListener('pointerdown', (e) => this.onJoystickDown(e));
      joystick.addEventListener('pointermove', (e) => this.onJoystickMove(e));
      joystick.addEventListener('pointerup', (e) => this.onJoystickEnd(e));
      joystick.addEventListener('pointercancel', (e) => this.onJoystickEnd(e));
      joystick.addEventListener('lostpointercapture', (e) => this.onJoystickEnd(e));
    }
  }

  // ─────────────────────────── quality / sound ───────────────────────────

  private loadQualityFromUrl(): void {
    const params = new URLSearchParams(window.location.search);
    const q = params.get('quality');
    const coarse = window.matchMedia?.('(pointer: coarse)').matches ?? false;
    const decision = resolveQuality(q, {
      touchMode: this.touchMode,
      coarsePointer: coarse,
      smallViewport: window.innerWidth <= 760,
      deviceMemory: (navigator as Navigator & { deviceMemory?: number }).deviceMemory,
    });
    this.quality = decision.mode;
    if (decision.reason === 'mobile') {
      this.highPixelRatio = 1;
      this.autoScaled = false;
    }
    if (params.get('adaptive') === '0') this.adaptiveEnabled = false;
  }

  private applyPixelRatio(): void {
    const dpr = this.quality === 'high' ? this.highPixelRatio : 1;
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.renderer.setPixelRatio(dpr);
    this.composer.setPixelRatio(dpr);
    this.renderer.setSize(w, h);
    this.composer.setSize(w, h);
  }

  private applyQuality(): void {
    const high = this.quality === 'high';
    this.applyPixelRatio();
    this.renderer.shadowMap.enabled = high;
    this.renderer.shadowMap.needsUpdate = high;
    this.bloom.enabled = high;
    this.bloom.strength = 0.16;
    this.bloom.radius = 0.5;
    this.bloom.threshold = 0.95;
    this.cinematic.uniforms.uGrain.value = high ? 0.012 : 0.008;
    this.basement.setQuality(high);
    this.hud.setQuality(this.quality);
    this.perf.quality = this.quality;
    this.perf.pixelRatio = this.renderer.getPixelRatio();
    this.perf.autoScaled = this.autoScaled;
  }

  private toggleQuality(): void {
    this.quality = this.quality === 'high' ? 'low' : 'high';
    if (this.quality === 'high') {
      this.highPixelRatio = this.basePixelRatio;
      this.autoScaled = false;
    }
    this.resetAdaptive();
    this.applyQuality();
    this.hud.toast(this.quality === 'high' ? 'Графика: высокое качество' : 'Графика: низкое качество', 'info', 1800);
  }

  private resetAdaptive(): void {
    this.adaptiveEmaMs = 0;
    this.adaptiveSlowMs = 0;
  }

  private updateAdaptive(rawDt: number): void {
    if (!this.adaptiveEnabled || this.quality !== 'high') return;
    if (this.xrActive || this.renderer.xr.isPresenting || document.hidden || this.hud.isPaused || this.hud.isModalOpen) {
      this.resetAdaptive();
      return;
    }
    if (this.phase === 'loading') return;
    if (this.adaptiveFresh) {
      this.adaptiveFresh = false;
      this.resetAdaptive();
      return;
    }
    if (this.highPixelRatio <= 1) return;
    const frameMs = rawDt * 1000;
    if (!Number.isFinite(frameMs) || frameMs <= 0) return;
    this.adaptiveEmaMs = this.adaptiveEmaMs === 0 ? frameMs : this.adaptiveEmaMs + (frameMs - this.adaptiveEmaMs) * 0.08;
    if (this.adaptiveEmaMs > 34) {
      this.adaptiveSlowMs += frameMs;
      if (this.adaptiveSlowMs >= 2500) {
        this.highPixelRatio = Math.round(Math.max(1, this.highPixelRatio - 0.25) * 100) / 100;
        this.autoScaled = true;
        this.resetAdaptive();
        this.applyPixelRatio();
        if (!this.adaptiveToastShown) {
          this.adaptiveToastShown = true;
          this.hud.toast('Графика адаптирована под производительность', 'info');
        }
      }
    } else {
      this.adaptiveSlowMs = 0;
    }
  }

  private setupStatsOverlay(): void {
    if (this.statsEl) return;
    const style = document.createElement('style');
    style.id = 'perf-stats-style';
    style.textContent = `
      #perf-stats {
        position: fixed;
        top: 10px;
        left: 50%;
        transform: translateX(-50%);
        z-index: 30;
        pointer-events: none;
        user-select: none;
        box-sizing: border-box;
        max-width: calc(100vw - 16px);
        padding: 6px 9px;
        border: 1px solid rgba(238, 203, 146, 0.28);
        border-radius: 5px;
        background: rgba(8, 10, 8, 0.74);
        color: #f0d8ad;
        font: 500 11px/1.45 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
        letter-spacing: 0.02em;
        white-space: pre;
        overflow: hidden;
        text-shadow: 0 1px 1px rgba(0, 0, 0, 0.65);
        backdrop-filter: blur(4px);
      }
      @media (max-width: 900px) {
        #perf-stats {
          top: auto;
          left: 8px;
          bottom: 88px;
          transform: none;
          font-size: 10px;
          line-height: 1.4;
        }
        /* Keep the debug overlay clear of the touch joystick on phones. */
        body.touch-mode #perf-stats {
          left: auto;
          right: 8px;
          bottom: 118px;
          max-width: 48vw;
        }
      }
      @media (max-width: 900px) and (max-height: 500px) {
        body.touch-mode #perf-stats {
          top: 8px;
          right: 8px;
          bottom: auto;
          max-width: 180px;
          font-size: 9px;
        }
      }
    `;
    document.head.appendChild(style);
    this.statsStyle = style;
    const el = document.createElement('div');
    el.id = 'perf-stats';
    el.dataset.testid = 'perf-stats';
    el.setAttribute('role', 'status');
    el.setAttribute('aria-label', 'Статистика производительности');
    el.textContent = this.formatPerf();
    document.body.appendChild(el);
    this.statsEl = el;
  }

  private formatPerf(): string {
    const p = this.perf;
    return `FPS ${p.fps.toFixed(1)} · ${p.frameMs.toFixed(1)} ms\ncalls ${p.calls} · triangles ${p.triangles}\npixelRatio ${p.pixelRatio.toFixed(2)} · quality ${p.quality}\nautoScaled ${p.autoScaled ? 'yes' : 'no'}`;
  }

  private samplePerf(rawDt: number): void {
    this.perf.calls = this.renderer.info.render.calls;
    this.perf.triangles = this.renderer.info.render.triangles;
    this.perf.pixelRatio = this.renderer.getPixelRatio();
    this.perf.autoScaled = this.autoScaled;
    this.perf.quality = this.quality;
    if (rawDt > 0 && Number.isFinite(rawDt)) {
      this.perfFrames += 1;
      this.perfElapsed += rawDt;
      if (this.perfElapsed >= 0.5) {
        const avgMs = (this.perfElapsed / this.perfFrames) * 1000;
        this.perf.frameMs = avgMs;
        this.perf.fps = 1000 / Math.max(0.1, avgMs);
        this.perfFrames = 0;
        this.perfElapsed = 0;
      }
    }
    if (this.statsEl) {
      this.statsAccum += rawDt > 0 ? rawDt : 0;
      if (this.statsAccum >= 0.5) {
        this.statsAccum = 0;
        this.statsEl.textContent = this.formatPerf();
      }
    }
  }

  private getPerf(): PerfState {
    return { ...this.perf };
  }

  private toggleSound(): void {
    this.muted = !this.muted;
    audio.setMuted(this.muted);
    this.hud.setMuted(this.muted);
    if (!this.muted) void this.unlockAudio();
  }

  private async unlockAudio(): Promise<void> {
    if (this.audioUnlocked) return;
    try {
      await audio.unlock();
      this.audioUnlocked = true;
      audio.setMuted(this.muted);
    } catch {
      // audio is optional; the scene stays playable silently
    }
  }

  // ─────────────────────────── game flow ───────────────────────────

  private async handleStart(): Promise<void> {
    await this.unlockAudio();
    audio.startAmbient();
    this.beginPlayingState();
  }

  private beginPlayingState(): void {
    this.resetRun();
    this.phase = 'playing';
    this.hud.enterGame(this.canVR);
  }

  private resetRun(): void {
    this.setPhotoMode(false);
    this.stopRadio();
    this.xr?.panel.close();
    this.nightShift.reset();
    this.nightScene.stop();
    this.peephole.reset();
    this.peepholeScene.stop();
    this.peepholeDropFrame = true;
    this.hud.leavePeephole();
    this.hud.leaveNightShift();
    this.nightOutcomeShown = false;
    this.nightDropFrame = true;
    this.nightWasFrozen = false;
    this.nightXrMove = { x: 0, z: 0 };
    this.nightLastSnapshotKey = '';
    this.progress.reset();
    this.lastTrust = this.progress.trust;
    this.pups.resetAll();
    this.basement.restoreNotes();
    this.basement.restoreDrawing();
    this.basement.setRadioActive(false);
    this.basement.setDoorTarget(false);
    this.basement.setLampLevel(1);
    this.basement.setCradleHighlight(false);
    this.lampOverride = null;
    this.endingCountdown = null;
    this.endingShown = false;
    this.endingSummary = null;
    this.epilogue = false;
    this.exitShown = false;
    this.pendingExitSummary = null;
    this.lifeReactions.reset();
    this.tuckRitual.reset();
    this.tuckAim = false;
    this.playerMoving = false;
    this.sleepBreathTimer = 0;
    this.lastLifeReaction = null;
    this.lifeCounts.yawn = 0;
    this.lifeCounts.murmur = 0;
    this.lifeCounts.lamp = 0;
    this.blanket.update(0, 0, 0);
    this.grab = null;
    this.hoverAnchor = null;
    this.hoverNote = null;
    this.hoverRadio = null;
    this.hoverDrawing = null;
    this.hasHover = false;
    this.hasPrevGesturePoint = false;
    this.shakeTime = 0;
    this.shakeDuration = 0;
    this.elapsedRun = 0;
    this.bobAmp = 0;
    this.bobTime = 0;
    this.stepAccum = 0;
    this.stepSide = -1;
    this.xrStepAccum = 0;
    this.keys.clear();
    this.looking = false;
    this.resetTouchInput();
    this.handMode = 'stroke';
    this.hud.setHandMode('stroke');
    this.activeHand = 'R';
    this.stopMusic();
    this.hud.hideEnding();
    this.hud.hideExit();
    this.hud.hideDrawing();
    this.hud.hideRadioTranscript();
    this.hud.setEpilogueHint(false);
    this.hud.closeNote();
    this.hud.closeDrawing();
    this.hud.closePause();
    this.hud.closeHelp();
    this.hud.clearToasts();
    this.hud.setXRActive(false);

    this.playerPos.set(SPAWN.x, 0, SPAWN.z);
    this.yaw = SPAWN.yaw;
    this.pitch = SPAWN.pitch;
    this.photoFov = PHOTO_FOV_DEFAULT;
    this.photoHandsVisible = false;
    this.pendingPhotoSave = false;
    this.hud.setPhotoHandsVisible(false);
    this.playerRig.position.set(this.playerPos.x, 0, this.playerPos.z);
    this.camera.position.set(0, SPAWN.eyeHeight, 0);
    this.camera.quaternion.setFromEuler(this._e1.set(this.pitch, this.yaw, 0, 'YXZ'));
    this.camera.fov = PHOTO_FOV_DEFAULT;
    this.camera.updateProjectionMatrix();
    this.prevGesturePoint.set(0, 0, 0);
    if (this.basement.loaded) {
      this.basement.setLampLevel(1);
    }
  }

  private stopMusic(): void {
    audio.stopMusicBox();
    audio.stopHeartbeat();
  }

  private restartRun(): void {
    audio.startAmbient();
    this.resetRun();
    this.phase = 'playing';
    this.hud.enterGame(this.canVR);
    audio.startAmbient();
  }

  private openPause(): void {
    if (this.phase !== 'playing') return;
    if (this.hud.isEndingOpen || this.hud.isExitOpen || this.hud.isNoteOpen || this.hud.isDrawingOpen || this.hud.isHelpOpen || this.hud.isNightReceiptOpen) return;
    if (this.nightShift.active && this.nightShift.snapshot().stage === 'done') return;
    if (this.peephole.active && !this.peephole.snapshot().canPause) return;
    this.stopRadio();
    this.setPhotoMode(false);
    // Opening the menu mid-carry lowers the doll gently instead of dropping it.
    if (this.grab) this.cancelGrabSafely();
    this.keys.clear();
    this.looking = false;
    this.stepAccum = 0;
    this.xrStepAccum = 0;
    this.resetTouchInput();
    this.hud.openPause();
  }

  private closePause(): void {
    this.hud.closePause();
    this.keys.clear();
  }

  private stayAfterEnding(): void {
    this.hud.hideEnding();
    if (this.phase !== 'playing') return;
    this.epilogue = true;
    this.exitShown = false;
    this.stopRadio();
    this.setPhotoMode(false);
    this.hud.enterGame(this.canVR, false);
    this.hud.setEpilogueHint(true);
    this.keys.clear();
    this.looking = false;
    this.resetTouchInput();
    this.grab = null;
    this.hoverAnchor = null;
    this.hoverNote = null;
    this.hoverRadio = null;
    this.hoverDrawing = null;
    this.activeHand = 'R';
    this.handMode = 'stroke';
    this.hud.setHandMode('stroke');
  }

  /** Player has stayed after the ending (or is in XR after sleep) and reached the open doorway. */
  private isAtExitDoor(): boolean {
    const p = this.playerWorldPos();
    return isAtExitDoor(p.x, p.z, this.epilogue || (this.xrActive && this.progress.asleep), this.progress.asleep);
  }

  /** Does the current pointer NDC ray hit the open doorway plane? */
  private aimsAtExitDoor(): boolean {
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);
    return rayHitsDoorPlane(this.raycaster.ray.origin, this.raycaster.ray.direction);
  }

  private rayAimsAtBlanket(origin: { x: number; y: number; z: number }, direction: { x: number; y: number; z: number }): boolean {
    if (!this.pups.isInCradle) return false;
    const cx = CRADLE_POSITION.x;
    const cy = CRADLE_POSITION.y + 0.06;
    const cz = CRADLE_POSITION.z + 0.05;
    const ox = origin.x - cx;
    const oy = origin.y - cy;
    const oz = origin.z - cz;
    const t = -(ox * direction.x + oy * direction.y + oz * direction.z);
    if (t < 0) return false;
    const closestSq = ox * ox + oy * oy + oz * oz - t * t;
    return closestSq <= 0.38 * 0.38;
  }

  /** Flag bag for the shared action priority table (see actions.ts). */
  private actionFlags(partial: Partial<WorldActionFlags> = {}): WorldActionFlags {
    return {
      asleep: this.progress.asleep,
      xrActive: this.xrActive,
      epilogue: this.epilogue,
      nearDoor: this.isAtExitDoor(),
      aimsDoor: false,
      inCradle: this.pups.isInCradle,
      nearCradle: this.nearCradle(),
      aimsBlanket: false,
      hoverDrawing: false,
      hoverRadio: false,
      hoverNote: false,
      pupsTarget: false,
      ...partial,
    };
  }

  private leaveThroughDoor(): void {
    if (this.nightShift.active || this.exitShown || !this.progress.asleep) return;
    if (!this.epilogue && !this.xrActive) return;
    this.exitShown = false;
    this.epilogue = false;
    this.keys.clear();
    this.looking = false;
    this.resetTouchInput();
    this.grab = null;
    this.hoverAnchor = null;
    this.hoverNote = null;
    this.hoverRadio = null;
    this.hoverDrawing = null;
    this.hasHover = false;
    this.stopRadio();
    this.xr?.panel.close();
    this.setPhotoMode(false);
    this.hud.setEpilogueHint(false);
    this.triggerFlicker(0.5);
    audio.playSfx('door', { volume: 0.9, pan: this.panForPoint(DOOR.x, 1.1, DOOR.z, 0.7) });
    const snap = this.progress.snapshot();
    const summary: NightShiftSummary = {
      variant: this.endingSummary?.variant ?? this.progress.endingVariant ?? 'bitter',
      trust: snap.trust,
      notesRead: snap.notesRead.length,
      notesTotal: NOTES.length,
      elapsedSeconds: this.elapsedRun,
      radioHeard: snap.radioHeard,
      drawingCollected: snap.drawingCollected,
    };
    this.startNightShift(summary);
  }

  private startNightShift(summary: NightShiftSummary): void {
    if (!this.nightShift.start(summary, { tuckedCount: this.tuckRitual.count, peephole: true })) return;
    this.nightOutcomeShown = false;
    this.nightDropFrame = true;
    this.nightWasFrozen = false;
    this.nightXrMove = { x: 0, z: 0 };
    this.endingSummary = null;
    this.endingShown = false;
    this.epilogue = false;
    this.exitShown = false;
    this.setPhotoMode(false);
    this.stopRadio();
    this.xr?.panel.close();
    this.basement.setDoorTarget(false);
    this.basement.setRadioActive(false);
    this.basement.setCradleHighlight(false);
    this.basement.setLampLevel(0.72);
    this.lampOverride = null;
    this.keys.clear();
    this.looking = false;
    this.resetTouchInput();
    for (const rig of this.handRigs) rig.root.visible = false;
    this.grab = null;
    this.hoverAnchor = null;
    this.hoverNote = null;
    this.hoverRadio = null;
    this.hoverDrawing = null;
    this.hasHover = false;
    this.nightScene.start(summary.variant, false);
    this.hud.enterNightShift();
    this.hud.setPrompt('');
    const events = this.nightShift.drainEvents();
    const snapshot = this.nightShift.snapshot();
    this.hud.updateNightShift(snapshot);
    this.nightScene.update(snapshot, this.camera, 0, {
      xrActive: this.xrActive,
      reducedMotion: this.prefersReducedMotion(),
    });
    this.processNightEvents(events);
  }

  private startPeepholeChapter(): void {
    const nightSnap = this.nightShift.snapshot();
    const rhythm = nightSnap.knockRhythm ?? [0.8, 1.8];
    if (!this.peephole.start({ rhythm, variant: this.nightShift.variant ?? 'warm' })) return;
    this.peepholeCheckpoints = {
      obtain: { x: this.playerPos.x, z: this.playerPos.z, yaw: this.yaw, pitch: this.pitch },
      deliver: { x: this.playerPos.x, z: this.playerPos.z, yaw: this.yaw, pitch: this.pitch },
    };
    this.peepholeDropFrame = true;
    this.nightDropFrame = true;
    this.basement.setDoorTarget(false);
    this.basement.setLampLevel(0.72);
    this.stopRadio();
    this.xr?.panel.close();
    this.keys.clear();
    this.looking = false;
    this.resetTouchInput();
    for (const rig of this.handRigs) rig.root.visible = false;
    this.grab = null;
    this.hoverAnchor = null;
    this.hoverNote = null;
    this.hoverRadio = null;
    this.hoverDrawing = null;
    this.hasHover = false;
    this.hud.setPrompt('');
    this.hud.enterPeephole();
    this.peepholeScene.start();
    const events = this.peephole.drainEvents();
    this.processPeepholeEvents(events);
    const snapshot = this.peephole.snapshot();
    this.hud.updatePeephole(snapshot);
    this.peepholeScene.update(snapshot, this.camera, 0, {
      xrActive: this.xrActive,
      reducedMotion: this.prefersReducedMotion(),
      playerPos: this.playerWorldPos(),
    });
    const ns = this.nightShift.snapshot();
    this.nightScene.update(ns, this.camera, 0, {
      xrActive: false,
      reducedMotion: this.prefersReducedMotion(),
      playerPos: this.playerWorldPos(),
    });
    if (this.xrActive) this.setXRHint(snapshot.hint);
  }

  private handlePeepholeAction(action: PeepholeAction): void {
    this.peepholePerform(action);
  }

  private peepholeNearLook(): boolean {
    const p = this.playerWorldPos();
    const pos = this.peepholeScene.targetPosition('look');
    return isAtExitDoor(p.x, p.z, true, true) || Math.hypot(p.x - pos.x, p.z - pos.z) <= 1.8;
  }

  private peepholeNearRecorder(): boolean {
    const p = this.playerWorldPos();
    const pos = this.peepholeScene.targetPosition('record');
    return Math.hypot(p.x - pos.x, p.z - pos.z) <= 1.7;
  }

  private peepholePerform(action: PeepholeAction, opts: { pointer?: boolean } = {}): boolean {
    if (!this.peephole.active || this.photoMode) return false;
    const snap = this.peephole.snapshot();
    if (!snap.actions.includes(action)) return false;
    if (action === 'look') {
      if (!this.peepholeNearLook()) {
        this.hud.toast('Подойди к двери', 'info', 1400);
        return false;
      }
      if (opts.pointer && !this.aimsAtExitDoor()) {
        this.hud.toast(this.touchMode ? 'Коснись двери' : 'Наведись на дверь', 'info', 1200);
        return false;
      }
    }
    if (action === 'record' && !this.peepholeNearRecorder()) {
      this.hud.toast('Подойди к магнитофону', 'info', 1400);
      return false;
    }
    const accepted = this.peephole.act(action);
    const events = this.peephole.drainEvents();
    this.processPeepholeEvents(events);
    if (this.peephole.active) {
      const snapshot = this.peephole.snapshot();
      this.hud.updatePeephole(snapshot);
      this.peepholeScene.update(snapshot, this.camera, 0, {
        xrActive: this.xrActive,
        reducedMotion: this.prefersReducedMotion(),
        playerPos: this.playerWorldPos(),
      });
      if (this.xrActive) this.setXRHint(snapshot.hint);
    }
    return accepted;
  }

  private peepholeInteractByKey(): void {
    if (!this.peephole.active || this.photoMode) return;
    const snap = this.peephole.snapshot();
    if (snap.actions.length === 0) return;
    if (snap.actions.includes('close')) {
      this.peepholePerform('close');
      return;
    }
    if (snap.actions.includes('record') && this.peepholeNearRecorder()) {
      this.peepholePerform('record');
      return;
    }
    if (snap.actions.includes('look') && this.peepholeNearLook()) {
      this.peepholePerform('look');
      return;
    }
    if (snap.actions.includes('mirror')) {
      this.peepholePerform('mirror');
      return;
    }
    if (snap.actions.includes('look')) this.peepholePerform('look');
  }

  private peepholePointerInteract(): boolean {
    if (!this.peephole.active || this.photoMode) return false;
    const snap = this.peephole.snapshot();
    if (snap.actions.length === 0 || snap.viewOpen) return false;
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);
    const picked = this.peepholeScene.pickWorldTarget(this.raycaster, snap);
    if (picked) {
      this.peepholePerform(picked, { pointer: true });
      return true;
    }
    return false;
  }

  private processPeepholeEvents(events: PeepholeEvent[]): void {
    for (const event of events) {
      switch (event.type) {
        case 'sfx':
          audio.playSfx(event.name, { volume: event.volume ?? 0.6 });
          break;
        case 'segment': {
          const p = this.playerWorldPos();
          this.peepholeCheckpoints[event.segment] = {
            x: p.x,
            z: p.z,
            yaw: this.xrActive ? this.playerRig.rotation.y : this.yaw,
            pitch: this.pitch,
          };
          break;
        }
        case 'assist':
          this.hud.toast(event.text, 'info', 4200);
          break;
        case 'rollback': {
          const cp = this.peepholeCheckpoints[event.segment];
          if (this.xrActive) {
            this.playerRig.position.set(cp.x, 0, cp.z);
            this.playerRig.rotation.y = cp.yaw;
            this.playerRig.updateMatrixWorld(true);
            this.nightXrMove = { x: 0, z: 0 };
          } else {
            const resolved = resolvePlayerMove(this.playerPos.x, this.playerPos.z, cp.x, cp.z);
            this.playerPos.set(resolved.x, 0, resolved.z);
            this.playerRig.position.set(this.playerPos.x, 0, this.playerPos.z);
            this.yaw = cp.yaw;
            this.pitch = cp.pitch;
            this.camera.position.set(0, SPAWN.eyeHeight, 0);
            this.camera.quaternion.setFromEuler(this._e1.set(this.pitch, this.yaw, 0, 'YXZ'));
            this.camera.fov = 64;
            this.camera.updateProjectionMatrix();
          }
          this.keys.clear();
          this.looking = false;
          this.resetTouchInput();
          this.nightDropFrame = true;
          this.peepholeDropFrame = true;
          break;
        }
        case 'complete':
          this.completePeepholeChapter();
          break;
        case 'subtitle':
        case 'knock':
        case 'recorded':
        case 'stage-clue':
        case 'caught':
        case 'photo':
        case 'check':
        case 'view':
          break;
      }
    }
  }

  private completePeepholeChapter(): void {
    this.nightShift.completePeephole();
    this.hud.leavePeephole();
    this.peephole.stop();
    this.peepholeScene.stop();
    this.basement.setDoorTarget(false);
    this.nightDropFrame = true;
    this.peepholeDropFrame = true;
    this.nightXrMove = { x: 0, z: 0 };
    const snap = this.nightShift.snapshot();
    this.hud.updateNightShift(snap);
    this.nightScene.update(snap, this.camera, 0, {
      xrActive: this.xrActive,
      reducedMotion: this.prefersReducedMotion(),
      playerPos: this.playerWorldPos(),
    });
    if (this.xrActive) this.setXRHint(snap.hint);
  }

  private handleNightAction(target: NightTarget): void {
    this.nightPerform(target);
  }

  private handleNightReceiptClose(): void {
    if (!this.hud.isNightReceiptOpen) return;
    this.hud.closeNightReceipt();
    this.nightPerform('receipt-close');
  }

  private nightPerform(target: NightTarget, opts: { pointer?: boolean } = {}): boolean {
    if (!this.nightShift.active || this.photoMode) return false;
    if (this.hud.isNightReceiptOpen && target !== 'receipt-close') return false;
    if (target !== 'receipt-close' && target !== 'cover') {
      if (!this.nightNearTarget(target)) {
        this.hud.toast('Подойди ближе', 'info', 1400);
        return false;
      }
      if ((target === 'door' || target === 'knock') && opts.pointer && !this.aimsAtExitDoor()) {
        this.hud.toast(this.touchMode ? 'Коснись двери' : 'Наведись на дверь', 'info', 1200);
        return false;
      }
    }
    this.nightShift.release(target);
    const accepted = this.nightShift.press(target);
    this.nightShift.release(target);
    const events = this.nightShift.drainEvents();
    const snapshot = this.nightShift.snapshot();
    this.processNightEvents(events);
    if (this.peephole.active) return accepted;
    this.hud.updateNightShift(this.nightShift.snapshot());
    this.nightScene.update(this.nightShift.snapshot(), this.camera, 0, {
      xrActive: this.xrActive,
      reducedMotion: this.prefersReducedMotion(),
    });
    void snapshot;
    return accepted;
  }

  private nightMoveCommand(): { moveX: number; moveZ: number } {
    if (this.xrActive) return { moveX: this.nightXrMove.x, moveZ: this.nightXrMove.z };
    const forward = (this.keys.has('KeyW') ? 1 : 0) - (this.keys.has('KeyS') ? 1 : 0) + this.touchMove.forward;
    const strafe = (this.keys.has('KeyD') ? 1 : 0) - (this.keys.has('KeyA') ? 1 : 0) + this.touchMove.strafe;
    return { moveX: strafe, moveZ: forward };
  }

  private nightNearTarget(target: NightTarget): boolean {
    if (target === 'receipt-close' || target === 'cover') return true;
    const p = this.playerWorldPos();
    if (target === 'door' || target === 'knock') {
      return isAtExitDoor(p.x, p.z, true, true);
    }
    const pos = this.nightScene.targetPosition(target);
    return Math.hypot(p.x - pos.x, p.z - pos.z) <= 1.6;
  }

  private nightInteractByKey(): void {
    if (!this.nightShift.active || this.photoMode) return;
    const snapshot = this.nightShift.snapshot();
    if (this.hud.isNightReceiptOpen) {
      this.handleNightReceiptClose();
      return;
    }
    const targets = snapshot.availableTargets;
    if (targets.length === 0) return;
    const valid = targets.filter((t) => this.nightNearTarget(t));
    if (valid.length === 0) {
      this.hud.toast('Подойди ближе к цели', 'info', 1400);
      return;
    }
    if (valid.length === 1) {
      this.nightPerform(valid[0]);
      return;
    }
    // Multiple targets (the choice at the receipt): pick the nearest valid one.
    const p = this.playerWorldPos();
    let best = valid[0];
    let bestDist = Infinity;
    for (const target of valid) {
      const pos = this.nightScene.targetPosition(target);
      const dist = Math.hypot(p.x - pos.x, p.z - pos.z);
      if (dist < bestDist) {
        bestDist = dist;
        best = target;
      }
    }
    this.nightPerform(best);
  }

  private nightPointerInteract(): boolean {
    if (!this.nightShift.active || this.photoMode) return false;
    const snapshot = this.nightShift.snapshot();
    if (snapshot.covered) {
      this.nightPerform('cover');
      return true;
    }
    if (this.hud.isNightReceiptOpen) return false;
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);
    const picked = this.nightScene.pickWorldTarget(this.raycaster, snapshot);
    if (picked) {
      this.nightPerform(picked, { pointer: true });
      return true;
    }
    return false;
  }

  private processNightEvents(events: NightShiftEvent[]): void {
    for (const event of events) {
      switch (event.type) {
        case 'sfx':
          audio.playSfx(event.name, {
            volume: event.volume ?? 0.7,
            pan: event.pan ?? 0,
          });
          break;
        case 'receipt':
          if (event.open) {
            if (!this.xrActive) this.hud.openNightReceipt();
          } else {
            this.hud.closeNightReceipt();
          }
          break;
        case 'assist':
          this.hud.toast(event.text, 'info', 2400);
          break;
        case 'idle':
          this.hud.toast(event.kind === 'route' ? `Маршрут по полу: ${event.text}` : `Подсказка: ${event.text}`, 'info', 2200);
          break;
        case 'done':
          this.onNightOutcome(event.outcome);
          break;
        case 'peephole-request':
          if (!this.peephole.active) this.startPeepholeChapter();
          break;
        case 'stage':
          if (event.stage === 'choice') this.basement.setDoorAjar(true);
          else if (event.stage === 'landing') this.basement.setDoorTarget(false);
          else if (event.stage === 'receipt' || event.stage === 'left') this.basement.setDoorTarget(false);
          break;
        case 'subtitle':
          if (event.text === 'Дверь открывается') this.basement.setDoorTarget(true);
          break;
        case 'hint':
        case 'patrol':
        case 'fail':
        case 'knock':
        case 'knock-rejected':
        case 'choice':
          break;
      }
    }
  }

  private onNightOutcome(outcome: 'warm' | 'bitter' | 'secret'): void {
    if (this.xrActive) {
      this.nightDropFrame = true;
      return;
    }
    this.showNightOutcomeNow();
  }

  private showNightOutcomeNow(): void {
    if (this.nightOutcomeShown) return;
    const snapshot = this.nightShift.snapshot();
    if (!snapshot.outcome) return;
    this.nightOutcomeShown = true;
    this.exitShown = true;
    this.keys.clear();
    this.looking = false;
    this.resetTouchInput();
    this.setPhotoMode(false);
    this.hud.setPrompt('');
    this.hud.leaveNightShift();
    this.hud.showNightOutcome(snapshot);
  }

  // ─────────────────────────── cradle blanket & life ───────────────────────────

  private playerWorldPos(): { x: number; z: number } {
    if (!this.xrActive) return { x: this.playerPos.x, z: this.playerPos.z };
    // Room-scale XR: the viewer's head can sit metres away from the rig origin.
    this.camera.getWorldPosition(this._xrHeadWorld);
    return { x: this._xrHeadWorld.x, z: this._xrHeadWorld.z };
  }

  private nearCradle(radius = 2.65): boolean {
    const p = this.playerWorldPos();
    return Math.hypot(p.x - CRADLE_POSITION.x, p.z - CRADLE_POSITION.z) <= radius;
  }

  /** Ray-sphere test against the blanket raised over the sleeping doll. */
  private aimsAtBlanket(): boolean {
    if (!this.pups.isInCradle) return false;
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);
    const ray = this.raycaster.ray;
    return this.rayAimsAtBlanket(ray.origin, ray.direction);
  }

  private tuckPups(): void {
    if (this.nightShift.active) return;
    if (!this.progress.asleep || !this.pups.isInCradle) return;
    if (!this.tuckRitual.request(this.progress.asleep, this.pups.isInCradle)) return;
    const first = this.tuckRitual.count === 1;
    audio.playSfx('tuck', {
      volume: first ? 0.72 : 0.55,
      pitch: first ? 1 : 1.06,
      pan: this.cradlePan(),
    });
    if (first) {
      this.hud.toast('Ты бережно укрыл Пупса одеялом', 'good', 2600);
    } else {
      this.hud.toast('Одеяло поправлено — Пупс тихо сопит', 'info', 1900);
    }
  }

  private lampFlickerValue(): number {
    // Read-only access to Basement's existing flicker value without adding API there.
    const b = this.basement as unknown as { flickerValue?: number };
    return typeof b.flickerValue === 'number' ? b.flickerValue : 1;
  }

  private onLifeReaction(kind: LifeReactionKind): void {
    this.lastLifeReaction = kind;
    this.lifeCounts[kind] += 1;
    if (kind === 'yawn') {
      this.pups.reactLife('yawn');
      audio.playSfx('yawn', { volume: 0.6, pan: this.pupsPan() });
    } else if (kind === 'murmur') {
      this.pups.reactLife('murmur');
      audio.playSfx('murmur', { volume: 0.5, pan: this.pupsPan() });
    } else {
      this.pups.reactLife('squint');
      audio.playSfx('coo', { volume: 0.36, pitch: 1.1, pan: this.pupsPan() });
    }
  }

  private updateTuckAndBlanket(dt: number): void {
    this.tuckRitual.update(dt, this.progress.asleep);
    this.blanket.update(
      this.tuckRitual.progress,
      this.visualTime,
      this.tuckRitual.pulse,
      this.progress.asleep && !this.tuckRitual.covered && this.pups.isInCradle,
    );
  }

  private closeNote(): void {
    this.hud.closeNote();
    this.keys.clear();
  }

  private closeDrawing(): void {
    this.hud.closeDrawing();
    this.keys.clear();
  }

  private readNote(id: string): void {
    if (this.nightShift.active) return;
    if (this.phase !== 'playing' || this.grab || this.hud.isPaused) return;
    const note = this.progress.readNote(id);
    if (!note) return;
    this.stopRadio();
    const marker = this.basement.getNoteById(id);
    const notePan = marker
      ? this.panForPoint(marker.mesh.position.x, marker.mesh.position.y, marker.mesh.position.z, 0.8)
      : 0;
    this.basement.markNoteCollected(id);
    audio.playSfx('paper', { volume: 0.8, pan: notePan });
    const index = NOTES.findIndex((n) => n.id === id);
    if (this.xrActive && this.xr) {
      this.xr.panel.openNote(note);
    } else {
      this.hud.openNote(note, Math.max(0, index));
      this.hasHover = false;
      this.hoverAnchor = null;
      this.hoverNote = null;
      this.hoverRadio = null;
      this.hoverDrawing = null;
    }
    this.processProgressEvents();
  }

  private readDrawing(): void {
    if (this.nightShift.active) return;
    if (this.phase !== 'playing' || this.grab || this.hud.isPaused || this.hud.isModalOpen) return;
    this.stopRadio();
    const first = this.progress.collectDrawing();
    const focus = this.basement.drawingFocus;
    const pan = this.panForPoint(focus.x, focus.y, focus.z, 0.8);
    this.basement.markDrawingCollected();
    audio.playSfx('paper', { volume: first ? 0.8 : 0.45, pan });
    if (this.xrActive && this.xr) {
      this.xr.panel.openDrawing(DRAWING);
    } else {
      this.hud.openDrawing(DRAWING);
    }
    this.hasHover = false;
    this.hoverAnchor = null;
    this.hoverNote = null;
    this.hoverRadio = null;
    this.hoverDrawing = null;
    if (first) this.processProgressEvents();
  }

  private toggleRadio(): void {
    if (this.nightShift.active) return;
    if (this.phase !== 'playing' || this.grab || this.hud.isPaused || this.progress.asleep) return;
    if (this.progress.radioPlaying) {
      this.stopRadio();
      return;
    }
    void this.unlockAudio();
    if (!this.progress.startRadio()) return;
    audio.startTape();
    this.basement.setRadioActive(true);
    this.triggerFlicker(0.25);
    const focus = this.basement.radioFocus;
    audio.playSfx('paper', { volume: 0.22, pan: this.panForPoint(focus.x, focus.y, focus.z, 0.8) });
    if (this.xrActive && this.xr) {
      this.xr.panel.openRadio(RADIO);
    } else {
      this.hud.showRadioTranscript(true);
    }
    this.processProgressEvents();
  }

  private stopRadio(): void {
    this.progress.stopRadio();
    audio.stopTape();
    this.basement.setRadioActive(false);
    this.hud.hideRadioTranscript();
    // Keep an open XR transcript readable after the tape ends or is stopped.
  }

  /** Re-open the transcript of an already heard tape without playing audio again. */
  private toggleRadioTranscriptRead(): void {
    if (this.nightShift.active) return;
    if (!this.progress.radioHeard || this.progress.radioPlaying) return;
    if (this.phase !== 'playing' || this.hud.isModalOpen || this.hud.isPaused) return;
    if (this.xrActive && this.xr) {
      if (this.xr.panel.radio) this.xr.panel.close();
      else this.xr.panel.openRadio(RADIO);
      return;
    }
    if (this.hud.isRadioOpen) this.hud.hideRadioTranscript();
    else this.hud.showRadioTranscript(false);
  }

  private nearestNote(): NoteMarker | null {
    let best: NoteMarker | null = null;
    let bestD = 1.7;
    const { x: px, z: pz } = this.playerWorldPos();
    for (const n of this.basement.notes) {
      if (n.collected) continue;
      const d = Math.hypot(n.mesh.position.x - px, n.mesh.position.z - pz);
      if (d < bestD) {
        bestD = d;
        best = n;
      }
    }
    return best;
  }

  private nearestLore():
    | { kind: 'note'; note: NoteMarker }
    | { kind: 'drawing'; drawing: DrawingMarker }
    | { kind: 'radio'; radio: RadioMarker }
    | null {
    const { x: px, z: pz } = this.playerWorldPos();
    let best: { kind: 'note'; note: NoteMarker } | { kind: 'drawing'; drawing: DrawingMarker } | { kind: 'radio'; radio: RadioMarker } | null = null;
    let bestScore = 1;
    for (const n of this.basement.notes) {
      if (n.collected) continue;
      const d = Math.hypot(n.mesh.position.x - px, n.mesh.position.z - pz);
      const score = d / 1.7;
      if (score < bestScore) {
        bestScore = score;
        best = { kind: 'note', note: n };
      }
    }
    const drawing = this.basement.drawingMarker;
    if (drawing) {
      const d = Math.hypot(drawing.mesh.position.x - px, drawing.mesh.position.z - pz);
      const score = d / 1.8;
      if (score < bestScore) {
        bestScore = score;
        best = { kind: 'drawing', drawing };
      }
    }
    const radio = this.basement.radioMarker;
    if (radio) {
      const d = Math.hypot(radio.group.position.x - px, radio.group.position.z - pz);
      const score = d / 1.45;
      if (score < bestScore) {
        bestScore = score;
        best = { kind: 'radio', radio };
      }
    }
    return best;
  }

  private clearPose(showToast = true): void {
    if (this.nightShift.active) return;
    if (this.phase !== 'playing') return;
    if (this.pups.isCarried || this.pups.isGrabbing) {
      if (showToast) this.hud.toast('Сначала опусти Пупса', 'info', 1800);
      return;
    }
    this.pups.clearPose();
    if (showToast) this.hud.toast('Ручки, ножки и голова Пупса возвращены в исходную позу', 'info', 2200);
  }

  private onBodyCarryStart(wasInCradle: boolean): void {
    this.progress.beginCarry(wasInCradle);
    this.pups.react('surprise');
    this.basement.setCradleHighlight(true);
    this.triggerFlicker(0.35);
    audio.playSfx('grab', { volume: 0.6, pan: this.pupsPan() });
    this.processProgressEvents();
  }

  private onBodyRelease(placed: boolean, dropHeight: number): void {
    this.progress.endCarry(placed, dropHeight);
    this.basement.setCradleHighlight(false);
    if (placed) {
      audio.playSfx('coo', { volume: 0.6, pan: this.pupsPan() });
    } else if (dropHeight <= 0.2) {
      audio.playSfx('release', { volume: 0.5, pan: this.pupsPan() });
    }
    this.processProgressEvents();
  }

  private onPupsLanded(hard: boolean): void {
    audio.playSfx('thud', { volume: hard ? 0.95 : 0.5, pan: this.pupsPan() });
    this.triggerFlicker(hard ? 0.8 : 0.3);
    if (hard) this.addShake(0.45, 0.55);
  }

  private prefersReducedMotion(): boolean {
    return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  }

  private bindReducedMotion(): void {
    const query = window.matchMedia?.('(prefers-reduced-motion: reduce)') ?? null;
    this.reducedMotionQuery = query;
    if (!query) return;
    this.basement.setReducedMotion(query.matches);
    query.addEventListener?.('change', (event) => this.basement.setReducedMotion(event.matches));
  }

  private syncReducedMotion(): void {
    if (this.reducedMotionQuery) this.basement.setReducedMotion(this.reducedMotionQuery.matches);
  }

  private triggerFlicker(seconds: number): void {
    if (!this.prefersReducedMotion()) this.basement.flickerBurst(seconds);
  }

  private addShake(intensity: number, duration: number): void {
    if (this.prefersReducedMotion()) return;
    if (intensity >= this.shakeIntensity || this.shakeTime >= this.shakeDuration) {
      this.shakeIntensity = intensity;
      this.shakeDuration = duration;
      this.shakeTime = duration;
    }
  }

  private processProgressEvents(): void {
    const events = this.progress.drainEvents();
    for (const event of events) this.handleEvent(event);
    const trust = Math.round(this.progress.trust);
    if (trust !== this.lastTrust) {
      const diff = trust - this.lastTrust;
      if (!events.some((e) => e.type === 'note')) {
        this.hud.bumpTrust(diff >= 0 ? 'good' : 'bad');
      }
      this.lastTrust = trust;
    }
  }

  private handleEvent(event: GameEvent): void {
    switch (event.type) {
      case 'objective':
        this.hud.pulseObjective();
        this.hud.toast(`Готово: ${event.def.doneText}`, 'good', 3200);
        if (event.index >= 2) audio.playSfx('success', { volume: 0.55, pan: this.cradlePan() });
        break;
      case 'toast':
        this.hud.toast(event.text, event.tone, 4200);
        break;
      case 'coo':
        audio.playSfx('coo', { volume: 0.75, pan: this.pupsPan() });
        break;
      case 'giggle':
        this.pups.react('giggle');
        audio.playSfx('giggle', { volume: 0.9, pan: this.pupsPan() });
        this.hud.toast('Пупс заливисто смеётся!', 'good', 2400);
        this.triggerFlicker(0.3);
        break;
      case 'cry':
        this.pups.react('cry');
        audio.playSfx('cry', { volume: 0.9, pan: this.pupsPan() });
        this.triggerFlicker(1.3);
        this.addShake(0.3, 0.45);
        break;
      case 'sleep':
        this.onSleep();
        break;
      case 'ending': {
        const snap = this.progress.snapshot();
        this.endingSummary = {
          variant: event.variant,
          trust: snap.trust,
          notesRead: snap.notesRead.length,
          notesTotal: NOTES.length,
          elapsedSeconds: this.elapsedRun,
          radioHeard: snap.radioHeard,
          drawingCollected: snap.drawingCollected,
          tucked: this.tuckRitual.covered,
        };
        break;
      }
      case 'note':
        this.hud.bumpTrust('good');
        break;
      case 'lore':
        if (event.id === 'drawing' && event.first) this.hud.toast(DRAWING.toast, 'good', 2600);
        break;
      case 'carry-start':
      case 'carry-end':
        break;
    }
    void LULLABY_SECONDS;
  }

  private onSleep(): void {
    this.stopRadio();
    this.pups.setAsleep(true);
    this.grab = null;
    this.hoverAnchor = null;
    this.basement.setCradleHighlight(false);
    this.basement.setDoorTarget(true);
    this.triggerFlicker(0.8);
    this.lampOverride = 0.36;
    audio.playSfx('success', { volume: 0.5, pan: this.cradlePan() });
    audio.startMusicBox();
    audio.stopHeartbeat();
    this.endingCountdown = 5.2;
    this.endingShown = false;
  }

  // ─────────────────────────── events ───────────────────────────

  private onBlur(): void {
    this.nightFocusLost = true;
    this.nightDropFrame = true;
    this.keys.clear();
    this.looking = false;
    this.stepAccum = 0;
    this.resetTouchInput();
    this.stopRadio();
    this.setPhotoMode(false);
    // Losing focus mid-carry must not count as a drop: lower Pups gently instead.
    if (this.grab) this.cancelGrabSafely();
  }

  private togglePhotoMode(): void {
    if (this.photoMode) {
      this.setPhotoMode(false);
      return;
    }
    if (this.phase !== 'playing' || this.hud.isModalOpen || this.xrActive) return;
    if (this.grab || this.pups.isCarried || this.pups.isGrabbing) {
      this.hud.toast('Сначала отпусти Пупса', 'info', 1600);
      return;
    }
    this.setPhotoMode(true);
  }

  private setPhotoMode(active: boolean): void {
    if (this.photoMode === active) return;
    this.photoMode = active;
    this.photoFov = PHOTO_FOV_DEFAULT;
    this.photoHandsVisible = false;
    this.pendingPhotoSave = false;
    if (!this.xrActive) {
      this.camera.fov = PHOTO_FOV_DEFAULT;
      this.camera.updateProjectionMatrix();
    }
    if (active) {
      this.stopRadio();
      this.hoverAnchor = null;
      this.hoverNote = null;
      this.hoverRadio = null;
      this.hoverDrawing = null;
      this.hasHover = false;
      this.hasPrevGesturePoint = false;
      this.resetTouchInput();
      for (const rig of this.handRigs) rig.root.visible = false;
      this.hud.setPointerVisible(false);
      this.hud.setHoverLabel(null);
    }
    this.hud.setPhotoHandsVisible(false);
    this.hud.setPhotoMode(active);
  }

  private onWheel(e: WheelEvent): void {
    if (!this.photoMode || this.phase !== 'playing' || this.xrActive) return;
    e.preventDefault();
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
    this.setPhotoFov(this.photoFov + e.deltaY * unit * PHOTO_ZOOM_STEP);
  }

  private setPhotoFov(fov: number): void {
    const next = MathUtils.clamp(fov, PHOTO_FOV_MIN, PHOTO_FOV_MAX);
    if (Math.abs(next - this.photoFov) < 1e-4) return;
    this.photoFov = next;
    this.camera.fov = next;
    this.camera.updateProjectionMatrix();
  }

  private togglePhotoHands(): void {
    if (!this.photoMode) return;
    this.photoHandsVisible = !this.photoHandsVisible;
    this.hud.setPhotoHandsVisible(this.photoHandsVisible);
    if (!this.photoHandsVisible) {
      for (const rig of this.handRigs) rig.root.visible = false;
    }
  }

  private requestPhotoSave(): void {
    if (!this.photoMode || this.phase !== 'playing') return;
    this.pendingPhotoSave = true;
  }

  /** Called right after the photo-mode frame was rendered into the canvas. */
  private savePhotoFrame(): void {
    const canvas = this.renderer.domElement;
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const filename = `pups-photo-${stamp}.png`;
    const finish = (blob: Blob | null): void => {
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      link.style.display = 'none';
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1200);
      this.photoSaveCount += 1;
      this.lastPhotoFilename = filename;
      this.hud.flashPhotoSaved();
    };
    try {
      canvas.toBlob((blob) => finish(blob), 'image/png');
    } catch {
      // canvas capture is best-effort
    }
  }

  private updatePointerFromClient(clientX: number, clientY: number): void {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointerClient.set(clientX, clientY);
    this.pointerNdc.set(
      ((clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1,
      -((clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1,
    );
    this.pointerInside = clientX >= rect.left && clientX <= rect.right && clientY >= rect.top && clientY <= rect.bottom;
  }

  private canLookNow(): boolean {
    return this.phase === 'playing' && !this.xrActive && !this.hud.isModalOpen && !this.hud.isPaused;
  }

  private beginMouseLook(clientX: number, clientY: number): void {
    if (!this.canLookNow()) return;
    this.looking = true;
    this.lastLookX = clientX;
    this.lastLookY = clientY;
  }

  private endMouseLook(): void {
    this.looking = false;
  }

  private onPointerMove(e: PointerEvent): void {
    if (e.pointerType !== 'mouse') {
      this.onTouchMove(e);
      return;
    }
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointerClient.set(e.clientX, e.clientY);
    this.pointerNdc.set(
      ((e.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1,
      -((e.clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1,
    );
    this.pointerInside = e.clientX >= rect.left && e.clientX <= rect.right && e.clientY >= rect.top && e.clientY <= rect.bottom;
    this.hoverFromMouse = this.pointerInside;
    if (!this.looking && (e.buttons & 2) !== 0) {
      this.beginMouseLook(e.clientX, e.clientY);
    }
    if (this.looking) {
      const dx = e.clientX - this.lastLookX;
      const dy = e.clientY - this.lastLookY;
      this.lastLookX = e.clientX;
      this.lastLookY = e.clientY;
      const next = applyLookDelta(this.yaw, this.pitch, dx, dy, MOUSE_LOOK_SENSITIVITY);
      this.yaw = next.yaw;
      this.pitch = next.pitch;
    }
  }

  private onPointerDown(e: PointerEvent): void {
    if (e.pointerType !== 'mouse') {
      this.onTouchDown(e);
      return;
    }
    if (e.button === 2) {
      this.beginMouseLook(e.clientX, e.clientY);
      return;
    }
    if (!this.canLookNow()) return;
    if (e.button !== 0) return;
    if (this.photoMode) return;
    // refresh pointer position from the event (pointermove may not have fired on touch input)
    this.onPointerMove(e);
    if (this.grab) return;
    void this.unlockAudio();
    if (this.peephole.active) {
      this.peepholePointerInteract();
      return;
    }
    if (this.nightShift.active) {
      this.nightPointerInteract();
      return;
    }
    const cam = this.cameraWorldPos(this._v2);
    const drawingOk = !!this.hoverDrawing && cam.distanceTo(this.hoverDrawing.mesh.position) <= 3.5;
    const radioOk = !!this.hoverRadio && cam.distanceTo(this.basement.radioFocus) <= 3.5;
    const noteOk = !!this.hoverNote && cam.distanceTo(this.hoverNote.mesh.position) <= 3.4;
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);
    const grabPick = this.progress.asleep ? null : this.pups.pick(this.raycaster.ray, true);
    const grabDist = grabPick ? cam.distanceTo(grabPick.point) : Infinity;
    const action = resolveWorldAction(
      this.actionFlags({
        aimsDoor: this.progress.asleep && this.aimsAtExitDoor(),
        aimsBlanket: this.progress.asleep && this.aimsAtBlanket(),
        hoverDrawing: drawingOk,
        hoverRadio: radioOk,
        hoverNote: noteOk,
        pupsTarget: !!grabPick && grabDist <= 3.2,
      }),
    );
    if (action === 'exit-door') {
      this.leaveThroughDoor();
      return;
    }
    if (action === 'tuck') {
      this.tuckPups();
      return;
    }
    if (action === 'drawing') {
      this.readDrawing();
      return;
    }
    if (action === 'radio') {
      this.toggleRadio();
      return;
    }
    if (action === 'note' && this.hoverNote) {
      this.readNote(this.hoverNote.id);
      return;
    }
    if (action === 'pups' && grabPick) {
      this.startGrab(grabPick.anchor, grabPick.point);
      return;
    }
    if (!this.progress.asleep && grabPick && grabDist > 3.2) {
      this.hud.toast('Подойди ближе к Пупсу', 'info', 1600);
    }
  }

  private onPointerUp(e: PointerEvent): void {
    if (e.pointerType !== 'mouse') {
      this.onTouchUp(e);
      return;
    }
    if (e.button === 2) {
      this.endMouseLook();
      return;
    }
    if (e.button === 0 && this.grab) {
      this.endActiveGrab();
    }
  }

  // ─────────────────────────── touch controls ───────────────────────────

  private beginTouchLook(e: PointerEvent): void {
    try {
      this.renderer.domElement.setPointerCapture(e.pointerId);
    } catch {
      // pointer capture is optional
    }
    this.touchPointerId = e.pointerId;
    this.touchKind = 'look';
    this.touchHoverActive = false;
    this.looking = true;
    this.lastLookX = e.clientX;
    this.lastLookY = e.clientY;
  }

  private onTouchDown(e: PointerEvent): void {
    if (this.phase !== 'playing' || this.xrActive || this.hud.isModalOpen || this.hud.isPaused) return;
    if (this.touchPointerId !== null) return;
    e.preventDefault();
    this.hoverFromMouse = false;
    this.updatePointerFromClient(e.clientX, e.clientY);
    void this.unlockAudio();
    // Photo mode is look-only: world actions (door, blanket, radio, Pups) must never fire.
    if (this.photoMode) {
      this.beginTouchLook(e);
      return;
    }
    if (this.peephole.active) {
      const snapP = this.peephole.snapshot();
      if (snapP.actions.length === 0 || snapP.viewOpen || snapP.photoVisible || snapP.reverseVisible) {
        if (!snapP.viewOpen && !snapP.photoVisible && !snapP.reverseVisible) this.beginTouchLook(e);
        return;
      }
      this.raycaster.setFromCamera(this.pointerNdc, this.camera);
      const picked = this.peepholeScene.pickWorldTarget(this.raycaster, snapP);
      if (picked) {
        this.peepholePerform(picked, { pointer: true });
        return;
      }
      this.beginTouchLook(e);
      return;
    }
    if (this.nightShift.active) {
      const snapN = this.nightShift.snapshot();
      if (snapN.stage === 'done') {
        this.beginTouchLook(e);
        return;
      }
      if (snapN.covered) {
        this.nightPerform('cover');
        return;
      }
      this.raycaster.setFromCamera(this.pointerNdc, this.camera);
      const picked = this.nightScene.pickWorldTarget(this.raycaster, snapN);
      if (picked) {
        this.nightPerform(picked, { pointer: true });
        return;
      }
      this.beginTouchLook(e);
      return;
    }
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);
    const cam = this.cameraWorldPos(this._v2);
    const drawingHit = this.progress.asleep ? null : this.basement.pickDrawing(this.raycaster);
    const drawingOk = !!drawingHit && cam.distanceTo(drawingHit.mesh.position) <= 3.5;
    const radioHit = this.progress.asleep ? null : this.basement.pickRadio(this.raycaster);
    const radioOk = !!radioHit && cam.distanceTo(this.basement.radioFocus) <= 3.5;
    const noteHit = this.progress.asleep ? null : this.basement.pickNote(this.raycaster);
    const noteOk = !!noteHit && cam.distanceTo(noteHit.mesh.position) <= 3.4;
    const grabPick = this.progress.asleep ? null : this.pups.pick(this.raycaster.ray, true);
    const strokePick = this.progress.asleep || this.handMode === 'grab' ? null : this.pups.pick(this.raycaster.ray, false);
    const babyDist = cam.distanceTo(this.pups.root.position);
    const inReach = babyDist < 2.55 || this.pups.isCarried;
    const grabInReach = this.handMode === 'grab' && !!grabPick && cam.distanceTo(grabPick.point) <= 3.2;
    const strokeReady = this.handMode === 'stroke' && !!strokePick && inReach;
    const action = resolveWorldAction(
      this.actionFlags({
        aimsDoor: this.progress.asleep && this.aimsAtExitDoor(),
        aimsBlanket: this.progress.asleep && this.aimsAtBlanket(),
        hoverDrawing: drawingOk,
        hoverRadio: radioOk,
        hoverNote: noteOk,
        pupsTarget: grabInReach || strokeReady,
      }),
    );
    if (action === 'exit-door') {
      this.leaveThroughDoor();
      return;
    }
    if (action === 'tuck') {
      this.tuckPups();
      return;
    }
    if (action === 'drawing') {
      this.readDrawing();
      return;
    }
    if (action === 'radio') {
      this.toggleRadio();
      return;
    }
    if (action === 'note' && noteHit) {
      this.readNote(noteHit.id);
      return;
    }
    if (action === 'pups') {
      if (this.handMode === 'grab') {
        if (grabPick) {
          this.touchPointerId = e.pointerId;
          this.touchKind = 'grab';
          this.touchHoverActive = false;
          this.hasPrevGesturePoint = false;
          this.startGrab(grabPick.anchor, grabPick.point);
          return;
        }
      } else {
        this.touchPointerId = e.pointerId;
        this.touchKind = 'stroke';
        this.touchHoverActive = true;
        this.hasPrevGesturePoint = false;
        this.gestureSpeed = 0;
        return;
      }
    }
    if (this.progress.asleep) {
      // Asleep/epilogue non-action taps only look around.
      this.beginTouchLook(e);
      return;
    }
    if (this.handMode === 'grab' && grabPick) {
      const dist = cam.distanceTo(grabPick.point);
      if (dist > 3.2) {
        this.hud.toast('Подойди ближе к Пупсу', 'info', 1600);
        return;
      }
    }
    // Empty scene space: the finger drags the camera.
    this.beginTouchLook(e);
  }

  private onTouchMove(e: PointerEvent): void {
    if (e.pointerId !== this.touchPointerId) return;
    e.preventDefault();
    this.updatePointerFromClient(e.clientX, e.clientY);
    if (this.touchKind === 'look') {
      const dx = e.clientX - this.lastLookX;
      const dy = e.clientY - this.lastLookY;
      this.lastLookX = e.clientX;
      this.lastLookY = e.clientY;
      const next = applyLookDelta(this.yaw, this.pitch, dx, dy, TOUCH_LOOK_SENSITIVITY);
      this.yaw = next.yaw;
      this.pitch = next.pitch;
    }
  }

  private onPointerCancel(e: PointerEvent): void {
    if (e.pointerType !== 'mouse') {
      this.onTouchUp(e, true);
      return;
    }
    // A cancelled mouse gesture is an interruption, not an intentional drop.
    this.endMouseLook();
    if (this.grab) this.cancelGrabSafely();
  }

  private onTouchUp(e: PointerEvent, cancelled = false): void {
    if (e.pointerId !== this.touchPointerId) return;
    const kind = this.touchKind;
    this.touchPointerId = null;
    this.touchKind = null;
    try {
      this.renderer.domElement.releasePointerCapture(e.pointerId);
    } catch {
      // already released
    }
    if (kind === 'look') {
      this.looking = false;
    } else if (kind === 'grab') {
      if (this.grab) {
        if (cancelled) this.cancelGrabSafely();
        else this.endActiveGrab();
      }
    } else if (kind === 'stroke') {
      this.touchHoverActive = false;
      this.hasPrevGesturePoint = false;
      this.gestureSpeed = 0;
      this.hud.setPointerVisible(false);
      this.hud.setHoverLabel(null);
    }
  }

  private onJoystickDown(e: PointerEvent): void {
    if (!this.touchMode) return;
    if (this.phase !== 'playing' || this.hud.isModalOpen || this.hud.isPaused) return;
    if (this.joystickPointerId !== null) return;
    e.preventDefault();
    e.stopPropagation();
    this.joystickPointerId = e.pointerId;
    try {
      this.joystickEl?.setPointerCapture(e.pointerId);
    } catch {
      // pointer capture is optional
    }
    this.joystickEl?.classList.add('is-active');
    void this.unlockAudio();
    this.updateJoystick(e);
  }

  private onJoystickMove(e: PointerEvent): void {
    if (e.pointerId !== this.joystickPointerId) return;
    e.preventDefault();
    this.updateJoystick(e);
  }

  private onJoystickEnd(e: PointerEvent): void {
    if (e.pointerId !== this.joystickPointerId) return;
    this.resetJoystick();
  }

  private updateJoystick(e: PointerEvent): void {
    const el = this.joystickEl;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const maxR = rect.width * 0.32;
    let dx = e.clientX - cx;
    let dy = e.clientY - cy;
    const len = Math.hypot(dx, dy);
    if (len > maxR) {
      dx = (dx / len) * maxR;
      dy = (dy / len) * maxR;
    }
    if (this.joystickKnob) {
      this.joystickKnob.style.transform = `translate(calc(-50% + ${dx.toFixed(1)}px), calc(-50% + ${dy.toFixed(1)}px))`;
    }
    const nx = dx / maxR;
    const ny = dy / maxR;
    const mag = Math.hypot(nx, ny);
    if (mag < 0.06) {
      this.touchMove.strafe = 0;
      this.touchMove.forward = 0;
    } else {
      const scale = mag > 1 ? 1 / mag : 1;
      this.touchMove.strafe = nx * scale;
      this.touchMove.forward = -ny * scale;
    }
  }

  private resetJoystick(): void {
    this.joystickPointerId = null;
    this.touchMove.forward = 0;
    this.touchMove.strafe = 0;
    this.joystickEl?.classList.remove('is-active');
    if (this.joystickKnob) this.joystickKnob.style.transform = 'translate(-50%, -50%)';
  }

  private resetTouchInput(): void {
    this.touchPointerId = null;
    this.touchKind = null;
    this.touchHoverActive = false;
    this.looking = false;
    this.resetJoystick();
  }

  private toggleHandMode(): void {
    if (!this.touchMode) return;
    if (this.grab) {
      this.hud.toast('Сначала отпусти Пупса', 'info', 1600);
      return;
    }
    this.setHandMode(this.handMode === 'stroke' ? 'grab' : 'stroke', true);
  }

  private setHandMode(mode: 'stroke' | 'grab', announce = false): void {
    this.handMode = mode;
    this.hud.setHandMode(mode);
    if (announce) {
      this.hud.toast(
        mode === 'grab' ? 'Рука: хватать — тяни Пупса пальцем' : 'Рука: гладить — веди пальцем по Пупсу',
        'info',
        1600,
      );
    }
  }

  private isInteractiveTarget(target: EventTarget | null): boolean {
    if (!(target instanceof HTMLElement)) return false;
    if (target === this.renderer.domElement) return false;
    return !!target.closest('button, a[href], input, select, textarea, [role="button"], [tabindex]');
  }

  private onKeyDown(e: KeyboardEvent): void {
    const code = e.code;
    const interactive = this.isInteractiveTarget(e.target);
    if (interactive && (code === 'Space' || code === 'Enter' || code === 'Tab')) return;
    if (['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(code)) {
      if (this.phase === 'playing' && !this.hud.isModalOpen) e.preventDefault();
    }
    if (e.repeat) return;
    if (code === 'Escape') {
      e.preventDefault();
      this.handleEscape();
      return;
    }
    if (this.phase !== 'playing' || this.xrActive) {
      if (code === 'KeyM') this.toggleSound();
      return;
    }
    if (this.hud.isModalOpen) {
      if (code === 'KeyE' && this.hud.isNightReceiptOpen) this.handleNightReceiptClose();
      else if (code === 'KeyE' && this.hud.isNoteOpen) this.closeNote();
      else if (code === 'KeyE' && this.hud.isDrawingOpen) this.closeDrawing();
      else if (code === 'KeyH' || code === 'F1') this.hud.closeHelp();
      return;
    }
    if (code === 'KeyP') {
      e.preventDefault();
      this.togglePhotoMode();
      return;
    }
    this.keys.add(code);
    if (this.photoMode) {
      if (code === 'KeyH') {
        e.preventDefault();
        this.togglePhotoHands();
      } else if (code === 'KeyF') {
        e.preventDefault();
        this.requestPhotoSave();
      }
      return;
    }
    switch (code) {
      case 'KeyE':
        this.handleInteract();
        break;
      case 'KeyR':
        if (!this.nightShift.active) this.clearPose(true);
        break;
      case 'KeyG':
        this.toggleQuality();
        break;
      case 'KeyM':
        this.toggleSound();
        break;
      case 'KeyT':
        if (!this.nightShift.active) this.toggleRadioTranscriptRead();
        break;
      case 'KeyH':
      case 'F1':
        if (this.grab) {
          this.hud.toast('Сначала отпусти Пупса — или нажми Esc, чтобы бережно опустить его', 'info', 2400);
          break;
        }
        this.stopRadio();
        this.hud.openHelp();
        this.keys.clear();
        break;
      case 'KeyQ':
        if (!this.nightShift.active && !this.grab && !this.pups.isCarried) {
          this.activeHand = this.activeHand === 'R' ? 'L' : 'R';
          this.hud.toast(this.activeHand === 'R' ? 'Активная рука: правая' : 'Активная рука: левая', 'info', 1400);
        }
        break;
    }
  }

  private onKeyUp(e: KeyboardEvent): void {
    this.keys.delete(e.code);
  }

  private handleEscape(): void {
    if (this.photoMode) {
      this.setPhotoMode(false);
      return;
    }
    if (this.hud.isNightReceiptOpen) {
      this.handleNightReceiptClose();
      return;
    }
    if (this.peephole.active) {
      const snapP = this.peephole.snapshot();
      if (snapP.actions.includes('close')) {
        this.peepholePerform('close');
        return;
      }
      if (!snapP.canPause) return;
    }
    if (this.nightShift.active && this.nightShift.snapshot().stage === 'done') {
      return;
    }
    if (this.hud.isNoteOpen) {
      this.closeNote();
      return;
    }
    if (this.hud.isDrawingOpen) {
      this.closeDrawing();
      return;
    }
    if (this.hud.isHelpOpen) {
      this.hud.closeHelp();
      return;
    }
    if (this.hud.isPaused) {
      this.closePause();
      return;
    }
    if (this.hud.isEndingOpen || this.hud.isExitOpen) {
      return;
    }
    if (this.phase === 'playing' && !this.xrActive) {
      this.openPause();
    }
  }

  private handleInteract(): void {
    if (this.phase !== 'playing' || this.grab) return;
    if (this.peephole.active) {
      this.peepholeInteractByKey();
      return;
    }
    if (this.nightShift.active) {
      this.nightInteractByKey();
      return;
    }
    if (this.progress.asleep) {
      const action = resolveWorldAction(
        this.actionFlags({ aimsDoor: true, aimsBlanket: true }),
      );
      if (action === 'exit-door') this.leaveThroughDoor();
      else if (action === 'tuck') this.tuckPups();
      return;
    }
    const near = this.nearestLore();
    const action = resolveWorldAction(
      this.actionFlags({
        hoverDrawing: !!this.hoverDrawing || near?.kind === 'drawing',
        hoverRadio: !!this.hoverRadio || near?.kind === 'radio',
        hoverNote: !!this.hoverNote || near?.kind === 'note',
      }),
    );
    if (action === 'drawing') this.readDrawing();
    else if (action === 'radio') this.toggleRadio();
    else if (action === 'note') {
      const id = this.hoverNote?.id ?? (near?.kind === 'note' ? near.note.id : null);
      if (id) this.readNote(id);
    }
  }

  // ─────────────────────────── grabbing ───────────────────────────

  private startGrab(anchor: PupsAnchor, point: Vector3): void {
    if (!this.pups.beginGrab(anchor.id, point)) return;
    const planeDistance = MathUtils.clamp(this.cameraWorldPos(this._v2).distanceTo(point), 0.42, 2.3);
    this.grab = {
      anchorId: anchor.id,
      mode: anchor.kind === 'torso' ? 'body' : anchor.kind === 'head' ? 'head' : 'limb',
      planeDistance,
      lastTarget: point.clone(),
      handSpeed: 0,
      fastTime: 0,
      rockDir: 0,
      rockTravel: 0,
      lastFlipAt: 0,
      startedAt: this.visualTime,
    };
    audio.playSfx('grab', { volume: 0.45, pitch: 1.05, pan: this.pupsPan() });
    this.hoverAnchor = null;
    this.hoverNote = null;
    this.hasHover = false;
    this.hasPrevGesturePoint = false;
  }

  private endActiveGrab(): void {
    if (!this.grab) return;
    this.grab = null;
    this.pups.endGrab();
    this.hasPrevGesturePoint = false;
    audio.playSfx('release', { volume: 0.35, pan: this.pupsPan() });
    this.processProgressEvents();
  }

  /** Abort an active grab without a drop: used for pause, focus loss and XR exit. */
  private cancelGrabSafely(): void {
    if (!this.grab) {
      this.pups.gentlePutDown();
      return;
    }
    this.grab = null;
    this.pups.gentlePutDown();
    this.hasPrevGesturePoint = false;
    this.basement.setCradleHighlight(false);
    audio.playSfx('release', { volume: 0.35, pan: this.pupsPan() });
    this.processProgressEvents();
  }

  private limitTargetMovement(from: Vector3, to: Vector3, maxSpeed: number, dt: number): Vector3 {
    this._v5.copy(to).sub(from);
    const maxDist = maxSpeed * Math.max(dt, 1 / 120);
    const len = this._v5.length();
    if (len > maxDist) this._v5.multiplyScalar(maxDist / len);
    return to.copy(from).add(this._v5);
  }

  /** Feed a hand target to the current grab, detecting rocking and roughness. */
  private feedGrab(target: Vector3, dt: number): void {
    const grab = this.grab;
    if (!grab) return;
    const step = Math.max(dt, 1 / 120);
    clampToRoom(target, 0.16);
    const maxSpeed = grab.mode === 'body' ? 3.4 : 3.0;
    this.limitTargetMovement(grab.lastTarget, target, maxSpeed, step);
    const move = this._v1.copy(target).sub(grab.lastTarget);
    const speed = move.length() / step;
    grab.handSpeed = approach(grab.handSpeed, speed, 14, step);
    grab.lastTarget.copy(target);
    this.pups.dragGrab(target);

    if (grab.mode === 'body' && this.pups.bodyLifted) {
      // lateral motion relative to the viewer drives the rocking interaction
      this.camera.getWorldQuaternion(this._q1);
      const right = this._v2.set(1, 0, 0).applyQuaternion(this._q1);
      const lateral = move.dot(right);
      const lateralRate = Math.abs(lateral) / step;
      if (Math.abs(lateral) > 0.0006 && lateralRate > 0.04 && lateralRate < 1.9) {
        const dir = Math.sign(lateral);
        if (grab.rockDir === 0) {
          grab.rockDir = dir;
          grab.rockTravel = Math.abs(lateral);
        } else if (dir === grab.rockDir) {
          grab.rockTravel += Math.abs(lateral);
        } else {
          if (grab.rockTravel >= 0.032 && this.visualTime - grab.lastFlipAt > 0.16) {
            grab.lastFlipAt = this.visualTime;
            grab.rockTravel = Math.abs(lateral);
            grab.rockDir = dir;
            this.progress.rockHalfCycle();
            this.processProgressEvents();
          } else {
            grab.rockDir = dir;
            grab.rockTravel = Math.abs(lateral);
          }
        }
      }
      if (grab.handSpeed > 2.25) grab.fastTime += step;
      else grab.fastTime = Math.max(0, grab.fastTime - step * 2);
      if (grab.fastTime > 0.07) {
        grab.fastTime = 0;
        if (this.progress.rough()) this.processProgressEvents();
      }
    } else if (grab.mode !== 'body') {
      if (grab.handSpeed > 2.45) grab.fastTime += step;
      else grab.fastTime = Math.max(0, grab.fastTime - step * 2);
      if (grab.fastTime > 0.12) {
        grab.fastTime = 0;
        if (this.progress.rough()) this.processProgressEvents();
      }
    }
  }

  // ─────────────────────────── desktop interaction ───────────────────────────

  private updatePlayer(dt: number): void {
    const keyForward = (this.keys.has('KeyW') ? 1 : 0) - (this.keys.has('KeyS') ? 1 : 0);
    const keyStrafe = (this.keys.has('KeyD') ? 1 : 0) - (this.keys.has('KeyA') ? 1 : 0);
    const forward = keyForward + this.touchMove.forward;
    const strafe = keyStrafe + this.touchMove.strafe;
    const turn = (this.keys.has('ArrowLeft') ? 1 : 0) - (this.keys.has('ArrowRight') ? 1 : 0);
    const tilt = (this.keys.has('ArrowUp') ? 1 : 0) - (this.keys.has('ArrowDown') ? 1 : 0);
    if (turn !== 0) this.yaw += turn * dt * 1.9;
    if (tilt !== 0) this.pitch = MathUtils.clamp(this.pitch + tilt * dt * 1.3, -1.15, 0.62);

    let moveX = 0;
    let moveZ = 0;
    const nightSnapshot = this.nightShift.active ? this.nightShift.snapshot() : null;
    const peepholeSnapshot = this.peephole.active ? this.peephole.snapshot() : null;
    const nightLocked =
      (!!nightSnapshot &&
        (this.photoMode || nightSnapshot.stage === 'intro' || nightSnapshot.covered || this.hud.isPaused || this.hud.isModalOpen)) ||
      (!!peepholeSnapshot &&
        (!peepholeSnapshot.canMove || this.photoMode || this.hud.isPaused || this.hud.isModalOpen));
    const inputLen = nightLocked ? 0 : Math.hypot(forward, strafe);
    if (inputLen > 0.06) {
      const sin = Math.sin(this.yaw);
      const cos = Math.cos(this.yaw);
      const fx = -sin;
      const fz = -cos;
      const rx = cos;
      const rz = -sin;
      const mag = Math.min(1, inputLen);
      moveX = ((fx * forward + rx * strafe) / inputLen) * mag;
      moveZ = ((fz * forward + rz * strafe) / inputLen) * mag;
    }
    const speed = 1.9;
    const prevX = this.playerPos.x;
    const prevZ = this.playerPos.z;
    const nx = prevX + moveX * speed * dt;
    const nz = prevZ + moveZ * speed * dt;
    const resolved = resolvePlayerMove(prevX, prevZ, nx, nz);
    this.playerPos.x = resolved.x;
    this.playerPos.z = resolved.z;
    const movedDist = Math.hypot(this.playerPos.x - prevX, this.playerPos.z - prevZ);
    const moving = inputLen > 0.06;
    this.playerMoving = moving && movedDist > 1e-4;
    this.bobAmp = approach(this.bobAmp, moving ? 1 : 0, 7, dt);
    if (moving) this.bobTime += dt * 7.2;
    if (moving && dt > 0 && movedDist > 1e-4) {
      this.stepAccum += movedDist;
      if (this.stepAccum >= 0.6) {
        this.stepAccum %= 0.6;
        this.playFootstep(this.photoMode ? 0.13 : 0.24);
      }
    } else {
      this.stepAccum = 0;
    }
    const bob = Math.sin(this.bobTime) * 0.014 * this.bobAmp;
    // Very quiet idle breathing/sway: keeps the camera alive without fighting the aim.
    const breathe = Math.sin(this.visualTime * 1.45) * 0.0042 + Math.sin(this.visualTime * 0.63 + 1.1) * 0.0018;
    const sway = Math.sin(this.visualTime * 0.77) * 0.0032;
    this.playerRig.position.set(this.playerPos.x, 0, this.playerPos.z);
    this.camera.position.set(sway, SPAWN.eyeHeight + bob + breathe, 0);
    this.camera.quaternion.setFromEuler(this._e1.set(this.pitch, this.yaw, 0, 'YXZ'));
  }

  /** Project camera-to-point direction onto camera right, clamped to ±maxPan. */
  private panForPoint(x: number, y: number, z: number, maxPan = 0.8): number {
    this.camera.getWorldPosition(this._panPos);
    this.camera.getWorldQuaternion(this._panQ);
    this._panRight.set(1, 0, 0).applyQuaternion(this._panQ);
    this._panDir.set(x - this._panPos.x, y - this._panPos.y, z - this._panPos.z);
    const dist = this._panDir.length();
    if (dist < 1e-4) return 0;
    const lateral = MathUtils.clamp(this._panDir.dot(this._panRight) / dist, -1, 1);
    return MathUtils.clamp(lateral * maxPan, -maxPan, maxPan);
  }

  private pupsPan(maxPan = 0.8): number {
    const p = this.pups.root.position;
    return this.panForPoint(p.x, p.y + 0.2, p.z - 0.12, maxPan);
  }

  private cradlePan(maxPan = 0.7): number {
    return this.panForPoint(CRADLE_POSITION.x, CRADLE_POSITION.y + 0.15, CRADLE_POSITION.z, maxPan);
  }

  private playFootstep(volume: number): void {
    this.stepSide = -this.stepSide;
    audio.playSfx('footstep', {
      volume,
      pitch: 0.92 + (Math.random() - 0.5) * 0.06,
      pan: this.stepSide * 0.08,
    });
    this.pups.notifyStep();
  }

  private setupTitleCamera(): void {
    this.playerRig.position.set(0, 0, 0);
    this.camera.fov = 52;
    this.camera.updateProjectionMatrix();
  }

  private updateTitleCamera(t: number): void {
    const aspect = this.camera.aspect;
    const portrait = aspect <= 0.95;
    const distance = Math.max(1, (portrait ? 0.66 : 1.32) / aspect);
    const sway = Math.sin(t * 0.085) * 0.018;
    this.camera.position.set((0.58 + sway) * distance, 0.91 + 0.72 * distance, -0.3 + 0.48 * distance);
    this.camera.lookAt(0, 0.91, -0.3);
    // Keep the doll in the opening between the poster type and the actions.
    this.camera.rotateY(portrait ? 0 : Math.atan(Math.min(0.45, aspect * 0.21)));
    this.camera.rotateX(portrait ? -0.065 : 0.025);
  }

  private cameraWorldPos(out = new Vector3()): Vector3 {
    return this.camera.getWorldPosition(out);
  }

  private updateCameraBasis(): void {
    this.camera.getWorldPosition(this._camPos);
    this.camera.getWorldQuaternion(this._camQ);
    this._camDir.set(0, 0, -1).applyQuaternion(this._camQ);
    this._camRight.set(1, 0, 0).applyQuaternion(this._camQ);
    this._camUp.set(0, 1, 0).applyQuaternion(this._camQ);
  }

  private updateNightDesktop(dt: number): void {
    const modal = this.hud.isModalOpen || this.hud.isPaused;
    if (this.phase === 'playing' && !this.xrActive && !modal) {
      this.updatePlayer(dt);
    } else if (!this.xrActive) {
      this.playerMoving = false;
    }
    for (const rig of this.handRigs) rig.root.visible = false;
    this.hud.setPointerVisible(false);
    if (this.peephole.active) {
      const snapP = this.peephole.snapshot();
      if (!this.photoMode && !modal && !this.touchMode && this.pointerInside && snapP.actions.length > 0 && !snapP.viewOpen) {
        this.raycaster.setFromCamera(this.pointerNdc, this.camera);
        const picked = this.peepholeScene.pickWorldTarget(this.raycaster, snapP);
        const labels: Partial<Record<PeepholeAction, string>> = {
          look: 'Посмотреть · [E]',
          record: 'Записать стук · [E]',
          mirror: 'Зеркальце · [E]',
          close: 'Отойти · [Esc]',
        };
        this.hud.setHoverLabel(picked && labels[picked] ? labels[picked]! : null, this.pointerClient.x, this.pointerClient.y);
      } else {
        this.hud.setHoverLabel(null);
      }
      this.hud.setPrompt('');
      return;
    }
    if (!this.nightShift.active) return;
    const snapshot = this.nightShift.snapshot();
    if (snapshot.stage === 'done') {
      this.hud.setHoverLabel(null);
      return;
    }
    if (!this.photoMode && !modal && !this.touchMode && this.pointerInside) {
      if (snapshot.covered) {
        this.hud.setHoverLabel('Сбросить ковёр · [E]', this.pointerClient.x, this.pointerClient.y);
      } else {
        this.raycaster.setFromCamera(this.pointerNdc, this.camera);
        const picked = this.nightScene.pickWorldTarget(this.raycaster, snapshot);
        const labels: Partial<Record<NightTarget, string>> = {
          receipt: 'Прочитать чек · [E]',
          'left-hand': 'Положить левую руку · [E]',
          peg: 'Взять прищепку · [E]',
          'left-cuff': 'Пристегнуть манжет · [E]',
          'right-hand': 'Положить правую руку · [E]',
          secret: 'А ты? · [E]',
          door: 'К двери · [E]',
          knock: 'Постучать · [E]',
        };
        this.hud.setHoverLabel(picked ? labels[picked] ?? null : null, this.pointerClient.x, this.pointerClient.y);
      }
    } else {
      this.hud.setHoverLabel(null);
    }
    this.hud.setPrompt(snapshot.covered ? 'Вам удобно. Действие — сбросить ковёр' : '');
  }

  private updateNightShift(rawDt: number): void {
    if (this.peephole.active) {
      this.updatePeepholeChapter(rawDt);
      return;
    }
    if (!this.nightShift.active) return;
    const receiptOpen = this.hud.isNightReceiptOpen || this.nightShift.snapshot().receiptOpen;
    const modelPaused = this.photoMode || this.hud.isPaused || this.hud.isHelpOpen;
    const frozen = modelPaused || receiptOpen || this.hud.isEndingOpen || this.hud.isExitOpen || this.nightFocusLost || document.hidden;
    this.nightShift.setPaused(modelPaused);
    let nightDt = 0;
    if (!frozen) {
      if (this.nightDropFrame) {
        this.nightDropFrame = false;
        nightDt = 0;
      } else {
        nightDt = Math.max(0, Math.min(0.5, rawDt));
        const move = this.nightMoveCommand();
        const events = this.nightShift.update(nightDt, { moveX: move.moveX, moveZ: move.moveZ });
        if (events.length > 0) this.processNightEvents(events);
        if (this.peephole.active) return;
      }
    } else {
      this.nightDropFrame = true;
    }
    const snapshot = this.nightShift.snapshot();
    if (!this.nightOutcomeShown) {
      this.hud.updateNightShift(snapshot);
    }
    this.nightScene.update(snapshot, this.camera, nightDt, {
      xrActive: this.xrActive,
      reducedMotion: this.prefersReducedMotion(),
      playerPos: this.playerWorldPos(),
    });
    if (this.xrActive) {
      this.setXRHint(this.nightOutcomeShown ? '' : snapshot.hint);
    }
  }

  private updatePeepholeChapter(rawDt: number): void {
    if (!this.peephole.active) return;
    const modelPaused = this.photoMode || this.hud.isPaused || this.hud.isHelpOpen;
    const frozen = modelPaused || this.hud.isEndingOpen || this.hud.isExitOpen || this.nightFocusLost || document.hidden;
    this.peephole.setPaused(modelPaused);
    let dt = 0;
    if (!frozen) {
      if (this.peepholeDropFrame || this.nightDropFrame) {
        this.peepholeDropFrame = false;
        this.nightDropFrame = false;
        dt = 0;
      } else {
        dt = Math.max(0, Math.min(0.5, rawDt));
        const events = this.peephole.update(dt);
        if (events.length > 0) this.processPeepholeEvents(events);
      }
    } else {
      this.peepholeDropFrame = true;
    }
    if (!this.peephole.active) return;
    const snapshot = this.peephole.snapshot();
    this.hud.updatePeephole(snapshot);
    this.peepholeScene.update(snapshot, this.camera, dt, {
      xrActive: this.xrActive,
      reducedMotion: this.prefersReducedMotion(),
      playerPos: this.playerWorldPos(),
    });
    const nightSnap = this.nightShift.snapshot();
    this.nightScene.update(nightSnap, this.camera, 0, {
      xrActive: false,
      reducedMotion: this.prefersReducedMotion(),
      playerPos: this.playerWorldPos(),
    });
    if (this.xrActive) this.setXRHint(snapshot.hint);
  }

  private updateDesktop(dt: number): void {
    if (this.nightShift.active) {
      this.updateNightDesktop(dt);
      return;
    }
    const active = this.phase === 'playing' && !this.hud.isModalOpen && !this.hud.isPaused && !this.xrActive;
    const rigs = this.handRigs;
    if (!active) {
      this.playerMoving = false;
      this.tuckAim = false;
      for (const rig of rigs) rig.root.visible = false;
      this.hud.setPointerVisible(false);
      this.hud.setHoverLabel(null);
      this.hoverAnchor = null;
      this.hoverNote = null;
      this.hoverRadio = null;
      this.hoverDrawing = null;
      this.hasHover = false;
      return;
    }

    this.updatePlayer(dt);
    if (this.photoMode) {
      this.playerMoving = false;
      this.tuckAim = false;
      this.hud.setPointerVisible(false);
      this.hud.setHoverLabel(null);
      this.hoverAnchor = null;
      this.hoverNote = null;
      this.hoverRadio = null;
      this.hoverDrawing = null;
      this.hasHover = false;
      if (this.photoHandsVisible) {
        this.updateCameraBasis();
        for (const rig of rigs) rig.root.visible = true;
        this._gesturePoint.set(0, 0, 0);
        this.updateDesktopHands(dt, null, null, this._gesturePoint);
      } else {
        for (const rig of rigs) rig.root.visible = false;
      }
      return;
    }
    this.updateCameraBasis();
    const camPos = this._camPos;
    const camDir = this._camDir;
    const camRight = this._camRight;
    const camUp = this._camUp;
    const ray = this.raycaster.ray;
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);

    if (this.grab) {
      const planePoint = this._v2.copy(camPos).addScaledVector(camDir, this.grab.planeDistance);
      this.dragPlane.setFromNormalAndCoplanarPoint(camDir, planePoint);
      const hit = ray.intersectPlane(this.dragPlane, this._v3);
      if (hit) {
        const dist = hit.distanceTo(camPos);
        if (dist > 0.3 && dist < 2.6) {
          this.feedGrab(hit, dt);
        }
      }
      this.hoverAnchor = null;
      this.hoverNote = null;
      this.hoverRadio = null;
      this.hoverDrawing = null;
      this.tuckAim = false;
      this.hasHover = false;
      this.hud.setPointer(this.pointerClient.x, this.pointerClient.y, true, this.progress.trust < 25);
      this.hud.setHoverLabel(this.grabLabel(), this.pointerClient.x, this.pointerClient.y);
      this.updateDesktopHandsWhileGrabbing(dt, this.grab.lastTarget);
      this.updatePromptWhileGrabbing();
      return;
    }

    // Hover detection. In touch mode hover only exists while a finger is down
    // (or a mouse is hovering on a hybrid device), never as a sticky last-touch point.
    const allowHover = !this.touchMode || this.touchHoverActive || (this.hoverFromMouse && this.pointerInside);
    const noteHit = allowHover ? this.basement.pickNote(this.raycaster) : null;
    const drawingHit = allowHover ? this.basement.pickDrawing(this.raycaster) : null;
    const radioHit = allowHover ? this.basement.pickRadio(this.raycaster) : null;
    const anchorPick = allowHover ? this.pups.pick(ray, false) : null;
    const grabPick = allowHover ? this.pups.pick(ray, true) : null;
    const babyDist = this.cameraWorldPos(this._v2).distanceTo(this.pups.root.position);
    const inReach = babyDist < 2.55 || this.pups.isCarried;
    const asleep = this.progress.asleep;
    const hoverPick = allowHover && !asleep && anchorPick && inReach ? anchorPick : null;
    const hoverNote =
      allowHover && !asleep && noteHit && this.cameraWorldPos(this._v2).distanceTo(noteHit.mesh.position) < 3.6
        ? noteHit
        : null;
    const hoverDrawing =
      allowHover && !asleep && drawingHit && this.cameraWorldPos(this._v2).distanceTo(drawingHit.mesh.position) < 3.5
        ? drawingHit
        : null;
    const hoverRadio =
      allowHover && !asleep && radioHit && this.cameraWorldPos(this._v2).distanceTo(this.basement.radioFocus) < 3.5
        ? radioHit
        : null;
    this.tuckAim = asleep && this.pups.isInCradle && allowHover && this.nearCradle() && this.aimsAtBlanket();

    this.hoverAnchor = hoverPick?.anchor ?? null;
    this.hoverPickDistance = hoverPick?.distance ?? 0;
    this.hoverNote = hoverNote;
    this.hoverDrawing = hoverDrawing;
    this.hoverRadio = hoverRadio;
    const hoverLorePoint = hoverNote
      ? hoverNote.mesh.position
      : hoverDrawing
        ? hoverDrawing.mesh.position
        : hoverRadio
          ? this.basement.radioFocus
          : null;
    let gestureAnchor: PupsAnchor | null = null;
    const gesturePoint = this._gesturePoint;
    if (hoverPick) {
      const p = hoverPick.point;
      gestureAnchor = hoverPick.anchor;
      gesturePoint.copy(p);
      this.hasHover = true;
      this.hoverPoint.copy(p);
    } else if (hoverLorePoint) {
      gesturePoint.copy(hoverLorePoint);
      this.hasHover = false;
    } else {
      this.hasHover = false;
      this.hoverPoint.copy(ray.origin).addScaledVector(ray.direction, 0.85);
      gesturePoint.copy(this.hoverPoint);
      // default hand point roughly in front, keep it above the floor
      if (this.hoverPoint.y < 0.5) this.hoverPoint.y = 0.5;
    }

    // Gesture speed
    const step = Math.max(dt, 1 / 120);
    if (this.hasPrevGesturePoint) {
      const instSpeed = gesturePoint.distanceTo(this.prevGesturePoint) / step;
      this.gestureSpeed = approach(this.gestureSpeed, Math.min(instSpeed, 4), 16, step);
    } else {
      this.gestureSpeed = 0;
      this.hasPrevGesturePoint = true;
    }
    this.prevGesturePoint.copy(gesturePoint);

    // Tickle / touch / lullaby (only when not carrying and not asleep)
    if (!this.progress.asleep && !this.pups.isCarried) {
      if (gestureAnchor) {
        this.progress.touch(dt);
        if (gestureAnchor.tickleZone) {
          if (this.pups.isInCradle) {
            const soothing = this.gestureSpeed > 0.04 ? MathUtils.clamp(this.gestureSpeed / 0.45, 0, 1) : 0;
            this.progress.lullaby(dt, soothing);
          } else {
            const intensity = this.gestureSpeed > 0.05 ? MathUtils.clamp(this.gestureSpeed / 0.5, 0, 1) : 0;
            this.progress.tickle(dt, intensity);
          }
        } else {
          if (this.pups.isInCradle) this.progress.lullaby(dt, 0);
          else this.progress.tickle(dt, 0);
        }
      } else {
        if (this.pups.isInCradle) this.progress.lullaby(dt, 0);
        else this.progress.tickle(dt, 0);
      }
      this.processProgressEvents();
    }

    // Hover ring/label/prompt
    const onInteractive = !!(hoverPick || hoverNote || hoverDrawing || hoverRadio || this.tuckAim);
    if (allowHover) {
      this.hud.setPointer(this.pointerClient.x, this.pointerClient.y, onInteractive || this.pointerNdc.lengthSq() > 0, false);
    } else {
      this.hud.setPointerVisible(false);
    }
    if (this.tuckAim) {
      const label = this.tuckRitual.covered
        ? this.touchMode
          ? 'Поправить одеяло · коснись'
          : 'Поправить одеяло · [E]'
        : this.touchMode
          ? 'Укрыть Пупса одеялом · коснись'
          : 'Укрыть Пупса одеялом · [E]';
      this.hud.setHoverLabel(label, this.pointerClient.x, this.pointerClient.y);
    } else if (hoverNote) {
      const idx = Math.max(0, NOTES.findIndex((n) => n.id === hoverNote.id));
      const noteSuffix = this.touchMode ? ' · коснись' : ' · [E]';
      this.hud.setHoverLabel(`Записка ${['I', 'II', 'III'][idx] ?? ''}${noteSuffix}`, this.pointerClient.x, this.pointerClient.y);
    } else if (hoverDrawing) {
      this.hud.setHoverLabel(this.touchMode ? 'Рисунок · коснись' : 'Рисунок · [E]', this.pointerClient.x, this.pointerClient.y);
    } else if (hoverRadio) {
      const action = this.progress.radioPlaying ? 'остановить' : 'включить';
      this.hud.setHoverLabel(
        this.touchMode ? `Магнитофон · ${action}` : `Магнитофон · ${action} [E]`,
        this.pointerClient.x,
        this.pointerClient.y,
      );
    } else if (hoverPick) {
      const a = hoverPick.anchor;
      let label: string;
      if (this.touchMode) {
        const grab = this.handMode === 'grab';
        if (a.kind === 'torso') label = grab ? 'Пупс · потянуть' : 'Пупс · гладить';
        else if (a.kind === 'head') label = grab ? 'Голова · наклонить' : 'Голова · гладить';
        else label = grab ? `${a.label} · потянуть` : `${a.label} · гладить`;
      } else {
        label = a.kind === 'torso' ? 'Пупс · взять' : a.kind === 'head' ? 'Голова · наклонить' : a.label + ' · потянуть';
      }
      this.hud.setHoverLabel(label, this.pointerClient.x, this.pointerClient.y);
    } else {
      this.hud.setHoverLabel(null);
    }
    this.updatePrompt(hoverPick?.anchor ?? null, hoverNote, inReach, hoverDrawing, hoverRadio);

    // Desktop hands
    for (const rig of rigs) rig.root.visible = true;
    this.updateDesktopHands(dt, hoverPick, hoverLorePoint, gesturePoint);
    void grabPick;
  }

  private updatePrompt(
    hover: PupsAnchor | null,
    note: NoteMarker | null,
    inReach: boolean,
    drawing: DrawingMarker | null = null,
    radio: RadioMarker | null = null,
  ): void {
    const snap = this.progress.snapshot();
    if (snap.asleep) {
      const canTuck = this.pups.isInCradle && (this.tuckAim || this.nearCradle());
      const tuckPrompt = this.tuckRitual.covered
        ? this.touchMode
          ? 'Коснись колыбели, чтобы поправить одеяло на Пупсе'
          : '[E] или клик по колыбели — поправить одеяло'
        : this.touchMode
          ? 'Коснись колыбели, чтобы укрыть Пупса одеялом'
          : '[E] или клик по колыбели — укрыть Пупса одеялом';
      if (this.epilogue) {
        if (this.isAtExitDoor()) {
          this.hud.setPrompt(
            this.touchMode ? 'Коснись двери, чтобы выйти из подвала' : '[E] или клик по двери — выйти из подвала',
            'active',
          );
        } else if (canTuck) {
          this.hud.setPrompt(tuckPrompt, 'active');
        } else {
          this.hud.setPrompt(
            this.touchMode
              ? 'Дверь открыта. Подойди к двери и коснись её, чтобы выйти.'
              : 'Дверь открыта. Подойди к двери и нажми [E] или кликни по ней, чтобы выйти.',
            'active',
          );
        }
      } else if (canTuck) {
        this.hud.setPrompt(tuckPrompt, 'active');
      } else {
        this.hud.setPrompt('Пупс уснул. Дверь открыта — можно осмотреться или начать заново.', 'active');
      }
      return;
    }
    if (radio) {
      if (this.touchMode) {
        this.hud.setPrompt(
          this.progress.radioPlaying
            ? 'Коснись магнитофона, чтобы остановить запись'
            : 'Коснись магнитофона, чтобы включить старую запись',
          'active',
        );
      } else {
        this.hud.setPrompt(
          this.progress.radioPlaying ? '[E] — остановить запись' : '[E] — включить старую запись',
          'active',
        );
      }
      return;
    }
    if (drawing) {
      this.hud.setPrompt(
        this.touchMode ? 'Коснись рисунка, чтобы рассмотреть его' : '[E] — рассмотреть рисунок',
        'active',
      );
      return;
    }
    if (note) {
      const d = this.cameraWorldPos(this._v2).distanceTo(note.mesh.position);
      if (d < 3.4) {
        this.hud.setPrompt(this.touchMode ? 'Коснись записки, чтобы прочитать' : '[E] — прочитать записку', 'active');
        return;
      }
    }
    if (this.pups.isInCradle && !hover) {
      this.hud.setPrompt(
        this.touchMode
          ? 'Води пальцем по голове или животику Пупса, чтобы убаюкать'
          : 'Води рукой по голове или животику Пупса, чтобы убаюкать',
        'idle',
      );
      return;
    }
    const near = this.nearestLore();
    if (!hover && near) {
      if (near.kind === 'note') {
        this.hud.setPrompt(
          this.touchMode ? 'Коснись записки рядом, чтобы прочитать' : '[E] — прочитать записку рядом',
          'active',
        );
      } else if (near.kind === 'drawing') {
        this.hud.setPrompt(
          this.touchMode ? 'Коснись рисунка рядом, чтобы рассмотреть его' : '[E] — рассмотреть рисунок рядом',
          'active',
        );
      } else if (this.touchMode) {
        this.hud.setPrompt(
          this.progress.radioPlaying
            ? 'Коснись магнитофона рядом, чтобы остановить запись'
            : 'Коснись магнитофона рядом, чтобы включить запись',
          'active',
        );
      } else {
        this.hud.setPrompt(
          this.progress.radioPlaying
            ? '[E] — остановить запись на магнитофоне'
            : '[E] — включить старую запись на магнитофоне',
          'active',
        );
      }
      return;
    }
    if (hover) {
      if (!inReach) {
        this.hud.setPrompt('Подойди ближе к Пупсу', 'idle');
        return;
      }
      if (this.pups.isInCradle) {
        this.hud.setPrompt(
          this.touchMode
            ? this.handMode === 'grab'
              ? 'Веди пальцем, чтобы взять Пупса из колыбели · «Рука: гладить» — убаюкать'
              : 'Гладь Пупса по голове или животику пальцем, чтобы убаюкать · «Рука: хватать» — взять'
            : 'Гладь Пупса по голове или животику, чтобы убаюкать. [ЛКМ] — взять из колыбели',
          'active',
        );
        return;
      }
      if (hover.kind === 'torso') {
        this.hud.setPrompt(
          this.touchMode
            ? this.handMode === 'grab'
              ? 'Веди пальцем вверх, чтобы поднять Пупса, и плавно покачай'
              : 'Води пальцем по животу, чтобы пощекотать · «Рука: хватать» — взять на руки'
            : '[ЛКМ] — взять на руки · веди рукой по животу, чтобы пощекотать',
          'active',
        );
      } else if (hover.kind === 'head') {
        this.hud.setPrompt(
          this.touchMode
            ? this.handMode === 'grab'
              ? 'Веди пальцем, чтобы наклонить голову'
              : 'Гладь голову пальцем, чтобы пощекотать'
            : '[ЛКМ] — наклонить голову · гладь, чтобы пощекотать',
          'active',
        );
      } else if (hover.kind === 'limb') {
        this.hud.setPrompt(
          this.touchMode
            ? this.handMode === 'grab'
              ? `Потяни пальцем, чтобы согнуть: ${hover.label}`
              : `Води пальцем по ${hover.label}, чтобы пощекотать`
            : `[ЛКМ] — потянуть и согнуть: ${hover.label}${hover.tickleZone === 'feet' ? ' · гладь, чтобы пощекотать' : ''}`,
          'active',
        );
      } else {
        this.hud.setPrompt(
          this.touchMode ? 'Води пальцем по щёчке, чтобы пощекотать' : 'Води рукой по щёчке, чтобы пощекотать',
          'active',
        );
      }
      return;
    }
    if (this.progress.inCradle) {
      this.hud.setPrompt(
        this.touchMode
          ? 'Води пальцем по голове или животику Пупса, чтобы убаюкать'
          : 'Води рукой по голове или животику Пупса, чтобы убаюкать',
        'idle',
      );
      return;
    }
    if (this.touchMode) {
      switch (snap.objective.id) {
        case 'touch':
          this.hud.setPrompt('Подойди к столу и коснись Пупса пальцем', 'idle');
          break;
        case 'tickle':
          this.hud.setPrompt('Води пальцем по животу или пяточкам Пупса', 'idle');
          break;
        case 'hold':
          this.hud.setPrompt('Переключи «Рука: хватать», схвати торс и плавно покачай', 'idle');
          break;
        case 'cradle':
          this.hud.setPrompt('Отнеси Пупса к колыбели у дальней стены и отпусти палец', 'idle');
          break;
        default:
          this.hud.setPrompt('Води пальцем по голове или животику Пупса в колыбели', 'idle');
      }
      return;
    }
    switch (snap.objective.id) {
      case 'touch':
        this.hud.setPrompt('Подойди к столу и наведи руку на Пупса', 'idle');
        break;
      case 'tickle':
        this.hud.setPrompt('Наведи руку на живот или пяточки и плавно поводи из стороны в сторону', 'idle');
        break;
      case 'hold':
        this.hud.setPrompt('Схвати Пупса за торс ([ЛКМ]) и плавно покачай из стороны в сторону', 'idle');
        break;
      case 'cradle':
        this.hud.setPrompt('Отнеси Пупса к колыбели у дальней стены и отпусти [ЛКМ]', 'idle');
        break;
      default:
        this.hud.setPrompt('Води рукой по голове или животику Пупса в колыбели', 'idle');
    }
  }

  private grabLabel(): string {
    const g = this.grab;
    if (!g) return '';
    if (g.mode === 'body') {
      return this.pups.bodyLifted ? 'Неси бережно · плавно качай' : 'Потяни, чтобы поднять';
    }
    if (g.mode === 'head') return 'Наклоняй голову';
    if (g.mode === 'limb') {
      const a = this.pups.getAnchor(g.anchorId);
      return `Сгибай: ${a?.label ?? 'конечность'}`;
    }
    return '';
  }

  private updatePromptWhileGrabbing(): void {
    const g = this.grab;
    if (!g) return;
    if (g.mode === 'body') {
      if (!this.pups.bodyLifted) {
        this.hud.setPrompt('Приподними Пупса и веди рукой плавно · резкие рывки ему не нравятся', 'active');
        return;
      }
      const root = this.pups.root.position;
      if (overCradle(root.x, root.z, 0.05)) {
        this.hud.setPrompt(
          this.touchMode ? 'Отпусти палец — уложить Пупса в колыбель' : 'Отпусти [ЛКМ] — уложить Пупса в колыбель',
          'active',
        );
      } else if (this.progress.inCradle) {
        this.hud.setPrompt('Плавно покачивай Пупса из стороны в сторону', 'active');
      } else {
        this.hud.setPrompt(
          this.touchMode
            ? 'Покачивай Пупса пальцем из стороны в сторону · неси к колыбели у дальней стены'
            : 'Покачивай Пупса из стороны в сторону · неси к колыбели у дальней стены',
          'active',
        );
      }
    } else if (g.mode === 'head') {
      this.hud.setPrompt(
        this.touchMode
          ? 'Веди пальцем, чтобы наклонить голову · отпусти, чтобы зафиксировать позу'
          : 'Веди мышью, чтобы наклонить голову · отпусти, чтобы зафиксировать позу',
        'active',
      );
    } else {
      this.hud.setPrompt(
        this.touchMode
          ? 'Тяни пальцем, чтобы согнуть ручку или ножку · отпусти, чтобы зафиксировать позу'
          : 'Тяни, чтобы согнуть ручку или ножку · отпусти, чтобы зафиксировать позу',
        'active',
      );
    }
  }

  private applyHandRig(rig: HandRig, side: 'R' | 'L', dt: number, targetPos: Vector3, targetQuat: Quaternion, curl: number, spread: number, speed: number, snap = false): void {
    let k = 1 - Math.exp(-speed * dt);
    if (snap || k > 1) k = 1;
    this.handVisualPos[side].lerp(targetPos, k);
    this.handVisualQuat[side].slerp(targetQuat, k);
    rig.root.position.copy(this.handVisualPos[side]);
    rig.root.quaternion.copy(this.handVisualQuat[side]);
    rig.setCurl(curl, spread);
    rig.reachFrom(this._v1.copy(this._camPos)
      .addScaledVector(this._camRight, side === 'R' ? 0.34 : -0.34)
      .addScaledVector(this._camUp, -0.42));
    rig.setPointing(!this.grab && side === this.activeHand && this.hoverAnchor ? 0.9 : 0);
    rig.update(dt);
  }

  private updateDesktopHands(
    dt: number,
    hoverPick: { anchor: PupsAnchor; point: Vector3 } | null,
    hoverLore: Vector3 | null,
    gesturePoint: Vector3,
  ): void {
    const camPos = this._camPos;
    const camDir = this._camDir;
    const camRight = this._camRight;
    const camUp = this._camUp;
    // The carried pose always places the head on the viewer's left.
    const active = this.hands[this.pups.isCarried ? 'R' : this.activeHand];
    const supportSide = active.side === 'R' ? 'L' : 'R';
    const support = this.hands[supportSide];

    // Active hand: fingertips lead the pointer.
    const wrist = this.handTargetPos[active.side];
    const forward = this._handForward.copy(camDir);
    const upHint = this._handUp.copy(camUp);
    const sign = active.side === 'R' ? 1 : -1;
    let curl = 0.24;
    let spread = 1;
    if (hoverPick) {
      forward.addScaledVector(camRight, -sign * 0.68).addScaledVector(camUp, 0.46).normalize();
      wrist.copy(hoverPick.point).addScaledVector(forward, -0.166)
        .addScaledVector(camRight, sign * 0.028).addScaledVector(camUp, 0.024);
      curl = hoverPick.anchor.kind === 'limb' ? 0.32 : 0.26;
      spread = 1.05;
    } else if (hoverLore) {
      forward.addScaledVector(camRight, -sign * 0.65).addScaledVector(camUp, 0.36).normalize();
      wrist.copy(hoverLore).addScaledVector(forward, -0.13).addScaledVector(camRight, sign * 0.035);
      curl = 0.34;
      spread = 1.0;
    } else {
      // No interactive target under the cursor: rest the active hand in the
      // lower corner on its natural side, leaving the view of the room clear.
      const restBob = Math.sin(this.visualTime * 1.1 + (sign > 0 ? 0 : 1.7)) * 0.006;
      wrist
        .copy(camPos)
        .addScaledVector(camDir, 0.58)
        .addScaledVector(camRight, sign * 0.25)
        .addScaledVector(camUp, -0.205 + restBob);
      forward.copy(camDir).addScaledVector(camRight, -sign * 0.18).addScaledVector(camUp, 0.08).normalize();
      upHint.copy(camUp).addScaledVector(camRight, -sign * 0.15);
      curl = 0.11;
      spread = 1.0;
    }
    clampWrist(wrist, camPos, 0.25, 2.25);
    if (forward.lengthSq() <= 1e-6) forward.set(0, 0, -1);
    else forward.normalize();
    orientHand(active, forward, upHint, this.handTargetQuat[active.side]);
    this.applyHandRig(active, active.side, dt, wrist, this.handTargetQuat[active.side], curl, spread, 24, !this.handVisualPos[active.side].lengthSq());

    if (this.pups.isCarried) {
      this.supportHead(support, dt);
    } else {
      const sideSign = supportSide === 'R' ? 1 : -1;
      const restWrist = this.handTargetPos[supportSide];
      const bob = Math.sin(this.visualTime * 1.1 + (sideSign > 0 ? 0 : 1.7)) * 0.006;
      restWrist
        .copy(camPos)
        .addScaledVector(camDir, 0.6)
        .addScaledVector(camRight, sideSign * 0.25)
        .addScaledVector(camUp, -0.215 + bob);
      const restForward = this._handDir
        .copy(camDir)
        .addScaledVector(camRight, -sideSign * 0.14)
        .addScaledVector(camUp, 0.07)
        .normalize();
      const restUp = this._handBack.copy(camUp).addScaledVector(camRight, -sideSign * 0.18);
      orientHand(support, restForward, restUp, this.handTargetQuat[supportSide]);
      this.applyHandRig(support, supportSide, dt, restWrist, this.handTargetQuat[supportSide], 0.13, 1.0, 12);
    }
  }

  private supportHead(rig: HandRig, dt: number): void {
    const sign = rig.side === 'R' ? 1 : -1;
    const head = this.pups.getAnchor('head')?.currentWorld ?? this.pups.root.position;
    const forward = this._handDir.copy(this._camRight).multiplyScalar(-sign)
      .addScaledVector(this._camDir, 0.78).addScaledVector(this._camUp, 0.18).normalize();
    const wrist = this.handTargetPos[rig.side].copy(head)
      .addScaledVector(forward, -0.115).addScaledVector(this._camUp, -0.065);
    const back = this._handBack.copy(this._camUp).negate().addScaledVector(this._camDir, 0.25);
    const pose = orientHand(rig, forward, back, this.handTargetQuat[rig.side]);
    this.applyHandRig(rig, rig.side, dt, wrist, pose, 0.16, 0.7, 18);
  }

  private updateDesktopHandsWhileGrabbing(dt: number, target: Vector3): void {
    const camPos = this._camPos;
    const camDir = this._camDir;
    const camRight = this._camRight;
    const camUp = this._camUp;
    const g = this.grab!;
    // The carried pose always places the head on the viewer's left.
    const active = this.hands[this.pups.isCarried ? 'R' : this.activeHand];
    const supportSide = active.side === 'R' ? 'L' : 'R';
    const support = this.hands[supportSide];
    const wrist = this.handTargetPos[active.side];
    const forward = this._handForward.copy(camDir);
    const sign = active.side === 'R' ? 1 : -1;
    forward.addScaledVector(camRight, -sign * 0.75).addScaledVector(camUp, 0.45).normalize();
    // pull the wrist back along the view ray so curled fingers wrap around the grabbed point
    wrist.copy(target).addScaledVector(forward, -0.095).addScaledVector(camRight, sign * 0.026).addScaledVector(camUp, -0.008);
    if (g.mode === 'body') {
      // Hold the torso from its lower/outer side so the carrying hand never crosses the face.
      wrist.addScaledVector(camRight, sign * 0.04).addScaledVector(camUp, -0.03);
    }
    if (g.mode === 'limb') {
      // follow the actual limb tip instead of the cursor when IK clamps the reach
      const anchor = this.pups.getAnchor(g.anchorId);
      if (anchor) {
        this.pups.getBoneWorld(g.anchorId.startsWith('hand') ? (g.anchorId === 'hand.L' ? 'hand.L' : 'hand.R') : g.anchorId.startsWith('foot') ? (g.anchorId === 'foot.L' ? 'foot.L' : 'foot.R') : g.anchorId === 'forearm.L' ? 'hand.L' : g.anchorId === 'forearm.R' ? 'hand.R' : g.anchorId === 'shin.L' ? 'foot.L' : 'foot.R', this._v1);
        wrist.lerp(this._v1.addScaledVector(forward, -0.095).addScaledVector(camUp, 0.03), 0.75);
      }
    }
    const curl = this.pups.isCarried ? 0.22 : g.mode === 'head' ? 0.6 : 0.86;
    const activeUp = this._handUp.copy(camUp).addScaledVector(camRight, sign * 0.35);
    if (g.mode === 'body' && this.pups.isCarried) {
      // Cup the pelvis from below. Keep the palm behind the front of the suit.
      forward.copy(camDir).multiplyScalar(0.78).addScaledVector(camRight, -sign).addScaledVector(camUp, 0.3).normalize();
      wrist.copy(this.pups.root.position).addScaledVector(camRight, sign * 0.14)
        .addScaledVector(camUp, -0.09).addScaledVector(camDir, -0.035);
      activeUp.copy(camUp).negate().addScaledVector(camDir, -0.2);
    }
    clampWrist(wrist, camPos, 0.22, 2.3);
    orientHand(active, forward, activeUp, this.handTargetQuat[active.side]);
    this.applyHandRig(active, active.side, dt, wrist, this.handTargetQuat[active.side], curl, 0.75, 26, !this.handVisualPos[active.side].lengthSq());

    if (this.pups.isCarried) {
      this.supportHead(support, dt);
    } else {
      // rest near the baby as if ready to help
      const sideSign = supportSide === 'R' ? 1 : -1;
      const restWrist = this.handTargetPos[supportSide];
      restWrist
        .copy(this.pups.root.position)
        .addScaledVector(camRight, sideSign * 0.2)
        .addScaledVector(camUp, 0.08)
        .addScaledVector(camDir, -0.12);
      const restForward = this._handDir.copy(camDir).addScaledVector(camRight, -sideSign * 0.25).addScaledVector(camUp, 0.2);
      const restUp = this._handUp.copy(camUp);
      orientHand(support, restForward, restUp, this.handTargetQuat[supportSide]);
      this.applyHandRig(support, supportSide, dt, restWrist, this.handTargetQuat[supportSide], 0.35, 1.0, 14);
    }
  }

  // ─────────────────────────── frame loop ───────────────────────────

  private frame(_timeMs: number): void {
    this.syncReducedMotion();
    const rawDt = this.clock.getDelta();
    const dt = Math.min(0.05, Math.max(0.0005, rawDt));
    // Real-time delta for media playback (tape) stays independent of the clamped physics step.
    const realDt = Math.min(0.5, Math.max(0.0005, rawDt));
    this.visualTime += dt;

    if (this.phase === 'loading') {
      this.renderer.info.reset();
      this.renderer.render(this.scene, this.camera);
      this.samplePerf(rawDt);
      return;
    }

    this.updateAdaptive(rawDt);

    if (this.phase === 'title' && !this.xrActive) {
      this.updateTitleCamera(this.visualTime);
      this.basement.setLampLevel(0.95);
      this.playerMoving = false;
      this.tuckAim = false;
      for (const rig of this.handRigs) rig.root.visible = false;
      this.pups.update(dt);
      this.basement.update(dt, this.visualTime);
    } else if (this.xrActive) {
      this.updateXR(dt);
      this.updateWorld(dt, false, realDt);
    } else {
      const modal = this.hud.isModalOpen;
      if (!this.hud.isPaused && !this.hud.isEndingOpen) {
        if (!modal) {
          this.updateDesktop(dt);
        } else {
          this.playerMoving = false;
          this.tuckAim = false;
          for (const rig of this.handRigs) rig.root.visible = false;
          this.hud.setPointerVisible(false);
          this.hud.setHoverLabel(null);
        }
      } else {
        this.playerMoving = false;
        this.tuckAim = false;
        for (const rig of this.handRigs) rig.root.visible = false;
        this.hud.setPointerVisible(false);
        this.hud.setHoverLabel(null);
      }
      this.updateWorld(dt, modal || this.hud.isPaused, realDt);
    }
    if (this.phase === 'playing' && this.nightShift.active) {
      this.updateNightShift(rawDt);
    }
    if (!this.hud.isPaused) this.updateTuckAndBlanket(dt);

    this.updateHud();
    this.updateCinematic();

    this.renderer.info.reset();
    if (this.renderer.xr.isPresenting) {
      this.renderer.render(this.scene, this.camera);
    } else {
      this.composer.render();
    }
    if (this.pendingPhotoSave) {
      this.pendingPhotoSave = false;
      this.savePhotoFrame();
    }
    this.samplePerf(rawDt);
  }

  private updateWorld(dt: number, frozen = false, realDt = dt): void {
    if (!frozen) {
      if (this.nightShift.active) {
        if (this.phase === 'playing') {
          this.pups.setCarryMovement(false);
          this.pups.update(dt);
        }
        this.basement.update(dt, this.visualTime);
        return;
      }
      if (this.phase === 'playing') {
        const activePlay = !this.hud.isPaused && !this.hud.isModalOpen;
        if (activePlay) {
          this.progress.update(dt);
          if (this.progress.advanceRadio(realDt)) this.stopRadio();
          if (!this.progress.asleep) this.elapsedRun += dt;
        }
        this.pups.setCarryMovement(activePlay && this.playerMoving && !this.progress.asleep);
        this.pups.update(dt);
        this.basement.setCradleHighlight(this.pups.isCarried);
        // Lamp dimming and the ending transition only advance while the game is live.
        if (activePlay) {
          if (this.progress.asleep) {
            if (this.endingCountdown !== null) {
              this.endingCountdown = Math.max(0, this.endingCountdown - dt);
            }
            const t = this.endingCountdown !== null ? 1 - MathUtils.clamp(this.endingCountdown / 5.2, 0, 1) : 1;
            const dim = t * t * (3 - 2 * t);
            this.basement.setLampLevel(MathUtils.lerp(1.0, 0.1, dim));
          } else {
            this.basement.setLampLevel(this.lampOverride ?? 1);
          }
          // ending overlay
          if (
            this.progress.asleep &&
            !this.endingShown &&
            this.endingCountdown !== null &&
            this.endingCountdown <= 0 &&
            !this.xrActive
          ) {
            this.showEnding();
          }
        }
      } else if (this.phase === 'title') {
        this.pups.update(dt);
      }
      this.basement.update(dt, this.visualTime);
      if (this.phase === 'playing' && !this.hud.isPaused && !this.hud.isModalOpen) {
        const reaction = this.lifeReactions.update(dt, {
          asleep: this.progress.asleep,
          carried: this.pups.isCarried,
          inCradle: this.pups.isInCradle,
          lullabyProgress: this.progress.lullabyProgress,
          lampBrightness: this.basement.lampValue * this.lampFlickerValue(),
        });
        if (reaction) this.onLifeReaction(reaction);
        if (this.progress.asleep) {
          this.sleepBreathTimer -= dt;
          if (this.sleepBreathTimer <= 0) {
            this.sleepBreathTimer = 4.4;
            audio.playSfx('breath', { volume: 0.22, pan: this.cradlePan() });
          }
        } else {
          this.sleepBreathTimer = 0;
        }
      }
      this.updateShake(dt);
      // audio lamp hum follows flicker loosely
      audio.setLampLevel(MathUtils.clamp(this.basement.lampValue, 0, 1));
    } else {
      // paused/modal: keep the world rendered but do not advance it
      if (this.phase === 'title') {
        this.pups.update(0);
        this.basement.update(0, this.visualTime);
      }
    }
  }

  private showEnding(): void {
    if (!this.endingSummary) {
      const snap = this.progress.snapshot();
      this.endingSummary = {
        variant: this.progress.endingVariant ?? 'bitter',
        trust: snap.trust,
        notesRead: snap.notesRead.length,
        notesTotal: NOTES.length,
        elapsedSeconds: this.elapsedRun,
        radioHeard: snap.radioHeard,
        drawingCollected: snap.drawingCollected,
        tucked: this.tuckRitual.covered,
      };
    }
    this.endingShown = true;
    this.keys.clear();
    this.looking = false;
    this.setPhotoMode(false);
    this.hud.setEpilogueHint(false);
    this.hud.showEnding(this.endingSummary);
  }

  private updateShake(dt: number): void {
    if (this.xrActive) {
      this.shakeTime = 0;
      this.shakeIntensity = 0;
      return;
    }
    if (this.shakeTime > 0) {
      this.shakeTime = Math.max(0, this.shakeTime - dt);
      const k = this.shakeDuration > 0 ? this.shakeTime / this.shakeDuration : 0;
      const amp = this.shakeIntensity * k;
      this.camera.position.x += (Math.random() - 0.5) * amp * 0.05;
      this.camera.position.y += (Math.random() - 0.5) * amp * 0.04;
      if (this.shakeTime === 0) {
        this.shakeIntensity = 0;
        this.shakeDuration = 0;
      }
    }
  }

  private updateCinematic(): void {
    this.cinematic.uniforms.uTime.value = this.visualTime;
  }

  private updateHud(): void {
    if (this.phase === 'loading') return;
    if (this.peephole.active || this.hud.isPeepholeMode) {
      if (this.xr) this.xr.panel.mesh.visible = false;
      if (this.peephole.active) this.hud.updatePeephole(this.peephole.snapshot());
      return;
    }
    if (this.nightShift.active) {
      if (this.xr) this.xr.panel.mesh.visible = false;
      if (!this.nightOutcomeShown) this.hud.updateNightShift(this.nightShift.snapshot());
      return;
    }
    const snap = this.progress.snapshot();
    this.hud.update(snap);
    if (snap.radioPlaying) {
      this.hud.updateRadioProgress(snap.radioElapsed / RADIO.durationSeconds);
    }
    if (this.xrActive && this.xr) {
      if (this.exitShown) this.xr.panel.mesh.visible = false;
      else this.xr.panel.update(this.camera, snap, this.pups.root.position, this.pups.isCarried);
    }
    if (
      this.phase === 'playing' &&
      this.xrActive &&
      this.progress.asleep &&
      !this.endingShown &&
      !this.exitShown &&
      this.endingCountdown !== null &&
      this.endingCountdown <= 0
    ) {
      // In a headset keep playing in the epilogue; the DOM ending is deferred until XR ends.
      this.epilogue = true;
      this.hud.setEpilogueHint(false);
    }
  }

  // ─────────────────────────── XR ───────────────────────────

  private setupXR(): void {
    this.renderer.xr.enabled = true;
    this.renderer.xr.setReferenceSpaceType('local-floor');
    const controllers: Object3D[] = [];
    const grips: Object3D[] = [];
    const handSpaces: Object3D[] = [];
    const gripRigs: XRState['gripRigs'] = [];
    const trackedRigs: HandRig[] = [];
    for (let i = 0; i < 2; i += 1) {
      const controller = this.renderer.xr.getController(i);
      const grip = this.renderer.xr.getControllerGrip(i);
      const handSpace = this.renderer.xr.getHand(i);
      this.playerRig.add(controller, grip, handSpace);
      const wrap = new Group();
      wrap.rotation.y = Math.PI; // hand rig fingers (+Z) align with controller forward (-Z)
      const rig = new HandRig(i === 0 ? 'L' : 'R');
      rig.root.position.set(0, -0.015, 0.02);
      wrap.add(rig.root);
      wrap.visible = false;
      grip.add(wrap);
      const lineGeo = new BufferGeometry().setFromPoints([new Vector3(0, 0, 0), new Vector3(0, 0, -1)]);
      const line = new Line(lineGeo, new LineBasicMaterial({ color: 0xffd9a6, transparent: true, opacity: 0.45 }));
      line.scale.z = 1.6;
      line.visible = false;
      controller.add(line);
      const tracked = new HandRig(i === 0 ? 'L' : 'R');
      tracked.root.visible = false;
      this.scene.add(tracked.root);
      controllers.push(controller);
      grips.push(grip);
      handSpaces.push(handSpace);
      gripRigs.push({ wrap, rig, line });
      trackedRigs.push(tracked);
      controller.addEventListener('connected', ({ data }) => {
        const xr = this.xr;
        if (!xr) return;
        xr.connected[i] = true;
        // WebXR assigns slots by connection order, including after a reconnect.
        const side = data.handedness;
        if (side === 'none' || (side === 'left') === (xr.trackedRigs[i].side === 'L')) return;
        xr.trackedRigs.reverse();
        const [a, b] = xr.gripRigs;
        [a.rig, b.rig] = [b.rig, a.rig];
        a.wrap.add(a.rig.root);
        b.wrap.add(b.rig.root);
      });
      controller.addEventListener('disconnected', () => {
        if (!this.xr) return;
        this.xr.connected[i] = false;
        this.releaseLostInput(i);
      });
      controller.addEventListener('selectstart', () => this.onXRSelectStart(i));
      controller.addEventListener('selectend', () => this.onXRSelectEnd(i));
    }
    const panel = new XrPanel(() => this.basement.occluderRoot);
    this.scene.add(panel.mesh);
    this.xr = {
      controllers,
      grips,
      handSpaces,
      gripRigs,
      trackedRigs,
      connected: [false, false],
      selecting: null,
      panel,
      turnReady: true,
      prevPoint: new Vector3(),
      handSpeed: 0,
      gestureSource: null,
    };
    this.setupXRHint();
    this.renderer.xr.addEventListener('sessionstart', () => this.onXRStart());
    this.renderer.xr.addEventListener('sessionend', () => this.onXREnd());
  }

  private setupXRHint(): void {
    const canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 96;
    const texture = new CanvasTexture(canvas);
    texture.colorSpace = SRGBColorSpace;
    const material = new SpriteMaterial({
      map: texture,
      transparent: true,
      depthTest: false,
      depthWrite: false,
    });
    const sprite = new Sprite(material);
    sprite.name = 'Xr_World_Menu_Hint';
    sprite.scale.set(0.95, 0.1425, 1);
    sprite.position.set(0, 1.25, -1.0);
    sprite.renderOrder = 999;
    sprite.visible = false;
    this.scene.add(sprite);
    this.xrHintSprite = sprite;
    this.xrHintCanvas = canvas;
    this.xrHintTexture = texture;
  }

  private setXRHint(text: string): void {
    if (!this.xrHintSprite || !this.xrHintCanvas || !this.xrHintTexture) return;
    if (text !== this.xrHintText) {
      this.xrHintText = text;
      const ctx = this.xrHintCanvas.getContext('2d');
      if (ctx) {
        const w = this.xrHintCanvas.width;
        const h = this.xrHintCanvas.height;
        ctx.clearRect(0, 0, w, h);
        ctx.fillStyle = 'rgba(9, 10, 8, 0.86)';
        ctx.fillRect(4, 10, w - 8, h - 20);
        ctx.strokeStyle = 'rgba(215, 160, 90, 0.9)';
        ctx.lineWidth = 4;
        ctx.strokeRect(4, 10, w - 8, h - 20);
        ctx.fillStyle = '#f4e6ca';
        ctx.font = '600 27px Arial, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        let size = 27;
        while (ctx.measureText(text).width > w - 44 && size > 17) {
          size -= 1;
          ctx.font = `600 ${size}px Arial, sans-serif`;
        }
        if (text) ctx.fillText(text, w / 2, h / 2 + 1, w - 40);
      }
      this.xrHintTexture.needsUpdate = true;
    }
    this.xrHintSprite.visible = this.xrActive && text.length > 0;
    if (this.xrHintSprite.visible) this.positionXRHint();
  }

  private positionXRHint(): void {
    const sprite = this.xrHintSprite;
    if (!sprite) return;
    this.camera.getWorldPosition(this._xrHintOrigin);
    this.camera.getWorldQuaternion(this._q1);
    this._xrHintDir.set(0, 0, -1).applyQuaternion(this._q1);
    this._xrHintUp.set(0, 1, 0).applyQuaternion(this._q1);
    // Keep the hint in front of the viewer's actual gaze, slightly below center.
    sprite.position
      .copy(this._xrHintOrigin)
      .addScaledVector(this._xrHintDir, 1.05)
      .addScaledVector(this._xrHintUp, -0.11);
  }

  private probeXRAction(info: XRPointInfo): { action: WorldActionKind | null; note: NoteMarker | null } {
    const asleep = this.progress.asleep;
    let drawing = false;
    let radio = false;
    let note: NoteMarker | null = null;
    let pupsTarget = false;
    if (info.isHands) {
      if (!asleep) {
        for (const n of this.basement.notes) {
          if (!n.collected && n.mesh.position.distanceTo(info.point) < 0.22) {
            note = n;
            break;
          }
        }
        const df = this.basement.drawingFocus;
        drawing = Math.hypot(info.point.x - df.x, info.point.y - df.y, info.point.z - df.z) <= 0.25;
        const rf = this.basement.radioFocus;
        radio = Math.hypot(info.point.x - rf.x, info.point.y - rf.y, info.point.z - rf.z) <= 0.27;
        pupsTarget = !!this.pups.pickNear(info.point, 0.1, true);
      }
    } else {
      const ray = this.raycaster.ray;
      ray.origin.copy(info.origin);
      ray.direction.copy(info.forward);
      if (!asleep) {
        const dHit = this.basement.pickDrawing(this.raycaster);
        drawing = !!dHit && info.origin.distanceTo(dHit.mesh.position) <= 3.5;
        const rHit = this.basement.pickRadio(this.raycaster);
        radio = !!rHit && info.origin.distanceTo(this.basement.radioFocus) <= 3.5;
        const nHit = this.basement.pickNote(this.raycaster);
        note = nHit && info.origin.distanceTo(nHit.mesh.position) <= 3.5 ? nHit : null;
        const pick = this.pups.pick(ray, true);
        pupsTarget = !!pick && pick.distance < 2.6;
      }
    }
    const aimsDoor = asleep && rayHitsDoorPlane(info.origin, info.forward);
    let aimsBlanket = false;
    if (asleep && this.pups.isInCradle) {
      if (info.isHands) {
        const cx = CRADLE_POSITION.x;
        const cy = CRADLE_POSITION.y + 0.06;
        const cz = CRADLE_POSITION.z + 0.05;
        aimsBlanket = Math.hypot(info.point.x - cx, info.point.y - cy, info.point.z - cz) <= 0.38;
      } else {
        aimsBlanket = this.rayAimsAtBlanket(info.origin, info.forward);
      }
    }
    const action = resolveWorldAction(
      this.actionFlags({
        aimsDoor,
        aimsBlanket,
        hoverDrawing: drawing,
        hoverRadio: radio,
        hoverNote: !!note,
        pupsTarget,
      }),
    );
    return { action, note };
  }

  private updateXRHint(): void {
    if (!this.xrActive) {
      this.setXRHint('');
      return;
    }
    if (this.exitShown) {
      this.setXRHint('Ты вышел из подвала. Можно снять шлем.');
      return;
    }
    if (!this.xr) return;
    if (this.xr.panel.isOpen) {
      this.setXRHint('');
      return;
    }
    const order = this.xr.selecting !== null ? [this.xr.selecting, this.xr.selecting === 0 ? 1 : 0] : [0, 1];
    let hint = '';
    for (const idx of order) {
      if (!this.xrSlotReady(idx)) continue;
      const info = this.getXRPoint(idx, idx === 0 ? this._xrInfoA : this._xrInfoB);
      const probe = this.probeXRAction(info);
      if (probe.action) {
        hint = actionHint(probe.action, {
          covered: this.tuckRitual.covered,
          radioPlaying: this.progress.radioPlaying,
          hands: info.isHands,
        });
        break;
      }
    }
    if (!hint && this.progress.asleep) {
      hint = this.tuckRitual.covered
        ? 'Пупс укрыт. Дверь открыта — подойди и выйди.'
        : 'Пупс уснул: укрыть одеялом или выйти в дверь.';
    }
    this.setXRHint(hint);
  }

  async enterVR(): Promise<void> {
    if (!this.renderer.xr.enabled || this.xrPending || this.xrActive) return;
    const xr = (navigator as Navigator & { xr?: XRSystem }).xr;
    if (!xr) {
      this.hud.setVRError('WebXR недоступен в этом браузере');
      return;
    }
    this.hud.setVRError();
    this.xrPending = true;
    let session: XRSession | undefined;
    try {
      // Both requests must start within the click's user activation.
      void this.unlockAudio().then(() => audio.startAmbient());
      session = await xr.requestSession('immersive-vr', {
        requiredFeatures: ['local-floor'],
        optionalFeatures: ['bounded-floor', 'hand-tracking'],
      });
      await this.renderer.xr.setSession(session);
    } catch (error) {
      await session?.end().catch(() => {});
      this.hud.setVRError(error instanceof DOMException && error.name === 'NotAllowedError'
        ? 'Нет разрешения на VR. Разреши доступ к гарнитуре в браузере.'
        : 'Не удалось войти в VR. Проверь подключение гарнитуры и повтори попытку.');
    } finally {
      this.xrPending = false;
    }
  }

  private onXRStart(): void {
    if (this.phase === 'title') {
      this.beginPlayingState();
    }
    this.xrActive = true;
    this.xrStepAccum = 0;
    this.stopRadio();
    this.setPhotoMode(false);
    this.playerRig.rotation.y = this.yaw;
    this.keys.clear();
    this.looking = false;
    if (this.grab) this.cancelGrabSafely();
    this.playerRig.position.set(this.playerPos.x, 0, this.playerPos.z);
    this.camera.position.set(0, 0, 0);
    this.camera.quaternion.identity();
    document.body.classList.add('xr-active');
    this.hud.setXRActive(true);
    for (const rig of this.handRigs) rig.root.visible = false;
    if (this.xr) {
      this.xr.panel.close();
      this.xr.turnReady = true;
      this.xr.selecting = null;
    }
    this.pendingExitSummary = null;
    if (this.nightShift.active) {
      this.nightDropFrame = true;
      this.peepholeDropFrame = true;
      this.nightXrMove = { x: 0, z: 0 };
      if (this.hud.isNightReceiptOpen) this.hud.closeNightReceipt();
      if (this.xr) this.xr.panel.close();
    }
  }

  private onXREnd(): void {
    if (this.grab) this.cancelGrabSafely();
    this.xrActive = false;
    this.setXRHint('');
    this.xrStepAccum = 0;
    document.body.classList.remove('xr-active');
    this.hud.setXRActive(false);
    const head = this.camera.getWorldPosition(this._xrV1);
    this.yaw = this.playerRig.rotation.y;
    this.playerRig.rotation.y = 0;
    if (this.xr) {
      this.xr.panel.close();
      this.xr.panel.mesh.visible = false;
      this.xr.gestureSource = null;
      this.xr.selecting = null;
      for (let i = 0; i < 2; i += 1) {
        this.xr.gripRigs[i].wrap.visible = false;
        this.xr.gripRigs[i].line.visible = false;
        this.xr.trackedRigs[i].root.visible = false;
      }
    }
    if (this.phase === 'playing' && this.nightShift.active) {
      const resolved = resolvePlayerMove(SPAWN.x, SPAWN.z, head.x, head.z);
      this.playerPos.set(resolved.x, 0, resolved.z);
      this.playerRig.position.set(this.playerPos.x, 0, this.playerPos.z);
      this.camera.position.set(0, SPAWN.eyeHeight, 0);
      this.camera.quaternion.setFromEuler(this._e1.set(this.pitch, this.yaw, 0, 'YXZ'));
      this.camera.fov = 64;
      this.camera.updateProjectionMatrix();
      this.resizeDesktop();
      this.nightDropFrame = true;
      this.peepholeDropFrame = true;
      this.nightXrMove = { x: 0, z: 0 };
      const snapN = this.nightShift.snapshot();
      if (this.peephole.active) {
        this.hud.enterPeephole();
        this.hud.updatePeephole(this.peephole.snapshot());
      } else if (snapN.outcome) this.showNightOutcomeNow();
      else {
        this.hud.enterNightShift();
        if (snapN.receiptOpen) this.hud.openNightReceipt();
      }
    } else if (this.phase === 'playing') {
      // keep the player where they walked in the room, but resolve against collisions
      const resolved = resolvePlayerMove(SPAWN.x, SPAWN.z, head.x, head.z);
      this.playerPos.set(resolved.x, 0, resolved.z);
      this.playerRig.position.set(this.playerPos.x, 0, this.playerPos.z);
      this.camera.position.set(0, SPAWN.eyeHeight, 0);
      this.camera.quaternion.setFromEuler(this._e1.set(this.pitch, this.yaw, 0, 'YXZ'));
      this.camera.fov = 64;
      this.camera.updateProjectionMatrix();
      this.resizeDesktop();
      this.hud.enterGame(this.canVR, this.progress.completed.size === 0 && !this.progress.asleep);
      if (this.exitShown) {
        const summary = this.pendingExitSummary;
        this.pendingExitSummary = null;
        if (summary) this.hud.showExit(summary);
      } else if (this.progress.asleep && !this.endingShown) {
        this.showEnding();
      }
    } else if (this.phase === 'title') {
      this.setupTitleCamera();
      this.resizeDesktop();
      this.hud.showTitle(this.canVR);
    }
  }

  private releaseLostInput(index: number): void {
    const xr = this.xr;
    if (!xr) return;
    if (xr.selecting === index) {
      xr.selecting = null;
      if (this.grab) this.cancelGrabSafely();
    }
    if (xr.gestureSource === index) xr.gestureSource = null;
    xr.gripRigs[index].wrap.visible = false;
    xr.gripRigs[index].line.visible = false;
    xr.trackedRigs[index].root.visible = false;
  }

  /** Compute the tracked-hand world pose from WebXR hand joints. */
  private poseTrackedHand(index: number, rig: HandRig, dt: number): boolean {
    const xr = this.xr;
    if (!xr) return false;
    const space = xr.handSpaces[index] as Object3D & { joints?: Record<string, Object3D> };
    const joints = space.joints;
    if (!space.visible || !joints?.wrist?.visible || !joints['index-finger-tip']?.visible) return false;
    const wrist = joints.wrist;
    const useKnuckles = joints['index-finger-phalanx-proximal']?.visible && joints['pinky-finger-phalanx-proximal']?.visible;
    const joint = useKnuckles ? 'phalanx-proximal' : 'metacarpal';
    const indexBase = joints['index-finger-' + joint];
    const pinkyBase = joints['pinky-finger-' + joint];
    if (!indexBase?.visible || !pinkyBase?.visible) return false;
    space.updateWorldMatrix(true, true);
    const pWrist = wrist.getWorldPosition(this._xrV1);
    const pIndex = indexBase.getWorldPosition(this._xrV2);
    const pPinky = pinkyBase.getWorldPosition(this._xrV3);
    const zDir = this._xrV4.copy(pIndex).add(pPinky).multiplyScalar(0.5).sub(pWrist);
    if (zDir.lengthSq() < 1e-8) return false;
    zDir.normalize();
    const xDir = this._xrV5.copy(pIndex).sub(pPinky);
    xDir.addScaledVector(zDir, -xDir.dot(zDir));
    if (xDir.lengthSq() < 1e-8) return false;
    xDir.normalize();
    if (rig.side === 'L') xDir.negate();
    const yDir = this._xrV6.crossVectors(zDir, xDir).normalize();
    this._m4MakeBasis(xDir, yDir, zDir, this._q1);
    rig.root.position.copy(pWrist);
    rig.root.quaternion.copy(this._q1);
    // finger curl estimate from thumb/index tip distance
    const thumbTip = joints['thumb-tip'];
    const indexTip = joints['index-finger-tip'];
    let curl = 0.35;
    if (thumbTip?.visible && indexTip.visible) {
      const d = thumbTip.getWorldPosition(this._xrV7).distanceTo(indexTip.getWorldPosition(this._xrV8));
      curl = MathUtils.clamp(1 - (d - 0.018) / 0.055, 0.08, 0.95);
    }
    if (xr.selecting === index) curl = Math.max(curl, 0.8);
    rig.setCurl(curl, 1);
    rig.update(dt, joints);
    rig.root.visible = true;
    return true;
  }

  private _m4MakeBasis(x: Vector3, y: Vector3, z: Vector3, out: Quaternion): void {
    // rotation matrix columns = basis vectors
    const m00 = x.x, m01 = y.x, m02 = z.x;
    const m10 = x.y, m11 = y.y, m12 = z.y;
    const m20 = x.z, m21 = y.z, m22 = z.z;
    const trace = m00 + m11 + m22;
    if (trace > 0) {
      const s = Math.sqrt(trace + 1) * 2;
      out.set((m21 - m12) / s, (m02 - m20) / s, (m10 - m01) / s, 0.25 * s);
    } else if (m00 > m11 && m00 > m22) {
      const s = Math.sqrt(1 + m00 - m11 - m22) * 2;
      out.set(0.25 * s, (m01 + m10) / s, (m02 + m20) / s, (m21 - m12) / s);
    } else if (m11 > m22) {
      const s = Math.sqrt(1 + m11 - m00 - m22) * 2;
      out.set((m01 + m10) / s, 0.25 * s, (m12 + m21) / s, (m02 - m20) / s);
    } else {
      const s = Math.sqrt(1 + m22 - m00 - m11) * 2;
      out.set((m02 + m20) / s, (m12 + m21) / s, 0.25 * s, (m10 - m01) / s);
    }
  }

  private getXRPoint(index: number, out: XRPointInfo = this._xrInfoA): XRPointInfo {
    const xr = this.xr!;
    const space = xr.handSpaces[index] as Object3D & { joints?: Record<string, Object3D> };
    const joints = space.joints;
    if (space.visible && joints?.wrist?.visible && joints['index-finger-tip']?.visible) {
      joints['index-finger-tip'].getWorldPosition(out.point);
      const proximal = joints['index-finger-phalanx-proximal'];
      if (proximal) {
        proximal.getWorldPosition(this._xrV1);
        out.forward.copy(out.point).sub(this._xrV1).normalize();
      } else {
        out.forward.set(0, 0, 0);
      }
      out.origin.copy(out.point);
      out.isHands = true;
      return out;
    }
    const controller = xr.controllers[index];
    controller.getWorldPosition(out.origin);
    controller.getWorldQuaternion(this._q1);
    out.forward.set(0, 0, -1).applyQuaternion(this._q1).normalize();
    out.point.copy(out.origin).addScaledVector(out.forward, 0.12);
    out.isHands = false;
    return out;
  }

  /** Connected slot with a live pose, independent of whether its aim ray is drawn. */
  private xrSlotPoseReady(index: number): boolean {
    const xr = this.xr;
    if (!xr || !xr.connected[index]) return false;
    if (xr.handSpaces[index].visible) return xr.trackedRigs[index].root.visible;
    return xr.controllers[index].visible;
  }

  /** A slot can aim actions only when it also has a visible aim ray (or owns the active grab). */
  private xrSlotReady(index: number): boolean {
    if (!this.xrSlotPoseReady(index)) return false;
    const xr = this.xr!;
    if (xr.handSpaces[index].visible) return true;
    return xr.gripRigs[index].line.visible || xr.selecting === index;
  }

  private updateXR(dt: number): void {
    const xr = this.xr;
    if (!xr) return;
    // XR camera pose is applied by the renderer; make sure matrices for controllers/joints are current.
    this.playerRig.updateMatrixWorld(true);
    if (this.nightShift.active) {
      this.updateNightXR(dt, xr);
      return;
    }

    // Snap around the actual head position so a room-scale offset does
    // not orbit the player around the tracking origin. Rearm at neutral.
    const session = this.renderer.xr.getSession();
    let stickActive = false;
    let locoMoved = false;
    if (session?.visibilityState !== 'visible') {
      this.releaseLostInput(0);
      this.releaseLostInput(1);
      this.playerMoving = false;
      return;
    }
    if (!xr.panel.isOpen) {
      for (const source of session.inputSources) {
        const axes = source.gamepad?.axes;
        if (source.handedness !== 'right' || !axes || axes.length < 2) continue;
        const axis = axes.length >= 4 ? axes[2] : axes[0];
        if (Math.abs(axis) < 0.3) xr.turnReady = true;
        if (Math.abs(axis) > 0.75 && xr.turnReady) {
          xr.turnReady = false;
          if (this.grab) continue;
          const before = this.camera.getWorldPosition(this._xrV1);
          this.playerRig.rotation.y -= Math.sign(axis) * Math.PI / 6;
          const after = this.camera.getWorldPosition(this._xrV2);
          this.playerRig.position.add(before.sub(after));
        }
      }
      for (const source of session.inputSources) {
        const gp = source.gamepad;
        if (!gp || gp.axes.length < 2) continue;
        const ax = gp.axes.length >= 4 ? gp.axes[2] : gp.axes[0];
        const ay = gp.axes.length >= 4 ? gp.axes[3] : gp.axes[1];
        const dz = 0.2;
        const mx = source.handedness !== 'right' && Math.abs(ax) > dz ? ax : 0;
        const my = Math.abs(ay) > dz ? ay : 0;
        if (mx === 0 && my === 0) continue;
        this.camera.getWorldQuaternion(this._q1);
        const forward = this._xrV1.set(0, 0, -1).applyQuaternion(this._q1);
        forward.y = 0;
        forward.normalize();
        const right = this._xrV2.set(1, 0, 0).applyQuaternion(this._q1);
        right.y = 0;
        right.normalize();
        const dir = forward.multiplyScalar(-my).addScaledVector(right, mx);
        dir.clampLength(0, 1);
        const speed = 1.6 * dt;
        // Collide the viewer, including the offset from physical walking.
        const head = this.camera.getWorldPosition(this._xrV3);
        const prevX = head.x;
        const prevZ = head.z;
        const resolved = resolvePlayerMove(prevX, prevZ, prevX + dir.x * speed, prevZ + dir.z * speed);
        this.playerRig.position.x += resolved.x - prevX;
        this.playerRig.position.z += resolved.z - prevZ;
        stickActive = true;
        if (!this.progress.asleep && !this.hud.isPaused && dt > 0) {
          const moved = Math.hypot(resolved.x - prevX, resolved.z - prevZ);
          if (moved > 1e-4) {
            locoMoved = true;
            this.xrStepAccum += moved;
            if (this.xrStepAccum >= 0.6) {
              this.xrStepAccum %= 0.6;
              this.playFootstep(0.24);
            }
          }
        } else {
          this.xrStepAccum = 0;
        }
        break;
      }
    }
    if (!stickActive) this.xrStepAccum = 0;
    this.playerMoving = locoMoved;

    let best: { index: number; anchor: PupsAnchor; point: Vector3; distance: number } | null = null;
    const free = xr.selecting === null && !this.pups.isCarried && !this.progress.asleep && !xr.panel.isOpen;
    for (let i = 0; i < 2; i += 1) {
      const grip = xr.gripRigs[i];
      const tracked = xr.trackedRigs[i];
      const hand = xr.handSpaces[i].visible;
      if (!xr.connected[i] || (hand ? !this.poseTrackedHand(i, tracked, dt) : !xr.controllers[i].visible)) {
        this.releaseLostInput(i);
        continue;
      }
      tracked.root.visible = hand;
      grip.wrap.visible = !hand && xr.grips[i].visible;
      grip.line.visible = !hand && xr.selecting !== i && !xr.panel.isOpen;
      if (!hand) {
        grip.rig.setCurl(xr.selecting === i ? 0.82 : 0.22);
        grip.rig.update(dt);
      }
      if (!free) continue;
      const info = this.getXRPoint(i, i === 0 ? this._xrInfoA : this._xrInfoB);
      if (hand) {
        const hit = this.pups.pickNear(info.point, 0.085, false);
        if (hit && (!best || hit.distance < best.distance)) best = { ...hit, point: info.point, index: i };
      } else {
        const ray = this.raycaster.ray.set(info.origin, info.forward);
        const hit = this.pups.pick(ray, false);
        const active = hit && hit.distance <= 2.6;
        grip.line.scale.z = active ? hit.distance : 2.6;
        const material = grip.line.material as LineBasicMaterial;
        material.color.setHex(active ? 0xffc475 : 0xffecd4);
        material.opacity = active ? 0.95 : 0.38;
        if (active && (!best || hit.distance < best.distance)) best = { ...hit, index: i };
      }
    }

    if (free) {
      // Never turn a change of hand or a tracking gap into a fast stroke.
      if (best) {
        const step = Math.max(dt, 1 / 120);
        const speed = best.point.distanceTo(xr.prevPoint) / step;
        xr.handSpeed = xr.gestureSource === best.index ? approach(xr.handSpeed, Math.min(speed, 4), 16, step) : 0;
        xr.prevPoint.copy(best.point);
      }
      xr.gestureSource = best?.index ?? null;
      this.xrGestureTick(dt, best?.anchor ?? null, best ? xr.handSpeed : 0);
    } else if (xr.selecting !== null) {
      // update selected hand/target
      const idx = xr.selecting;
      const info = this.getXRPoint(idx);
      if (this.grab) {
        const step = Math.max(dt, 1 / 120);
        let target: Vector3;
        if (info.isHands) {
          target = info.point;
        } else {
          // controller ray: keep grabbing at the original pick distance on a camera-facing plane
          target = this._xrV4.copy(info.origin).addScaledVector(info.forward, this.grab.planeDistance);
        }
        const inst = target.distanceTo(this.grab.lastTarget) / step;
        xr.handSpeed = approach(xr.handSpeed, Math.min(inst, 4), 16, step);
        this.feedGrab(target, dt);
      }
    } else if (!this.progress.asleep) {
      this.xrGestureTick(dt, null, 0);
    }
    this.updateXRHint();
  }

  private xrGestureTick(dt: number, anchor: PupsAnchor | null, speed: number): void {
    if (this.pups.isCarried) return;
    if (anchor) {
      this.progress.touch(dt);
      if (anchor.tickleZone) {
        if (this.pups.isInCradle) {
          const soothing = speed > 0.04 ? MathUtils.clamp(speed / 0.45, 0, 1) : 0;
          this.progress.lullaby(dt, soothing);
        } else {
          const intensity = speed > 0.05 ? MathUtils.clamp(speed / 0.5, 0, 1) : 0;
          this.progress.tickle(dt, intensity);
        }
      } else if (this.pups.isInCradle) {
        this.progress.lullaby(dt, 0);
      } else {
        this.progress.tickle(dt, 0);
      }
    } else if (this.pups.isInCradle) {
      this.progress.lullaby(dt, 0);
    } else {
      this.progress.tickle(dt, 0);
    }
    this.processProgressEvents();
  }

  private updateNightXR(dt: number, xr: XRState): void {
    this.nightXrMove = { x: 0, z: 0 };
    const session = this.renderer.xr.getSession();
    if (session?.visibilityState !== 'visible') {
      this.releaseLostInput(0);
      this.releaseLostInput(1);
      this.playerMoving = false;
      this.setXRHint(this.nightShift.snapshot().hint);
      return;
    }
    for (const rig of this.handRigs) rig.root.visible = false;
    const snapshot = this.nightShift.snapshot();
    const peepSnap = this.peephole.active ? this.peephole.snapshot() : null;
    const locked = peepSnap
      ? !peepSnap.canMove || this.photoMode || this.hud.isPaused || this.hud.isHelpOpen
      : snapshot.stage === 'intro' ||
        snapshot.covered ||
        snapshot.receiptOpen ||
        snapshot.stage === 'done' ||
        this.photoMode ||
        this.hud.isPaused ||
        this.hud.isHelpOpen;
    let moved = false;
    for (const source of session.inputSources) {
      const gp = source.gamepad;
      if (!gp || gp.axes.length < 2) continue;
      const ax = gp.axes.length >= 4 ? gp.axes[2] : gp.axes[0];
      const ay = gp.axes.length >= 4 ? gp.axes[3] : gp.axes[1];
      if (Math.abs(ax) > 0.05 || Math.abs(ay) > 0.05) {
        this.nightXrMove = { x: ax, z: ay };
      }
      if (locked || (Math.abs(ax) < 0.2 && Math.abs(ay) < 0.2)) continue;
      this.camera.getWorldQuaternion(this._q1);
      const forward = this._xrV1.set(0, 0, -1).applyQuaternion(this._q1);
      forward.y = 0;
      forward.normalize();
      const right = this._xrV2.set(1, 0, 0).applyQuaternion(this._q1);
      right.y = 0;
      right.normalize();
      const dir = forward.multiplyScalar(-ay).addScaledVector(right, ax);
      dir.clampLength(0, 1);
      const speed = 1.6 * dt;
      const head = this.camera.getWorldPosition(this._xrV3);
      const resolved = resolvePlayerMove(head.x, head.z, head.x + dir.x * speed, head.z + dir.z * speed);
      this.playerRig.position.x += resolved.x - head.x;
      this.playerRig.position.z += resolved.z - head.z;
      if (Math.hypot(resolved.x - head.x, resolved.z - head.z) > 1e-4) moved = true;
      break;
    }
    this.playerMoving = moved;
    for (let i = 0; i < 2; i += 1) {
      const grip = xr.gripRigs[i];
      const tracked = xr.trackedRigs[i];
      const hand = xr.handSpaces[i].visible;
      if (!xr.connected[i] || (hand ? !this.poseTrackedHand(i, tracked, dt) : !xr.controllers[i].visible)) {
        this.releaseLostInput(i);
        continue;
      }
      tracked.root.visible = hand;
      grip.wrap.visible = !hand && xr.grips[i].visible;
      grip.line.visible = !hand;
      if (!hand) {
        grip.rig.setCurl(0.22);
        grip.rig.update(dt);
      }
    }
    if (peepSnap) this.setXRHint(peepSnap.hint);
    else this.setXRHint(snapshot.outcome ? '' : snapshot.hint);
  }

  private handlePeepholeXRSelect(index: number): void {
    const xr = this.xr;
    if (!xr) return;
    void this.unlockAudio();
    const info = this.getXRPoint(index, this._xrInfoA);
    this.raycaster.ray.origin.copy(info.origin);
    this.raycaster.ray.direction.copy(info.forward);
    const handPoint = info.isHands ? info.point : undefined;
    const button = this.peepholeScene.pickXrButton(this.raycaster, handPoint);
    if (button) {
      this.peepholePerform(button);
      return;
    }
    const snapshot = this.peephole.snapshot();
    if (snapshot.actions.length === 0) return;
    const world = this.peepholeScene.pickWorldTarget(this.raycaster, snapshot, handPoint);
    if (world) this.peepholePerform(world);
  }

  private handleNightXRSelect(index: number): void {
    const xr = this.xr;
    if (!xr) return;
    void this.unlockAudio();
    const info = this.getXRPoint(index, this._xrInfoA);
    this.raycaster.ray.origin.copy(info.origin);
    this.raycaster.ray.direction.copy(info.forward);
    const handPoint = info.isHands ? info.point : undefined;
    const button = this.nightScene.pickXrButton(this.raycaster, handPoint);
    if (button === 'restart') {
      this.restartRun();
      return;
    }
    if (button) {
      this.nightPerform(button);
      return;
    }
    const snapshot = this.nightShift.snapshot();
    if (snapshot.outcome) return;
    if (snapshot.covered) {
      this.nightPerform('cover');
      return;
    }
    if (snapshot.stage === 'done') return;
    if (this.hud.isNightReceiptOpen) {
      this.handleNightReceiptClose();
      return;
    }
    const worldTarget = this.nightScene.pickWorldTarget(this.raycaster, snapshot, handPoint);
    if (worldTarget) this.nightPerform(worldTarget);
  }

  private onXRSelectStart(index: number): void {
    const xr = this.xr;
    if (!xr || !this.xrActive || this.phase !== 'playing' || this.exitShown) return;
    if (!this.xrSlotPoseReady(index)) return;
    if (this.nightShift.active) {
      if (this.peephole.active) this.handlePeepholeXRSelect(index);
      else this.handleNightXRSelect(index);
      return;
    }
    if (xr.panel.isOpen) {
      xr.panel.close();
      return;
    }
    if (!this.xrSlotReady(index)) return;
    // Only one hand can own a grab at a time; ignore the second trigger until release.
    if (xr.selecting !== null) return;
    void this.unlockAudio();
    xr.gestureSource = null;
    const info = this.getXRPoint(index, this._xrInfoA);
    const probe = this.probeXRAction(info);
    if (probe.action === 'exit-door') {
      this.leaveThroughDoor();
      return;
    }
    if (probe.action === 'tuck') {
      this.tuckPups();
      return;
    }
    if (probe.action === 'drawing') {
      this.readDrawing();
      return;
    }
    if (probe.action === 'radio') {
      this.toggleRadio();
      return;
    }
    if (probe.action === 'note' && probe.note) {
      this.readNote(probe.note.id);
      return;
    }
    if (this.progress.asleep) return;
    xr.selecting = index;
    let anchor: PupsAnchor | null = null;
    let pickPoint = info.point.clone();
    if (info.isHands) {
      const near = this.pups.pickNear(info.point, 0.1, true);
      anchor = near?.anchor ?? null;
    } else {
      const ray = this.raycaster.ray;
      ray.origin.copy(info.origin);
      ray.direction.copy(info.forward);
      const hit = this.pups.pick(ray, true);
      if (hit && hit.distance < 2.6) {
        anchor = hit.anchor;
        pickPoint = hit.point;
      }
    }
    if (!anchor) return;
    if (!this.pups.beginGrab(anchor.id, pickPoint)) return;
    xr.selecting = index;
    const planeDistance = info.origin.distanceTo(pickPoint);
    this.grab = {
      anchorId: anchor.id,
      mode: anchor.kind === 'torso' ? 'body' : anchor.kind === 'head' ? 'head' : 'limb',
      planeDistance,
      lastTarget: info.isHands ? info.point.clone() : pickPoint.clone(),
      handSpeed: 0,
      fastTime: 0,
      rockDir: 0,
      rockTravel: 0,
      lastFlipAt: 0,
      startedAt: this.visualTime,
    };
    audio.playSfx('grab', { volume: 0.45, pan: this.pupsPan() });
    xr.handSpeed = 0;
  }

  private onXRSelectEnd(index: number): void {
    const xr = this.xr;
    if (!xr) return;
    if (this.nightShift.active) return;
    if (xr.selecting !== index) return;
    if (this.renderer.xr.getSession()?.visibilityState !== 'visible') {
      this.releaseLostInput(index);
      return;
    }
    xr.selecting = null;
    if (this.grab) this.endActiveGrab();
  }

  // ─────────────────────────── debug API ───────────────────────────

  private projectWorld(v: Vector3): { x: number; y: number; visible: boolean } {
    // Keep debug projections deterministic even if the next frame is slow.
    this.camera.updateMatrixWorld(true);
    const p = v.clone().project(this.camera);
    return {
      x: (p.x * 0.5 + 0.5) * window.innerWidth,
      y: (-p.y * 0.5 + 0.5) * window.innerHeight,
      visible: p.z < 1 && p.z > -1,
    };
  }

  private exposeDebugApi(): void {
    const api = {
      getState: () => ({
        phase: this.phase,
        canVR: this.canVR,
        photoMode: this.photoMode,
        photo: {
          fov: this.photoFov,
          handsVisible: this.photoHandsVisible,
          saveCount: this.photoSaveCount,
          lastFilename: this.lastPhotoFilename,
        },
        quality: this.quality,
        muted: this.muted,
        elapsedRun: this.elapsedRun,
        player: { x: this.playerPos.x, z: this.playerPos.z, yaw: this.yaw, pitch: this.pitch, activeHand: this.activeHand },
        progress: this.progress.snapshot(),
        pups: this.pups.getDebugState(),
        basement: this.basement.getDebugState(),
        hoverAnchor: this.hoverAnchor?.id ?? null,
        hoverNote: this.hoverNote?.id ?? null,
        hoverRadio: this.hoverRadio?.id ?? null,
        hoverDrawing: this.hoverDrawing?.id ?? null,
        grab: this.grab
          ? { anchorId: this.grab.anchorId, mode: this.grab.mode, lifted: this.pups.bodyLifted, handSpeed: this.grab.handSpeed }
          : null,
        hud: this.hud.getStateForTests(),
        endingShown: this.endingShown,
        epilogue: this.epilogue,
        exitShown: this.exitShown,
        nightShift: this.nightShift.snapshot(),
        nightScene: this.nightScene.debugState(),
        peephole: this.peephole.snapshot(),
        peepholeScene: this.peepholeScene.debugState(),
        nearExitDoor: this.isAtExitDoor(),
        xrHint: this.xrHintText,
        tuck: {
          covered: this.tuckRitual.covered,
          progress: this.tuckRitual.progress,
          count: this.tuckRitual.count,
          pulse: this.tuckRitual.pulse,
          aim: this.tuckAim,
          highlight: this.blanket.highlightOn,
        },
        life: {
          last: this.lastLifeReaction,
          counts: { ...this.lifeCounts },
          reaction: this.pups.currentReaction,
          scheduler: {
            yawn: this.lifeReactions.yawnCount,
            murmur: this.lifeReactions.murmurCount,
            lamp: this.lifeReactions.lampCount,
          },
        },
        hands: {
          loaded: this.handRigs.every((rig) => rig.assetLoaded),
          usingFallback: this.handsUsingFallback,
        },
        xrActive: this.xrActive,
        touch: {
          mode: this.touchMode,
          handMode: this.handMode,
          move: { forward: this.touchMove.forward, strafe: this.touchMove.strafe },
        },
        perf: this.getPerf(),
      }),
      getPerf: () => this.getPerf(),
      projectAnchor: (id: string) => {
        const a = this.pups.getAnchor(id);
        if (!a) return null;
        return { ...this.projectWorld(a.currentWorld), world: a.currentWorld.toArray() };
      },
      projectNote: (id: string) => {
        const n = this.basement.getNoteById(id);
        if (!n) return null;
        return { ...this.projectWorld(n.mesh.position), world: n.mesh.position.toArray() };
      },
      projectRadio: () => {
        const p = this.basement.radioFocus;
        return { ...this.projectWorld(p), world: p.toArray() };
      },
      projectDrawing: () => {
        const p = this.basement.drawingFocus;
        return { ...this.projectWorld(p), world: p.toArray() };
      },
      projectPoint: (x: number, y: number, z: number) => this.projectWorld(new Vector3(x, y, z)),
      projectNightTarget: (target: NightTarget) => {
        const p = this.nightScene.targetPosition(target);
        return { ...this.projectWorld(p), world: p.toArray() };
      },
      projectNightXrButton: (target: NightTarget | 'restart') => {
        const p = this.nightScene.xrButtonPosition(target);
        if (!p) return null;
        return { ...this.projectWorld(p), world: p.toArray() };
      },
      projectPeepholeTarget: (action: PeepholeAction) => {
        const p = this.peepholeScene.targetPosition(action);
        return { ...this.projectWorld(p), world: p.toArray() };
      },
      projectPeepholeXrButton: (action: PeepholeAction) => {
        const p = this.peepholeScene.xrButtonPosition(action);
        if (!p) return null;
        return { ...this.projectWorld(p), world: p.toArray() };
      },
      teleport: (x: number, z: number, yaw = 0, pitch = -0.35) => {
        const oldCam = this.cameraWorldPos(new Vector3());
        const r = resolvePlayerMove(this.playerPos.x, this.playerPos.z, x, z);
        this.playerPos.set(r.x, 0, r.z);
        this.yaw = yaw;
        this.pitch = pitch;
        if (this.phase === 'playing' && !this.xrActive) {
          this.updatePlayer(0);
          this.playerRig.updateMatrixWorld(true);
          this.camera.updateMatrixWorld(true);
        }
        if (this.grab) {
          const newCam = this.cameraWorldPos(new Vector3());
          this.grab.lastTarget.add(newCam.sub(oldCam));
        }
      },
      lookAt: (x: number, y: number, z: number) => {
        const dx = x - this.playerPos.x;
        const dz = z - this.playerPos.z;
        const dy = y - SPAWN.eyeHeight;
        this.yaw = Math.atan2(-dx, -dz);
        this.pitch = MathUtils.clamp(Math.atan2(dy, Math.hypot(dx, dz)), -1.15, 0.62);
        if (this.phase === 'playing' && !this.xrActive) {
          this.updatePlayer(0);
          this.playerRig.updateMatrixWorld(true);
          this.camera.updateMatrixWorld(true);
        }
      },
      start: () => this.handleStart(),
      restart: () => this.restartRun(),
      clearPose: () => this.clearPose(false),
      readNote: (id: string) => this.readNote(id),
      readDrawing: () => this.readDrawing(),
      closeNote: () => this.closeNote(),
      closeDrawing: () => this.closeDrawing(),
      toggleRadio: () => this.toggleRadio(),
      stopRadio: () => this.stopRadio(),
      openPause: () => this.openPause(),
      closePause: () => this.closePause(),
      stayAfterEnding: () => this.stayAfterEnding(),
      applyProgressEvent: () => this.processProgressEvents(),
      triggerLifeReaction: (kind: LifeReactionKind) => this.onLifeReaction(kind),
      tuckPups: () => this.tuckPups(),
      sleepInCradle: () => {
        if (this.phase !== 'playing') return;
        this.progress.carried = false;
        this.progress.inCradle = true;
        this.progress.asleep = true;
        this.progress.lullabyProgress = 1;
        this.progress.completed.add('lullaby');
        if (!this.progress.endingVariant) this.progress.endingVariant = 'warm';
        this.pups.debugSleepInCradle();
        this.onSleep();
      },
    };
    (window as unknown as { __PUPS__?: typeof api }).__PUPS__ = api;
  }

  // ─────────────────────────── misc ───────────────────────────

  private resizeDesktop(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.camera.aspect = w / Math.max(1, h);
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.composer.setSize(w, h);
    this.bloom.setSize(w, h);
    void HOME_TRANSFORM;
  }

  private onResize(): void {
    if (this.renderer.xr.isPresenting) return;
    this.resizeDesktop();
  }

  get vrSupported(): boolean {
    return this.canVR;
  }

  get vrCheckedFlag(): boolean {
    return this.vrChecked;
  }
}

/**
 * Procedural knitted blanket for the cradle. At progress 0 it lies folded near
 * the foot end; at progress 1 it is pulled up over the doll's body while the
 * head stays visible. Geometry and plaid vertex colors are generated at runtime.
 */
const BLANKET_GRID = { cols: 21, rows: 25, halfWidth: 0.28, zFoot: 0.27, zHead: -0.015, foldedLength: 0.12 } as const;

class CradleBlanket {
  readonly mesh: Mesh;
  private readonly geometry: BufferGeometry;
  private readonly positions: Float32Array;
  private readonly highlight: Mesh;
  private readonly highlightMat: MeshBasicMaterial;
  private lastProgress = -1;
  private lastPulse = -1;
  private lastTime = -1;
  private lastHighlight = false;

  constructor() {
    const { cols, rows } = BLANKET_GRID;
    const positions = new Float32Array(cols * rows * 3);
    const colors = new Float32Array(cols * rows * 3);
    const indices: number[] = [];
    for (let j = 0; j < rows; j += 1) {
      const v = j / (rows - 1);
      for (let i = 0; i < cols; i += 1) {
        const u = i / (cols - 1);
        const idx = (j * cols + i) * 3;
        const bandV = Math.sin(v * Math.PI * 6) > 0.72;
        const bandU = Math.sin(u * Math.PI * 4) > 0.84;
        const stripe = bandU && bandV;
        colors[idx] = stripe ? 0.16 : bandV ? 0.2 : 0.3;
        colors[idx + 1] = stripe ? 0.16 : bandU ? 0.21 : 0.25;
        colors[idx + 2] = stripe ? 0.17 : bandU ? 0.19 : 0.2;
      }
    }
    for (let j = 0; j < rows - 1; j += 1) {
      for (let i = 0; i < cols - 1; i += 1) {
        const a = j * cols + i;
        const b = a + 1;
        const c = a + cols;
        const d = c + 1;
        indices.push(a, c, b, b, c, d);
      }
    }
    const geo = new BufferGeometry();
    geo.setAttribute('position', new BufferAttribute(positions, 3));
    geo.setAttribute('color', new BufferAttribute(colors, 3));
    geo.setIndex(indices);
    this.geometry = geo;
    this.positions = positions;
    const mat = new MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.96,
      metalness: 0,
      side: DoubleSide,
      emissive: 0x120d08,
      emissiveIntensity: 0.4,
    });
    this.mesh = new Mesh(geo, mat);
    this.mesh.name = 'Cradle_Blanket_Runtime';
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = false;
    this.mesh.frustumCulled = false;
    this.mesh.position.set(CRADLE.x, CRADLE.bedY, CRADLE.z);
    this.highlightMat = new MeshBasicMaterial({
      color: 0xffc27a,
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
    });
    this.highlight = new Mesh(new BoxGeometry(0.44, 0.007, 0.014), this.highlightMat);
    this.highlight.name = 'Cradle_Blanket_Edge_Highlight';
    this.highlight.visible = false;
    this.highlight.position.set(0, 0.07, 0.15);
    this.mesh.add(this.highlight);
    this.update(0, 0, 0);
  }

  get highlightOn(): boolean {
    return this.highlight.visible;
  }

  update(progress: number, time: number, pulse: number, highlight = false): void {
    const { cols, rows, halfWidth, zFoot, zHead, foldedLength } = BLANKET_GRID;
    const p = Math.max(0, Math.min(1, progress));
    // When the blanket is resting, only refresh the faint ripple at a low rate.
    if (
      Math.abs(p - this.lastProgress) < 1e-4 &&
      Math.abs(pulse - this.lastPulse) < 1e-3 &&
      Math.abs(time - this.lastTime) < 0.12 &&
      highlight === this.lastHighlight
    ) {
      return;
    }
    this.lastProgress = p;
    this.lastPulse = pulse;
    this.lastTime = time;
    this.lastHighlight = highlight;
    const eased = p * p * (3 - 2 * p);
    const totalLength = zFoot - zHead;
    const length = foldedLength + (totalLength - foldedLength) * eased;
    const headZ = zFoot - length;
    const width = 0.21 + (halfWidth - 0.21) * eased;
    const pos = this.positions;
    for (let j = 0; j < rows; j += 1) {
      const v = j / (rows - 1);
      const z = zFoot + (headZ - zFoot) * v;
      const bodyProfile = Math.pow(Math.sin(Math.PI * Math.min(1, Math.max(0, v * 1.02))), 0.55);
      for (let i = 0; i < cols; i += 1) {
        const u = i / (cols - 1);
        const centered = u * 2 - 1;
        const side = Math.abs(centered);
        const dome = Math.pow(Math.cos(side * Math.PI * 0.5), 1.25);
        const foldPile = (1 - eased) * 0.05 * (0.55 + 0.45 * Math.sin(v * Math.PI * 2 + 0.6)) * (0.7 + 0.3 * dome);
        const ripple =
          (0.0045 * Math.sin(v * 9 + time * 0.7 + u * 2.1) + 0.0035 * Math.sin(u * 11 - time * 0.5)) * dome;
        const pulseLift = pulse * 0.014 * dome * Math.sin(Math.PI * v);
        const bodyLift = 0.14 * dome * bodyProfile;
        const edgeDroop = 0.012 * side * side;
        const y = 0.02 - edgeDroop + bodyLift + foldPile + ripple + pulseLift;
        const idx = (j * cols + i) * 3;
        pos[idx] = centered * width;
        pos[idx + 1] = y;
        pos[idx + 2] = z;
      }
    }
    const attr = this.geometry.getAttribute('position') as BufferAttribute;
    attr.needsUpdate = true;
    this.geometry.computeVertexNormals();
    this.highlight.visible = highlight && p < 0.05;
    this.highlight.position.set(0, 0.075 + Math.sin(time * 2.6) * 0.008, headZ + 0.006);
    this.highlightMat.opacity = 0.4 + 0.25 * (0.5 + 0.5 * Math.sin(time * 3.1));
  }
}

function clampWrist(wrist: Vector3, camPos: Vector3, minDist: number, maxDist: number): void {
  const d = wrist.distanceTo(camPos);
  if (d < minDist) {
    wrist.sub(camPos).setLength(minDist).add(camPos);
  } else if (d > maxDist) {
    wrist.sub(camPos).setLength(maxDist).add(camPos);
  }
}

// Keep TypeScript aware of unused imports that are part of public constants.
void CRADLE;
void CRADLE_POSITION;
void DOOR;
void TABLE;
void ROOM;
