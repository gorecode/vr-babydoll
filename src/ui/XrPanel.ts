import { Camera, CanvasTexture, Mesh, MeshBasicMaterial, Object3D, PlaneGeometry, Quaternion, Raycaster, SRGBColorSpace, Vector3 } from 'three';
import {
  DRAWING,
  DrawingDef,
  NoteDef,
  ObjectiveId,
  paintChildDrawing,
  ProgressSnapshot,
  RADIO,
  RadioDef,
} from '../game/logic';
import { CRADLE_POSITION, ROOM, TABLE } from '../game/world';

const hints: Record<ObjectiveId, string> = {
  touch: 'Задержи луч или палец на Пупсе',
  tickle: 'Погладь живот без нажатия',
  hold: 'Зажми триггер или сделай щипок и покачай',
  cradle: 'Отпусти над кольцом колыбели',
  lullaby: 'Погладь голову или живот',
};

const PANEL_WIDTH = 960;
const PANEL_HEIGHT = 1024;
const CLOSE_CAPTION = 'ТРИГГЕР ИЛИ ЩИПОК   ·   ЗАКРЫТЬ';
const PANEL_WIDTH_M = 0.78;
const PANEL_MARGIN_M = 0.08;

export interface XrPanelDocument {
  kind: 'note' | 'drawing' | 'radio';
  id: string;
  title: string;
  text: string;
  caption: string;
}

/** World-space instructions and readable materials, visible to both eyes without DOM Overlay. */
export class XrPanel {
  private readonly canvas = document.createElement('canvas');
  private readonly texture = new CanvasTexture(this.canvas);
  readonly mesh = new Mesh(new PlaneGeometry(1, 1), new MeshBasicMaterial({
    map: this.texture, toneMapped: false, transparent: true, depthWrite: false,
  }));
  private readonly viewer = new Vector3();
  private readonly drawingCanvas = document.createElement('canvas');
  private drawingPainted = false;
  private panelHeightM = (PANEL_WIDTH_M * 240) / PANEL_WIDTH;
  private readonly placementRay = new Raycaster();
  private readonly occluderProvider: () => Object3D | null;
  private key = '';
  note: NoteDef | null = null;
  drawing: DrawingDef | null = null;
  radio: RadioDef | null = null;
  /** The currently shown material, if the panel is reading a note/drawing/transcript. */
  activeDocument: XrPanelDocument | null = null;
  /** How the current panel is placed: status near the doll, solid world placement or overlay fallback. */
  placementMode: 'status' | 'world' | 'overlay' = 'status';

  constructor(occluderProvider: () => Object3D | null = () => null) {
    this.occluderProvider = occluderProvider;
    this.canvas.width = PANEL_WIDTH;
    this.canvas.height = PANEL_HEIGHT;
    this.texture.colorSpace = SRGBColorSpace;
    this.mesh.visible = false;
    this.drawingCanvas.width = 320;
    this.drawingCanvas.height = 400;
  }

  get isOpen(): boolean {
    return this.note !== null || this.drawing !== null || this.radio !== null;
  }

  openNote(note: NoteDef): void {
    this.close();
    this.note = note;
    this.key = '';
  }

  openDrawing(drawing: DrawingDef = DRAWING): void {
    this.close();
    this.drawing = drawing;
    this.key = '';
  }

  openRadio(radio: RadioDef = RADIO): void {
    this.close();
    this.radio = radio;
    this.key = '';
  }

  close(): void {
    this.note = null;
    this.drawing = null;
    this.radio = null;
    this.activeDocument = null;
    this.key = '';
  }

  private currentDocument(): XrPanelDocument | null {
    if (this.note) {
      return { kind: 'note', id: this.note.id, title: this.note.title, text: this.note.text, caption: CLOSE_CAPTION };
    }
    if (this.drawing) {
      return {
        kind: 'drawing',
        id: this.drawing.id,
        title: this.drawing.title,
        text: this.drawing.text,
        caption: CLOSE_CAPTION,
      };
    }
    if (this.radio) {
      return { kind: 'radio', id: this.radio.id, title: this.radio.title, text: this.radio.transcript, caption: CLOSE_CAPTION };
    }
    return null;
  }

  update(camera: Camera, state: ProgressSnapshot, doll: Vector3, carried: boolean): void {
    camera.getWorldPosition(this.viewer);
    const doc = this.currentDocument();
    const percent = Math.round(state.lullabyProgress * 20) * 5;
    const key = doc?.id ?? [state.objective.id, state.asleep, state.inCradle, state.trust, percent].join('/');
    if (key !== this.key) {
      this.key = key;
      if (doc) {
        this.activeDocument = doc;
        this.paintDocument(doc);
        // Place once in a clear, comfortable spot in front of the viewer's gaze.
        this.placeDocument(camera);
      } else {
        this.activeDocument = null;
        this.placementMode = 'status';
        this.setOverlay(false);
        const title = state.asleep ? 'Пупс уснул' : state.objective.title;
        const text = state.asleep ? 'Укрой одеялом или выйди через дверь' : hints[state.objective.id];
        const caption = state.inCradle ? `СОН   ${percent}%` : `ДОВЕРИЕ   ${state.trust}`;
        this.paintStatus(title, text, caption);
      }
    }
    if (!doc) {
      const base = carried ? CRADLE_POSITION : doll;
      const position = this.mesh.position.copy(base);
      position.y += 0.44;
      position.z -= 0.45;
      this.mesh.lookAt(this.viewer);
    }
    this.mesh.visible = true;
  }

  private setPanelHeight(height: number): void {
    this.texture.repeat.y = height / PANEL_HEIGHT;
    this.texture.offset.y = 1 - this.texture.repeat.y;
    this.panelHeightM = (PANEL_WIDTH_M * height) / PANEL_WIDTH;
    this.mesh.scale.set(PANEL_WIDTH_M, this.panelHeightM, 1);
  }

  private setOverlay(overlay: boolean): void {
    const material = this.mesh.material as MeshBasicMaterial;
    material.depthTest = !overlay;
    this.mesh.renderOrder = overlay ? 900 : 0;
  }

  /**
   * Place a document along the viewer's horizontal gaze at a readable height:
   * above the tabletop, inside the room bounds, within the view frustum and
   * unoccluded by static room geometry. Nearby distances/offsets are tried.
   * If there is no physical space (e.g. directly at a wall), fall back to a
   * comfortable-distance overlay in front of the actual gaze so the document
   * is still fully readable.
   */
  private placeDocument(camera: Camera): void {
    camera.updateMatrixWorld(true);
    const gaze = new Vector3();
    camera.getWorldDirection(gaze);
    if (gaze.lengthSq() < 1e-6) gaze.set(0, 0, -1);
    gaze.normalize();
    const forward = new Vector3(gaze.x, 0, gaze.z);
    if (forward.lengthSq() < 1e-5) forward.set(0, 0, -1);
    forward.normalize();
    const upWorld = new Vector3(0, 1, 0);
    const halfW = PANEL_WIDTH_M / 2;
    const halfH = this.panelHeightM / 2;
    const minY = Math.max(0.2, TABLE.topY + halfH + 0.08);
    const maxY = Math.max(minY, ROOM.ceiling - halfH - 0.1);
    const baseY = Math.min(maxY, Math.max(minY, this.viewer.y - 0.08));
    const occluder = this.occluderProvider();
    if (occluder) occluder.updateMatrixWorld(true);
    const center = new Vector3();
    const normal = new Vector3();
    const rightAxis = new Vector3();
    const upAxis = new Vector3();
    const distances = [1.15, 1.0, 1.3, 0.85, 1.45, 0.72, 0.65, 1.6, 0.58];
    const verticalOffsets = [0, -0.12, -0.24, -0.36, -0.48, 0.12, 0.24, 0.36];
    for (const distance of distances) {
      for (const dy of verticalOffsets) {
        const y = Math.min(maxY, Math.max(minY, baseY + dy));
        center.set(this.viewer.x + forward.x * distance, y, this.viewer.z + forward.z * distance);
        normal.copy(this.viewer).sub(center);
        if (normal.lengthSq() < 1e-6) continue;
        normal.normalize();
        rightAxis.crossVectors(upWorld, normal);
        if (rightAxis.lengthSq() < 1e-6) rightAxis.set(1, 0, 0);
        rightAxis.normalize();
        upAxis.crossVectors(normal, rightAxis).normalize();
        if (!this.fitsInRoom(center, rightAxis, upAxis, halfW, halfH)) continue;
        if (!this.fitsInView(camera, center, rightAxis, upAxis, halfW, halfH)) continue;
        if (!this.isOccluded(this.viewer, center, rightAxis, upAxis, halfW, halfH, occluder)) {
          this.setOverlay(false);
          this.placementMode = 'world';
          this.mesh.position.copy(center);
          this.mesh.lookAt(this.viewer);
          return;
        }
      }
    }
    this.placeOverlay(camera, gaze, upWorld, halfW, halfH);
  }

  private placeOverlay(
    camera: Camera,
    gaze: Vector3,
    upWorld: Vector3,
    halfW: number,
    halfH: number,
  ): void {
    const quat = new Quaternion();
    camera.getWorldQuaternion(quat);
    const camRight = new Vector3(1, 0, 0).applyQuaternion(quat).normalize();
    const center = new Vector3();
    const normal = new Vector3();
    const rightAxis = new Vector3();
    const upAxis = new Vector3();
    const distances = [1.15, 1.0, 0.9, 1.3, 0.75];
    // Prefer an overlay that fits inside the room, then allow drawing over a wall.
    for (const insideRoomOnly of [true, false]) {
      for (const distance of distances) {
        center.copy(this.viewer).addScaledVector(gaze, distance);
        normal.copy(this.viewer).sub(center);
        if (normal.lengthSq() < 1e-6) continue;
        normal.normalize();
        rightAxis.crossVectors(upWorld, normal);
        if (rightAxis.lengthSq() < 1e-6) rightAxis.copy(camRight);
        rightAxis.normalize();
        upAxis.crossVectors(normal, rightAxis).normalize();
        if (insideRoomOnly && !this.fitsInRoom(center, rightAxis, upAxis, halfW, halfH)) continue;
        if (!this.fitsInView(camera, center, rightAxis, upAxis, halfW, halfH)) continue;
        this.setOverlay(true);
        this.placementMode = 'overlay';
        this.mesh.position.copy(center);
        this.mesh.lookAt(this.viewer);
        return;
      }
    }
    this.setOverlay(true);
    this.placementMode = 'overlay';
    this.mesh.position.copy(this.viewer).addScaledVector(gaze, 1.15);
    this.mesh.lookAt(this.viewer);
  }

  private fitsInRoom(center: Vector3, right: Vector3, up: Vector3, halfW: number, halfH: number): boolean {
    for (const sx of [-1, 1]) {
      for (const sy of [-1, 1]) {
        const x = center.x + right.x * sx * halfW * 1.04 + up.x * sy * halfH * 1.04;
        const y = center.y + right.y * sx * halfW * 1.04 + up.y * sy * halfH * 1.04;
        const z = center.z + right.z * sx * halfW * 1.04 + up.z * sy * halfH * 1.04;
        if (
          x < ROOM.minX + PANEL_MARGIN_M ||
          x > ROOM.maxX - PANEL_MARGIN_M ||
          z < ROOM.minZ + PANEL_MARGIN_M ||
          z > ROOM.maxZ - PANEL_MARGIN_M ||
          y < 0.12 ||
          y > ROOM.ceiling - PANEL_MARGIN_M
        ) {
          return false;
        }
      }
    }
    return true;
  }

  private fitsInView(
    camera: Camera,
    center: Vector3,
    right: Vector3,
    up: Vector3,
    halfW: number,
    halfH: number,
  ): boolean {
    const probe = new Vector3();
    // Check the readable content area (title, text, caption) with a small margin.
    for (const fx of [-0.85, 0, 0.85]) {
      for (const fy of [-0.85, 0, 0.85]) {
        probe.copy(center).addScaledVector(right, fx * halfW).addScaledVector(up, fy * halfH);
        const ndc = probe.project(camera);
        if (ndc.z < -1 || ndc.z > 1 || Math.abs(ndc.x) > 0.97 || Math.abs(ndc.y) > 0.97) return false;
      }
    }
    return true;
  }

  private isOccluded(
    viewer: Vector3,
    center: Vector3,
    right: Vector3,
    up: Vector3,
    halfW: number,
    halfH: number,
    occluder: Object3D | null,
  ): boolean {
    if (!occluder) return false;
    const probe = new Vector3();
    const delta = new Vector3();
    for (const fx of [-0.62, 0, 0.62]) {
      for (const fy of [-0.62, 0, 0.62]) {
        probe.copy(center).addScaledVector(right, fx * halfW).addScaledVector(up, fy * halfH);
        delta.copy(probe).sub(viewer);
        const distance = delta.length();
        if (distance < 0.05) return true;
        this.placementRay.set(viewer, delta.multiplyScalar(1 / distance));
        this.placementRay.near = 0.01;
        this.placementRay.far = Math.max(0.01, distance - 0.05);
        const hits = this.placementRay.intersectObject(occluder, true);
        for (const hit of hits) {
          const mesh = hit.object as Mesh;
          if (!mesh.isMesh || !mesh.visible) continue;
          const material = mesh.material;
          const materials = Array.isArray(material) ? material : [material];
          if (materials.every((mat) => mat && mat.transparent && mat.opacity < 0.35)) continue;
          return true;
        }
      }
    }
    return false;
  }

  private beginCanvas(height: number): CanvasRenderingContext2D | null {
    const ctx = this.canvas.getContext('2d');
    if (!ctx) return null;
    this.setPanelHeight(height);
    ctx.clearRect(0, 0, PANEL_WIDTH, PANEL_HEIGHT);
    ctx.fillStyle = 'rgba(14, 14, 12, 0.94)';
    ctx.fillRect(0, 0, PANEL_WIDTH, height);
    ctx.fillStyle = '#d24d37';
    ctx.fillRect(0, 0, 10, height);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    return ctx;
  }

  private paintStatus(title: string, text: string, caption: string): void {
    const height = 240;
    const ctx = this.beginCanvas(height);
    if (!ctx) return;
    ctx.fillStyle = '#edbb76';
    ctx.font = '500 32px Oswald, sans-serif';
    ctx.fillText(caption, 42, 52);
    ctx.fillStyle = '#fff4e2';
    ctx.font = '600 52px Oswald, sans-serif';
    ctx.fillText(title, 42, 123, 874);
    ctx.fillStyle = '#f6ead6';
    ctx.font = '36px "PT Serif", serif';
    const lines = wrapLines(ctx, text, 874);
    let y = 193;
    for (const line of lines) {
      if (y > height - 18) break;
      ctx.fillText(line, 42, y);
      y += 48;
    }
    this.texture.needsUpdate = true;
  }

  private paintDocument(doc: XrPanelDocument): void {
    const ctx = this.canvas.getContext('2d');
    if (!ctx) return;
    const isDrawing = doc.kind === 'drawing';
    const textX = isDrawing ? 390 : 42;
    const textWidth = isDrawing ? 528 : 874;
    const startY = isDrawing ? 188 : 190;
    const minHeight = isDrawing ? 620 : 420;
    let fontSize = isDrawing ? 34 : 36;
    let lineHeight = Math.round(fontSize * 1.32);
    let lines: string[] = [];
    let height = minHeight;
    for (; fontSize >= 22; fontSize -= 2) {
      lineHeight = Math.round(fontSize * 1.32);
      ctx.font = `${fontSize}px "PT Serif", serif`;
      lines = wrapLines(ctx, doc.text, textWidth);
      const textBottom = startY + lines.length * lineHeight;
      const illustrationBottom = isDrawing ? 545 : 0;
      height = Math.max(minHeight, textBottom + 38, illustrationBottom + 38);
      if (height <= PANEL_HEIGHT - 16) break;
    }
    height = Math.min(PANEL_HEIGHT - 16, height);
    const paintCtx = this.beginCanvas(height);
    if (!paintCtx) return;
    paintCtx.fillStyle = '#edbb76';
    paintCtx.font = '500 30px Oswald, sans-serif';
    paintCtx.fillText(doc.caption, 42, 52);
    paintCtx.fillStyle = '#fff4e2';
    paintCtx.font = '600 48px Oswald, sans-serif';
    paintCtx.fillText(doc.title, 42, 120, 874);
    if (isDrawing) {
      this.ensureDrawing();
      paintCtx.drawImage(this.drawingCanvas, 42, 152, 300, 375);
      paintCtx.strokeStyle = 'rgba(237, 187, 118, 0.55)';
      paintCtx.lineWidth = 2;
      paintCtx.strokeRect(42, 152, 300, 375);
    }
    paintCtx.fillStyle = '#f6ead6';
    paintCtx.font = `${fontSize}px "PT Serif", serif`;
    let y = startY;
    for (const line of lines) {
      if (y > height - 18) break;
      paintCtx.fillText(line, textX, y);
      y += lineHeight;
    }
    this.texture.needsUpdate = true;
  }

  private ensureDrawing(): void {
    if (this.drawingPainted) return;
    const ctx = this.drawingCanvas.getContext('2d');
    if (!ctx) return;
    paintChildDrawing(ctx, this.drawingCanvas.width, this.drawingCanvas.height);
    this.drawingPainted = true;
  }
}

function wrapLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split('\n')) {
    const words = paragraph.split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      lines.push('');
      continue;
    }
    let line = '';
    for (const word of words) {
      const candidate = line ? `${line} ${word}` : word;
      if (line && ctx.measureText(candidate).width > maxWidth) {
        lines.push(line);
        line = word;
      } else {
        line = candidate;
      }
    }
    if (line) lines.push(line);
  }
  return lines;
}
