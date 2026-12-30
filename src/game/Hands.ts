import {
  Bone,
  Euler,
  Group,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  Object3D,
  Quaternion,
  Vector3,
} from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { clone as cloneSkeleton } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { LoadProgress, loadGltf } from './loadProgress';

export type HandSide = 'L' | 'R';

export interface HandsAsset {
  scene: Object3D;
}

const FINGER_NAMES = ['index', 'middle', 'ring', 'pinky'] as const;
const FAN_SIGN: Record<string, number> = { index: -1, middle: -0.15, ring: 0.45, pinky: 1 };
const CURL_GAIN: [number, number, number] = [0.88, 1.1, 0.7];

/** Load the rigged hands GLB built by tools/blender/build_hands.py. */
export async function loadHandsAsset(url: string, onProgress?: LoadProgress): Promise<HandsAsset> {
  const gltf = await loadGltf(new GLTFLoader(), url, onProgress);
  const scene = gltf.scene;
  scene.traverse((object) => {
    const mesh = object as Mesh;
    if (!mesh.isMesh) return;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.frustumCulled = false;
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const material of materials) {
      const mat = material as MeshStandardMaterial;
      if (!mat || !mat.isMeshStandardMaterial) continue;
      mat.envMapIntensity = 0.5;
      // Self-fill from the albedo map instead of a flat emissive tint: this
      // reveals texture/crease detail and keeps hands readable at any reach
      // distance without adding a light to the basement scene.
      if (mat.map) {
        mat.emissiveMap = mat.map;
        if (mat.name === 'Hands_Skin_Mat') {
          mat.emissive.setHex(0xfff4e8);
          mat.emissiveIntensity = 0.22;
        } else if (mat.name === 'Hands_Nail_Mat') {
          mat.emissive.setHex(0xffffff);
          mat.emissiveIntensity = 0.20;
        } else {
          mat.emissive.setHex(0xffffff);
          mat.emissiveIntensity = 0.32;
        }
      } else if (mat.name === 'Hands_Skin_Mat') {
        mat.emissive.setHex(0x1a0e08);
        mat.emissiveIntensity = 0.10;
      } else {
        mat.emissive.setHex(0x14120d);
        mat.emissiveIntensity = 0.18;
      }
      mat.needsUpdate = true;
    }
  });
  return { scene };
}

const _deltaEuler = new Euler();
const _deltaQuat = new Quaternion();

/**
 * Rigged first-person hand driven by the bones in hands.glb. The wrist sits at
 * the group origin, fingers extend along local +Z, the back of the hand faces
 * local +Y and the thumb sits on local +X for a right hand (mirrored for left).
 */
export class HandRig {
  readonly root = new Group();
  readonly side: HandSide;
  assetLoaded = false;

  private forearm?: Bone;
  private palm?: Bone;
  private readonly elbowRest = new Vector3();
  private readonly palmRest = new Vector3();
  private readonly sideSign: number;
  private readonly fingerBones: Record<string, [Bone, Bone, Bone]> = {};
  private thumbBones: [Bone, Bone, Bone] | null = null;
  private readonly restQuats = new Map<Bone, Quaternion>();
  private curl = 0.18;
  private targetCurl = 0.18;
  private spread = 1;
  private time = 0;
  private poseAmount = 0;

  constructor(side: HandSide) {
    this.side = side;
    this.sideSign = side === 'R' ? 1 : -1;
    this.root.name = `Hand_${side}`;
    this.root.scale.setScalar(0.94);
  }

  /** Instantiate this side from the shared GLB template. */
  attachAsset(asset: HandsAsset): boolean {
    const clone = cloneSkeleton(asset.scene);
    const rigName = `Hand_${this.side}_Rig`;
    const rigNode = clone.getObjectByName(rigName);
    if (!rigNode) return false;
    // Detach the armature subtree from the copied scene and add it to our root.
    if (rigNode.parent) rigNode.parent.remove(rigNode);
    rigNode.position.set(0, 0, 0);
    rigNode.quaternion.identity();
    rigNode.scale.set(1, 1, 1);
    rigNode.updateMatrixWorld(true);
    this.root.add(rigNode);

    const bones = new Map<string, Bone>();
    rigNode.traverse((object) => {
      if ((object as Bone).isBone) {
        bones.set(object.name, object as Bone);
        this.restQuats.set(object as Bone, (object as Bone).quaternion.clone());
      }
    });

    const suffix = `_${this.side}`;
    this.forearm = bones.get('forearm' + suffix);
    this.palm = bones.get('hand' + suffix);
    if (this.forearm) this.elbowRest.copy(this.forearm.position);
    if (this.palm) this.palmRest.copy(this.palm.position);
    let allFound = !!this.forearm && !!this.palm;
    for (const name of FINGER_NAMES) {
      const chain: Bone[] = [];
      for (let j = 1; j <= 3; j += 1) {
        const bone = bones.get(`${name}_0${j}${suffix}`);
        if (bone) chain.push(bone);
      }
      if (chain.length === 3) {
        this.fingerBones[name] = chain as [Bone, Bone, Bone];
      } else {
        allFound = false;
      }
    }
    const thumb: Bone[] = [];
    for (let j = 1; j <= 3; j += 1) {
      const bone = bones.get(`thumb_0${j}${suffix}`);
      if (bone) thumb.push(bone);
    }
    if (thumb.length === 3) {
      this.thumbBones = thumb as [Bone, Bone, Bone];
    } else {
      allFound = false;
    }
    this.assetLoaded = allFound;
    this.applyCurl();
    return allFound;
  }

  /** Desktop only. Move the end of the sleeve off screen, countering the
   * parent translation in palm space to preserve the fingertip target. */
  reachFrom(elbowWorld: Vector3): void {
    if (!this.forearm || !this.palm) return;
    const delta = this.root.worldToLocal(_f.copy(elbowWorld)).sub(this.elbowRest);
    this.forearm.position.copy(this.elbowRest).add(delta);
    delta.applyQuaternion(_deltaQuat.copy(this.forearm.quaternion).invert());
    this.palm.position.copy(this.palmRest).sub(delta);
  }

  setCurl(amount: number, spread = 1): void {
    this.targetCurl = Math.min(1, Math.max(0, amount));
    this.spread = Math.min(1, Math.max(0, spread));
  }

  /** Extra pointing pose: index stays extended while the other fingers curl. */
  setPointing(amount: number): void {
    this.poseAmount = Math.min(1, Math.max(0, amount));
  }

  get curlValue(): number {
    return this.curl;
  }

  update(dt: number, joints?: Record<string, Object3D>): void {
    this.time += dt;
    const speed = 1 - Math.exp(-dt * 16);
    this.curl += (this.targetCurl - this.curl) * speed;
    this.applyCurl(joints);
  }

  private applyJoint(bone: Bone, rx: number, ry: number, rz: number): void {
    const rest = this.restQuats.get(bone);
    _deltaEuler.set(rx, ry, rz, 'XYZ');
    _deltaQuat.setFromEuler(_deltaEuler);
    if (rest) bone.quaternion.copy(rest).multiply(_deltaQuat);
    else bone.quaternion.copy(_deltaQuat);
  }

  private applyCurl(joints?: Record<string, Object3D>): void {
    const c = this.curl;
    for (let i = 0; i < FINGER_NAMES.length; i += 1) {
      const name = FINGER_NAMES[i];
      const chain = this.fingerBones[name];
      if (!chain) continue;
      const point = this.poseAmount * (i === 0 ? 1 : 0.55);
      const fallback = i === 0 ? c * (1 - point) : Math.min(1, c + point);
      const localCurl = joints ? trackedCurl(joints, name) ?? fallback : fallback;
      const idle = Math.sin(this.time * 1.7 + i * 1.3) * 0.018;
      const fan = -this.sideSign * FAN_SIGN[name] * 0.045 * this.spread * (1 - localCurl * 0.75);
      for (let j = 0; j < 3; j += 1) {
        const bend = localCurl * CURL_GAIN[j] + idle * (j + 1) * 0.5;
        this.applyJoint(chain[j], bend, 0, j === 0 ? fan : 0);
      }
    }
    const thumb = this.thumbBones;
    if (thumb) {
      const idleT = Math.sin(this.time * 1.3 + 0.7) * 0.02;
      const t = c;
      this.applyJoint(thumb[0], 0.07 + t * 0.34 + idleT, 0, this.sideSign * t * 0.56);
      this.applyJoint(thumb[1], 0.06 + t * 0.44, 0, 0);
      this.applyJoint(thumb[2], 0.06 + t * 0.42, 0, 0);
    }
  }
}

/** Straight fingers continue the metacarpal. A closed fingertip points
 * back towards the wrist. All joints share the same tracking space. */
function trackedCurl(joints: Record<string, Object3D>, name: string): number | undefined {
  const base = joints[name + '-finger-metacarpal'];
  const knuckle = joints[name + '-finger-phalanx-proximal'];
  const tip = joints[name + '-finger-tip'];
  if (!base?.visible || !knuckle?.visible || !tip?.visible) return undefined;
  const palm = _x.subVectors(knuckle.position, base.position);
  const finger = _y.subVectors(tip.position, knuckle.position);
  if (palm.lengthSq() < 1e-6 || finger.lengthSq() < 1e-6) return undefined;
  return Math.min(1, Math.max(0, (palm.angleTo(finger) - 0.16) / 1.95));
}

const _f = new Vector3();
const _x = new Vector3();
const _y = new Vector3();
const _z = new Vector3();
const _orientMatrix = new Matrix4();

/** Orient a hand so fingers point along `forward` and its back faces `up`. */
export function orientHand(rig: HandRig, forward: Vector3, up: Vector3, out = new Quaternion()): Quaternion {
  _z.copy(forward);
  if (_z.lengthSq() < 1e-8) _z.set(0, 0, -1);
  _z.normalize();
  _y.copy(up).addScaledVector(_z, -up.dot(_z));
  if (_y.lengthSq() < 1e-6) {
    _f.set(0, 1, 0).addScaledVector(_z, -_z.y);
    if (_f.lengthSq() < 1e-6) _f.set(1, 0, 0).addScaledVector(_z, -_z.x);
    _y.copy(_f);
  }
  _y.normalize();
  _x.crossVectors(_y, _z).normalize();
  _orientMatrix.makeBasis(_x, _y, _z);
  return out.setFromRotationMatrix(_orientMatrix);
}
