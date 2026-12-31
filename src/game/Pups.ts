import {
  AnimationAction,
  AnimationClip,
  AnimationMixer,
  Box3,
  CapsuleGeometry,
  Euler,
  Group,
  LoopOnce,
  LoopRepeat,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Object3D,
  PerspectiveCamera,
  Quaternion,
  Ray,
  SphereGeometry,
  Vector3,
} from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { LoadProgress, loadGltf } from './loadProgress';
import { solveTwoBone, TwoBoneSolution } from './ik';
import {
  CarrySwayPose,
  computeCarrySway,
  computeGazeAngles,
  GazeAngles,
  reactionEnvelope,
} from './logic';
import {
  clampToRoom,
  CRADLE_POSITION,
  CRADLE,
  DOLL_SURFACE_OFFSET,
  HOME_TRANSFORM,
  overCradle,
  ROOM,
  surfaceHeightAt,
  TABLE,
} from './world';

export type LimbId = 'armL' | 'armR' | 'legL' | 'legR';
export interface PupsNightOverlay {
  /** 0..1 opens one eye while the doll pretends to sleep. */
  wink?: number;
  /** 0..1 raises the left arm toward the peg on the cradle rim. */
  point?: number;
  /** 0..1 brings the right hand to the mouth for a shush. */
  shush?: number;
}
export type TickleZone = 'belly' | 'feet' | 'cheeks' | 'head';
export type ReactionName = 'giggle' | 'cry' | 'surprise';
export type LifeReactionName = 'yawn' | 'murmur' | 'squint';
type AnyReactionName = ReactionName | 'blink' | LifeReactionName;

export interface PupsAnchor {
  id: string;
  label: string;
  kind: 'torso' | 'head' | 'limb' | 'tickle';
  limb?: LimbId;
  tickleZone?: TickleZone;
  radius: number;
  priority: number;
  currentWorld: Vector3;
}

interface AnchorDef {
  id: string;
  label: string;
  kind: PupsAnchor['kind'];
  limb?: LimbId;
  tickleZone?: TickleZone;
  bone: string;
  bone2?: string;
  mix?: number;
  offset: [number, number, number];
  radius: number;
  priority: number;
}

const ANCHOR_DEFS: AnchorDef[] = [
  {
    id: 'torso',
    label: 'Пупс',
    kind: 'torso',
    tickleZone: 'belly',
    bone: 'spine_02',
    offset: [0, 0.028, 0.01],
    radius: 0.118,
    priority: 0,
  },
  {
    id: 'head',
    label: 'голова',
    kind: 'head',
    tickleZone: 'head',
    bone: 'head',
    offset: [0, 0.028, -0.005],
    radius: 0.088,
    priority: 0.03,
  },
  {
    id: 'cheek.L',
    label: 'щечка',
    kind: 'tickle',
    tickleZone: 'cheeks',
    bone: 'head',
    offset: [0.06, 0.05, 0.0],
    radius: 0.052,
    priority: 0.04,
  },
  {
    id: 'cheek.R',
    label: 'щечка',
    kind: 'tickle',
    tickleZone: 'cheeks',
    bone: 'head',
    offset: [-0.06, 0.05, 0.0],
    radius: 0.052,
    priority: 0.04,
  },
  {
    id: 'hand.L',
    label: 'левая ручка',
    kind: 'limb',
    limb: 'armL',
    bone: 'hand.L',
    offset: [0, 0.012, 0.0],
    radius: 0.055,
    priority: 0.05,
  },
  {
    id: 'forearm.L',
    label: 'левая ручка',
    kind: 'limb',
    limb: 'armL',
    bone: 'forearm.L',
    bone2: 'hand.L',
    mix: 0.45,
    offset: [0, 0.02, 0.0],
    radius: 0.045,
    priority: 0.035,
  },
  {
    id: 'hand.R',
    label: 'правая ручка',
    kind: 'limb',
    limb: 'armR',
    bone: 'hand.R',
    offset: [0, 0.012, 0.0],
    radius: 0.055,
    priority: 0.05,
  },
  {
    id: 'forearm.R',
    label: 'правая ручка',
    kind: 'limb',
    limb: 'armR',
    bone: 'forearm.R',
    bone2: 'hand.R',
    mix: 0.45,
    offset: [0, 0.02, 0.0],
    radius: 0.045,
    priority: 0.035,
  },
  {
    id: 'foot.L',
    label: 'левая ножка',
    kind: 'limb',
    limb: 'legL',
    tickleZone: 'feet',
    bone: 'foot.L',
    offset: [0, 0.018, 0.015],
    radius: 0.052,
    priority: 0.045,
  },
  {
    id: 'shin.L',
    label: 'левая ножка',
    kind: 'limb',
    limb: 'legL',
    bone: 'shin.L',
    bone2: 'foot.L',
    mix: 0.55,
    offset: [0, 0.02, 0.0],
    radius: 0.045,
    priority: 0.03,
  },
  {
    id: 'foot.R',
    label: 'правая ножка',
    kind: 'limb',
    limb: 'legR',
    tickleZone: 'feet',
    bone: 'foot.R',
    offset: [0, 0.018, 0.015],
    radius: 0.052,
    priority: 0.045,
  },
  {
    id: 'shin.R',
    label: 'правая ножка',
    kind: 'limb',
    limb: 'legR',
    bone: 'shin.R',
    bone2: 'foot.R',
    mix: 0.55,
    offset: [0, 0.02, 0.0],
    radius: 0.045,
    priority: 0.03,
  },
];

interface LimbChain {
  id: LimbId;
  upper: Object3D;
  lower: Object3D;
  end: Object3D;
  upperLength: number;
  lowerLength: number;
  poleLocal: Vector3;
  ikTargetLocal: Vector3 | null;
}

interface GrabState {
  anchor: PupsAnchor;
  mode: 'body' | 'head' | 'limb';
  limb?: LimbChain;
  limbOffsetLocal?: Vector3;
  headStartHand?: Vector3;
  headStartEuler?: Euler;
}

interface BodyCarryState {
  lifted: boolean;
  startHand: Vector3;
  startRoot: Vector3;
  wasInCradle: boolean;
  carryOffsetLocal: Vector3;
  grabPointLocal: Vector3;
}

export interface PupsCallbacks {
  onBodyCarryStart(wasInCradle: boolean): void;
  onBodyRelease(placedInCradle: boolean, dropHeight: number): void;
  onLanded(hard: boolean): void;
}

export interface PupsDebugState {
  usingFallback: boolean;
  carried: boolean;
  inCradle: boolean;
  falling: boolean;
  asleep: boolean;
  grabMode: string | null;
  grabAnchor: string | null;
  position: [number, number, number];
  rotation: [number, number, number, number];
  headEuler: [number, number, number];
  limbs: Record<string, { ik: boolean; target: [number, number, number] | null }>;
  baseClip: string;
  reaction: string | null;
  gaze: [number, number, number];
  gazeTarget: [number, number, number];
  sway: { amount: number; phase: number; bounce: number; step: number };
  breathing: number;
  lifePose: { yawn: number; murmur: number; squint: number };
}

const REACTION_DURATIONS: Record<ReactionName, number> = {
  giggle: 1.9,
  cry: 2.2,
  surprise: 0.9,
};

const LIFE_REACTION_DURATIONS: Record<LifeReactionName, number> = {
  yawn: 1.9,
  murmur: 1.1,
  squint: 0.85,
};

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Runtime representation of the reborn doll: loading, animation, IK, grabbing. */
export class Pups {
  readonly root = new Group();
  readonly anchors: PupsAnchor[] = [];
  usingFallback = false;
  loaded = false;

  callbacks: PupsCallbacks | null = null;

  private rig: Object3D | null = null;
  private bones = new Map<string, Object3D>();
  private limbs = new Map<LimbId, LimbChain>();
  private anchorDefs = new Map<string, AnchorDef>();
  private mixer: AnimationMixer | null = null;
  private actions = new Map<string, AnimationAction>();
  private baseAction: AnimationAction | null = null;
  private baseName: 'idle' | 'sleep' = 'idle';
  private reaction: { name: AnyReactionName; actionName?: string; remaining: number } | null = null;
  private lifeReaction: { kind: LifeReactionName; t: number; duration: number } | null = null;
  private lifePose = { yawn: 0, murmur: 0, squint: 0 };
  private camera: PerspectiveCamera | null = null;

  private nightOverlay: PupsNightOverlay | null = null;
  private readonly nightLimbs = new Set<LimbId>();
  private nightEye: Group | null = null;

  private grab: GrabState | null = null;
  private bodyCarry: BodyCarryState | null = null;
  private carried = false;
  private inCradle = false;
  private falling = false;
  private asleep = false;
  private fallVelocity = 0;
  private fallHeight = 0;
  private fallTargetY = 0.012;

  private desiredRootPos = new Vector3();
  private desiredRootQuat = new Quaternion();
  private cradleQuat = new Quaternion();
  private carryLookTarget = new Vector3();
  private headEuler = new Euler(0, 0, 0, 'XYZ');
  private headEulerTarget = new Euler(0, 0, 0, 'XYZ');
  private headGaze: GazeAngles = { x: 0, y: 0, z: 0 };
  private headGazeTarget: GazeAngles = { x: 0, y: 0, z: 0 };
  private carryMoveTarget = 0;
  private carryMove = 0;
  private carryPhase = 0;
  private stepBounce = 0;
  private stepBounceVel = 0;
  private readonly swayPose: CarrySwayPose = { bounce: 0, torso: 0, armL: 0, armR: 0, legL: 0, legR: 0 };
  private breathPhase = 0;
  private breathing = 0;
  private readonly rigBasePos = new Vector3();
  private readonly procState = new Map<Object3D, { quat: Quaternion; scale: Vector3 }>();
  private readonly touchedBones: Object3D[] = [];
  private time = 0;
  private nextBlink = 2.5;
  private reactionTime = 0;
  private homeY = HOME_TRANSFORM.position.y;

  // scratch objects
  private readonly _v1 = new Vector3();
  private readonly _v2 = new Vector3();
  private readonly _v3 = new Vector3();
  private readonly _v4 = new Vector3();
  private readonly _v5 = new Vector3();
  private readonly _q1 = new Quaternion();
  private readonly _q2 = new Quaternion();
  private readonly _q3 = new Quaternion();
  private readonly _q4 = new Quaternion();
  private readonly _e1 = new Euler();
  private readonly _m1 = new Matrix4();
  private readonly _sol: TwoBoneSolution = {
    elbow: new Vector3(),
    end: new Vector3(),
    reachable: true,
    distance: 0,
  };

  constructor() {
    this.root.name = 'PupsRoot';
    this.root.position.copy(HOME_TRANSFORM.position);
  }

  setCamera(camera: PerspectiveCamera): void {
    this.camera = camera;
  }

  async load(url: string, onProgress?: LoadProgress): Promise<void> {
    try {
      const loader = new GLTFLoader();
      const gltf = await loadGltf(loader, url, onProgress);
      const rig = gltf.scene;
      const seenMaterials = new Set<unknown>();
      rig.traverse((o) => {
        const mesh = o as Mesh;
        if (mesh.isMesh) {
          mesh.castShadow = true;
          // The doll receives lighting from the scene lights but skips the shadow map:
          // the tight spotlight shadow map self-shadows the small onesie mesh.
          mesh.receiveShadow = false;
          mesh.frustumCulled = false;
          const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          for (const mat of materials) {
            if (mat && !seenMaterials.has(mat)) {
              seenMaterials.add(mat);
              (mat as { needsUpdate?: boolean }).needsUpdate = true;
            }
          }
        }
      });
      this.rig = rig;
      this.setupRig(rig, gltf.animations ?? []);
      this.usingFallback = false;
    } catch (error) {
      console.warn('[Pups] GLB failed to load, using procedural fallback:', error);
      this.buildFallback();
    }
    this.loaded = true;
    this.resetAll();
  }

  private buildFallback(): void {
    const rig = createFallbackRig();
    this.rig = rig;
    this.setupRig(rig, []);
    this.usingFallback = true;
  }

  private setupRig(rig: Object3D, clips: AnimationClip[]): void {
    this.root.position.set(0, 0, 0);
    this.root.quaternion.identity();
    rig.position.set(0, 0, 0);
    rig.quaternion.identity();
    rig.scale.set(1, 1, 1);
    this.root.add(rig);
    this.root.updateMatrixWorld(true);

    // Normalise scale and origin to the asset contract.
    let box = new Box3().setFromObject(rig, true);
    let size = box.getSize(new Vector3());
    if (size.z < 0.36 || size.z > 0.78) {
      const s = 0.55 / Math.max(size.z, 0.01);
      rig.scale.multiplyScalar(s);
      this.root.updateMatrixWorld(true);
      box = new Box3().setFromObject(rig, true);
      size = box.getSize(new Vector3());
    }
    const center = box.getCenter(new Vector3());
    rig.position.x -= center.x;
    rig.position.z -= center.z;
    rig.position.y -= box.min.y;
    this.root.updateMatrixWorld(true);
    box = new Box3().setFromObject(rig, true);
    this.homeY = TABLE.topY + DOLL_SURFACE_OFFSET;
    this.rigBasePos.copy(rig.position);
    this.procState.clear();
    this.touchedBones.length = 0;
    this.root.position.copy(HOME_TRANSFORM.position);
    this.root.quaternion.identity();
    this.root.updateMatrixWorld(true);

    // Collect bones / named objects.
    this.bones.clear();
    rig.traverse((o) => {
      if (o.name && !this.bones.has(o.name)) this.bones.set(o.name, o);
    });
    // glTF loader sanitises node names for animation tracks (strips dots), so
    // register contract names such as "hand.L" as aliases of "handL".
    for (const side of ['L', 'R']) {
      for (const base of ['clavicle', 'upper_arm', 'forearm', 'hand', 'thigh', 'shin', 'foot', 'toe']) {
        const dotted = `${base}.${side}`;
        if (this.bones.has(dotted)) continue;
        const sanitized = `${base}${side}`;
        const node = this.bones.get(sanitized);
        if (node) this.bones.set(dotted, node);
      }
    }

    // Anchors.
    this.anchors.length = 0;
    this.anchorDefs.clear();
    for (const def of ANCHOR_DEFS) {
      const a: PupsAnchor = {
        id: def.id,
        label: def.label,
        kind: def.kind,
        limb: def.limb,
        tickleZone: def.tickleZone,
        radius: def.radius,
        priority: def.priority,
        currentWorld: new Vector3(),
      };
      this.anchors.push(a);
      this.anchorDefs.set(def.id, def);
    }

    // Limbs.
    this.limbs.clear();
    this.addLimb('armL', 'upper_arm.L', 'forearm.L', 'hand.L', new Vector3(0.85, 0.3, 0.3));
    this.addLimb('armR', 'upper_arm.R', 'forearm.R', 'hand.R', new Vector3(-0.85, 0.3, 0.3));
    this.addLimb('legL', 'thigh.L', 'shin.L', 'foot.L', new Vector3(0.35, 1.0, 0.05));
    this.addLimb('legR', 'thigh.R', 'shin.R', 'foot.R', new Vector3(-0.35, 1.0, 0.05));

    // Animation.
    this.mixer = new AnimationMixer(rig);
    this.actions.clear();
    for (const clip of clips) {
      const action = this.mixer.clipAction(clip);
      this.actions.set(clip.name, action);
    }
    this.baseAction = null;
    this.baseName = 'idle';
    this.reaction = null;
    const idle = this.actions.get('idle');
    if (idle) {
      idle.reset().setLoop(LoopRepeat, Infinity);
      idle.play();
      this.baseAction = idle;
    }
    this.updateAnchorPositions();
  }

  private addLimb(id: LimbId, upperName: string, lowerName: string, endName: string, pole: Vector3): void {
    const upper = this.bones.get(upperName);
    const lower = this.bones.get(lowerName);
    const end = this.bones.get(endName);
    if (!upper || !lower || !end) return;
    upper.getWorldPosition(this._v1);
    lower.getWorldPosition(this._v2);
    end.getWorldPosition(this._v3);
    const upperLength = this._v1.distanceTo(this._v2);
    const lowerLength = this._v2.distanceTo(this._v3);
    if (upperLength < 1e-4 || lowerLength < 1e-4) return;
    this.limbs.set(id, {
      id,
      upper,
      lower,
      end,
      upperLength,
      lowerLength,
      poleLocal: pole.clone().normalize(),
      ikTargetLocal: null,
    });
  }

  hasLimbs(): boolean {
    return this.limbs.size === 4;
  }

  /** Put the doll back on the table, relaxed, awake. */
  resetAll(): void {
    this.restoreProcedural();
    this.nightOverlay = null;
    this.nightLimbs.clear();
    if (this.nightEye) this.nightEye.visible = false;
    this.mixer?.stopAllAction();
    this.grab = null;
    this.bodyCarry = null;
    this.carried = false;
    this.inCradle = false;
    this.falling = false;
    this.asleep = false;
    this.fallVelocity = 0;
    this.headEuler.set(0, 0, 0);
    this.headEulerTarget.set(0, 0, 0);
    this.headGaze.x = 0;
    this.headGaze.y = 0;
    this.headGaze.z = 0;
    this.headGazeTarget.x = 0;
    this.headGazeTarget.y = 0;
    this.headGazeTarget.z = 0;
    this.lifeReaction = null;
    this.lifePose.yawn = 0;
    this.lifePose.murmur = 0;
    this.lifePose.squint = 0;
    this.carryMoveTarget = 0;
    this.carryMove = 0;
    this.carryPhase = 0;
    this.stepBounce = 0;
    this.stepBounceVel = 0;
    this.swayPose.bounce = 0;
    this.swayPose.torso = 0;
    this.swayPose.armL = 0;
    this.swayPose.armR = 0;
    this.swayPose.legL = 0;
    this.swayPose.legR = 0;
    this.breathPhase = 0;
    this.breathing = 0;
    if (this.rig) {
      this.rig.position.copy(this.rigBasePos);
      this.rig.rotation.set(0, 0, 0);
    }
    for (const limb of this.limbs.values()) limb.ikTargetLocal = null;
    this.root.position.copy(HOME_TRANSFORM.position);
    this.root.quaternion.identity();
    this.root.updateMatrixWorld(true);
    this.baseName = 'idle';
    this.reaction = null;
    this.actions.forEach((action) => action.stop());
    this.baseAction = null;
    const idle = this.actions.get('idle');
    if (idle) {
      idle.reset().setLoop(LoopRepeat, Infinity).setEffectiveWeight(1).play();
      this.baseAction = idle;
    }
    this.nextBlink = 2 + Math.random() * 2;
    this.updateRootMatrices();
    this.updateAnchorPositions();
  }

  /** Drop all bent joints back into the animated rest pose. */
  clearPose(): void {
    for (const limb of this.limbs.values()) limb.ikTargetLocal = null;
    this.nightLimbs.clear();
    this.headEulerTarget.set(0, 0, 0);
  }

  /** Layered chapter II acting on top of the sleep clip; never changes progress. */
  setNightOverlay(overlay: PupsNightOverlay | null): void {
    this.nightOverlay = overlay;
    if (!overlay) {
      for (const id of this.nightLimbs) {
        const chain = this.limbs.get(id);
        if (chain) chain.ikTargetLocal = null;
      }
      this.nightLimbs.clear();
      if (this.nightEye) this.nightEye.visible = false;
    }
  }

  setAsleep(asleep: boolean): void {
    this.asleep = asleep;
    if (asleep) {
      this.grab = null;
      this.bodyCarry = null;
      this.carried = false;
      this.falling = false;
      this.clearPose();
      this.headEuler.set(0, 0, 0);
      this.headEulerTarget.set(0, 0, 0);
      this.headGaze.x = 0;
      this.headGaze.y = 0;
      this.headGaze.z = 0;
      this.headGazeTarget.x = 0;
      this.headGazeTarget.y = 0;
      this.headGazeTarget.z = 0;
      this.lifeReaction = null;
      this.lifePose.yawn = 0;
      this.lifePose.murmur = 0;
      this.lifePose.squint = 0;
      this.carryMoveTarget = 0;
      this.stepBounce = 0;
      this.stepBounceVel = 0;
      this.breathPhase = 0;
      this.breathing = 0.5;
      this.setStateBase('sleep');
    } else {
      this.setStateBase('idle');
    }
  }

  /**
   * Cancel an active grab without punishing the player: a carried doll is
   * lowered gently onto the cradle/table/floor instead of being dropped.
   * Bent limb and head poses are preserved for non-body grabs.
   */
  gentlePutDown(): void {
    const wasCarried = this.carried;
    this.grab = null;
    this.bodyCarry = null;
    if (!wasCarried) return;
    this.carried = false;
    this.falling = false;
    this.fallVelocity = 0;
    const target = this.desiredRootPos;
    if (overCradle(target.x, target.z, 0.1)) {
      this.inCradle = true;
      this.clearPose();
      this.desiredRootPos.copy(CRADLE_POSITION);
      this.desiredRootQuat.setFromEuler(this._e1.set(0, CRADLE.yaw, 0, 'YXZ'));
      this.root.position.copy(CRADLE_POSITION);
      this.root.quaternion.copy(this.desiredRootQuat);
      this.root.updateMatrixWorld(true);
      this.callbacks?.onBodyRelease(true, 0);
      return;
    }
    this.inCradle = false;
    this.clearPose();
    const sx = clamp(target.x, ROOM.minX + 0.26, ROOM.maxX - 0.26);
    const sz = clamp(target.z, ROOM.minZ + 0.24, ROOM.maxZ - 0.24);
    const restY = surfaceHeightAt(sx, sz) + DOLL_SURFACE_OFFSET;
    this.root.position.set(sx, restY, sz);
    this.root.quaternion.identity();
    this.desiredRootPos.copy(this.root.position);
    this.desiredRootQuat.identity();
    this.root.updateMatrixWorld(true);
    this.updateAnchorPositions();
    this.callbacks?.onBodyRelease(false, 0);
  }

  // ─────────────────────────── picking ───────────────────────────

  /** Ray-sphere pick against all anchors. `forGrab` excludes tickle-only zones. */
  pick(ray: Ray, forGrab: boolean): { anchor: PupsAnchor; distance: number; point: Vector3 } | null {
    let best: { anchor: PupsAnchor; distance: number; point: Vector3 } | null = null;
    let bestScore = Infinity;
    for (const anchor of this.anchors) {
      if (forGrab && (anchor.kind === 'tickle' || (anchor.kind === 'limb' && !anchor.limb))) continue;
      if (forGrab && anchor.kind === 'limb' && !this.limbs.has(anchor.limb!)) continue;
      const r = anchor.radius;
      const oc = this._v1.copy(ray.origin).sub(anchor.currentWorld);
      const b = oc.dot(ray.direction); // negative when the centre is in front of the ray
      const c = oc.lengthSq() - r * r;
      const tCentre = -b;
      if (tCentre < 0 && c > 0) continue; // sphere is entirely behind the ray
      // Discriminant b² − c = r² − perp². Using the perpendicular offset makes
      // overlapping hit spheres (torso vs. head) resolve by where the ray points.
      const halfChordSq = b * b - c;
      if (halfChordSq < 0) continue;
      const halfChord = Math.sqrt(halfChordSq);
      const perp = Math.sqrt(Math.max(0, r * r - halfChordSq));
      let t = tCentre - halfChord;
      if (t < 0) t = c <= 0 ? 0 : tCentre;
      // Prefer anchors the ray points at directly, then the closer one, then priority.
      const score = (perp / r) * 0.5 + t * 0.04 - anchor.priority;
      if (score < bestScore) {
        bestScore = score;
        best = {
          anchor,
          distance: t,
          point: new Vector3().copy(ray.origin).addScaledVector(ray.direction, t),
        };
      }
    }
    return best;
  }

  /** Nearest anchor to a 3D point (used by VR hands). */
  pickNear(point: Vector3, maxDistance = 0.09, forGrab = true): { anchor: PupsAnchor; distance: number } | null {
    let best: { anchor: PupsAnchor; distance: number } | null = null;
    let bestScore = Infinity;
    for (const anchor of this.anchors) {
      if (forGrab && anchor.kind === 'tickle') continue;
      if (forGrab && anchor.kind === 'limb' && !this.limbs.has(anchor.limb!)) continue;
      const d = point.distanceTo(anchor.currentWorld) - anchor.radius;
      if (d > maxDistance) continue;
      const score = d - anchor.priority * 0.5;
      if (score < bestScore) {
        bestScore = score;
        best = { anchor, distance: d };
      }
    }
    return best;
  }

  getAnchor(id: string): PupsAnchor | null {
    return this.anchors.find((a) => a.id === id) ?? null;
  }

  getBoneWorld(name: string, out = new Vector3()): Vector3 | null {
    const bone = this.bones.get(name);
    if (!bone) return null;
    return bone.getWorldPosition(out);
  }

  // ─────────────────────────── grabbing ───────────────────────────

  get isCarried(): boolean {
    return this.carried;
  }

  get isInCradle(): boolean {
    return this.inCradle;
  }

  get isAsleep(): boolean {
    return this.asleep;
  }

  get isFalling(): boolean {
    return this.falling;
  }

  get grabAnchorId(): string | null {
    return this.grab?.anchor.id ?? null;
  }

  get grabMode(): 'body' | 'head' | 'limb' | null {
    return this.grab?.mode ?? null;
  }

  get bodyLifted(): boolean {
    return this.bodyCarry?.lifted ?? false;
  }

  get grabLimbId(): LimbId | null {
    return this.grab?.limb?.id ?? null;
  }

  get isGrabbing(): boolean {
    return this.grab !== null;
  }

  /** Start a grab on the anchor under the hand. Returns false if busy/asleep. */
  beginGrab(anchorId: string, handWorld: Vector3): boolean {
    if (this.asleep || this.falling) return false;
    if (this.grab) this.endGrab();
    const anchor = this.getAnchor(anchorId);
    if (!anchor) return false;
    const def = this.anchorDefs.get(anchorId);
    this.root.updateMatrixWorld(true);
    if (anchor.kind === 'torso') {
      const grabLocal = this.root.worldToLocal(handWorld.clone());
      this.bodyCarry = {
        lifted: false,
        startHand: handWorld.clone(),
        startRoot: this.root.position.clone(),
        wasInCradle: this.inCradle,
        carryOffsetLocal: new Vector3(0, 0.05, 0.04),
        grabPointLocal: grabLocal,
      };
      this.grab = { anchor, mode: 'body' };
      return true;
    }
    if (anchor.kind === 'head') {
      this.grab = {
        anchor,
        mode: 'head',
        headStartHand: handWorld.clone(),
        headStartEuler: this.headEulerTarget.clone(),
      };
      return true;
    }
    if (anchor.kind === 'limb' && anchor.limb) {
      const chain = this.limbs.get(anchor.limb);
      if (!chain) return false;
      const localHand = this.root.worldToLocal(handWorld.clone());
      const endWorld = chain.end.getWorldPosition(new Vector3());
      const endLocal = this.root.worldToLocal(endWorld);
      const offset = endLocal.clone().sub(localHand);
      if (!chain.ikTargetLocal) chain.ikTargetLocal = endLocal.clone();
      this.grab = { anchor, mode: 'limb', limb: chain, limbOffsetLocal: offset };
      return true;
    }
    void def;
    return false;
  }

  /** Feed the current hand target while the button/finger is held. */
  dragGrab(handWorld: Vector3): void {
    if (!this.grab || this.asleep) return;
    if (this.grab.mode === 'body' && this.bodyCarry) {
      const body = this.bodyCarry;
      const delta = this._v1.copy(handWorld).sub(body.startHand);
      if (!body.lifted) {
        const threshold = body.wasInCradle ? 0.03 : 0.05;
        if (delta.length() < threshold) return;
        body.lifted = true;
        this.carried = true;
        this.inCradle = false;
        this.updateCradleQuat(handWorld);
        // Preserve continuity: root = hand + cradleQuat * carryOffsetLocal.
        this._q1.copy(this.cradleQuat).invert();
        body.carryOffsetLocal.copy(this.root.position).sub(handWorld).applyQuaternion(this._q1);
        if (!this.camera) {
          this.cradleQuat.identity();
          body.carryOffsetLocal.copy(this.root.position).sub(handWorld);
        }
        this.desiredRootPos.copy(this.root.position);
        this.desiredRootQuat.copy(this.root.quaternion);
        this.callbacks?.onBodyCarryStart(body.wasInCradle);
      }
      this.updateCradleQuat(handWorld);
      const targetPos = this._v2.copy(handWorld).add(this._v3.copy(body.carryOffsetLocal).applyQuaternion(this.cradleQuat));
      this.clampCarriedRoot(targetPos);
      this.desiredRootPos.copy(targetPos);
      this.desiredRootQuat.copy(this.cradleQuat);
      return;
    }
    if (this.grab.mode === 'limb' && this.grab.limb) {
      const chain = this.grab.limb;
      this.root.updateMatrixWorld(true);
      const local = this.root.worldToLocal(this._v1.copy(handWorld));
      if (this.grab.limbOffsetLocal) local.add(this.grab.limbOffsetLocal);
      chain.ikTargetLocal = local.clone();
      return;
    }
    if (this.grab.mode === 'head' && this.grab.headStartHand && this.grab.headStartEuler) {
      const invRoot = this._q1.copy(this.root.quaternion).invert();
      const localDelta = this._v1.copy(handWorld).sub(this.grab.headStartHand).applyQuaternion(invRoot);
      const start = this.grab.headStartEuler;
      const max = 0.62;
      this.headEulerTarget.set(
        clamp(start.x + localDelta.y * 4.4, -max, max),
        clamp(start.y - localDelta.x * 4.4, -max, max),
        clamp(start.z + localDelta.z * 2.0, -0.35, 0.35),
      );
    }
  }

  /** Release the grab; carries resolve into cradle placement, a drop or a soft landing. */
  endGrab(): void {
    const grab = this.grab;
    if (!grab) return;
    if (grab.mode === 'body' && this.bodyCarry) {
      const body = this.bodyCarry;
      this.grab = null;
      this.bodyCarry = null;
      if (!body.lifted || !this.carried) return;
      this.carried = false;
      const rootPos = this.root.position;
      // Use the intended carry position for placement so a fast walk does not drop the doll at the rim.
      const placeX = this.desiredRootPos.x;
      const placeZ = this.desiredRootPos.z;
      const heightAbove = rootPos.y - (surfaceHeightAt(rootPos.x, rootPos.z) + DOLL_SURFACE_OFFSET);
      if (overCradle(placeX, placeZ, 0.1)) {
        this.inCradle = true;
        this.clearPose();
        this.desiredRootPos.copy(CRADLE_POSITION);
        this.desiredRootQuat.setFromEuler(this._e1.set(0, CRADLE.yaw, 0, 'YXZ'));
        // Settle into the mattress immediately so head/limb anchors are stable for lullaby strokes.
        this.root.position.copy(CRADLE_POSITION);
        this.root.quaternion.copy(this.desiredRootQuat);
        this.root.updateMatrixWorld(true);
        this.callbacks?.onBodyRelease(true, 0);
        return;
      }
      if (heightAbove > 0.16) {
        this.falling = true;
        this.fallVelocity = 0;
        this.fallHeight = heightAbove;
        this.fallTargetY = surfaceHeightAt(rootPos.x, rootPos.z) + DOLL_SURFACE_OFFSET;
        const dropHeight = Math.max(0, heightAbove - 0.1);
        this.callbacks?.onBodyRelease(false, dropHeight);
      } else {
        this.falling = false;
        this.inCradle = false;
        // settle flat on the surface
        this.fallTargetY = surfaceHeightAt(rootPos.x, rootPos.z) + DOLL_SURFACE_OFFSET;
        rootPos.y = this.fallTargetY;
        this.desiredRootQuat.setFromEuler(this._e1.set(0, 0, 0, 'YXZ'));
        this.root.quaternion.copy(this.desiredRootQuat);
        this.callbacks?.onBodyRelease(false, 0);
      }
      return;
    }
    this.grab = null;
  }

  private clampCarriedRoot(point: Vector3): void {
    clampToRoom(point, 0.34);
    // Keep the doll below the ceiling, above the floor and away from the table slab.
    point.y = Math.min(ROOM.ceiling - 0.35, Math.max(0.22, point.y));
    // Do not let a carried doll clip through the table top.
    const overTable = Math.abs(point.x - TABLE.x) < TABLE.width / 2 + 0.18 && Math.abs(point.z - TABLE.z) < TABLE.depth / 2 + 0.18;
    if (overTable && point.y < TABLE.topY + 0.2 && this.inCradle === false) {
      // allow placing back gently: push up only if it is not a deliberate low release
      point.y = Math.max(point.y, TABLE.topY + 0.1);
    }
  }

  private updateCradleQuat(rootHint: Vector3): void {
    const cam = this.camera;
    if (!cam) {
      this.cradleQuat.identity();
      return;
    }
    cam.getWorldPosition(this._v1);
    cam.getWorldQuaternion(this._q1);
    const camRight = this._v2.set(1, 0, 0).applyQuaternion(this._q1);
    const camUp = this._v3.set(0, 1, 0).applyQuaternion(this._q1);
    const toCam = this._v4.copy(this._v1).sub(rootHint).normalize();
    const face = this._v5.copy(toCam).multiplyScalar(0.55).addScaledVector(camUp, 0.8).normalize();
    // local -Z (head) points to the viewer's left and slightly up; local +Y (face) looks toward the camera.
    const headDir = new Vector3().copy(camRight).multiplyScalar(-0.88).addScaledVector(camUp, 0.3).normalize();
    const zAxis = headDir.multiplyScalar(-1);
    const yAxis = face.addScaledVector(zAxis, -face.dot(zAxis)).normalize();
    const xAxis = new Vector3().crossVectors(yAxis, zAxis).normalize();
    this._m1.makeBasis(xAxis, yAxis, zAxis);
    this.cradleQuat.setFromRotationMatrix(this._m1);
  }

  // ─────────────────────────── reactions ───────────────────────────

  get currentBaseClip(): string {
    return this.baseName;
  }

  get currentReaction(): string | null {
    return this.reaction?.name ?? null;
  }

  hasClip(name: string): boolean {
    return this.actions.has(name);
  }

  setStateBase(name: 'idle' | 'sleep'): void {
    if (this.baseName === name && this.baseAction) return;
    this.baseName = name;
    const prevBase = this.baseAction;
    const react = this.reaction ? this.actions.get(this.reaction.actionName ?? this.reaction.name) : null;
    if (react && this.reaction) {
      react.fadeOut(0.25);
    }
    if (this.reaction) {
      this.reaction = null;
    }
    this.lifeReaction = null;
    this.lifePose.yawn = 0;
    this.lifePose.murmur = 0;
    this.lifePose.squint = 0;
    prevBase?.fadeOut(0.35);
    const next = this.actions.get(name);
    if (next) {
      next.reset().setLoop(LoopRepeat, Infinity).setEffectiveWeight(1).fadeIn(0.35).play();
      this.baseAction = next;
    } else {
      this.baseAction = null;
    }
  }

  /** Play a one-shot reaction clip (falls back to timing only if clip missing). */
  react(name: ReactionName): void {
    if (this.asleep || this.baseName === 'sleep') return;
    this.lifeReaction = null;
    this.lifePose.yawn = 0;
    this.lifePose.murmur = 0;
    this.lifePose.squint = 0;
    const duration = REACTION_DURATIONS[name];
    const action = this.actions.get(name);
    if (this.reaction) {
      this.actions.get(this.reaction.actionName ?? this.reaction.name)?.fadeOut(0.08);
    }
    if (!this.reaction || !this.reaction.actionName) {
      this.baseAction?.fadeOut(0.1);
    }
    if (action) {
      action.reset().setLoop(LoopOnce, 1);
      action.clampWhenFinished = true;
      action.setEffectiveTimeScale(action.getClip().duration > 0 ? Math.min(2.2, action.getClip().duration / duration) : 1);
      action.setEffectiveWeight(1).fadeIn(0.08).play();
    }
    this.reaction = { name, actionName: name, remaining: duration };
    this.reactionTime = 0;
  }

  private playBlink(): void {
    if (this.reaction || this.asleep || this.baseName === 'sleep') return;
    const action = this.actions.get('blink');
    if (!action) return;
    const duration = Math.max(0.45, action.getClip().duration);
    this.baseAction?.fadeOut(0.06);
    action.reset().setLoop(LoopOnce, 1);
    action.clampWhenFinished = true;
    action.setEffectiveTimeScale(action.getClip().duration > 0 ? action.getClip().duration / duration : 1);
    action.setEffectiveWeight(1).fadeIn(0.06).play();
    this.reaction = { name: 'blink', actionName: 'blink', remaining: duration };
  }

  /**
   * Procedural life reactions (yawn, sleepy murmur, squint at lamp flicker).
   * They compose with the idle/sleep base clip and never fire while asleep.
   */
  reactLife(kind: LifeReactionName): boolean {
    if (this.asleep || this.baseName === 'sleep') return false;
    const duration = LIFE_REACTION_DURATIONS[kind];
    const base = this.baseAction;
    if (this.reaction) {
      this.actions.get(this.reaction.actionName ?? this.reaction.name)?.fadeOut(0.08);
      if (this.reaction.actionName && this.baseName === 'idle' && base) {
        base.reset().setLoop(LoopRepeat, Infinity).setEffectiveWeight(1).fadeIn(0.1).play();
        this.baseAction = base;
      }
    }
    let actionName: string | undefined;
    if (kind === 'squint') {
      const blink = this.actions.get('blink');
      if (blink) {
        base?.fadeOut(0.06);
        blink.reset().setLoop(LoopOnce, 1);
        blink.clampWhenFinished = true;
        blink.setEffectiveTimeScale(blink.getClip().duration > 0 ? blink.getClip().duration / 0.62 : 1);
        blink.setEffectiveWeight(1).fadeIn(0.06).play();
        actionName = 'blink';
      }
    }
    this.reaction = { name: kind, actionName, remaining: duration };
    this.lifeReaction = { kind, t: 0, duration };
    this.reactionTime = 0;
    return true;
  }

  /** Movement input for carry sway (desktop, touch and XR locomotion). */
  setCarryMovement(moving: boolean): void {
    this.carryMoveTarget = this.carried && moving && !this.asleep ? 1 : 0;
  }

  /** Called on each audible footstep to add a tiny bounce to a carried doll. */
  notifyStep(): void {
    if (!this.carried || this.asleep) return;
    this.stepBounceVel -= 0.11;
  }

  // ─────────────────────────── frame update ───────────────────────────

  update(dt: number): void {
    const step = Math.max(0, Math.min(dt, 0.1));
    this.time += step;
    // Undo last frame's procedural bone edits so the mixer (or the fallback
    // rest pose) starts from a clean skeleton before we compose new ones.
    this.restoreProcedural();

    // 1. Base motion state.
    if (this.falling) {
      this.fallVelocity -= 9.81 * step;
      this.root.position.y += this.fallVelocity * step;
      this.root.position.x = Math.min(ROOM.maxX - 0.3, Math.max(ROOM.minX + 0.3, this.root.position.x));
      this.root.position.z = Math.min(ROOM.maxZ - 0.3, Math.max(ROOM.minZ + 0.3, this.root.position.z));
      this._q1.setFromEuler(this._e1.set(0, 0, 0, 'YXZ'));
      this.root.quaternion.slerp(this._q1, 1 - Math.exp(-step * 9));
      if (this.root.position.y <= this.fallTargetY) {
        this.root.position.y = this.fallTargetY;
        this.root.quaternion.copy(this._q1);
        this.falling = false;
        const hard = this.fallHeight > 0.32;
        this.fallHeight = 0;
        this.callbacks?.onLanded(hard);
      }
    } else if (this.carried) {
      const k = 1 - Math.exp(-step * 15);
      this.root.position.lerp(this.desiredRootPos, k);
      this.root.quaternion.slerp(this.desiredRootQuat, 1 - Math.exp(-step * 10));
    } else if (this.inCradle) {
      const k = 1 - Math.exp(-step * 9);
      this.root.position.lerp(this.desiredRootPos, k);
      this.root.quaternion.slerp(this.desiredRootQuat, 1 - Math.exp(-step * 9));
    }

    // 2. Head target smoothing (manual pose and camera gaze stay separate).
    const hk = 1 - Math.exp(-step * 14);
    this.headEuler.x += (this.headEulerTarget.x - this.headEuler.x) * hk;
    this.headEuler.y += (this.headEulerTarget.y - this.headEuler.y) * hk;
    this.headEuler.z += (this.headEulerTarget.z - this.headEuler.z) * hk;

    // 2b. Carried motion: smoothed walk drive, step bounce and gentle sway.
    if (this.carried && !this.asleep) {
      this.carryMove += (this.carryMoveTarget - this.carryMove) * (1 - Math.exp(-step * 6));
      if (this.carryMove > 0.01) this.carryPhase += step * 7.6;
    } else {
      this.carryMove += (0 - this.carryMove) * (1 - Math.exp(-step * 8));
      this.carryMoveTarget = 0;
      if (this.carryMove < 0.002) this.carryMove = 0;
    }
    this.stepBounceVel += (-this.stepBounce * 140 - this.stepBounceVel * 17) * step;
    this.stepBounce += this.stepBounceVel * step;
    if (Math.abs(this.stepBounce) < 1e-5 && Math.abs(this.stepBounceVel) < 1e-4) {
      this.stepBounce = 0;
      this.stepBounceVel = 0;
    }
    computeCarrySway(this.carryPhase, this.carryMove, this.swayPose);

    // 2c. Sparse procedural life reactions.
    if (this.lifeReaction) {
      this.lifeReaction.t += step;
      if (this.lifeReaction.t >= this.lifeReaction.duration) this.lifeReaction = null;
    }
    const life = this.lifeReaction;
    this.lifePose.yawn = life?.kind === 'yawn' ? reactionEnvelope(life.t, life.duration) : 0;
    this.lifePose.murmur = life?.kind === 'murmur' ? reactionEnvelope(life.t, life.duration) : 0;
    this.lifePose.squint = life?.kind === 'squint' ? reactionEnvelope(life.t, life.duration) : 0;

    // 2d. Asleep breathing wave.
    if (this.asleep) {
      this.breathPhase += step * (Math.PI * 2 / 4.4);
      this.breathing = 0.5 + 0.5 * Math.sin(this.breathPhase);
    } else {
      this.breathing = 0;
      this.breathPhase = 0;
    }

    // 2e. Gaze toward the camera only while carried and awake.
    if (this.carried && !this.asleep && this.camera) {
      this.camera.getWorldPosition(this._v1);
      this._v2.copy(this.root.position);
      this._v2.y += 0.06;
      this._v1.sub(this._v2);
      this._q1.copy(this.root.quaternion).invert();
      this._v1.applyQuaternion(this._q1);
      computeGazeAngles(this._v1.x, this._v1.y, this._v1.z, this.headGazeTarget);
      const scale = this.grab?.mode === 'head' ? 0.35 : 1;
      this.headGazeTarget.x *= scale;
      this.headGazeTarget.y *= scale;
      this.headGazeTarget.z *= scale;
    } else {
      this.headGazeTarget.x = 0;
      this.headGazeTarget.y = 0;
      this.headGazeTarget.z = 0;
    }
    if (this.asleep) {
      this.headGaze.x = 0;
      this.headGaze.y = 0;
      this.headGaze.z = 0;
    } else {
      const gk = 1 - Math.exp(-step * 3.6);
      this.headGaze.x += (this.headGazeTarget.x - this.headGaze.x) * gk;
      this.headGaze.y += (this.headGazeTarget.y - this.headGaze.y) * gk;
      this.headGaze.z += (this.headGazeTarget.z - this.headGaze.z) * gk;
    }

    // 3. Animation.
    if (this.mixer) {
      this.mixer.update(step);
    }
    if (this.reaction) {
      this.reaction.remaining -= step;
      this.reactionTime += step;
      if (this.reaction.remaining <= 0) {
        const hadAction = this.reaction.actionName !== undefined;
        const finished = this.actions.get(this.reaction.actionName ?? this.reaction.name);
        finished?.fadeOut(0.2);
        this.reaction = null;
        if (hadAction) {
          const base = this.actions.get(this.baseName);
          if (base) {
            base.reset().setLoop(LoopRepeat, Infinity).setEffectiveWeight(1).fadeIn(0.2).play();
            this.baseAction = base;
          }
        }
      }
    } else if (this.baseName === 'idle' && !this.asleep) {
      this.nextBlink -= step;
      if (this.nextBlink <= 0) {
        this.nextBlink = 2.2 + Math.random() * 3.6;
        this.playBlink();
      }
    }

    // 4. Apply pose overrides (head + limbs) and refresh matrices/anchors.
    this.updateRootMatrices();
    this.applyPoseOverrides();
    this.updateAnchorPositions();
  }

  private updateRootMatrices(): void {
    this.root.updateMatrixWorld(true);
  }

  private beginBoneEdit(bone: Object3D): void {
    if (this.touchedBones.includes(bone)) return;
    let saved = this.procState.get(bone);
    if (!saved) {
      saved = { quat: new Quaternion(), scale: new Vector3() };
      this.procState.set(bone, saved);
    }
    saved.quat.copy(bone.quaternion);
    saved.scale.copy(bone.scale);
    this.touchedBones.push(bone);
  }

  private restoreProcedural(): void {
    for (const bone of this.touchedBones) {
      const saved = this.procState.get(bone);
      if (!saved) continue;
      bone.quaternion.copy(saved.quat);
      bone.scale.copy(saved.scale);
    }
    this.touchedBones.length = 0;
  }

  private applyPoseOverrides(): void {
    // Head tilt: manual pose + camera gaze + small life-reaction accents.
    const head = this.bones.get('head');
    if (this.rig && head) {
      const yawn = this.lifePose.yawn;
      const murmur = this.lifePose.murmur;
      const squint = this.lifePose.squint;
      const hx = clamp(this.headEuler.x + this.headGaze.x - 0.22 * yawn - 0.05 * murmur - 0.06 * squint, -0.72, 0.72);
      const hy = clamp(this.headEuler.y + this.headGaze.y, -0.7, 0.7);
      const hz = clamp(
        this.headEuler.z +
          this.headGaze.z +
          (murmur > 1e-4 ? Math.sin(this.reactionTime * 8) * 0.045 * murmur : 0) +
          0.03 * squint +
          0.02 * yawn,
        -0.55,
        0.55,
      );
      if (Math.abs(hx) > 1e-4 || Math.abs(hy) > 1e-4 || Math.abs(hz) > 1e-4) {
        this.beginBoneEdit(head);
        this._q1.setFromEuler(this._e1.set(hx, hy, hz, 'XYZ'));
        head.quaternion.multiply(this._q1);
      }
    }
    this.applyCarrySway();
    this.applyLifePose();
    this.applySleepBreathing();
    this.applyNightOverlay();
    // Two-bone IK for bent limbs (runs last so bent poses are preserved).
    for (const chain of this.limbs.values()) {
      if (chain.ikTargetLocal) this.applyLimbIK(chain);
    }
    if (this.rig) this.rig.updateMatrixWorld(true);
  }

  private applyCarrySway(): void {
    const rig = this.rig;
    if (!rig) return;
    rig.position.copy(this.rigBasePos);
    rig.rotation.set(0, 0, 0);
    if (this.carryMove <= 0.002) return;
    // Whole-body bounce is skipped while a limb is IK-bent so its root-local
    // target stays exact; individual free limbs still sway gently.
    let anyIk = false;
    for (const chain of this.limbs.values()) {
      if (chain.ikTargetLocal) {
        anyIk = true;
        break;
      }
    }
    if (!anyIk) {
      rig.position.y = this.rigBasePos.y + this.swayPose.bounce + this.stepBounce;
      rig.position.x = this.rigBasePos.x + Math.sin(this.carryPhase) * 0.0025 * this.carryMove;
      rig.rotation.z = this.swayPose.torso * 0.5;
      rig.rotation.x = Math.sin(this.carryPhase * 2) * 0.004 * this.carryMove;
    }
    this.applyLimbSway('armL', 'upper_arm.L', this.swayPose.armL);
    this.applyLimbSway('armR', 'upper_arm.R', this.swayPose.armR);
    this.applyLimbSway('legL', 'thigh.L', this.swayPose.legL);
    this.applyLimbSway('legR', 'thigh.R', this.swayPose.legR);
  }

  private applyLimbSway(limb: LimbId, boneName: string, angle: number): void {
    if (Math.abs(angle) < 1e-4) return;
    const chain = this.limbs.get(limb);
    if (chain?.ikTargetLocal) return;
    const bone = this.bones.get(boneName);
    if (!bone) return;
    this.beginBoneEdit(bone);
    this._q1.setFromEuler(this._e1.set(angle, 0, angle * 0.22, 'XYZ'));
    bone.quaternion.multiply(this._q1);
  }

  private applyLifePose(): void {
    const yawn = this.lifePose.yawn;
    const murmur = this.lifePose.murmur;
    const squint = this.lifePose.squint;
    if (yawn > 1e-4) {
      this.applyLimbSway('armL', 'upper_arm.L', -0.13 * yawn);
      this.applyLimbSway('armR', 'upper_arm.R', -0.13 * yawn);
      const chest = this.bones.get('chest');
      if (chest) {
        this.beginBoneEdit(chest);
        chest.scale.multiplyScalar(1 + 0.024 * yawn);
      }
    }
    if (murmur > 1e-4 || squint > 1e-4) {
      const chest = this.bones.get('chest');
      if (chest) {
        this.beginBoneEdit(chest);
        chest.scale.multiplyScalar(1 + 0.008 * (murmur + squint));
      }
    }
  }

  private applySleepBreathing(): void {
    if (!this.asleep) return;
    const wave = this.breathing;
    const chest = this.bones.get('chest');
    if (chest) {
      this.beginBoneEdit(chest);
      chest.scale.multiplyScalar(1 + 0.028 * wave);
    }
    const spine = this.bones.get('spine_02');
    if (spine) {
      this.beginBoneEdit(spine);
      this._q1.setFromEuler(this._e1.set(0.016 * wave, 0, 0, 'XYZ'));
      spine.quaternion.multiply(this._q1);
    }
  }

  private applyNightOverlay(): void {
    const overlay = this.nightOverlay;
    if (!overlay) return;
    const wink = Math.max(0, Math.min(1, overlay.wink ?? 0));
    if (wink > 0.01) {
      const upper = this.bones.get('eyelid_upperL');
      const lower = this.bones.get('eyelid_lowerL');
      if (upper) {
        this.beginBoneEdit(upper);
        this._q1.setFromEuler(this._e1.set(-0.42 * wink, 0, 0, 'XYZ'));
        upper.quaternion.multiply(this._q1);
      }
      if (lower) {
        this.beginBoneEdit(lower);
        this._q1.setFromEuler(this._e1.set(0.16 * wink, 0, 0, 'XYZ'));
        lower.quaternion.multiply(this._q1);
      }
      this.updateNightEye(wink);
    } else if (this.nightEye) {
      this.nightEye.visible = false;
    }
    this.applyNightArmIk('armL', overlay.point ?? 0, 0.29, 0.17, 0.07);
    this.applyNightArmIk('armR', overlay.shush ?? 0, 0.02, 0.13, -0.13);
  }

  /** Flat sticker-like open eye laid over the closed left eyelid for the count beat. */
  private updateNightEye(wink: number): void {
    if (!this.nightEye) {
      const group = new Group();
      group.name = 'Pups_Night_OpenEye';
      const white = new Mesh(
        new SphereGeometry(0.013, 14, 10),
        new MeshBasicMaterial({ color: 0xf2ecdc, toneMapped: false, depthTest: false }),
      );
      white.scale.set(1.05, 0.5, 0.82);
      white.renderOrder = 870;
      const pupil = new Mesh(
        new SphereGeometry(0.0062, 12, 8),
        new MeshBasicMaterial({ color: 0x171310, toneMapped: false, depthTest: false }),
      );
      pupil.position.set(0.002, 0.005, 0.0025);
      pupil.scale.set(1, 0.6, 1);
      pupil.renderOrder = 871;
      group.add(white, pupil);
      group.visible = false;
      this.root.add(group);
      this.nightEye = group;
    }
    const eyeBone = this.bones.get('eyeL');
    if (!eyeBone) {
      this.nightEye.visible = false;
      return;
    }
    const world = eyeBone.getWorldPosition(this._v1);
    const local = this.root.worldToLocal(this._v2.copy(world));
    this.nightEye.position.set(local.x, local.y + 0.008 * wink, local.z);
    this.nightEye.scale.setScalar(Math.max(0.001, wink));
    this.nightEye.visible = wink > 0.02;
  }

  private applyNightArmIk(limb: LimbId, amountRaw: number, gx: number, gy: number, gz: number): void {
    const chain = this.limbs.get(limb);
    if (!chain) return;
    const amount = Math.max(0, Math.min(1, amountRaw));
    if (amount <= 0.01) {
      if (this.nightLimbs.has(limb)) {
        chain.ikTargetLocal = null;
        this.nightLimbs.delete(limb);
      }
      return;
    }
    const endWorld = chain.end.getWorldPosition(this._v1);
    const restLocal = this.root.worldToLocal(this._v2.copy(endWorld));
    const target = restLocal.lerp(new Vector3(gx, gy, gz), amount);
    chain.ikTargetLocal = target.clone();
    this.nightLimbs.add(limb);
  }

  private applyLimbIK(chain: LimbChain): void {
    const targetLocal = chain.ikTargetLocal!;
    const targetWorld = this._v1.copy(targetLocal);
    this.root.localToWorld(targetWorld);

    const upper = chain.upper;
    const lower = chain.lower;
    const end = chain.end;
    const A = upper.getWorldPosition(new Vector3());
    const B = lower.getWorldPosition(new Vector3());
    const C = end.getWorldPosition(new Vector3());
    const l1 = A.distanceTo(B);
    const l2 = B.distanceTo(C);
    if (l1 < 1e-4 || l2 < 1e-4) return;

    const pole = this._v2.copy(chain.poleLocal).applyQuaternion(this.root.quaternion).normalize();
    const sol = solveTwoBone(A, targetWorld, l1, l2, pole, this._sol);

    // Persist the reachable target in root-local space.
    const clampedLocal = this.root.worldToLocal(this._v3.copy(sol.end));
    targetLocal.copy(clampedLocal);

    // Rotate upper bone.
    const curU = new Vector3().copy(B).sub(A).normalize();
    const wantU = new Vector3().copy(sol.elbow).sub(A).normalize();
    const qRotU = new Quaternion().setFromUnitVectors(curU, wantU);
    const upperWorldQ = upper.getWorldQuaternion(new Quaternion());
    const upperParentQ = upper.parent ? upper.parent.getWorldQuaternion(new Quaternion()) : new Quaternion();
    const wantUpperWorldQ = qRotU.multiply(upperWorldQ);
    upper.quaternion.copy(upperParentQ.invert().multiply(wantUpperWorldQ));
    upper.updateWorldMatrix(true, false);

    // Rotate lower bone so the end reaches the target.
    const B2 = lower.getWorldPosition(new Vector3());
    const C2 = end.getWorldPosition(new Vector3());
    const curV = new Vector3().copy(C2).sub(B2).normalize();
    const wantV = new Vector3().copy(sol.end).sub(B2).normalize();
    const qRotL = new Quaternion().setFromUnitVectors(curV, wantV);
    const lowerWorldQ = lower.getWorldQuaternion(new Quaternion());
    const lowerParentQ = lower.parent ? lower.parent.getWorldQuaternion(new Quaternion()) : new Quaternion();
    const wantLowerWorldQ = qRotL.multiply(lowerWorldQ);
    lower.quaternion.copy(lowerParentQ.invert().multiply(wantLowerWorldQ));
    lower.updateWorldMatrix(true, true);
  }

  private updateAnchorPositions(): void {
    for (const anchor of this.anchors) {
      const def = this.anchorDefs.get(anchor.id);
      if (!def) continue;
      const bone = this.bones.get(def.bone);
      if (!bone) continue;
      bone.getWorldPosition(this._v1);
      if (def.bone2 && def.mix) {
        const bone2 = this.bones.get(def.bone2);
        if (bone2) {
          bone2.getWorldPosition(this._v2);
          this._v1.lerp(this._v2, def.mix);
        }
      }
      this._v3.set(def.offset[0], def.offset[1], def.offset[2]).applyQuaternion(this.root.quaternion);
      anchor.currentWorld.copy(this._v1).add(this._v3);
    }
  }

  /** Returns the world-space finger/body point used to place held hands. */
  getCradleTargetPosition(out = new Vector3()): Vector3 {
    return out.copy(CRADLE_POSITION);
  }

  getDebugState(): PupsDebugState {
    const limbs: PupsDebugState['limbs'] = {};
    for (const [id, chain] of this.limbs) {
      limbs[id] = {
        ik: chain.ikTargetLocal !== null,
        target: chain.ikTargetLocal
          ? [chain.ikTargetLocal.x, chain.ikTargetLocal.y, chain.ikTargetLocal.z]
          : null,
      };
    }
    return {
      usingFallback: this.usingFallback,
      carried: this.carried,
      inCradle: this.inCradle,
      falling: this.falling,
      asleep: this.asleep,
      grabMode: this.grab?.mode ?? null,
      grabAnchor: this.grab?.anchor.id ?? null,
      position: [this.root.position.x, this.root.position.y, this.root.position.z],
      rotation: [this.root.quaternion.x, this.root.quaternion.y, this.root.quaternion.z, this.root.quaternion.w],
      headEuler: [this.headEuler.x, this.headEuler.y, this.headEuler.z],
      limbs,
      baseClip: this.baseName,
      reaction: this.reaction?.name ?? null,
      gaze: [this.headGaze.x, this.headGaze.y, this.headGaze.z],
      gazeTarget: [this.headGazeTarget.x, this.headGazeTarget.y, this.headGazeTarget.z],
      sway: {
        amount: this.carryMove,
        phase: this.carryPhase,
        bounce: this.swayPose.bounce + this.stepBounce,
        step: this.stepBounce,
      },
      breathing: this.breathing,
      lifePose: { ...this.lifePose },
    };
  }

  /** Place the doll asleep in the cradle (deterministic tests / photo setups). */
  debugSleepInCradle(): void {
    this.restoreProcedural();
    this.nightOverlay = null;
    this.nightLimbs.clear();
    if (this.nightEye) this.nightEye.visible = false;
    this.grab = null;
    this.bodyCarry = null;
    this.carried = false;
    this.falling = false;
    this.inCradle = true;
    this.root.position.copy(CRADLE_POSITION);
    this.desiredRootPos.copy(CRADLE_POSITION);
    this.root.quaternion.identity();
    this.desiredRootQuat.identity();
    this.root.updateMatrixWorld(true);
    this.setAsleep(true);
    this.updateAnchorPositions();
  }

  /** Force pose values for deterministic tests and photo mode. */
  debugSetHead(x: number, y: number, z = 0): void {
    this.headEulerTarget.set(x, y, z);
  }

  debugBendLimb(limb: LimbId, deltaX: number, deltaY: number, deltaZ: number): void {
    const chain = this.limbs.get(limb);
    if (!chain) return;
    this.root.updateMatrixWorld(true);
    const endWorld = chain.end.getWorldPosition(new Vector3());
    const local = this.root.worldToLocal(endWorld);
    local.x += deltaX;
    local.y += deltaY;
    local.z += deltaZ;
    chain.ikTargetLocal = local;
  }
}

// ─────────────────────────── fallback rig ───────────────────────────

function createFallbackRig(): Object3D {
  const skin = new MeshStandardMaterial({ color: 0xd9ad92, roughness: 0.6 });
  const onesie = new MeshStandardMaterial({ color: 0x6f8fa8, roughness: 0.85 });
  const dark = new MeshStandardMaterial({ color: 0x2c211c, roughness: 0.5 });
  const root = new Object3D();
  root.name = 'FallbackRig';

  const addBone = (name: string, parent: Object3D, x: number, y: number, z: number): Object3D => {
    const b = new Object3D();
    b.name = name;
    b.position.set(x, y, z);
    parent.add(b);
    return b;
  };
  const addMesh = (parent: Object3D, mesh: Mesh, x: number, y: number, z: number): Mesh => {
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    parent.add(mesh);
    return mesh;
  };

  const rootBone = addBone('root', root, 0, 0, 0);
  const pelvis = addBone('pelvis', rootBone, 0, 0.065, 0.06);
  const body = addMesh(
    pelvis,
    new Mesh(new CapsuleGeometry(0.085, 0.14, 6, 16), onesie),
    0,
    0.022,
    -0.07,
  );
  body.rotation.x = Math.PI / 2;
  body.scale.set(1.02, 1, 0.78);

  const spine1 = addBone('spine_01', pelvis, 0, 0.02, -0.055);
  const spine2 = addBone('spine_02', spine1, 0, 0.015, -0.06);
  const chest = addBone('chest', spine2, 0, 0.01, -0.05);
  const neck = addBone('neck', chest, 0, 0.01, -0.045);
  const head = addBone('head', neck, 0, 0.015, -0.025);
  const skull = addMesh(head, new Mesh(new SphereGeometry(0.072, 24, 18), skin), 0, 0.035, -0.035);
  skull.scale.set(0.94, 0.9, 1.04);
  for (const side of [1, -1]) {
    const eye = addMesh(head, new Mesh(new SphereGeometry(0.014, 12, 10), dark), side * 0.027, 0.075, -0.086);
    eye.scale.set(1, 1, 0.55);
  }

  const armSpecs: Array<[string, number, number, number]> = [
    ['L', 1, 0.105, -0.105],
    ['R', -1, 0.105, -0.105],
  ];
  for (const [suffix, side] of armSpecs.map(([n, s]) => [n, s] as [string, number])) {
    const clav = addBone(`clavicle.${suffix}`, chest, side * 0.03, 0.015, 0.0);
    const upper = addBone(`upper_arm.${suffix}`, clav, side * 0.065, -0.005, 0.005);
    addMesh(upper, new Mesh(new CapsuleGeometry(0.026, 0.07, 5, 10), skin), side * 0.045, -0.005, 0.03).rotation.set(Math.PI / 2, 0, side * -0.8);
    const fore = addBone(`forearm.${suffix}`, upper, side * 0.088, -0.008, 0.055);
    addMesh(fore, new Mesh(new CapsuleGeometry(0.022, 0.065, 5, 10), skin), side * 0.035, -0.002, 0.032).rotation.set(Math.PI / 2, 0, side * -0.8);
    const hand = addBone(`hand.${suffix}`, fore, side * 0.066, 0.0, 0.06);
    addMesh(hand, new Mesh(new SphereGeometry(0.03, 12, 10), skin), side * 0.018, 0, 0.012).scale.set(1.0, 0.6, 1.2);
  }

  for (const suffix of ['L', 'R'] as const) {
    const side = suffix === 'L' ? 1 : -1;
    const thigh = addBone(`thigh.${suffix}`, pelvis, side * 0.055, 0.0, 0.03);
    addMesh(thigh, new Mesh(new CapsuleGeometry(0.04, 0.075, 5, 12), onesie), side * 0.018, 0.005, 0.055).rotation.set(Math.PI / 2, 0, side * 0.25);
    const shin = addBone(`shin.${suffix}`, thigh, side * 0.035, 0.005, 0.1);
    addMesh(shin, new Mesh(new CapsuleGeometry(0.031, 0.065, 5, 12), skin), side * 0.012, 0, 0.048).rotation.set(Math.PI / 2, 0, 0);
    const foot = addBone(`foot.${suffix}`, shin, side * 0.02, 0, 0.1);
    addMesh(foot, new Mesh(new SphereGeometry(0.037, 12, 10), skin), 0, 0.025, 0.02).scale.set(0.82, 0.72, 1.25);
    const toe = addBone(`toe.${suffix}`, foot, 0, 0.03, 0.04);
    addMesh(toe, new Mesh(new SphereGeometry(0.02, 8, 8), skin), 0, 0, 0.015);
  }

  root.traverse((o) => {
    const mesh = o as Mesh;
    if (mesh.isMesh) {
      mesh.castShadow = true;
      mesh.receiveShadow = true;
    }
  });
  void chest;
  return root;
}
