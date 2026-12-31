import {
  AdditiveBlending,
  Bone,
  BoxGeometry,
  CanvasTexture,
  CapsuleGeometry,
  Color,
  CylinderGeometry,
  DoubleSide,
  Euler,
  Group,
  MathUtils,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Object3D,
  PlaneGeometry,
  PointLight,
  Quaternion,
  Raycaster,
  SphereGeometry,
  Sprite,
  SpriteMaterial,
  SRGBColorSpace,
  Vector3,
} from 'three';
import { clone as cloneSkeleton } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { HandsAsset } from './Hands';
import { Pups } from './Pups';
import {
  AUDIT_EYE,
  AUDIT_GAZE,
  AUDIT_RECOUNT,
  NIGHT_ACTION_LABELS,
  NIGHT_RECEIPT_TEXT,
  NIGHT_SECRET_RECEIPT_TEXT,
  NightOutcome,
  NightShiftSnapshot,
  NightStage,
  NightTarget,
  nightOutcomeCopy,
} from './nightShift';
import { CRADLE, CRADLE_POSITION, DOOR, TABLE } from './world';

export const NIGHT_TARGET_WORLD: Record<Exclude<NightTarget, 'receipt-close' | 'cover'>, [number, number, number]> = {
  receipt: [TABLE.x, TABLE.topY + 0.035, TABLE.z + TABLE.depth / 2 - 0.1],
  'left-hand': [TABLE.x - 0.21, TABLE.topY + 0.035, TABLE.z - 0.08],
  peg: [CRADLE.x + CRADLE.outerHalfX - 0.02, CRADLE.bedY + 0.06, CRADLE.z + 0.12],
  'left-cuff': [TABLE.x - 0.2, TABLE.topY + 0.12, TABLE.z - 0.08],
  'right-hand': [TABLE.x + 0.21, TABLE.topY + 0.035, TABLE.z - 0.08],
  secret: [TABLE.x, TABLE.topY + 0.035, TABLE.z + TABLE.depth / 2 - 0.1],
  door: [DOOR.hingeX + DOOR.width / 2, 1.05, DOOR.z + 0.12],
  knock: [DOOR.hingeX + DOOR.width / 2, 1.12, DOOR.z + 0.12],
};

const NIGHT_PATROL_POINTS: Array<[number, number]> = [
  [1.5, -2],
  [1.5, 1.3],
  [-1.5, 1.3],
  [-1.5, -1.7],
];
const PATROL_CYCLE = 10.5;
const FINGER_NAMES = ['index', 'middle', 'ring', 'pinky'] as const;

function clamp01(v: number): number {
  return Math.min(1, Math.max(0, v));
}

function makeTexture(width: number, height: number, draw: (ctx: CanvasRenderingContext2D) => void): CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  draw(ctx);
  const tex = new CanvasTexture(canvas);
  tex.colorSpace = SRGBColorSpace;
  return tex;
}

function makeLabelSprite(text: string, scaleX = 0.55, color = '#f0d8ad'): Sprite {
  const texture = makeTexture(512, 96, (ctx) => {
    ctx.clearRect(0, 0, 512, 96);
    ctx.fillStyle = 'rgba(10, 10, 8, 0.72)';
    ctx.fillRect(4, 12, 504, 72);
    ctx.strokeStyle = 'rgba(215, 160, 90, 0.55)';
    ctx.lineWidth = 2;
    ctx.strokeRect(4, 12, 504, 72);
    ctx.fillStyle = color;
    ctx.font = '600 30px Oswald, Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 256, 49, 486);
  });
  const material = new SpriteMaterial({
    map: texture ?? undefined,
    transparent: true,
    depthTest: false,
    depthWrite: false,
  });
  const sprite = new Sprite(material);
  sprite.scale.set(scaleX, (scaleX * 96) / 512, 1);
  sprite.renderOrder = 850;
  return sprite;
}

/** Independent cloned hand rig from hands.glb with explicit finger control. */
class WorldHand {
  readonly root = new Group();
  readonly side: 'L' | 'R';
  readonly boneUuids: string[] = [];
  isLoaded = false;
  private readonly bones = new Map<string, Bone>();
  private readonly rest = new Map<Bone, Quaternion>();
  private readonly fingerBones: Record<string, Bone[]> = {};
  private readonly thumbBones: Bone[] = [];
  private readonly scaleValue: number;

  constructor(side: 'L' | 'R', scale: number) {
    this.side = side;
    this.scaleValue = scale;
    this.root.name = `NightHand_${side}`;
    this.root.scale.setScalar(scale);
  }

  attach(asset: HandsAsset): boolean {
    const clone = cloneSkeleton(asset.scene);
    const rigNode = clone.getObjectByName(`Hand_${this.side}_Rig`);
    if (!rigNode) return false;
    if (rigNode.parent) rigNode.parent.remove(rigNode);
    rigNode.position.set(0, 0, 0);
    rigNode.quaternion.identity();
    rigNode.scale.set(1, 1, 1);
    rigNode.updateMatrixWorld(true);
    this.root.add(rigNode);
    rigNode.traverse((object) => {
      const bone = object as Bone;
      if (!bone.isBone) return;
      this.bones.set(bone.name, bone);
      this.rest.set(bone, bone.quaternion.clone());
      this.boneUuids.push(bone.uuid);
    });
    const suffix = `_${this.side}`;
    for (const name of FINGER_NAMES) {
      const chain: Bone[] = [];
      for (let j = 1; j <= 3; j += 1) {
        const bone = this.bones.get(`${name}_0${j}${suffix}`);
        if (bone) chain.push(bone);
      }
      if (chain.length === 3) this.fingerBones[name] = chain;
    }
    for (let j = 1; j <= 3; j += 1) {
      const bone = this.bones.get(`thumb_0${j}${suffix}`);
      if (bone) this.thumbBones.push(bone);
    }
    this.isLoaded = this.bones.size > 0;
    return this.isLoaded;
  }

  /** Curl/spread fingers with per-finger phase offsets; the thumb lags behind. */
  pose(
    curl: number,
    spread: number,
    time: number,
    stepAmount = 0,
    phase = 0,
    thumbLag = 0.8,
  ): void {
    const c = clamp01(curl);
    const sideSign = this.side === 'R' ? 1 : -1;
    for (let i = 0; i < FINGER_NAMES.length; i += 1) {
      const chain = this.fingerBones[FINGER_NAMES[i]];
      if (!chain) continue;
      const offset = i * 1.15 + phase;
      const fan = [-1, -0.15, 0.45, 1][i] * spread * 0.055 * -sideSign;
      const step = stepAmount * Math.max(0, Math.sin(time * 5.6 + offset)) * 0.55;
      const localCurl = Math.min(1, c + step);
      for (let j = 0; j < 3; j += 1) {
        const bone = chain[j];
        const rest = this.rest.get(bone);
        const bend = localCurl * [0.82, 1.02, 0.66][j] + Math.sin(time * 1.6 + offset + j) * 0.015;
        const quat = new Quaternion().setFromEuler(new Euler(bend, 0, j === 0 ? fan : 0, 'XYZ'));
        if (rest) bone.quaternion.copy(rest).multiply(quat);
        else bone.quaternion.copy(quat);
      }
    }
    for (let j = 0; j < this.thumbBones.length; j += 1) {
      const bone = this.thumbBones[j];
      const rest = this.rest.get(bone);
      const lag = Math.sin(time * 5.6 + phase - thumbLag) * stepAmount * 0.3;
      const t = Math.max(0, Math.min(1, c + lag));
      const e =
        j === 0
          ? new Euler(0.08 + t * 0.3, 0, sideSign * t * 0.5, 'XYZ')
          : new Euler(0.05 + t * 0.42, 0, 0, 'XYZ');
      const quat = new Quaternion().setFromEuler(e);
      if (rest) bone.quaternion.copy(rest).multiply(quat);
      else bone.quaternion.copy(quat);
    }
  }

  setScale(scale: number): void {
    this.root.scale.setScalar(scale);
  }

  get scale(): number {
    return this.scaleValue;
  }
}

export class NightShiftScene {
  readonly group = new Group();
  private readonly overlayGroup = new Group();
  private readonly bedGroup = new Group();
  private readonly receiptGroup = new Group();
  private readonly pegGroup = new Group();
  private readonly rugs: Mesh[] = [];
  private readonly portalGroup = new Group();
  private readonly warmGroup = new Group();
  private readonly bitterGroup = new Group();
  private readonly secretGroup = new Group();
  private readonly nailGroup = new Group();
  private readonly formulaProjection: Mesh;
  private readonly nailLight: PointLight;
  private readonly secretSecondHandCover: Mesh;
  private readonly secretReceipt: Mesh;
  private readonly xrRoot = new Group();
  private readonly xrPanel: Mesh;
  private readonly xrPanelTexture: CanvasTexture | null;
  private readonly xrPanelCanvas: HTMLCanvasElement | null;
  private readonly xrButtonGroup = new Group();
  private xrButtons: Array<{ mesh: Mesh; target: NightTarget | 'restart'; label: string }> = [];
  private xrPanelText = '';
  private xrKey = '';

  private readonly materialTargets = new Map<NightTarget, Mesh>();
  private readonly outlineLeft: Mesh;
  private readonly outlineRight: Mesh;
  private readonly labelLeft: Sprite;
  private readonly labelRight: Sprite;
  private readonly receiptLabel: Sprite;
  private readonly pegMesh: Mesh;
  private readonly receiptMesh: Mesh;
  private readonly receiptCanvas: HTMLCanvasElement | null;
  private readonly receiptTexture: CanvasTexture | null;
  private readonly portalLight: PointLight;

  private nanny: WorldHand | null = null;
  private leftGlove: WorldHand | null = null;
  private rightGlove: WorldHand | null = null;
  private secondHand: WorldHand | null = null;
  private handsAttached = false;
  private sharedBones = 0;
  private readonly cloneBoneOwners = new Map<string, string>();

  private visible = false;
  private variant: 'warm' | 'bitter' = 'warm';
  private prevStage: NightStage = 'intro';
  private prevCovered = false;
  private secretCoverY = 0;

  private readonly eyeGroup = new Group();
  private readonly eyePupil: Mesh;
  private readonly eyeIris: Mesh;
  private readonly eyeWhite: Mesh;
  private readonly nannyClinched = new Map<string, number>();
  private nannyStageTime = 0;

  private readonly tempV = new Vector3();
  private readonly tempV2 = new Vector3();
  private readonly tempQ = new Quaternion();
  private readonly pupsStartPos = new Vector3();
  private readonly pupsStartQuat = new Quaternion();
  private readonly pupsInitialPos = new Vector3();
  private readonly pupsInitialQuat = new Quaternion();

  private readonly pupsRoot?: Object3D;
  private readonly pups?: Pups;

  constructor(scene: Object3D, pups?: Pups) {
    this.pups = pups;
    this.pupsRoot = pups?.root;
    if (this.pupsRoot) {
      this.pupsInitialPos.copy(this.pupsRoot.position);
      this.pupsInitialQuat.copy(this.pupsRoot.quaternion);
    }
    this.group.name = 'NightShift_Chapter2';
    this.group.visible = false;
    scene.add(this.group);
    this.group.add(this.overlayGroup);
    this.overlayGroup.add(
      this.bedGroup,
      this.receiptGroup,
      this.pegGroup,
      this.portalGroup,
      this.nailGroup,
      this.secretGroup,
      this.xrRoot,
    );
    this.group.add(this.xrRoot);

    // ── Bed, pillow, plaid blanket and chalk hand outlines on the table ──
    const bedTex = makeTexture(512, 512, (ctx) => {
      ctx.fillStyle = '#4a5058';
      ctx.fillRect(0, 0, 512, 512);
      for (let i = -512; i < 1024; i += 64) {
        ctx.strokeStyle = 'rgba(190, 178, 160, 0.28)';
        ctx.lineWidth = 12;
        ctx.beginPath();
        ctx.moveTo(i, 0);
        ctx.lineTo(i + 512, 512);
        ctx.stroke();
        ctx.strokeStyle = 'rgba(120, 38, 32, 0.24)';
        ctx.beginPath();
        ctx.moveTo(i + 512, 0);
        ctx.lineTo(i, 512);
        ctx.stroke();
      }
    });
    const bedMat = new MeshStandardMaterial({
      map: bedTex ?? undefined,
      color: bedTex ? 0xffffff : 0x4a5058,
      roughness: 0.95,
    });
    const bed = new Mesh(new BoxGeometry(0.86, 0.045, 0.72), bedMat);
    bed.name = 'Night_Bed_Blanket';
    bed.position.set(TABLE.x, TABLE.topY + 0.025, TABLE.z - 0.26);
    bed.receiveShadow = true;
    this.bedGroup.add(bed);
    const pillowMat = new MeshStandardMaterial({ color: 0xc9c0ae, roughness: 0.92 });
    const pillow = new Mesh(new SphereGeometry(0.24, 18, 12), pillowMat);
    pillow.scale.set(1.45, 0.28, 0.55);
    pillow.position.set(TABLE.x, TABLE.topY + 0.095, TABLE.z - 0.58);
    this.bedGroup.add(pillow);

    const outlineTexture = makeTexture(512, 512, (ctx) => {
      ctx.clearRect(0, 0, 512, 512);
      ctx.strokeStyle = 'rgba(238, 233, 216, 0.85)';
      ctx.lineWidth = 7;
      ctx.setLineDash([14, 10]);
      ctx.beginPath();
      ctx.ellipse(256, 285, 150, 185, 0, 0, Math.PI * 2);
      ctx.stroke();
      for (let i = 0; i < 4; i += 1) {
        const x = 150 + i * 70;
        ctx.beginPath();
        ctx.ellipse(x, 135 + Math.abs(i - 1.5) * 16, 28, 85, (i - 1.5) * 0.08, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.ellipse(110, 285, 34, 74, -0.55, 0, Math.PI * 2);
      ctx.stroke();
    });
    const outlineMat = new MeshBasicMaterial({ map: outlineTexture ?? undefined, transparent: true, depthWrite: false });
    this.outlineLeft = new Mesh(new PlaneGeometry(0.43, 0.47), outlineMat);
    this.outlineLeft.rotation.x = -Math.PI / 2;
    this.outlineLeft.position.set(TABLE.x - 0.21, TABLE.topY + 0.055, TABLE.z - 0.08);
    this.outlineLeft.name = 'Night_Outline_Left';
    this.outlineRight = new Mesh(new PlaneGeometry(0.43, 0.47), outlineMat);
    this.outlineRight.rotation.x = -Math.PI / 2;
    this.outlineRight.position.set(TABLE.x + 0.21, TABLE.topY + 0.055, TABLE.z - 0.08);
    this.outlineRight.name = 'Night_Outline_Right';
    this.bedGroup.add(this.outlineLeft, this.outlineRight);
    this.labelLeft = makeLabelSprite('Положить левую руку', 0.62);
    this.labelLeft.position.set(TABLE.x - 0.21, TABLE.topY + 0.34, TABLE.z - 0.08);
    this.labelRight = makeLabelSprite('Положить правую руку', 0.62);
    this.labelRight.position.set(TABLE.x + 0.21, TABLE.topY + 0.34, TABLE.z - 0.08);
    this.bedGroup.add(this.labelLeft, this.labelRight);

    // ── Receipt on the south table edge ──
    this.receiptCanvas = document.createElement('canvas');
    this.receiptCanvas.width = 512;
    this.receiptCanvas.height = 680;
    this.receiptTexture = new CanvasTexture(this.receiptCanvas);
    this.receiptTexture.colorSpace = SRGBColorSpace;
    this.paintReceipt(false);
    this.receiptMesh = new Mesh(
      new PlaneGeometry(0.23, 0.3),
      new MeshBasicMaterial({ map: this.receiptTexture, side: DoubleSide, toneMapped: false }),
    );
    this.receiptMesh.name = 'Night_Receipt';
    this.receiptMesh.position.set(...NIGHT_TARGET_WORLD.receipt);
    this.receiptMesh.rotation.set(-0.42, 0.16, 0.04);
    this.receiptGroup.add(this.receiptMesh);
    this.receiptLabel = makeLabelSprite('Чек', 0.32);
    this.receiptLabel.position.set(TABLE.x, TABLE.topY + 0.26, TABLE.z + TABLE.depth / 2 - 0.12);
    this.receiptGroup.add(this.receiptLabel);
    this.materialTargets.set('receipt', this.receiptMesh);
    this.materialTargets.set('secret', this.receiptMesh);

    // ── Peg on the cradle rim closest to the room ──
    const woodMat = new MeshStandardMaterial({ color: 0xb78b58, roughness: 0.8 });
    const pegStickA = new Mesh(new BoxGeometry(0.024, 0.15, 0.018), woodMat);
    const pegStickB = new Mesh(new BoxGeometry(0.024, 0.15, 0.018), woodMat);
    pegStickB.position.set(0.022, 0, 0);
    pegStickA.rotation.z = 0.04;
    pegStickB.rotation.z = -0.04;
    const spring = new Mesh(
      new CylinderGeometry(0.016, 0.016, 0.028, 8),
      new MeshStandardMaterial({ color: 0x9aa0a2, metalness: 0.8, roughness: 0.35 }),
    );
    spring.rotation.z = Math.PI / 2;
    spring.position.set(0.012, 0.015, 0.012);
    const peg = new Group();
    peg.name = 'Night_Peg';
    peg.add(pegStickA, pegStickB, spring);
    peg.position.set(...NIGHT_TARGET_WORLD.peg);
    peg.rotation.z = 0.35;
    this.pegGroup.add(peg);
    this.pegMesh = peg as unknown as Mesh;
    this.materialTargets.set('peg', this.pegMesh);
    const pegLabel = makeLabelSprite('Прищепка', 0.4);
    pegLabel.position.copy(peg.position).add(new Vector3(0, 0.22, 0));
    this.pegGroup.add(pegLabel);

    // ── Nail in the doorway (intro) ──
    this.nailGroup.position.set(DOOR.hingeX + DOOR.width - 0.025, 1.36, DOOR.z + 0.19);
    const nailFinger = new Mesh(
      new CapsuleGeometry(0.05, 0.34, 8, 14),
      new MeshStandardMaterial({ color: 0xd2a381, roughness: 0.58, emissive: 0x2c1a10, emissiveIntensity: 0.35 }),
    );
    nailFinger.rotation.z = 1.25;
    nailFinger.position.set(0.03, 0.0, 0);
    const nailTip = new Mesh(
      new SphereGeometry(0.052, 12, 10),
      new MeshStandardMaterial({ color: 0xd9ad8c, roughness: 0.5, emissive: 0x2c1a10, emissiveIntensity: 0.35 }),
    );
    nailTip.position.set(-0.175, 0.095, 0);
    const nailPlate = new Mesh(
      new PlaneGeometry(0.085, 0.13),
      new MeshStandardMaterial({
        color: 0xf4e2d6,
        roughness: 0.3,
        emissive: 0x6a5242,
        emissiveIntensity: 0.55,
        side: DoubleSide,
      }),
    );
    nailPlate.rotation.z = 1.2;
    nailPlate.position.set(-0.175, 0.095, 0.052);
    this.nailLight = new PointLight(0xffd9b8, 0, 1.9, 2);
    this.nailLight.position.set(-0.3, 0.15, 0.55);
    this.nailGroup.add(nailFinger, nailTip, nailPlate, this.nailLight);
    this.nailGroup.visible = false;

    // ── Count projection on the back wall ──
    const formulaTex = makeTexture(1024, 360, (ctx) => {
      ctx.clearRect(0, 0, 1024, 360);
      ctx.fillStyle = 'rgba(12, 11, 8, 0.9)';
      ctx.fillRect(0, 0, 1024, 360);
      ctx.strokeStyle = 'rgba(231, 176, 92, 0.55)';
      ctx.lineWidth = 5;
      ctx.strokeRect(8, 8, 1008, 344);
      ctx.fillStyle = '#efb866';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = '700 92px Oswald, Arial, sans-serif';
      ctx.fillText('2 РУКИ = 1 СПЯЩИЙ', 512, 128);
      ctx.save();
      ctx.translate(512, 250);
      ctx.rotate(-0.07);
      ctx.strokeStyle = '#c94a38';
      ctx.lineWidth = 9;
      ctx.strokeRect(-210, -48, 420, 96);
      ctx.fillStyle = '#c94a38';
      ctx.font = '700 68px Oswald, Arial, sans-serif';
      ctx.fillText('ПРИНЯТО', 0, 2);
      ctx.restore();
    });
    this.formulaProjection = new Mesh(
      new PlaneGeometry(1.72, 0.6),
      new MeshBasicMaterial({ map: formulaTex ?? undefined, transparent: true, opacity: 0.94, depthWrite: false, toneMapped: false }),
    );
    this.formulaProjection.name = 'Night_Count_Projection';
    this.formulaProjection.position.set(0.05, 1.86, -3.52);
    this.formulaProjection.renderOrder = 12;
    this.formulaProjection.visible = false;
    this.group.add(this.formulaProjection);

    // ── Landing portal (entrance diorama inside the door opening) ──
    const portalTex = makeTexture(512, 1024, (ctx) => {
      const grad = ctx.createLinearGradient(0, 0, 0, 1024);
      grad.addColorStop(0, '#c8b986');
      grad.addColorStop(0.35, '#8a9b73');
      grad.addColorStop(0.72, '#4d604f');
      grad.addColorStop(1, '#3d4038');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, 512, 1024);
      // Ceiling light bloom
      ctx.fillStyle = 'rgba(255, 246, 200, 0.85)';
      ctx.beginPath();
      ctx.ellipse(256, 86, 140, 34, 0, 0, Math.PI * 2);
      ctx.fill();
      // Tiled floor
      ctx.fillStyle = '#6e6a5d';
      ctx.fillRect(0, 760, 512, 264);
      ctx.strokeStyle = 'rgba(0,0,0,0.25)';
      ctx.lineWidth = 4;
      for (let i = 0; i < 8; i += 1) {
        ctx.beginPath();
        ctx.moveTo(i * 70, 760);
        ctx.lineTo(i * 90 - 90, 1024);
        ctx.stroke();
      }
      // Elevator door
      ctx.fillStyle = '#8a8e8c';
      ctx.fillRect(290, 250, 190, 520);
      ctx.strokeStyle = '#3b3e3d';
      ctx.lineWidth = 10;
      ctx.strokeRect(290, 250, 190, 520);
      ctx.beginPath();
      ctx.moveTo(385, 250);
      ctx.lineTo(385, 770);
      ctx.stroke();
      // Lift button panel
      ctx.fillStyle = '#2c2f2d';
      ctx.fillRect(248, 345, 26, 86);
      ctx.fillStyle = '#e8c36f';
      ctx.beginPath();
      ctx.arc(261, 371, 8, 0, Math.PI * 2);
      ctx.fill();
      // Apartment door on the left
      ctx.fillStyle = '#54422e';
      ctx.fillRect(20, 300, 185, 470);
      ctx.strokeStyle = '#2a2117';
      ctx.lineWidth = 8;
      ctx.strokeRect(20, 300, 185, 470);
      ctx.fillStyle = '#c6a056';
      ctx.beginPath();
      ctx.arc(172, 545, 9, 0, Math.PI * 2);
      ctx.fill();
      // Radiator pipe
      ctx.fillStyle = '#c2c0b4';
      ctx.fillRect(220, 250, 16, 600);
    });
    const portal = new Mesh(
      new PlaneGeometry(0.98, 2.06),
      new MeshBasicMaterial({ map: portalTex ?? undefined, toneMapped: false }),
    );
    portal.name = 'Night_Landing_Backdrop';
    portal.position.set(DOOR.hingeX + DOOR.width / 2, 1.06, DOOR.z + 0.035);
    this.portalGroup.add(portal);
    this.portalLight = new PointLight(0xfff1c4, 0, 4.2, 2);
    this.portalLight.position.set(DOOR.hingeX + DOOR.width / 2, 1.7, DOOR.z + 0.8);
    this.portalGroup.add(this.portalLight);

    // Warm branch: pot of green onion + finger pressing lift button.
    const sill = new Mesh(
      new BoxGeometry(0.34, 0.045, 0.2),
      new MeshStandardMaterial({ color: 0xe6dfc8, roughness: 0.85 }),
    );
    sill.position.set(DOOR.hingeX + 0.05, 0.98, DOOR.z + 0.16);
    this.warmGroup.add(sill);
    const pot = new Mesh(
      new CylinderGeometry(0.09, 0.065, 0.17, 14),
      new MeshStandardMaterial({ color: 0x9a5b3a, roughness: 0.9 }),
    );
    pot.position.set(DOOR.hingeX + 0.06, 1.1, DOOR.z + 0.16);
    this.warmGroup.add(pot);
    const soil = new Mesh(
      new CylinderGeometry(0.082, 0.082, 0.02, 14),
      new MeshStandardMaterial({ color: 0x2c2118, roughness: 1 }),
    );
    soil.position.set(DOOR.hingeX + 0.06, 1.19, DOOR.z + 0.16);
    this.warmGroup.add(soil);
    const onionMat = new MeshStandardMaterial({ color: 0x4f9c43, emissive: 0x10280d, emissiveIntensity: 0.35, roughness: 0.6 });
    for (let i = 0; i < 6; i += 1) {
      const leaf = new Mesh(new CylinderGeometry(0.008, 0.013, 0.3 + (i % 3) * 0.08, 6), onionMat);
      leaf.position.set(
        DOOR.hingeX + 0.06 + Math.cos(i * 1.04) * 0.045,
        1.35 + (i % 3) * 0.03,
        DOOR.z + 0.16 + Math.sin(i * 1.04) * 0.04,
      );
      leaf.rotation.z = Math.cos(i * 1.04) * 0.25;
      leaf.rotation.x = Math.sin(i * 1.04) * 0.22;
      this.warmGroup.add(leaf);
    }
    const finger = new Mesh(
      new CapsuleGeometry(0.032, 0.19, 6, 12),
      new MeshStandardMaterial({ color: 0xc89c81, roughness: 0.62 }),
    );
    finger.name = 'Night_Warm_Lift_Finger';
    finger.position.set(DOOR.hingeX + 0.43, 1.43, DOOR.z + 0.16);
    finger.rotation.z = -1.1;
    this.warmGroup.add(finger);
    const nail = new Mesh(new SphereGeometry(0.028, 10, 8), new MeshStandardMaterial({ color: 0xedd8cc, roughness: 0.4 }));
    nail.position.set(DOOR.hingeX + 0.38, 1.34, DOOR.z + 0.185);
    this.warmGroup.add(nail);

    // Bitter branch: notice with gloves photo + empty boots in elevator doorway.
    const noticeTex = makeTexture(512, 512, (ctx) => {
      ctx.fillStyle = '#e9e4d5';
      ctx.fillRect(0, 0, 512, 512);
      ctx.fillStyle = '#2a2a27';
      ctx.font = '700 44px Oswald, Arial, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('ЭТИ ДВЕ ЗАБРАЛИ', 256, 66);
      ctx.fillText('РОДИТЕЛИ', 256, 116);
      ctx.strokeStyle = '#6e6658';
      ctx.lineWidth = 3;
      ctx.strokeRect(36, 150, 440, 260);
      // Two primitive glove silhouettes.
      for (const side of [0, 1]) {
        const cx = 156 + side * 200;
        ctx.fillStyle = '#b9a58b';
        ctx.beginPath();
        ctx.ellipse(cx, 300, 48, 66, 0, 0, Math.PI * 2);
        ctx.fill();
        for (let i = 0; i < 4; i += 1) {
          ctx.beginPath();
          ctx.ellipse(cx - 36 + i * 24, 220 - Math.abs(i - 1.5) * 8, 10, 44, 0, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.fillStyle = '#3a352d';
      ctx.font = '500 24px "PT Serif", serif';
      ctx.fillText('Подвал не отпустил. Мы предупреждали.', 256, 462);
    });
    const notice = new Mesh(
      new PlaneGeometry(0.44, 0.44),
      new MeshBasicMaterial({ map: noticeTex ?? undefined, toneMapped: false }),
    );
    notice.name = 'Night_Bitter_Notice';
    notice.position.set(DOOR.hingeX + 0.09, 1.55, DOOR.z + 0.16);
    this.bitterGroup.add(notice);
    const bootMat = new MeshStandardMaterial({ color: 0x1a1a18, roughness: 0.75 });
    for (const side of [-1, 1]) {
      const boot = new Group();
      const shaft = new Mesh(new BoxGeometry(0.16, 0.44, 0.17), bootMat);
      shaft.position.y = 0.3;
      const foot = new Mesh(new BoxGeometry(0.17, 0.12, 0.34), bootMat);
      foot.position.set(0, 0.06, 0.1);
      boot.add(shaft, foot);
      boot.position.set(DOOR.hingeX + DOOR.width / 2 + side * 0.12, 0.78, DOOR.z + 0.34);
      this.bitterGroup.add(boot);
    }
    this.portalGroup.add(this.warmGroup, this.bitterGroup);
    this.portalGroup.visible = false;

    // ── Secret ending props: folded cuff / carpet / printed note / second hand ──
    const secretFloor = new Mesh(
      new PlaneGeometry(2.6, 2.0),
      new MeshStandardMaterial({ color: 0x3f3330, roughness: 0.98 }),
    );
    secretFloor.rotation.x = -Math.PI / 2;
    secretFloor.position.set(-0.7, 0.012, 0.7);
    this.secretGroup.add(secretFloor);
    const secretCarpetTex = makeTexture(512, 384, (ctx) => {
      ctx.fillStyle = '#5e2420';
      ctx.fillRect(0, 0, 512, 384);
      ctx.strokeStyle = '#bf8f4f';
      ctx.lineWidth = 14;
      ctx.strokeRect(22, 22, 468, 340);
      ctx.strokeStyle = '#c9b49a';
      ctx.lineWidth = 8;
      ctx.beginPath();
      for (let i = 0; i < 360; i += 4) {
        const a = (i * Math.PI) / 180;
        const r = 70 + Math.sin(a * 5) * 28;
        const x = 256 + Math.cos(a) * r * 1.3;
        const y = 192 + Math.sin(a) * r;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    });
    this.secretSecondHandCover = new Mesh(
      new PlaneGeometry(1.25, 0.95),
      new MeshStandardMaterial({ map: secretCarpetTex ?? undefined, roughness: 0.95, side: DoubleSide }),
    );
    this.secretSecondHandCover.name = 'Night_Secret_Carpet';
    this.secretSecondHandCover.rotation.x = -Math.PI / 2;
    this.secretSecondHandCover.position.set(-0.7, 0.05, 0.7);
    this.secretGroup.add(this.secretSecondHandCover);
    const secretReceiptTex = makeTexture(512, 240, (ctx) => {
      ctx.fillStyle = '#f3eddc';
      ctx.fillRect(0, 0, 512, 240);
      ctx.strokeStyle = '#6e6a5a';
      ctx.lineWidth = 3;
      ctx.setLineDash([8, 8]);
      for (let y = 30; y < 230; y += 18) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(512, y);
        ctx.stroke();
      }
      ctx.setLineDash([]);
      ctx.fillStyle = '#2b2a25';
      ctx.font = '700 34px monospace';
      ctx.textAlign = 'center';
      ctx.fillText('ОСТАЛАСЬ ОДНА РУКА', 256, 98);
      ctx.font = '600 26px monospace';
      ctx.fillText('ЧЕЛОВЕК НЕ ОБНАРУЖЕН', 256, 146);
    });
    this.secretReceipt = new Mesh(
      new PlaneGeometry(0.56, 0.26),
      new MeshBasicMaterial({ map: secretReceiptTex ?? undefined, toneMapped: false, side: DoubleSide }),
    );
    this.secretReceipt.name = 'Night_Secret_Receipt';
    this.secretReceipt.position.set(0.1, 0.52, 1.0);
    this.secretReceipt.rotation.set(-0.55, 0.1, 0.05);
    this.secretGroup.add(this.secretReceipt);
    this.secretGroup.visible = false;

    // ── World-space XR menu/buttons (camera-facing, depth-tested world canvas) ──
    this.xrPanelCanvas = document.createElement('canvas');
    this.xrPanelCanvas.width = 1024;
    this.xrPanelCanvas.height = 640;
    this.xrPanelTexture = new CanvasTexture(this.xrPanelCanvas);
    this.xrPanelTexture.colorSpace = SRGBColorSpace;
    this.xrPanel = new Mesh(
      new PlaneGeometry(1.1, 0.6875),
      new MeshBasicMaterial({ map: this.xrPanelTexture, transparent: true, depthTest: false, depthWrite: false, toneMapped: false }),
    );
    this.xrPanel.name = 'Night_XR_Panel';
    this.xrPanel.renderOrder = 960;
    this.xrRoot.add(this.xrPanel, this.xrButtonGroup);
    this.xrRoot.visible = false;

    // ── Nanny eye ──
    const eyeWhiteMat = new MeshStandardMaterial({ color: 0xf0ebe1, roughness: 0.35, emissive: 0x1a1814, emissiveIntensity: 0.35 });
    const eyeIrisMat = new MeshStandardMaterial({ color: 0x4e5f45, roughness: 0.3, emissive: 0x0c120a, emissiveIntensity: 0.35 });
    const eyePupilMat = new MeshStandardMaterial({ color: 0x080808, roughness: 0.25 });
    this.eyeWhite = new Mesh(new SphereGeometry(0.065, 20, 16), eyeWhiteMat);
    this.eyeIris = new Mesh(new SphereGeometry(0.026, 16, 12), eyeIrisMat);
    this.eyeIris.position.z = 0.052;
    this.eyePupil = new Mesh(new SphereGeometry(0.012, 12, 10), eyePupilMat);
    this.eyePupil.position.z = 0.066;
    this.eyeGroup.add(this.eyeWhite, this.eyeIris, this.eyePupil);
    this.eyeGroup.name = 'Night_Cheap_Eye';
    this.eyeGroup.visible = false;
    this.group.add(this.eyeGroup);

    // Rug plane shown over the camera view when covered (open periphery).
    const rugTex = secretCarpetTex ?? null;
    const rugMat = new MeshBasicMaterial({
      map: rugTex ?? undefined,
      color: rugTex ? 0xffffff : 0x5e2420,
      transparent: true,
      opacity: 0.96,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
      side: DoubleSide,
    });
    for (let i = 0; i < 1; i += 1) {
      const rug = new Mesh(new PlaneGeometry(1.5, 1.05), rugMat);
      rug.name = 'Night_Rug';
      rug.visible = false;
      rug.renderOrder = 880;
      this.group.add(rug);
      this.rugs.push(rug);
    }

    // Solid target meshes for click/tap raycasting.
    const leftCuff = new Mesh(
      new BoxGeometry(0.34, 0.14, 0.32),
      new MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0 }),
    );
    leftCuff.position.set(...NIGHT_TARGET_WORLD['left-cuff']);
    leftCuff.visible = false;
    this.group.add(leftCuff);
    this.materialTargets.set('left-cuff', leftCuff);
  }

  private paintReceipt(secretMode: boolean): void {
    const ctx = this.receiptCanvas?.getContext('2d');
    if (!ctx || !this.receiptCanvas) return;
    const w = this.receiptCanvas.width;
    const h = this.receiptCanvas.height;
    ctx.fillStyle = '#f4efdf';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = 'rgba(120, 112, 92, 0.45)';
    ctx.lineWidth = 2;
    for (let y = 34; y < h - 30; y += 26) {
      ctx.setLineDash([7, 7]);
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.fillStyle = '#26251f';
    ctx.textAlign = 'center';
    const lines = NIGHT_RECEIPT_TEXT.split('\n');
    ctx.font = '700 30px monospace';
    ctx.fillText(lines[0], w / 2, 74);
    ctx.font = '600 25px monospace';
    for (let i = 1; i < lines.length; i += 1) {
      ctx.fillText(lines[i], w / 2, 122 + (i - 1) * 46);
    }
    if (secretMode) {
      ctx.strokeStyle = '#8f2f26';
      ctx.lineWidth = 6;
      ctx.strokeRect(24, 438, w - 48, 126);
      ctx.fillStyle = '#8f2f26';
      ctx.font = '700 40px monospace';
      ctx.fillText('А ТЫ?', w / 2, 505);
      ctx.font = '500 25px monospace';
      ctx.fillText('Осталось уложить — тебя', w / 2, 545);
    } else {
      ctx.fillStyle = '#4a463c';
      ctx.font = '500 22px monospace';
      ctx.fillText('Спасибо за покупку.', w / 2, h - 56);
      ctx.fillText('DEEPSEEK · 03:14', w / 2, h - 28);
    }
    if (this.receiptTexture) this.receiptTexture.needsUpdate = true;
  }

  attachHands(asset: HandsAsset): void {
    if (this.handsAttached) return;
    const assetBones = new Set<string>();
    asset.scene.traverse((o) => {
      if ((o as Bone).isBone) assetBones.add(o.uuid);
    });
    this.nanny = new WorldHand('R', 4.2);
    this.leftGlove = new WorldHand('L', 1.05);
    this.rightGlove = new WorldHand('R', 1.05);
    this.secondHand = new WorldHand('L', 4.0);
    const hands: Array<[WorldHand, string]> = [
      [this.nanny, 'nanny'],
      [this.leftGlove, 'left'],
      [this.rightGlove, 'right'],
      [this.secondHand, 'second'],
    ];
    for (const [hand, name] of hands) {
      hand.attach(asset);
      for (const uuid of hand.boneUuids) {
        if (assetBones.has(uuid)) this.sharedBones += 1;
        const owner = this.cloneBoneOwners.get(uuid);
        if (owner && owner !== name) this.sharedBones += 1;
        this.cloneBoneOwners.set(uuid, name);
      }
      this.group.add(hand.root);
      hand.root.visible = false;
    }
    this.handsAttached = true;
  }

  start(variant: 'warm' | 'bitter', peepholeMode = false): void {
    if (this.pupsRoot) {
      this.pupsStartPos.copy(this.pupsRoot.position);
      this.pupsStartQuat.copy(this.pupsRoot.quaternion);
    }
    this.restorePups();
    this.variant = variant;
    this.prevStage = 'intro';
    this.prevCovered = false;
    this.visible = true;
    this.group.visible = true;
    this.overlayGroup.visible = true;
    this.secretSecondHandCover.visible = false;
    this.secretReceipt.visible = false;
    this.eyeGroup.visible = false;
    this.nailGroup.visible = false;
    this.nailLight.intensity = 0;
    this.formulaProjection.visible = false;
    this.portalGroup.visible = false;
    this.secretGroup.visible = false;
    this.bedGroup.visible = false;
    this.receiptGroup.visible = false;
    this.pegGroup.visible = true;
    this.pegMesh.visible = true;
    this.outlineLeft.visible = true;
    this.outlineRight.visible = true;
    this.labelLeft.visible = true;
    this.labelRight.visible = true;
    this.receiptMesh.visible = true;
    this.receiptLabel.visible = false;
    this.paintReceipt(false);
    this.xrRoot.visible = false;
    this.xrButtonGroup.visible = false;
    for (const rug of this.rugs) rug.visible = false;
    if (this.nanny) {
      this.nanny.root.visible = false;
      this.nanny.root.scale.setScalar(4.2);
    }
    if (this.leftGlove) {
      this.leftGlove.root.visible = true;
      this.leftGlove.root.position.set(-0.68, 0.96, -0.12);
      this.leftGlove.root.rotation.set(0.15, 0.45, 0.4);
    }
    if (this.rightGlove) {
      this.rightGlove.root.visible = true;
      this.rightGlove.root.position.set(0.68, 0.96, -0.12);
      this.rightGlove.root.rotation.set(0.15, -0.45, -0.4);
    }
    if (this.secondHand) this.secondHand.root.visible = false;
    this.peepholeMode = peepholeMode;
    if (this.pupsRoot) {
      this.pupsRoot.visible = true;
    }
  }

  private peepholeMode = false;

  private restorePups(): void {
    if (!this.pupsRoot) return;
    this.pupsRoot.visible = true;
    this.pupsRoot.position.copy(this.pupsStartPos);
    this.pupsRoot.quaternion.copy(this.pupsStartQuat);
  }

  stop(): void {
    this.visible = false;
    this.group.visible = false;
    this.portalGroup.visible = false;
    this.secretGroup.visible = false;
    this.nailGroup.visible = false;
    this.eyeGroup.visible = false;
    this.rugs.forEach((r) => (r.visible = false));
    this.secretSecondHandCover.visible = false;
    this.secretReceipt.visible = false;
    this.xrRoot.visible = false;
    this.xrButtonGroup.visible = false;
    this.prevStage = 'intro';
    this.prevCovered = false;
    for (const hand of [this.nanny, this.leftGlove, this.rightGlove, this.secondHand]) {
      if (hand) hand.root.visible = false;
    }
    this.restorePups();
    this.pups?.setNightOverlay(null);
    this.variant = 'warm';
  }

  /** Place the nanny eye on the palm / falling path and animate bounce+roll. */
  private updateEye(snapshot: NightShiftSnapshot): void {
    const audit = snapshot.stage === 'audit';
    const t = snapshot.stageTime;
    const showFrom = AUDIT_RECOUNT;
    const fallFrom = AUDIT_RECOUNT + AUDIT_GAZE;
    if (!audit || t < showFrom) {
      this.eyeGroup.visible = false;
      return;
    }
    this.eyeGroup.visible = true;
    const palm = this.tempV.set(0.62, 1.14, 0.6);
    if (t < fallFrom) {
      const pulse = Math.sin((t - showFrom) * 3.2) * 0.005;
      this.eyeGroup.position.copy(palm);
      this.eyeGroup.position.y += pulse;
      // Look toward the player camera-ish position (roughly +Z / room center).
      this.eyeGroup.rotation.set(0.15 * Math.sin(t * 2.1), Math.sin(t * 3.7) * 0.65, 0);
      this.eyeGroup.scale.setScalar(1);
      return;
    }
    const ft = Math.max(0, t - fallFrom);
    const gravity = 4.4;
    const y = Math.max(0.07, palm.y - 0.5 * gravity * ft * ft + Math.abs(Math.sin(ft * 8.5)) * 0.24 * Math.exp(-ft * 2.3));
    const x = palm.x + ft * 0.34 * Math.exp(-ft * 0.25);
    const z = palm.z - ft * 0.18 * Math.exp(-ft * 0.2);
    this.eyeGroup.position.set(x, y, z);
    this.eyeGroup.rotation.set(ft * 7.2, ft * 4.4, ft * 9.5);
    this.eyeGroup.scale.setScalar(1);
  }

  private updateNanny(
    snapshot: NightShiftSnapshot,
    dt: number,
    cameraPos: Vector3,
    playerPos: { x: number; z: number },
    reducedMotion: boolean,
  ): void {
    const nanny = this.nanny;
    if (!nanny) return;
    const stage = snapshot.stage;
    const stageTime = snapshot.stageTime;
    let visible = true;
    let scale = 4.2;
    let x = 0;
    let z = 0;
    let y = 0.92;
    let rotX = Math.PI / 2;
    let rotY = 0;
    let rotZ = 0;
    let curl = 0.18;
    let spread = 1;
    let stepAmount = 0;

    if (stage === 'intro') {
      if (stageTime < 3) {
        visible = false;
      } else {
        const k = clamp01((stageTime - 3) / 6);
        const e = k * k * (3 - 2 * k);
        x = DOOR.hingeX + DOOR.width / 2 - 0.42 + e * 0.85;
        z = DOOR.z + 0.26 + e * 1.7;
        y = 0.34 + e * 0.66;
        rotX = Math.PI / 2 - (1 - e) * 0.55;
        rotY = 0.2;
        curl = 0.22 + (1 - e) * 0.4;
        stepAmount = e > 0.2 ? 0.45 : 0;
      }
    } else if (stage === 'lesson') {
      // The palm hangs over the player's head; if they fidget it leans in to fix their fringe.
      const lean = Math.min(1, snapshot.lessonMoveHold > 0 ? 1 : 0);
      scale = 3.4;
      x = playerPos.x + 0.04;
      z = playerPos.z - 0.2 - lean * 0.1;
      y = 2.55 - lean * 0.22 + Math.sin(stageTime * 1.2) * 0.02;
      rotX = Math.PI / 2;
      rotY = 0.18;
      curl = 0.12;
      spread = 1.12;
      stepAmount = lean * 0.12;
    } else if (stage === 'count') {
      const k = clamp01(stageTime / 6);
      const targetX = CRADLE.x + 0.35;
      const targetZ = CRADLE.z + 0.5;
      const fromX = playerPos.x + 0.1;
      const fromZ = playerPos.z - 0.2;
      x = MathUtils.lerp(fromX, targetX, k);
      z = MathUtils.lerp(fromZ, targetZ, k);
      y = 0.92 + Math.abs(Math.sin(stageTime * 5.4)) * 0.08;
      rotX = Math.PI / 2;
      rotY = Math.atan2(targetX - fromX, targetZ - fromZ);
      curl = 0.2;
      stepAmount = 0.55;
    } else if (stage === 'left' || stage === 'peg' || stage === 'clip' || stage === 'right') {
      const point = this.patrolLocation(stageTime);
      x = point.x;
      z = point.z;
      const warnOrCheck = point.phase === 'warn' || point.phase === 'check';
      y = 0.92 + Math.abs(Math.sin(stageTime * 5.7)) * 0.09 + (warnOrCheck ? 0.16 : 0);
      rotX = Math.PI / 2;
      rotY = point.yaw;
      curl = point.phase === 'check' ? 0.06 : 0.18;
      spread = point.phase === 'check' ? 1.25 : 1;
      stepAmount = point.phase === 'walk' ? 0.62 : 0.08;
      if (snapshot.covered) {
        if (reducedMotion) {
          // No lunge into the camera when reduced motion is requested.
          y = Math.min(y, 0.62);
          curl = 0.62;
          spread = 1.1;
          stepAmount = 0;
        } else {
          // She pins the player standing and drops the carpet over them.
          x = playerPos.x + 0.02;
          z = playerPos.z - 0.85;
          y = 1.22;
          rotX = Math.PI / 2 - 0.2;
          rotY = 0.1;
          scale = 3.6;
          curl = 0.04;
          spread = 1.35;
          stepAmount = 0;
        }
      }
    } else if (stage === 'audit') {
      // Nanny turns her open palm to the player; the cheap plastic eye sits in the fold.
      x = 0.62;
      y = 0.78;
      z = 0.42;
      scale = 2.9;
      rotX = -Math.PI / 2;
      rotY = 0;
      curl = stageTime > AUDIT_RECOUNT ? 0.04 : 0.18;
      spread = 1.28;
      stepAmount = 0.03;
      if (stageTime >= AUDIT_RECOUNT + AUDIT_GAZE + AUDIT_EYE - 0.1) {
        // Nanny slips under the table after the eye falls.
        const under = clamp01((stageTime - (AUDIT_RECOUNT + AUDIT_GAZE + AUDIT_EYE - 0.1)) / 0.6);
        y = MathUtils.lerp(0.78, 0.26, under);
        x = MathUtils.lerp(0.62, 0.18, under);
        z = MathUtils.lerp(0.42, TABLE.z + 0.18, under);
        scale = MathUtils.lerp(2.9, 1.35, under);
        curl = 0.72;
        if (under >= 0.99) visible = false;
      }
    } else if (stage === 'choice' || stage === 'knocks' || stage === 'hush') {
      visible = false;
    } else if (stage === 'secret') {
      visible = true;
      x = -0.75;
      z = 0.72;
      y = 0.35;
      rotX = Math.PI / 2;
      rotY = 0.1;
      rotZ = Math.PI / 2;
      scale = 3.7;
      curl = stageTime >= 4 ? 0.45 : 0.2;
      spread = 1;
      stepAmount = 0;
    } else {
      visible = false;
    }

    nanny.root.visible = visible;
    if (!visible) return;
    nanny.root.position.set(x, y, z);
    nanny.root.rotation.set(rotX, rotY, rotZ);
    nanny.root.scale.setScalar(scale);
    const phase = rotY;
    nanny.pose(curl, spread, this.nannyPhase, stepAmount, phase, 0.9);
    void cameraPos;
    void dt;
  }

  private nannyPhase = 0;

  private patrolLocation(stageTime: number): { x: number; z: number; yaw: number; phase: 'walk' | 'warn' | 'check' } {
    const cycle = PATROL_CYCLE;
    const leg = Math.floor(stageTime / cycle) % NIGHT_PATROL_POINTS.length;
    const local = stageTime % cycle;
    const a = NIGHT_PATROL_POINTS[leg];
    const b = NIGHT_PATROL_POINTS[(leg + 1) % NIGHT_PATROL_POINTS.length];
    if (local < 7) {
      const k = local / 7;
      const e = k * k * (3 - 2 * k);
      const x = MathUtils.lerp(a[0], b[0], e);
      const z = MathUtils.lerp(a[1], b[1], e);
      const yaw = Math.atan2(b[0] - a[0], b[1] - a[1]);
      return { x, z, yaw, phase: 'walk' };
    }
    const yaw = Math.atan2(b[0] - a[0], b[1] - a[1]);
    if (local < 7 + 1.5) return { x: b[0], z: b[1], yaw, phase: 'warn' };
    return { x: b[0], z: b[1], yaw, phase: 'check' };
  }

  private updateGloves(snapshot: NightShiftSnapshot, dt: number): void {
    const left = this.leftGlove;
    const right = this.rightGlove;
    if (!left || !right) return;
    const t = this.nannyPhase;
    const leftTarget = snapshot.leftOnBed
      ? this.tempV.set(TABLE.x - 0.2, TABLE.topY + 0.11, TABLE.z - 0.08)
      : this.tempV.set(-0.68, 0.96, -0.12);
    const rightTarget = snapshot.rightOnBed
      ? this.tempV2.set(TABLE.x + 0.2, TABLE.topY + 0.11, TABLE.z - 0.08)
      : this.tempV2.set(0.68, 0.96, -0.12);
    const k = 1 - Math.exp(-Math.max(0.001, dt) * 7);
    left.root.position.lerp(leftTarget, k);
    right.root.position.lerp(rightTarget, k);
    if (snapshot.leftOnBed) {
      left.root.rotation.set(-0.14, 0.22, 0.06 + Math.sin(t * 1.3) * 0.018);
    } else {
      left.root.rotation.set(0.15, 0.45, 0.4);
    }
    if (snapshot.rightOnBed) {
      right.root.rotation.set(-0.14, -0.22, -0.06 - Math.sin(t * 1.3 + 1.4) * 0.018);
    } else {
      right.root.rotation.set(0.15, -0.45, -0.4);
    }
    const snore = snapshot.leftOnBed && snapshot.rightOnBed ? 0.05 : 0;
    left.pose(snapshot.leftOnBed ? 0.26 + Math.sin(t * 1.5) * snore : 0.36, 1, t, 0, 0, 0.5);
    right.pose(snapshot.rightOnBed ? 0.26 + Math.sin(t * 1.5 + Math.PI) * snore : 0.36, 1, t + 2.1, 0, 1.4, 0.5);
    // Bitter hush: the right glove starts to wake and crawl slightly.
    if (snapshot.stage === 'hush' && this.variant === 'bitter' && snapshot.rightOnBed) {
      const wake = clamp01(snapshot.hushTime / 2);
      right.root.position.x += Math.sin(t * 9) * 0.015 * wake;
      right.root.position.y += Math.abs(Math.sin(t * 7)) * 0.035 * wake;
      right.pose(0.08 + wake * 0.1, 1.1, t, 0.25 * wake, 0.4, 0.9);
    }
    // Clip on the left glove cuff.
    const clip = this.group.getObjectByName('Night_Cuff_Clip') as Mesh | undefined;
    if (clip) clip.visible = snapshot.clipApplied;
  }

  private buildClipMesh(): void {
    if (this.group.getObjectByName('Night_Cuff_Clip')) return;
    const clip = new Group();
    clip.name = 'Night_Cuff_Clip';
    const wood = new MeshStandardMaterial({ color: 0xc59a58, roughness: 0.7 });
    const a = new Mesh(new BoxGeometry(0.018, 0.11, 0.014), wood);
    const b = new Mesh(new BoxGeometry(0.018, 0.11, 0.014), wood);
    b.position.x = 0.018;
    const spring = new Mesh(new CylinderGeometry(0.01, 0.01, 0.026, 8), new MeshStandardMaterial({ color: 0xa9adb0, metalness: 0.8 }));
    spring.rotation.z = Math.PI / 2;
    clip.add(a, b, spring);
    clip.position.set(0, 0.04, -0.09);
    const left = this.leftGlove;
    if (left) {
      clip.position.set(0.05, 0.06, -0.1);
      left.root.add(clip as unknown as Mesh);
    } else {
      this.group.add(clip);
    }
    clip.visible = false;
  }

  private updateRugs(snapshot: NightShiftSnapshot, cameraPos: Vector3, cameraQuat: Quaternion): void {
    for (const rug of this.rugs) {
      rug.visible = snapshot.covered;
      if (!snapshot.covered) continue;
      const forward = this.tempV.set(0, 0, -1).applyQuaternion(cameraQuat);
      const up = this.tempV2.set(0, 1, 0).applyQuaternion(cameraQuat);
      rug.position.copy(cameraPos).addScaledVector(forward, 1.55).addScaledVector(up, -0.08);
      rug.quaternion.copy(cameraQuat);
      rug.rotateY(Math.PI);
    }
  }

  private updatePortal(snapshot: NightShiftSnapshot, time: number): void {
    const showLanding = (snapshot.stage === 'landing' || snapshot.stage === 'done') && !snapshot.peepholePending;
    this.portalGroup.visible = showLanding;
    this.warmGroup.visible = showLanding && this.variant === 'warm';
    this.bitterGroup.visible = showLanding && this.variant === 'bitter';
    if (!showLanding) {
      this.portalLight.intensity = 0;
      return;
    }
    this.portalLight.intensity = 2.2 + Math.sin(time * 2.3) * 0.12;
    if (this.variant === 'warm') {
      const finger = this.warmGroup.getObjectByName('Night_Warm_Lift_Finger');
      if (finger) {
        const press = Math.max(0, Math.sin((snapshot.landingTimer % 3.1) * 1.8));
        finger.position.x = DOOR.hingeX + 0.43 - press * 0.05;
        finger.position.y = 1.43 - press * 0.04;
      }
    }
  }

  private updateSecret(snapshot: NightShiftSnapshot, dt: number): void {
    const show = snapshot.stage === 'secret' || (snapshot.stage === 'done' && snapshot.outcome === 'secret');
    this.secretGroup.visible = show;
    if (this.secondHand) {
      this.secondHand.root.visible = show && snapshot.secretTime >= 4;
    }
    const t = snapshot.secretTime;
    if (show) {
      this.secretSecondHandCover.visible = t >= 4;
      const coverK = clamp01((t - 4) / 2);
      this.secretSecondHandCover.position.set(
        MathUtils.lerp(-0.35, -0.75, coverK),
        MathUtils.lerp(0.6, 0.06, coverK),
        0.72,
      );
      this.secretSecondHandCover.rotation.z = Math.sin(t * 1.7) * 0.02;
      this.secretReceipt.visible = t >= 8;
      if (this.secondHand) {
        const enter = clamp01((t - 4) / 2);
        this.secondHand.root.position.set(
          MathUtils.lerp(DOOR.hingeX + 0.3, -0.15, enter),
          0.95,
          MathUtils.lerp(DOOR.z + 0.4, 0.58, enter),
        );
        this.secondHand.root.rotation.set(Math.PI / 2, 0.4, 0.1);
        this.secondHand.pose(0.25, 0.8, t, 0.08, 0.6);
      }
      if (this.pupsRoot) {
        const sit = clamp01((t - 9.4) / 1.2);
        this.pupsRoot.rotation.x = -sit * 0.85;
        this.pupsRoot.position.y = MathUtils.lerp(CRADLE_POSITION.y, CRADLE_POSITION.y + 0.12, sit);
      }
    } else if (this.pupsRoot) {
      // Restore Pups after non-secret outcomes / stop is handled by Game reset; avoid stuck offsets.
    }
    void dt;
  }

  private updateReceiptTexture(snapshot: NightShiftSnapshot): void {
    if (this.prevStage === snapshot.stage) return;
    this.paintReceipt(snapshot.stage === 'choice' || snapshot.stage === 'secret');
  }

  update(
    snapshot: NightShiftSnapshot,
    camera: Object3D,
    dt: number,
    options: { xrActive: boolean; reducedMotion: boolean; playerPos?: { x: number; z: number } },
  ): void {
    if (!this.visible) return;
    const cameraPos = camera.getWorldPosition(new Vector3());
    const cameraQuat = camera.getWorldQuaternion(new Quaternion());
    this.nannyPhase += dt;
    this.updateReceiptTexture(snapshot);
    const showBed = snapshot.stage !== 'intro' && snapshot.stage !== 'lesson' && snapshot.stage !== 'count' && snapshot.stage !== 'done';
    this.bedGroup.visible = showBed && snapshot.stage !== 'landing';
    this.receiptGroup.visible = showBed && snapshot.stage !== 'landing' && snapshot.stage !== 'secret';
    this.pegGroup.visible = !snapshot.pegTaken && snapshot.stage !== 'landing' && snapshot.stage !== 'secret' && snapshot.stage !== 'done';
    this.outlineLeft.visible = !snapshot.leftOnBed;
    this.outlineRight.visible = !snapshot.rightOnBed;
    this.labelLeft.visible = !snapshot.leftOnBed && snapshot.stage === 'left';
    this.labelRight.visible = !snapshot.rightOnBed && snapshot.stage === 'right';
    this.receiptLabel.visible = snapshot.stage === 'receipt' || snapshot.stage === 'choice';
    this.receiptMesh.visible = snapshot.stage !== 'landing' && snapshot.stage !== 'done' && snapshot.stage !== 'secret';
    if (this.receiptLabel) {
      this.receiptLabel.material.map && (this.receiptLabel.material.opacity = snapshot.stage === 'receipt' ? 0.95 : 0.55);
    }
    const nailOn = snapshot.stage === 'intro' && snapshot.stageTime >= 3;
    this.nailGroup.visible = nailOn;
    this.nailLight.intensity = nailOn ? 1.5 : 0;
    if (nailOn) {
      const beckon = Math.sin((snapshot.stageTime - 3) * 3.8);
      this.nailGroup.position.y = 1.36 + Math.sin(snapshot.stageTime * 3.2) * 0.016;
      this.nailGroup.rotation.z = beckon * 0.16;
      this.nailGroup.rotation.x = Math.sin((snapshot.stageTime - 3) * 2.1) * 0.05;
    }
    const formulaOn = (snapshot.stage === 'count' && snapshot.stageTime >= 4.2) || snapshot.stage === 'receipt';
    this.formulaProjection.visible = formulaOn;
    if (formulaOn) {
      const flicker = snapshot.stage === 'count' ? 0.82 + 0.18 * Math.sin(this.nannyPhase * 9) : 0.92;
      (this.formulaProjection.material as MeshBasicMaterial).opacity = flicker;
    }

    // Pups acting on top of the sleep clip: one eye during the count, a point at the peg, a shush.
    const winkOnCount = snapshot.stage === 'count' && snapshot.stageTime >= 4.2;
    const winkHold = ['receipt', 'left', 'peg', 'clip', 'right'].includes(snapshot.stage);
    const wink = snapshot.covered ? 0 : winkOnCount ? clamp01((snapshot.stageTime - 4.2) / 0.3) : winkHold ? 1 : 0;
    const point = snapshot.stage === 'peg' ? clamp01((snapshot.stageTime - 0.1) / 0.45) : 0;
    const shush = snapshot.stage === 'hush' && this.variant === 'warm' ? clamp01((snapshot.stageTime + 0.05) / 0.35) : 0;
    this.pups?.setNightOverlay({ wink, point, shush });
    if (snapshot.leftOnBed || snapshot.rightOnBed || snapshot.stage === 'hush') {
      this.buildClipMesh();
    }
    this.updateNanny(snapshot, dt, cameraPos, options.playerPos ?? { x: 0, z: 0 }, options.reducedMotion);
    this.updateGloves(snapshot, dt);
    this.updateEye(snapshot);
    this.updateRugs(snapshot, cameraPos, cameraQuat);
    this.updatePortal(snapshot, this.nannyPhase);
    this.updateSecret(snapshot, dt);
    this.secretGroup.visible = snapshot.stage === 'secret' || (snapshot.stage === 'done' && snapshot.outcome === 'secret');
    if (snapshot.covered) {
      for (const rug of this.rugs) {
        if (snapshot.stage === 'hush') {
          // Keep the full-screen rug for the hush warning rollback as well.
          rug.visible = true;
        }
      }
    }
    if (snapshot.stage !== 'secret') {
      this.restorePups();
    } else if (this.pupsRoot) {
      this.pupsRoot.visible = true;
    }
    if (options.xrActive) {
      this.updateXrUi(snapshot, cameraPos, cameraQuat);
    } else {
      this.xrRoot.visible = false;
    }
    this.prevStage = snapshot.stage;
    this.prevCovered = snapshot.covered;
    this.reducedMotion = options.reducedMotion;
  }

  private reducedMotion = false;

  private updateXrUi(snapshot: NightShiftSnapshot, cameraPos: Vector3, cameraQuat: Quaternion): void {
    this.xrRoot.visible = true;
    const forward = new Vector3(0, 0, -1).applyQuaternion(cameraQuat);
    const up = new Vector3(0, 1, 0).applyQuaternion(cameraQuat);
    this.xrRoot.position.copy(cameraPos).addScaledVector(forward, 1.22).addScaledVector(up, 0.02);
    this.xrRoot.quaternion.copy(cameraQuat);
    this.xrPanel.position.set(0, 0.25, 0);
    this.xrButtonGroup.position.set(0, -0.26, 0);

    const actions = this.xrActionTargets(snapshot);
    const key = `${snapshot.stage}|${snapshot.covered}|${snapshot.receiptOpen}|${actions.join(',')}|${snapshot.outcome}|${snapshot.stageTime < 1 ? 0 : 1}`;
    if (key !== this.xrKey) {
      this.xrKey = key;
      this.rebuildXrButtons(actions);
    }
    const panelText = this.xrPanelContent(snapshot);
    if (panelText !== this.xrPanelText) {
      this.xrPanelText = panelText;
      this.paintXrPanel(panelText);
    }
    this.xrButtonGroup.visible = actions.length > 0;
  }

  private xrActionTargets(snapshot: NightShiftSnapshot): Array<{ target: NightTarget | 'restart'; label: string }> {
    if (snapshot.outcome) return [{ target: 'restart', label: 'Начать заново' }];
    return snapshot.availableTargets.map((target) => ({ target, label: NIGHT_ACTION_LABELS[target] }));
  }

  private rebuildXrButtons(actions: Array<{ target: NightTarget | 'restart'; label: string }>): void {
    while (this.xrButtonGroup.children.length > 0) {
      const child = this.xrButtonGroup.children[0];
      this.xrButtonGroup.remove(child);
      const mesh = child as Mesh;
      const mat = mesh.material as MeshBasicMaterial;
      mat.map?.dispose();
      mat.dispose();
      mesh.geometry.dispose();
    }
    this.xrButtons = [];
    const count = actions.length;
    const buttonW = count > 1 ? 0.5 : 0.64;
    const buttonH = 0.18;
    const gap = 0.045;
    const total = count * buttonW + Math.max(0, count - 1) * gap;
    actions.forEach((action, index) => {
      const texture = makeTexture(512, 144, (ctx) => {
        ctx.fillStyle = '#1a1712';
        ctx.fillRect(0, 0, 512, 144);
        ctx.strokeStyle = '#d7a05a';
        ctx.lineWidth = 6;
        ctx.strokeRect(6, 6, 500, 132);
        ctx.fillStyle = '#f6e8cc';
        ctx.font = '600 38px Oswald, Arial, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(action.label, 256, 73, 470);
      });
      const mesh = new Mesh(
        new PlaneGeometry(buttonW, buttonH),
        new MeshBasicMaterial({ map: texture ?? undefined, transparent: true, depthTest: false, toneMapped: false }),
      );
      mesh.position.set(-total / 2 + buttonW / 2 + index * (buttonW + gap), 0, 0);
      mesh.renderOrder = 970;
      mesh.userData.nightTarget = action.target;
      mesh.userData.nightButton = true;
      this.xrButtonGroup.add(mesh);
      this.xrButtons.push({ mesh, target: action.target, label: action.label });
    });
  }

  private xrPanelContent(snapshot: NightShiftSnapshot): string {
    if (snapshot.outcome) {
      const copy = nightOutcomeCopy(snapshot.outcome);
      return `${copy.kicker}\n${copy.title}\n${copy.text}\n${copy.afterword}`;
    }
    if (snapshot.covered) return 'Вам удобно\nКовёр накрыл тебя. Нажми «Сбросить ковёр» или «Действие».';
    if (snapshot.receiptOpen) {
      return `ЧЕК\n${NIGHT_RECEIPT_TEXT}\n\nЗакрой чек кнопкой или триггером.`;
    }
    if (snapshot.stage === 'secret') {
      return `А ТЫ?\n${snapshot.subtitle || 'Няня перечитывает последнюю строку.'}`;
    }
    if (snapshot.stage === 'hush' && snapshot.hushWarning) {
      return `${snapshot.hint}\n${snapshot.subtitle}\nНе двигайся ещё ${Math.max(0, 2 - snapshot.hushTime).toFixed(1)} с`;
    }
    const lines = [snapshot.hint || 'Тихий час для всех'];
    if (snapshot.subtitle) lines.push(snapshot.subtitle);
    if (snapshot.knocks > 0) lines.push(`Стуков: ${snapshot.knocks} / 3`);
    if (snapshot.covered) lines.push('Вам удобно');
    return lines.join('\n');
  }

  private paintXrPanel(text: string): void {
    if (!this.xrPanelCanvas) return;
    const ctx = this.xrPanelCanvas.getContext('2d');
    if (!ctx) return;
    const w = this.xrPanelCanvas.width;
    const h = this.xrPanelCanvas.height;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(12, 12, 10, 0.92)';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#d7a05a';
    ctx.lineWidth = 5;
    ctx.strokeRect(5, 5, w - 10, h - 10);
    ctx.fillStyle = '#edbb76';
    ctx.font = '600 36px Oswald, Arial, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText('ТИХИЙ ЧАС ДЛЯ ВСЕХ', 54, 44);
    ctx.fillStyle = '#f5e9d4';
    const lines = text.split('\n');
    let y = 118;
    let size = 32;
    for (const raw of lines) {
      const words = raw.split(' ');
      let line = '';
      ctx.font = `${size}px "PT Serif", Arial, serif`;
      for (const word of words) {
        const candidate = line ? `${line} ${word}` : word;
        if (ctx.measureText(candidate).width > w - 108) {
          ctx.fillText(line, 54, y);
          y += size + 14;
          line = word;
        } else {
          line = candidate;
        }
      }
      if (line) {
        ctx.fillText(line, 54, y);
        y += size + 10;
      }
      if (y > h - 70) {
        size = Math.max(18, size - 4);
        y = Math.min(y, h - 80);
      }
    }
    if (this.xrPanelTexture) this.xrPanelTexture.needsUpdate = true;
  }

  /** Raycast the XR world buttons (target ray or tracked-hand point). */
  pickXrButton(raycaster: Raycaster, handPoint?: Vector3): NightTarget | 'restart' | null {
    if (!this.xrRoot.visible || !this.xrButtonGroup.visible) return null;
    this.xrRoot.updateMatrixWorld(true);
    if (handPoint) {
      let best: { target: NightTarget | 'restart'; dist: number } | null = null;
      for (const button of this.xrButtons) {
        const p = button.mesh.getWorldPosition(new Vector3());
        const dist = p.distanceTo(handPoint);
        if (dist <= 0.3 && (!best || dist < best.dist)) best = { target: button.target, dist };
      }
      return best?.target ?? null;
    }
    const hits = raycaster.intersectObjects(
      this.xrButtons.map((b) => b.mesh),
      false,
    );
    const hit = hits[0];
    if (!hit) return null;
    return (hit.object.userData.nightTarget as NightTarget | 'restart') ?? null;
  }

  /** World-space centre of an XR button (debug/tests and projection helpers). */
  xrButtonPosition(target: NightTarget | 'restart'): Vector3 | null {
    if (!this.xrRoot.visible || !this.xrButtonGroup.visible) return null;
    const button = this.xrButtons.find((b) => b.target === target);
    if (!button) return null;
    this.xrRoot.updateMatrixWorld(true);
    return button.mesh.getWorldPosition(new Vector3());
  }

  /** World target ray picking with an enlarged hit radius. */
  pickWorldTarget(raycaster: Raycaster, snapshot: NightShiftSnapshot, handPoint?: Vector3): NightTarget | null {
    const targets = snapshot.availableTargets.filter((t) => t !== 'receipt-close' && t !== 'cover');
    if (targets.length === 0) return null;
    if (handPoint) {
      let best: { target: NightTarget; dist: number } | null = null;
      for (const target of targets) {
        const pos = this.targetPosition(target);
        const d = pos.distanceTo(handPoint);
        if (d <= 0.36 && (!best || d < best.dist)) best = { target, dist: d };
      }
      return best?.target ?? null;
    }
    let best: { target: NightTarget; dist: number } | null = null;
    for (const target of targets) {
      const pos = this.targetPosition(target);
      const delta = pos.clone().sub(raycaster.ray.origin);
      const along = delta.dot(raycaster.ray.direction);
      if (along < 0.25 || along > 3.8) continue;
      const closest = raycaster.ray.origin.clone().addScaledVector(raycaster.ray.direction, along);
      const perp = closest.distanceTo(pos);
      if (perp <= 0.28 && (!best || along < best.dist)) best = { target, dist: along };
    }
    return best?.target ?? null;
  }

  targetPosition(target: NightTarget): Vector3 {
    if (target === 'receipt-close' || target === 'cover') return new Vector3();
    const pos = new Vector3(...NIGHT_TARGET_WORLD[target]);
    if (target === 'left-cuff' && this.leftGlove?.root.visible) {
      this.leftGlove.root.getWorldPosition(pos);
      pos.y += 0.05;
    }
    return pos;
  }

  coveredVisible(): boolean {
    return this.rugs.some((r) => r.visible);
  }

  debugState(): Record<string, unknown> {
    return {
      visible: this.visible,
      handsAttached: this.handsAttached,
      sharedBones: this.sharedBones,
      nannyVisible: this.nanny?.root.visible ?? false,
      leftVisible: this.leftGlove?.root.visible ?? false,
      rightVisible: this.rightGlove?.root.visible ?? false,
      secondHandVisible: this.secondHand?.root.visible ?? false,
      eyeVisible: this.eyeGroup.visible,
      nailVisible: this.nailGroup.visible,
      portalVisible: this.portalGroup.visible,
      secretVisible: this.secretGroup.visible,
      xrVisible: this.xrRoot.visible,
      xrButtons: this.xrButtons.map((b) => b.label),
      targets: {
        receipt: this.targetPosition('receipt').toArray(),
        'left-hand': this.targetPosition('left-hand').toArray(),
        peg: this.targetPosition('peg').toArray(),
        'left-cuff': this.targetPosition('left-cuff').toArray(),
        'right-hand': this.targetPosition('right-hand').toArray(),
        door: this.targetPosition('door').toArray(),
        knock: this.targetPosition('knock').toArray(),
        secret: this.targetPosition('secret').toArray(),
      },
      clipVisible: Boolean(this.group.getObjectByName('Night_Cuff_Clip')?.visible),
      bedVisible: this.bedGroup.visible,
      receiptVisible: this.receiptMesh.visible,
      pegVisible: this.pegGroup.visible,
      rugVisible: this.coveredVisible(),
      nannyPosition: this.nanny?.root.position.toArray() ?? null,
      boneOwners: this.cloneBoneOwners.size,
      reducedMotion: this.reducedMotion,
      pupsVisible: this.pupsRoot?.visible ?? false,
    };
  }
}
