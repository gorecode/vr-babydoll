import {
  CapsuleGeometry,
  CanvasTexture,
  Color,
  CylinderGeometry,
  Group,
  Matrix4,
  Mesh,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  Object3D,
  Quaternion,
  SphereGeometry,
  Vector3,
} from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

export type HandSide = 'L' | 'R';

interface FingerDef {
  name: string;
  x: number;
  z: number;
  radius: number;
  lengths: [number, number, number];
  restCurl: [number, number, number];
  gripCurl: [number, number, number];
  spread: number;
}

interface FingerChain {
  def: FingerDef;
  joints: [Object3D, Object3D, Object3D];
}

let sharedMaterials: {
  skin: MeshPhysicalMaterial;
  nail: MeshStandardMaterial;
  cuff: MeshStandardMaterial;
  sleeve: MeshStandardMaterial;
  seam: MeshStandardMaterial;
} | null = null;

function createBumpTexture(): CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const image = ctx.createImageData(size, size);
  let seed = 1337;
  const rnd = (): number => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  for (let i = 0; i < size * size; i += 1) {
    const v = 118 + Math.floor(rnd() * 34) + Math.floor(rnd() * 16);
    image.data[i * 4] = v;
    image.data[i * 4 + 1] = v;
    image.data[i * 4 + 2] = v;
    image.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(image, 0, 0);
  // a few fine crease lines for skin detail
  ctx.strokeStyle = 'rgba(70,70,70,0.35)';
  ctx.lineWidth = 1;
  for (let i = 0; i < 26; i += 1) {
    ctx.beginPath();
    const x = rnd() * size;
    const y = rnd() * size;
    ctx.moveTo(x, y);
    ctx.quadraticCurveTo(x + (rnd() - 0.5) * 40, y + rnd() * 18, x + (rnd() - 0.5) * 50, y + rnd() * 26);
    ctx.stroke();
  }
  const tex = new CanvasTexture(canvas);
  tex.wrapS = tex.wrapT = 1000;
  tex.repeat.set(2, 2);
  tex.needsUpdate = true;
  return tex;
}

function getMaterials() {
  if (sharedMaterials) return sharedMaterials;
  const bumpMap = createBumpTexture();
  const skin = new MeshPhysicalMaterial({
    color: new Color(0xd2a083),
    roughness: 0.52,
    metalness: 0,
    clearcoat: 0.16,
    clearcoatRoughness: 0.55,
    sheen: 0.35,
    sheenColor: new Color(0xffb49b),
    sheenRoughness: 0.65,
    emissive: new Color(0x2c1a12),
    emissiveIntensity: 0.48,
    bumpMap: bumpMap ?? undefined,
    bumpScale: 0.0012,
  });
  const nail = new MeshStandardMaterial({
    color: new Color(0xe9c4b0),
    roughness: 0.3,
    metalness: 0,
    emissive: new Color(0x2a1b16),
    emissiveIntensity: 0.25,
  });
  const cuff = new MeshStandardMaterial({
    color: new Color(0x645a47),
    roughness: 0.96,
    metalness: 0,
    emissive: new Color(0x14120d),
    emissiveIntensity: 0.5,
  });
  const sleeve = new MeshStandardMaterial({
    color: new Color(0x504a3c),
    roughness: 0.94,
    metalness: 0,
    emissive: new Color(0x14120d),
    emissiveIntensity: 0.5,
  });
  const seam = new MeshStandardMaterial({
    color: new Color(0x8a5f49),
    roughness: 0.75,
  });
  sharedMaterials = { skin, nail, cuff, sleeve, seam };
  return sharedMaterials;
}

const FINGER_SPECS: Array<Omit<FingerDef, 'x' | 'spread'>> = [
  {
    name: 'index',
    z: 0.084,
    radius: 0.0088,
    lengths: [0.036, 0.024, 0.02],
    restCurl: [0.22, 0.3, 0.2],
    gripCurl: [1.1, 1.35, 0.95],
  },
  {
    name: 'middle',
    z: 0.091,
    radius: 0.0092,
    lengths: [0.041, 0.027, 0.021],
    restCurl: [0.24, 0.32, 0.22],
    gripCurl: [1.16, 1.4, 0.98],
  },
  {
    name: 'ring',
    z: 0.088,
    radius: 0.0087,
    lengths: [0.038, 0.025, 0.02],
    restCurl: [0.28, 0.36, 0.24],
    gripCurl: [1.22, 1.44, 1.0],
  },
  {
    name: 'pinky',
    z: 0.08,
    radius: 0.0078,
    lengths: [0.029, 0.019, 0.017],
    restCurl: [0.32, 0.4, 0.26],
    gripCurl: [1.26, 1.46, 1.0],
  },
];

function makeCapsule(radius: number, length: number, material: MeshStandardMaterial | MeshPhysicalMaterial): Mesh {
  const geo = new CapsuleGeometry(radius, Math.max(0.004, length - radius * 1.3), 5, 12);
  const mesh = new Mesh(geo, material);
  mesh.rotation.x = Math.PI / 2;
  mesh.position.z = length / 2;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/**
 * A hand-built, articulated 3D hand. The wrist sits at the group origin, the
 * fingers extend along local +Z, the back of the hand faces local +Y and the
 * thumb sits on local +X for a right hand (mirrored for the left).
 */
export class HandRig {
  readonly root = new Group();
  readonly side: HandSide;
  private readonly sideSign: number;
  private readonly fingers: FingerChain[] = [];
  private readonly thumbJoints: [Object3D, Object3D, Object3D];
  private readonly wrist: Object3D;
  private readonly fingerRoots: Object3D[] = [];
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
    const mats = getMaterials();

    this.root.add(buildSleeve(this.sideSign, mats));
    this.wrist = buildWrist(this.sideSign, mats);
    this.root.add(this.wrist);

    // — palm —
    const palm = new Mesh(new RoundedBoxGeometry(0.083, 0.027, 0.094, 5, 0.013), mats.skin);
    palm.position.set(this.sideSign * 0.002, 0.002, 0.05);
    palm.castShadow = true;
    palm.receiveShadow = true;
    this.wrist.add(palm);

    const thenar = new Mesh(new SphereGeometry(0.022, 18, 14), mats.skin);
    thenar.scale.set(1.15, 0.8, 1.25);
    thenar.position.set(this.sideSign * 0.031, -0.006, 0.032);
    thenar.castShadow = true;
    this.wrist.add(thenar);

    const hypothenar = new Mesh(new SphereGeometry(0.02, 16, 12), mats.skin);
    hypothenar.scale.set(1.0, 0.78, 1.35);
    hypothenar.position.set(-this.sideSign * 0.029, -0.004, 0.045);
    this.wrist.add(hypothenar);

    // tendons / knuckle ridge on the back of the hand (subtle)
    for (let i = 0; i < 4; i += 1) {
      const knuckle = new Mesh(new SphereGeometry(0.0115, 12, 10), mats.skin);
      knuckle.scale.set(1.05, 0.78, 1.0);
      knuckle.position.set(this.sideSign * (0.03 - i * 0.021), 0.011, 0.092);
      knuckle.castShadow = true;
      this.wrist.add(knuckle);
    }

    // — four fingers —
    for (let i = 0; i < FINGER_SPECS.length; i += 1) {
      const spec = FINGER_SPECS[i];
      const def: FingerDef = {
        ...spec,
        x: this.sideSign * (0.03 - i * 0.021),
        spread: this.sideSign * (1.5 - i) * 0.045,
      };
      const chain = this.buildFinger(def, 0.092, 0, mats);
      this.fingers.push(chain);
      this.fingerRoots.push(chain.joints[0]);
      this.wrist.add(chain.joints[0]);
    }

    // — thumb —
    this.thumbJoints = this.buildThumb(mats);
    this.wrist.add(this.thumbJoints[0]);

    // Keep the first-person hands readable in dim corners: they receive the
    // scene lights directly without sampling the spotlight shadow map.
    this.root.traverse((obj) => {
      const mesh = obj as Mesh;
      if (mesh.isMesh) {
        mesh.castShadow = false;
        mesh.receiveShadow = false;
      }
    });

    this.applyCurl();
  }

  private buildFinger(def: FingerDef, baseY: number, baseZ: number, mats: ReturnType<typeof getMaterials>): FingerChain {
    let parent: Object3D = this.wrist;
    const joints: Object3D[] = [];
    for (let j = 0; j < 3; j += 1) {
      const joint = new Object3D();
      joint.name = `${def.name}_${j}`;
      if (j === 0) {
        joint.position.set(def.x, baseY, def.z);
      } else {
        joint.position.set(0, 0, def.lengths[j - 1]);
      }
      const radius = def.radius * (1 - j * 0.11);
      const mesh = makeCapsule(radius, def.lengths[j], mats.skin);
      joint.add(mesh);
      // knuckle bulge
      const knuckle = new Mesh(new SphereGeometry(radius * 1.08, 10, 8), mats.skin);
      knuckle.scale.set(1.05, 1.0, 0.95);
      knuckle.castShadow = true;
      joint.add(knuckle);
      if (j === 2) {
        const nail = new Mesh(new RoundedBoxGeometry(radius * 1.25, 0.0024, def.lengths[j] * 0.58, 3, 0.001), mats.nail);
        nail.position.set(0, radius * 0.88, def.lengths[j] * 0.68);
        joint.add(nail);
      }
      parent.add(joint);
      joints.push(joint);
      parent = joint;
    }
    return { def, joints: joints as [Object3D, Object3D, Object3D] };
  }

  private buildThumb(mats: ReturnType<typeof getMaterials>): [Object3D, Object3D, Object3D] {
    const s = this.sideSign;
    const base = new Object3D();
    base.name = 'thumb_0';
    base.position.set(s * 0.033, -0.005, 0.026);
    const lengths: [number, number, number] = [0.031, 0.027, 0.022];
    const radii: [number, number, number] = [0.0112, 0.0102, 0.0092];
    const joints: Object3D[] = [];
    let parent: Object3D = base;
    for (let j = 0; j < 3; j += 1) {
      const joint = j === 0 ? base : new Object3D();
      joint.name = `thumb_${j}`;
      if (j > 0) joint.position.set(0, 0, lengths[j - 1]);
      const mesh = makeCapsule(radii[j], lengths[j], mats.skin);
      joint.add(mesh);
      const knuckle = new Mesh(new SphereGeometry(radii[j] * 1.08, 10, 8), mats.skin);
      knuckle.castShadow = true;
      joint.add(knuckle);
      if (j === 2) {
        const nail = new Mesh(new RoundedBoxGeometry(radii[j] * 1.3, 0.0024, lengths[j] * 0.56, 3, 0.001), mats.nail);
        nail.position.set(0, radii[j] * 0.88, lengths[j] * 0.7);
        joint.add(nail);
      }
      if (j > 0) parent.add(joint);
      joints.push(joint);
      parent = joint;
    }
    return joints as [Object3D, Object3D, Object3D];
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

  update(dt: number): void {
    this.time += dt;
    const speed = 1 - Math.exp(-dt * 16);
    this.curl += (this.targetCurl - this.curl) * speed;
    this.applyCurl();
  }

  private applyCurl(): void {
    const c = this.curl;
    for (let i = 0; i < this.fingers.length; i += 1) {
      const { def, joints } = this.fingers[i];
      const idle = Math.sin(this.time * 1.7 + i * 1.3) * 0.018;
      const point = this.poseAmount * (i === 0 ? 1 : 0.55);
      const localCurl = i === 0 ? c * (1 - point) : Math.min(1, c + point);
      for (let j = 0; j < 3; j += 1) {
        const rest = def.restCurl[j];
        const grip = def.gripCurl[j];
        joints[j].rotation.x = rest + (grip - rest) * localCurl + idle * (j + 1) * 0.5;
      }
      joints[0].rotation.y = def.spread * this.spread * (1 - localCurl * 0.85);
      joints[0].rotation.z = this.sideSign * 0.02 * (1.5 - i);
    }
    const [t0, t1, t2] = this.thumbJoints;
    const idleT = Math.sin(this.time * 1.3 + 0.7) * 0.02;
    t0.rotation.y = this.sideSign * (0.86 - c * 0.62);
    t0.rotation.x = 0.32 + c * 0.35 + idleT;
    t0.rotation.z = -this.sideSign * 0.3;
    t1.rotation.x = 0.18 + c * 0.55;
    t2.rotation.x = 0.22 + c * 0.45;
  }
}

function buildWrist(sideSign: number, mats: ReturnType<typeof getMaterials>): Group {
  const wrist = new Group();
  wrist.name = 'wrist';
  const stump = new Mesh(new CapsuleGeometry(0.025, 0.04, 5, 14), mats.skin);
  stump.rotation.x = Math.PI / 2;
  stump.scale.set(1.32, 0.84, 1);
  stump.position.set(0, 0, -0.012);
  stump.castShadow = true;
  wrist.add(stump);
  // subtle wrist crease
  const crease = new Mesh(new CylinderGeometry(0.028, 0.028, 0.003, 18), mats.seam);
  crease.rotation.x = Math.PI / 2;
  crease.scale.set(1.36, 1, 0.86);
  crease.position.set(0, 0, 0.008);
  crease.visible = false; // keep silhouette clean; can be enabled for extreme close-ups
  void sideSign;
  return wrist;
}

function buildSleeve(sideSign: number, mats: ReturnType<typeof getMaterials>): Group {
  const sleeve = new Group();
  sleeve.name = 'sleeve';
  // ribbed cuff
  const cuff = new Mesh(new CylinderGeometry(0.038, 0.037, 0.042, 20, 1, true), mats.cuff);
  cuff.rotation.x = Math.PI / 2;
  cuff.position.set(0, 0, -0.035);
  cuff.scale.set(1.16, 1, 0.82);
  cuff.castShadow = true;
  cuff.receiveShadow = true;
  sleeve.add(cuff);
  const cuffRim = new Mesh(new CylinderGeometry(0.0345, 0.0345, 0.046, 20, 1, true), mats.cuff);
  cuffRim.rotation.x = Math.PI / 2;
  cuffRim.position.set(0, 0, -0.034);
  cuffRim.scale.set(1.2, 1, 0.87);
  sleeve.add(cuffRim);

  // jacket forearm: a short, tapered silhouette so it never dominates the view
  const arm = new Mesh(new CylinderGeometry(0.031, 0.048, 0.145, 20, 3, true), mats.sleeve);
  arm.rotation.x = Math.PI / 2;
  arm.position.set(0, 0, -0.108);
  arm.scale.set(1.1, 1, 0.86);
  arm.castShadow = true;
  arm.receiveShadow = true;
  sleeve.add(arm);
  const cap = new Mesh(new SphereGeometry(0.047, 16, 12), mats.sleeve);
  cap.scale.set(1.1, 0.86, 0.32);
  cap.position.set(0, 0, -0.178);
  sleeve.add(cap);
  const elbowRim = new Mesh(new CylinderGeometry(0.047, 0.05, 0.018, 20, 1, true), mats.cuff);
  elbowRim.rotation.x = Math.PI / 2;
  elbowRim.position.set(0, 0, -0.166);
  elbowRim.scale.set(1.1, 1, 0.86);
  sleeve.add(elbowRim);
  void sideSign;
  return sleeve;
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
