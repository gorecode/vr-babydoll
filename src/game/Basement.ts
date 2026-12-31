import {
  AdditiveBlending,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  CircleGeometry,
  Color,
  ConeGeometry,
  DirectionalLight,
  DoubleSide,
  Group,
  HemisphereLight,
  Intersection,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Object3D,
  PlaneGeometry,
  PointLight,
  Points,
  PointsMaterial,
  Raycaster,
  RingGeometry,
  ShaderMaterial,
  SphereGeometry,
  SpotLight,
  Sprite,
  SpriteMaterial,
  Vector3,
} from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRAWING, paintChildDrawing } from './logic';
import { LoadProgress, loadGltf } from './loadProgress';
import { CRADLE, DOOR, ROOM, TABLE } from './world';

export interface NoteMarker {
  id: string;
  mesh: Mesh;
  glow: Sprite;
  collected: boolean;
}

export interface RadioMarker {
  id: 'radio';
  group: Group;
  meshes: Mesh[];
  glow: Sprite;
  ledMat: MeshStandardMaterial;
  active: boolean;
}

export interface DrawingMarker {
  id: 'drawing';
  mesh: Mesh;
  glow: Sprite;
  collected: boolean;
}

const RADIO_POS = new Vector3(1.35, 0.462, 1.0);
const RADIO_YAW = -0.82;
const DRAWING_POS = new Vector3(0.27, 0.846, 0.24);

const LAMP_POS = new Vector3(0, 2.15, -0.35);
const LAMP_FOCUS = new Vector3(0, 0.86, -0.35);

function makeRadialTexture(inner: string, outer: string, size = 128): CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, inner);
  g.addColorStop(0.45, outer);
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new CanvasTexture(c);
  tex.colorSpace = 'srgb';
  return tex;
}

function makeDoorGlowTexture(): CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const w = 96;
  const h = 192;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  const g = ctx.createRadialGradient(w * 0.5, h * 0.42, 4, w * 0.5, h * 0.5, h * 0.62);
  g.addColorStop(0, '#ffe3b8');
  g.addColorStop(0.45, '#e8b277');
  g.addColorStop(0.8, '#9c6438');
  g.addColorStop(1, '#4a2c16');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  const tex = new CanvasTexture(c);
  tex.colorSpace = 'srgb';
  return tex;
}

function makeDustSprite(): CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const s = 32;
  const c = document.createElement('canvas');
  c.width = c.height = s;
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  const g = ctx.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  g.addColorStop(0, 'rgba(255,244,224,1)');
  g.addColorStop(0.35, 'rgba(255,238,210,0.55)');
  g.addColorStop(1, 'rgba(255,238,210,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, s, s);
  const tex = new CanvasTexture(c);
  tex.colorSpace = 'srgb';
  return tex;
}

function makeNoteTexture(roman: string): CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const w = 256;
  const h = 352;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  const bg = ctx.createLinearGradient(0, 0, w, h);
  bg.addColorStop(0, '#e8dbbd');
  bg.addColorStop(0.55, '#d9c9a4');
  bg.addColorStop(1, '#c4b189');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);
  for (let i = 0; i < 16; i += 1) {
    const x = (i * 97) % w;
    const y = (i * 53 + 31) % h;
    const r = 18 + ((i * 29) % 42);
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, i % 2 ? 'rgba(92,68,34,0.16)' : 'rgba(255,248,225,0.18)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  ctx.strokeStyle = 'rgba(72,56,34,0.17)';
  ctx.lineWidth = 1;
  for (let y = 108; y < h - 30; y += 23) {
    ctx.beginPath();
    ctx.moveTo(26, y);
    ctx.lineTo(w - 24, y + ((y * 7) % 5) - 2);
    ctx.stroke();
  }
  // Pseudo-handwriting strokes; the readable text is opened in the note modal.
  ctx.strokeStyle = 'rgba(38,30,22,0.72)';
  ctx.lineWidth = 2.1;
  ctx.lineCap = 'round';
  let seed = roman.charCodeAt(0) * 91 + 17;
  const rnd = (): number => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff;
  };
  for (let line = 0; line < 8; line += 1) {
    const y = 115 + line * 23 + (rnd() - 0.5) * 2;
    const endX = line === 7 ? 112 + rnd() * 40 : w - 30 - rnd() * 28;
    let x = 28 + rnd() * 8;
    ctx.beginPath();
    ctx.moveTo(x, y);
    while (x < endX) {
      const dx = 5 + rnd() * 11;
      ctx.quadraticCurveTo(x + dx * 0.5, y - 5 - rnd() * 5, x + dx, y + (rnd() - 0.5) * 2);
      x += dx;
      if (rnd() < 0.17) {
        ctx.moveTo(x + 4, y);
        x += 4;
      }
    }
    ctx.stroke();
  }
  ctx.fillStyle = 'rgba(120,40,28,0.9)';
  ctx.font = '700 42px Georgia, serif';
  ctx.textAlign = 'center';
  ctx.fillText(roman, w / 2, 62);
  ctx.strokeStyle = 'rgba(120,40,28,0.6)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(w / 2 - 34, 78);
  ctx.lineTo(w / 2 + 34, 78);
  ctx.stroke();
  const tex = new CanvasTexture(c);
  tex.colorSpace = 'srgb';
  return tex;
}

function makeDrawingTexture(): CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 640;
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  paintChildDrawing(ctx, c.width, c.height);
  const tex = new CanvasTexture(c);
  tex.colorSpace = 'srgb';
  return tex;
}

/** Procedural + GLB basement, lights, notes, lamp, door and atmosphere. */
export class Basement {
  readonly root = new Group();
  readonly notes: NoteMarker[] = [];
  usingFallback = false;
  loaded = false;
  private radio: RadioMarker | null = null;
  private drawing: DrawingMarker | null = null;
  private readonly loreHits: Intersection<Object3D>[] = [];

  private gltfRoot: Object3D | null = null;
  private lampBulb: Object3D | null = null;
  private doorNode: Object3D | null = null;
  private doorBaseRotationY = 0;
  private doorOpenTarget = 0;
  private doorOpenProgress = 0;

  private spot: SpotLight | null = null;
  private lampPoint: PointLight | null = null;
  private hemi: HemisphereLight | null = null;
  private fillDir: DirectionalLight | null = null;
  private cradleFill: PointLight | null = null;
  private doorLight: PointLight | null = null;
  private doorGlow: Mesh | null = null;
  private coneMat: ShaderMaterial | null = null;
  private dust: Points | null = null;
  private dustBase: Float32Array | null = null;
  private dustSpeeds: Float32Array | null = null;
  private dustPos: BufferAttribute | null = null;
  private readonly pickableNoteMeshes: Mesh[] = [];
  private readonly noteHits: Intersection<Object3D>[] = [];
  private cradleHighlight: Mesh | null = null;
  private cradleHighlightMat: MeshBasicMaterial | null = null;
  private cradleHighlightVisible = false;

  private bulbMaterials: Array<{ mat: MeshStandardMaterial; baseIntensity: number }> = [];
  private lampLevel = 1;
  private burst = 0;
  private flickerValue = 1;
  private reducedMotion = false;
  private shadowMapSize = 2048;
  private highQuality = true;
  private shadowsEnabled = true;

  async load(url: string, onProgress?: LoadProgress): Promise<void> {
    try {
      const gltf = await loadGltf(new GLTFLoader(), url, onProgress);
      this.gltfRoot = gltf.scene;
      this.root.add(gltf.scene);
      this.prepareMeshes(gltf.scene);
      this.findNodes(gltf.scene);
      this.usingFallback = false;
    } catch (error) {
      console.warn('[Basement] GLB failed to load, using procedural fallback:', error);
      this.buildFallback();
      this.usingFallback = true;
    }
    this.setupLights();
    this.setupAtmosphere();
    this.setupCradleHighlight();
    this.setupNotes();
    this.setupStoryProps();
    this.loaded = true;
  }

  private prepareMeshes(root: Object3D): void {
    root.traverse((o) => {
      const mesh = o as Mesh;
      if (!mesh.isMesh) return;
      const lower = mesh.name.toLowerCase();
      const structural = lower.includes('floor') || lower.includes('ceiling') || lower.includes('wall');
      mesh.castShadow = !structural;
      mesh.receiveShadow = true;
    });
  }

  private findNodes(root: Object3D): void {
    this.lampBulb = root.getObjectByName('Lamp_Bulb') ?? null;
    this.doorNode = root.getObjectByName('Door') ?? null;
    if (this.doorNode) this.doorBaseRotationY = this.doorNode.rotation.y;
    this.bulbMaterials = [];
    if (this.lampBulb) {
      const mats = new Set<MeshStandardMaterial>();
      this.lampBulb.traverse((o) => {
        const mesh = o as Mesh;
        const m = mesh.material;
        if (m && !Array.isArray(m) && (m as MeshStandardMaterial).isMeshStandardMaterial) {
          mats.add(m as MeshStandardMaterial);
        }
      });
      for (const mat of mats) {
        mat.emissive = new Color(0xffc27a);
        mat.emissiveIntensity = 2.8;
        this.bulbMaterials.push({ mat, baseIntensity: 2.8 });
      }
    }
    if (this.bulbMaterials.length === 0) {
      const bulb = new Mesh(
        new SphereGeometry(0.045, 16, 12),
        new MeshStandardMaterial({ color: 0xffe3b0, emissive: 0xffc27a, emissiveIntensity: 2.8, roughness: 0.3 }),
      );
      bulb.position.copy(LAMP_POS);
      this.root.add(bulb);
      const mat = bulb.material as MeshStandardMaterial;
      this.bulbMaterials.push({ mat, baseIntensity: 2.8 });
    }
  }

  private buildFallback(): void {
    const concrete = new MeshStandardMaterial({ color: 0x5a5c55, roughness: 0.95 });
    const concreteDark = new MeshStandardMaterial({ color: 0x3c3f3a, roughness: 0.96 });
    const wood = new MeshStandardMaterial({ color: 0x5a4632, roughness: 0.85 });
    const rust = new MeshStandardMaterial({ color: 0x6d4a35, roughness: 0.8, metalness: 0.3 });
    const room = new Group();
    room.name = 'FallbackBasement';
    const W = 9;
    const D = 7.6;
    const H = 2.8;
    const addBox = (
      parent: Object3D,
      name: string,
      size: [number, number, number],
      pos: [number, number, number],
      mat: MeshStandardMaterial,
    ): Mesh => {
      const mesh = new Mesh(new BoxGeometry(...size), mat);
      mesh.name = name;
      mesh.position.set(...pos);
      mesh.receiveShadow = true;
      mesh.castShadow = true;
      parent.add(mesh);
      return mesh;
    };
    addBox(room, 'Floor', [W, 0.1, D], [0, -0.05, 0], concreteDark);
    addBox(room, 'Ceiling', [W, 0.1, D], [0, H + 0.05, 0], concreteDark);
    addBox(room, 'Wall_Back', [W, H, 0.12], [0, H / 2, -D / 2 - 0.06], concrete);
    addBox(room, 'Wall_Front', [W, H, 0.12], [0, H / 2, D / 2 + 0.06], concrete);
    addBox(room, 'Wall_Left', [0.12, H, D], [-W / 2 - 0.06, H / 2, 0], concrete);
    addBox(room, 'Wall_Right', [0.12, H, D], [W / 2 + 0.06, H / 2, 0], concrete);

    const table = new Group();
    table.name = 'Table';
    addBox(table, 'Table_Top', [TABLE.width, 0.055, TABLE.depth], [TABLE.x, TABLE.topY - 0.0275, TABLE.z], wood);
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        addBox(
          table,
          `TableLeg_${sx}_${sz}`,
          [0.055, TABLE.topY - 0.055, 0.055],
          [TABLE.x + sx * 0.4, (TABLE.topY - 0.055) / 2, TABLE.z + sz * 0.68],
          rust,
        );
      }
    }
    room.add(table);

    const cradle = new Group();
    cradle.name = 'Cradle';
    const cx = CRADLE.x;
    const cz = CRADLE.z;
    const bottomY = CRADLE.bedY - 0.08;
    addBox(cradle, 'Cradle_Bottom', [0.74, 0.05, 0.88], [cx, bottomY, cz], wood);
    addBox(cradle, 'Cradle_SideL', [0.045, 0.36, 0.9], [cx - 0.37, bottomY + 0.18, cz], wood);
    addBox(cradle, 'Cradle_SideR', [0.045, 0.36, 0.9], [cx + 0.37, bottomY + 0.18, cz], wood);
    addBox(cradle, 'Cradle_Foot', [0.76, 0.4, 0.045], [cx, bottomY + 0.2, cz + 0.45], wood);
    addBox(cradle, 'Cradle_Head', [0.76, 0.46, 0.045], [cx, bottomY + 0.23, cz - 0.45], wood);
    addBox(
      cradle,
      'Cradle_Blanket',
      [0.64, 0.04, 0.78],
      [cx, CRADLE.bedY - 0.02, cz],
      new MeshStandardMaterial({ color: 0x6d5f55, roughness: 0.98 }),
    );
    room.add(cradle);

    addBox(room, 'DoorFrame_L', [0.1, DOOR.height + 0.1, 0.16], [DOOR.hingeX - 0.05, (DOOR.height + 0.1) / 2, DOOR.z], wood);
    addBox(room, 'DoorFrame_R', [0.1, DOOR.height + 0.1, 0.16], [DOOR.hingeX + DOOR.width + 0.05, (DOOR.height + 0.1) / 2, DOOR.z], wood);
    addBox(room, 'DoorFrame_T', [DOOR.width + 0.2, 0.1, 0.16], [DOOR.hingeX + DOOR.width / 2, DOOR.height + 0.05, DOOR.z], wood);
    const doorPivot = new Group();
    doorPivot.name = 'Door';
    doorPivot.position.set(DOOR.hingeX, 0, DOOR.z + 0.03);
    const panel = new Mesh(
      new BoxGeometry(DOOR.width - 0.03, DOOR.height, 0.05),
      new MeshStandardMaterial({ color: 0x4e5a52, roughness: 0.85 }),
    );
    panel.position.set(DOOR.width / 2, DOOR.height / 2, 0);
    panel.castShadow = true;
    panel.receiveShadow = true;
    doorPivot.add(panel);
    const handle = new Mesh(new SphereGeometry(0.035, 10, 8), rust);
    handle.position.set(DOOR.width - 0.13, 1.0, 0.05);
    doorPivot.add(handle);
    room.add(doorPivot);

    const bulb = new Mesh(new SphereGeometry(0.05, 16, 12), new MeshStandardMaterial({ color: 0xffe6bd, roughness: 0.3 }));
    bulb.name = 'Lamp_Bulb';
    bulb.position.copy(LAMP_POS);
    room.add(bulb);
    addBox(
      room,
      'Lamp_Cord',
      [0.012, H - LAMP_POS.y, 0.012],
      [LAMP_POS.x, (H + LAMP_POS.y) / 2, LAMP_POS.z],
      new MeshStandardMaterial({ color: 0x1c1c1b, roughness: 0.8 }),
    );

    addBox(room, 'Shelf', [0.32, 1.8, 2.2], [-4.15, 0.9, -1.9], wood);
    for (let i = 0; i < 6; i += 1) {
      const jar = new Mesh(
        new SphereGeometry(0.07, 10, 8),
        new MeshStandardMaterial({ color: i % 2 ? 0x5c6c58 : 0x746044, roughness: 0.5 }),
      );
      jar.position.set(-3.95, 0.65 + (i % 3) * 0.5, -2.7 + Math.floor(i / 3) * 0.8 + (i % 2) * 0.16);
      room.add(jar);
    }
    addBox(room, 'Pipe_Top', [W, 0.1, 0.1], [0, 2.62, -3.6], rust);
    addBox(room, 'Pipe_Side', [0.1, H, 0.1], [4.34, H / 2, -2.5], rust);
    for (let i = 0; i < 7; i += 1) {
      addBox(room, `Radiator_${i}`, [0.06, 0.55, 0.09], [4.32, 0.55, 0.05 + i * 0.11], rust);
    }
    addBox(room, 'Crate', [0.6, 0.62, 0.55], [-2.6, 0.31, 1.85], wood);
    this.root.add(room);
    this.findNodes(room);
  }

  private setupLights(): void {
    this.hemi = new HemisphereLight(0x5e7488, 0x241a12, 0.62);
    this.root.add(this.hemi);

    this.fillDir = new DirectionalLight(0x7a94ae, 0.78);
    this.fillDir.position.set(3.2, 2.6, 3.4);
    this.fillDir.target.position.set(0, 0.8, -0.3);
    this.root.add(this.fillDir, this.fillDir.target);

    this.spot = new SpotLight(0xffd6ae, 6.5, 10, 1.04, 0.82, 2.0);
    this.spot.position.copy(LAMP_POS).add(new Vector3(0, -0.04, 0));
    this.spot.target.position.copy(LAMP_FOCUS);
    this.spot.castShadow = true;
    this.spot.shadow.mapSize.set(this.shadowMapSize, this.shadowMapSize);
    this.spot.shadow.camera.near = 0.35;
    this.spot.shadow.camera.far = 7;
    this.spot.shadow.bias = -0.0006;
    this.spot.shadow.normalBias = 0.022;
    this.spot.shadow.radius = 3;
    this.root.add(this.spot, this.spot.target);

    this.lampPoint = new PointLight(0xffcf98, 0.75, 4.5, 2);
    this.lampPoint.position.copy(LAMP_POS).add(new Vector3(0, -0.12, 0));
    this.root.add(this.lampPoint);

    this.cradleFill = new PointLight(0xffa46c, 1.5, 5.5, 2);
    this.cradleFill.position.set(-2.4, 1.85, -1.5);
    this.root.add(this.cradleFill);

    this.doorLight = new PointLight(0xffd9a6, 0, 7, 2);
    this.doorLight.position.set(DOOR.x, 1.35, DOOR.z + 0.15);
    this.root.add(this.doorLight);

    this.doorGlow = new Mesh(
      new PlaneGeometry(DOOR.width, DOOR.height),
      new MeshBasicMaterial({
        map: makeDoorGlowTexture() ?? undefined,
        color: 0xfff0d8,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        toneMapped: false,
      }),
    );
    this.doorGlow.position.set(DOOR.hingeX + DOOR.width / 2, DOOR.height / 2, DOOR.z - 0.12);
    this.root.add(this.doorGlow);
  }

  private setupAtmosphere(): void {
    const coneGeo = new ConeGeometry(0.96, 2.2, 40, 1, true);
    this.coneMat = new ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: DoubleSide,
      blending: AdditiveBlending,
      uniforms: {
        uColor: { value: new Color(0xffc98e) },
        uOpacity: { value: 0.11 },
      },
      vertexShader: /* glsl */ `
        varying vec3 vWorldPos;
        varying vec3 vNormalW;
        varying vec2 vUv;
        void main() {
          vUv = uv;
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          vNormalW = normalize(mat3(modelMatrix) * normal);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor;
        uniform float uOpacity;
        varying vec3 vWorldPos;
        varying vec3 vNormalW;
        varying vec2 vUv;
        void main() {
          float h = clamp((vWorldPos.y - 0.84) / 1.28, 0.0, 1.0);
          float beam = pow(1.0 - h, 1.7);
          vec3 viewDir = normalize(cameraPosition - vWorldPos);
          float facing = abs(dot(normalize(vNormalW), viewDir));
          // Soft silhouette: dense inside the beam, fading to nothing at the cone rim.
          float soft = pow(facing, 1.1);
          float strips = 0.88 + 0.12 * sin(vUv.x * 25.1327 + h * 2.0);
          gl_FragColor = vec4(uColor, beam * soft * strips * uOpacity);
        }
      `,
    });
    const cone = new Mesh(coneGeo, this.coneMat);
    cone.position.set(LAMP_POS.x, LAMP_POS.y - 0.05 - 1.1, LAMP_POS.z);
    cone.renderOrder = 2;
    cone.name = 'LampCone';
    this.root.add(cone);

    const count = 420;
    const positions = new Float32Array(count * 3);
    const speeds = new Float32Array(count * 3);
    let seed = 424242;
    const rnd = (): number => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    for (let i = 0; i < count; i += 1) {
      positions[i * 3] = (rnd() - 0.5) * 8.2;
      positions[i * 3 + 1] = 0.15 + rnd() * 2.5;
      positions[i * 3 + 2] = (rnd() - 0.5) * 6.8;
      speeds[i * 3] = (rnd() - 0.5) * 0.035;
      speeds[i * 3 + 1] = (rnd() - 0.35) * 0.028;
      speeds[i * 3 + 2] = (rnd() - 0.5) * 0.035;
    }
    this.dustBase = positions.slice();
    this.dustSpeeds = speeds;
    const geo = new BufferGeometry();
    geo.setAttribute('position', new BufferAttribute(positions, 3));
    const mat = new PointsMaterial({
      color: 0xffe1b8,
      size: 0.012,
      map: makeDustSprite() ?? undefined,
      transparent: true,
      opacity: 0.36,
      depthWrite: false,
      blending: AdditiveBlending,
      sizeAttenuation: true,
    });
    this.dust = new Points(geo, mat);
    this.dust.frustumCulled = false;
    this.dustPos = geo.getAttribute('position') as BufferAttribute;
    this.root.add(this.dust);
  }

  private setupCradleHighlight(): void {
    const mat = new MeshBasicMaterial({
      color: 0xffc680,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      side: DoubleSide,
      blending: AdditiveBlending,
    });
    // A slim pulsing marker around the cradle opening: visible only while carrying.
    const ring = new Mesh(new RingGeometry(0.32, 0.375, 56), mat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(CRADLE.x, CRADLE.bedY + 0.275, CRADLE.z);
    ring.renderOrder = 3;
    this.root.add(ring);
    this.cradleHighlight = ring;
    this.cradleHighlightMat = mat;
  }

  private setupNotes(): void {
    const romans = ['I', 'II', 'III'];
    const positions: Array<{ pos: Vector3; rot: [number, number, number]; glowOffset: [number, number, number] }> = [
      { pos: new Vector3(-4.125, 1.135, -1.9), rot: [0, Math.PI / 2, 0.04], glowOffset: [0.06, 0.02, 0] },
      { pos: new Vector3(4.2, 0.958, 0.42), rot: [-Math.PI / 2 + 0.03, 0.1, 0.06], glowOffset: [0, 0.09, 0] },
      { pos: new Vector3(-2.6, 0.735, 1.72), rot: [-Math.PI / 2 + 0.02, 0.15, 0], glowOffset: [0, 0.1, 0] },
    ];
    for (let i = 0; i < 3; i += 1) {
      const id = `note${i + 1}`;
      const tex = makeNoteTexture(romans[i]);
      const mat = new MeshStandardMaterial({
        map: tex ?? undefined,
        color: tex ? 0xffffff : 0xd8c8a4,
        roughness: 0.92,
        metalness: 0,
        emissive: new Color(0x6a5430),
        emissiveIntensity: 0.45,
        side: DoubleSide,
      });
      const mesh = new Mesh(new PlaneGeometry(0.17, 0.235), mat);
      mesh.name = id;
      mesh.position.copy(positions[i].pos);
      mesh.rotation.set(...positions[i].rot);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.userData.noteId = id;
      mesh.userData.note = true;
      this.root.add(mesh);

      const glow = new Sprite(
        new SpriteMaterial({
          map: makeRadialTexture('rgba(255,224,160,0.9)', 'rgba(255,200,110,0.3)') ?? undefined,
          color: 0xffd28a,
          transparent: true,
          opacity: 0.55,
          depthWrite: false,
          blending: AdditiveBlending,
        }),
      );
      glow.position.copy(positions[i].pos);
      glow.position.x += positions[i].glowOffset[0];
      glow.position.y += positions[i].glowOffset[1];
      glow.position.z += positions[i].glowOffset[2];
      glow.scale.set(0.42, 0.42, 1);
      glow.material.opacity = 0.4;
      this.root.add(glow);

      this.notes.push({ id, mesh, glow, collected: false });
    }
    this.syncPickableNotes();
  }

  private setupStoryProps(): void {
    // Child's drawing on the near edge of the table, clear of Pups.
    const dTex = makeDrawingTexture();
    const dMat = new MeshStandardMaterial({
      map: dTex ?? undefined,
      color: dTex ? 0xffffff : 0xe8dcc0,
      roughness: 0.94,
      metalness: 0,
      emissive: new Color(0x6b5634),
      emissiveIntensity: 0.38,
      side: DoubleSide,
    });
    const dMesh = new Mesh(new PlaneGeometry(0.2, 0.25), dMat);
    dMesh.name = 'Drawing_Sheet';
    dMesh.position.copy(DRAWING_POS);
    dMesh.rotation.set(-Math.PI / 2 + 0.02, 0.08, 0.06);
    dMesh.castShadow = true;
    dMesh.receiveShadow = true;
    dMesh.userData.drawing = true;
    dMesh.userData.drawingId = DRAWING.id;
    this.root.add(dMesh);

    const dGlow = new Sprite(
      new SpriteMaterial({
        map: makeRadialTexture('rgba(255,224,160,0.9)', 'rgba(255,200,110,0.3)') ?? undefined,
        color: 0xffd28a,
        transparent: true,
        opacity: 0.4,
        depthWrite: false,
        blending: AdditiveBlending,
      }),
    );
    dGlow.position.copy(DRAWING_POS);
    dGlow.position.y += 0.09;
    dGlow.scale.set(0.46, 0.46, 1);
    this.root.add(dGlow);
    this.drawing = { id: 'drawing', mesh: dMesh, glow: dGlow, collected: false };

    // Old tape recorder / radio on the stool near the entrance.
    const group = new Group();
    group.name = 'Radio';
    group.position.copy(RADIO_POS);
    group.rotation.y = RADIO_YAW;
    const bodyMat = new MeshStandardMaterial({ color: 0x2a241e, roughness: 0.62, metalness: 0.15 });
    const panelMat = new MeshStandardMaterial({ color: 0x3b332a, roughness: 0.55, metalness: 0.25 });
    const trimMat = new MeshStandardMaterial({ color: 0x8b7c63, roughness: 0.42, metalness: 0.55 });
    const darkMat = new MeshStandardMaterial({ color: 0x141210, roughness: 0.72 });
    const redMat = new MeshStandardMaterial({ color: 0x8f3a2b, roughness: 0.5 });
    const meshes: Mesh[] = [];
    const addBox = (
      name: string,
      w: number,
      h: number,
      d: number,
      x: number,
      y: number,
      z: number,
      mat: MeshStandardMaterial,
      cast = true,
    ): Mesh => {
      const mesh = new Mesh(new BoxGeometry(w, h, d), mat);
      mesh.name = name;
      mesh.position.set(x, y, z);
      mesh.castShadow = cast;
      mesh.receiveShadow = true;
      mesh.userData.radio = true;
      group.add(mesh);
      meshes.push(mesh);
      return mesh;
    };
    addBox('Radio_Body', 0.34, 0.18, 0.13, 0, 0.1, 0, bodyMat);
    addBox('Radio_Front', 0.31, 0.145, 0.012, 0, 0.1, 0.069, panelMat, false);

    const speaker = new Mesh(new CircleGeometry(0.055, 24), darkMat);
    speaker.name = 'Radio_Speaker';
    speaker.position.set(-0.092, 0.1, 0.076);
    speaker.userData.radio = true;
    group.add(speaker);
    meshes.push(speaker);
    for (let i = 0; i < 4; i += 1) {
      addBox(`Radio_Grille_${i}`, 0.086, 0.007, 0.004, -0.092, 0.064 + i * 0.024, 0.079, trimMat, false);
    }
    addBox('Radio_Window', 0.13, 0.075, 0.006, 0.075, 0.115, 0.077, darkMat, false);
    for (const sx of [-0.032, 0.032]) {
      const reel = new Mesh(new CircleGeometry(0.015, 16), trimMat);
      reel.name = 'Radio_Reel';
      reel.position.set(0.075 + sx, 0.122, 0.082);
      reel.userData.radio = true;
      group.add(reel);
      meshes.push(reel);
    }
    addBox('Radio_Label', 0.06, 0.018, 0.004, 0.075, 0.084, 0.082, trimMat, false);
    for (let i = 0; i < 5; i += 1) {
      addBox(`Radio_Key_${i}`, 0.03, 0.014, 0.016, -0.08 + i * 0.04, 0.027, 0.077, i === 2 ? redMat : trimMat, false);
    }
    addBox('Radio_Handle_L', 0.012, 0.05, 0.012, -0.1, 0.212, 0, trimMat, false);
    addBox('Radio_Handle_R', 0.012, 0.05, 0.012, 0.1, 0.212, 0, trimMat, false);
    addBox('Radio_Handle_Top', 0.214, 0.014, 0.016, 0, 0.242, 0, trimMat, false);
    const ledMat = new MeshStandardMaterial({
      color: 0xff5a3a,
      emissive: new Color(0xff3a1a),
      emissiveIntensity: 0.25,
      roughness: 0.4,
    });
    const led = new Mesh(new SphereGeometry(0.009, 10, 8), ledMat);
    led.name = 'Radio_Led';
    led.position.set(0.132, 0.158, 0.079);
    led.userData.radio = true;
    group.add(led);
    meshes.push(led);
    this.root.add(group);

    const rGlow = new Sprite(
      new SpriteMaterial({
        map: makeRadialTexture('rgba(255,196,130,0.9)', 'rgba(255,160,90,0.28)') ?? undefined,
        color: 0xffc08a,
        transparent: true,
        opacity: 0.35,
        depthWrite: false,
        blending: AdditiveBlending,
      }),
    );
    rGlow.position.set(RADIO_POS.x, RADIO_POS.y + 0.16, RADIO_POS.z);
    rGlow.scale.set(0.46, 0.46, 1);
    this.root.add(rGlow);
    this.radio = { id: 'radio', group, meshes, glow: rGlow, ledMat, active: false };
  }

  get radioMarker(): RadioMarker | null {
    return this.radio;
  }

  get drawingMarker(): DrawingMarker | null {
    return this.drawing;
  }

  get radioFocus(): Vector3 {
    if (!this.radio) return new Vector3(1.3, 0.56, 1.04);
    this.radio.group.updateWorldMatrix(true, false);
    return new Vector3(0, 0.1, 0.072).applyMatrix4(this.radio.group.matrixWorld);
  }

  get drawingFocus(): Vector3 {
    if (!this.drawing) return DRAWING_POS.clone();
    return this.drawing.mesh.position.clone();
  }

  getDrawing(): DrawingMarker | null {
    return this.drawing;
  }

  markDrawingCollected(): void {
    if (!this.drawing) return;
    this.drawing.collected = true;
    this.drawing.glow.visible = false;
  }

  restoreDrawing(): void {
    if (!this.drawing) return;
    this.drawing.collected = false;
    this.drawing.glow.visible = true;
  }

  setRadioActive(active: boolean): void {
    if (!this.radio) return;
    this.radio.active = active;
  }

  pickDrawing(raycaster: Raycaster): DrawingMarker | null {
    if (!this.drawing || !this.drawing.mesh.visible) return null;
    this.loreHits.length = 0;
    raycaster.intersectObject(this.drawing.mesh, false, this.loreHits);
    if (this.loreHits.length === 0) return null;
    return this.drawing;
  }

  pickRadio(raycaster: Raycaster): RadioMarker | null {
    if (!this.radio) return null;
    this.loreHits.length = 0;
    raycaster.intersectObjects(this.radio.meshes, false, this.loreHits);
    if (this.loreHits.length === 0) return null;
    return this.radio;
  }

  private syncPickableNotes(): void {
    this.pickableNoteMeshes.length = 0;
    for (const note of this.notes) {
      if (!note.collected && note.mesh.visible) this.pickableNoteMeshes.push(note.mesh);
    }
  }

  getNoteById(id: string): NoteMarker | null {
    return this.notes.find((n) => n.id === id) ?? null;
  }

  markNoteCollected(id: string): void {
    const note = this.getNoteById(id);
    if (!note) return;
    note.collected = true;
    note.mesh.visible = false;
    note.glow.visible = false;
    this.syncPickableNotes();
  }

  restoreNotes(): void {
    for (const note of this.notes) {
      note.collected = false;
      note.mesh.visible = true;
      note.glow.visible = true;
    }
    this.syncPickableNotes();
  }

  pickNote(raycaster: Raycaster): NoteMarker | null {
    if (this.pickableNoteMeshes.length === 0) return null;
    this.noteHits.length = 0;
    raycaster.intersectObjects(this.pickableNoteMeshes, false, this.noteHits);
    if (this.noteHits.length === 0) return null;
    const id = this.noteHits[0].object.userData.noteId as string | undefined;
    if (!id) return null;
    for (const note of this.notes) {
      if (note.id === id) return note;
    }
    return null;
  }

  /** Static room geometry used for world-panel visibility checks. */
  get occluderRoot(): Object3D {
    return this.gltfRoot ?? this.root;
  }

  get hasLampNode(): boolean {
    return this.lampBulb !== null;
  }

  get hasDoorNode(): boolean {
    return this.doorNode !== null;
  }

  get lampWorldPosition(): Vector3 {
    if (this.lampBulb) return this.lampBulb.getWorldPosition(new Vector3());
    return LAMP_POS.clone();
  }

  // ───────────── runtime controls ─────────────

  setLampLevel(level: number): void {
    this.lampLevel = Math.max(0, Math.min(1.2, level));
  }

  flickerBurst(seconds = 1.1): void {
    this.burst = Math.max(this.burst, seconds);
  }

  /** Suppress the periodic deep lamp dropout when reduced motion is requested. */
  setReducedMotion(reduced: boolean): void {
    this.reducedMotion = reduced;
  }

  setDoorTarget(open: boolean): void {
    this.doorOpenTarget = open ? 1 : 0;
  }

  /** Hold the door slightly ajar without opening it fully. */
  setDoorAjar(ajar: boolean): void {
    this.doorOpenTarget = ajar ? 0.16 : 0;
  }

  setCradleHighlight(visible: boolean): void {
    this.cradleHighlightVisible = visible;
  }

  get lampValue(): number {
    return this.lampLevel;
  }

  setShadowsEnabled(enabled: boolean): void {
    this.shadowsEnabled = enabled;
    if (this.spot) this.spot.castShadow = enabled;
  }

  setQuality(high: boolean): void {
    this.highQuality = high;
    this.setShadowsEnabled(high);
    const size = high ? 2048 : 1024;
    if (this.spot && size !== this.shadowMapSize) {
      this.shadowMapSize = size;
      this.spot.shadow.mapSize.set(size, size);
      if (this.spot.shadow.map) {
        this.spot.shadow.map.dispose();
        this.spot.shadow.map = null;
      }
    }
    if (this.dust) this.dust.visible = high;
  }

  update(dt: number, elapsed: number): void {
    const step = Math.max(0, Math.min(dt, 0.1));
    this.burst = Math.max(0, this.burst - step);

    const n1 = Math.sin(elapsed * 8.3) * 0.045 + Math.sin(elapsed * 21.7 + 1.3) * 0.02 + Math.sin(elapsed * 1.7) * 0.035;
    let dropout = 1;
    const slow = Math.sin(elapsed * 0.61 + 0.7) * Math.sin(elapsed * 2.17);
    if (!this.reducedMotion && slow > 0.78) dropout = 0.74 + 0.2 * Math.sin(elapsed * 39);
    if (this.burst > 0) {
      const b = Math.sin(elapsed * 63) * Math.sin(elapsed * 27.3 + 0.4);
      dropout = Math.min(dropout, 0.5 + 0.42 * (b * 0.5 + 0.5));
    }
    this.flickerValue = Math.max(0, Math.min(1.2, (1 + n1) * dropout));

    const effective = this.lampLevel * this.flickerValue;
    if (this.spot) this.spot.intensity = 6.5 * effective;
    if (this.lampPoint) this.lampPoint.intensity = 0.75 * effective;
    if (this.hemi) this.hemi.intensity = 0.54 + 0.16 * effective;
    if (this.fillDir) this.fillDir.intensity = 0.62 + 0.18 * effective;
    if (this.cradleFill) {
      const pulse = this.cradleHighlightVisible ? 1.1 + 0.25 * Math.sin(elapsed * 4.5) : 1;
      this.cradleFill.intensity = (this.cradleHighlightVisible ? 2.8 : 1.5) * pulse;
    }
    for (const entry of this.bulbMaterials) {
      entry.mat.emissiveIntensity = entry.baseIntensity * effective;
    }
    if (this.coneMat) this.coneMat.uniforms.uOpacity.value = 0.155 * effective;
    if (this.cradleHighlightMat) {
      this.cradleHighlightMat.opacity = this.cradleHighlightVisible ? 0.3 + 0.12 * Math.sin(elapsed * 4.5) : 0;
    }
    if (this.cradleHighlight) this.cradleHighlight.visible = this.cradleHighlightVisible;

    if (this.dust && this.dust.visible && this.dustPos) {
      const pos = this.dustPos;
      const arr = pos.array as Float32Array;
      const base = this.dustBase!;
      const speeds = this.dustSpeeds!;
      const count = arr.length / 3;
      for (let i = 0; i < count; i += 1) {
        const k = i * 3;
        const rawX = base[k] + Math.sin(elapsed * 0.17 + i * 1.31) * 0.22 + speeds[k] * elapsed;
        const rawZ = base[k + 2] + Math.cos(elapsed * 0.13 + i * 0.77) * 0.2 + speeds[k + 2] * elapsed;
        // Keep motes inside the room by wrapping their horizontal drift.
        arr[k] = ((((rawX + 4.2) % 8.4) + 8.4) % 8.4) - 4.2;
        arr[k + 1] = 0.15 + ((((base[k + 1] - 0.15 + speeds[k + 1] * elapsed) % 2.5) + 2.5) % 2.5);
        arr[k + 2] = ((((rawZ + 3.5) % 7.0) + 7.0) % 7.0) - 3.5;
      }
      pos.needsUpdate = true;
    }

    if (Math.abs(this.doorOpenProgress - this.doorOpenTarget) > 0.0005) {
      const k = 1 - Math.exp(-step * 1.25);
      this.doorOpenProgress += (this.doorOpenTarget - this.doorOpenProgress) * k;
    }
    const eased = this.doorOpenProgress * this.doorOpenProgress * (3 - 2 * this.doorOpenProgress);
    if (this.doorNode) this.doorNode.rotation.y = this.doorBaseRotationY + DOOR.openingAngle * eased;
    if (this.doorLight) this.doorLight.intensity = 5.5 * eased;
    if (this.doorGlow) (this.doorGlow.material as MeshBasicMaterial).opacity = 0.92 * Math.min(1, eased * 1.4);

    for (let i = 0; i < this.notes.length; i += 1) {
      const note = this.notes[i];
      if (note.collected || !note.glow.visible) continue;
      const pulse = 0.34 + 0.14 * Math.sin(elapsed * 2.4 + i * 1.7);
      (note.glow.material as SpriteMaterial).opacity = pulse;
      const s = 0.38 + 0.04 * Math.sin(elapsed * 2.0 + i);
      note.glow.scale.set(s, s, 1);
    }
    if (this.drawing && !this.drawing.collected && this.drawing.glow.visible) {
      (this.drawing.glow.material as SpriteMaterial).opacity = 0.32 + 0.12 * Math.sin(elapsed * 2.1 + 0.4);
      const s = 0.42 + 0.04 * Math.sin(elapsed * 1.8);
      this.drawing.glow.scale.set(s, s, 1);
    }
    if (this.radio) {
      const active = this.radio.active;
      (this.radio.glow.material as SpriteMaterial).opacity = active
        ? 0.58 + 0.16 * Math.sin(elapsed * 9.0)
        : 0.3 + 0.09 * Math.sin(elapsed * 2.2);
      this.radio.ledMat.emissiveIntensity = active ? 2.8 + 0.8 * Math.sin(elapsed * 12) : 0.25;
      const s = active ? 0.56 + 0.05 * Math.sin(elapsed * 6) : 0.44 + 0.03 * Math.sin(elapsed * 2.2);
      this.radio.glow.scale.set(s, s, 1);
    }
  }

  getDebugState(): {
    usingFallback: boolean;
    hasLampNode: boolean;
    hasDoorNode: boolean;
    lampLevel: number;
    flicker: number;
    doorProgress: number;
    notes: string[];
    hasRadio: boolean;
    radioActive: boolean;
    hasDrawing: boolean;
    drawingCollected: boolean;
    room: typeof ROOM;
  } {
    return {
      usingFallback: this.usingFallback,
      hasLampNode: this.hasLampNode,
      hasDoorNode: this.hasDoorNode,
      lampLevel: this.lampLevel,
      flicker: this.flickerValue,
      doorProgress: this.doorOpenProgress,
      notes: this.notes.map((n) => n.id),
      hasRadio: this.radio !== null,
      radioActive: this.radio?.active ?? false,
      hasDrawing: this.drawing !== null,
      drawingCollected: this.drawing?.collected ?? false,
      room: ROOM,
    };
  }
}
