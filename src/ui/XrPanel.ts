import { Camera, CanvasTexture, Mesh, MeshBasicMaterial, PlaneGeometry, SRGBColorSpace, Vector3 } from 'three';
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
import { CRADLE_POSITION } from '../game/world';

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
  private key = '';
  note: NoteDef | null = null;
  drawing: DrawingDef | null = null;
  radio: RadioDef | null = null;
  /** The currently shown material, if the panel is reading a note/drawing/transcript. */
  activeDocument: XrPanelDocument | null = null;

  constructor() {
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
  }

  openDrawing(drawing: DrawingDef = DRAWING): void {
    this.close();
    this.drawing = drawing;
  }

  openRadio(radio: RadioDef = RADIO): void {
    this.close();
    this.radio = radio;
  }

  close(): void {
    this.note = null;
    this.drawing = null;
    this.radio = null;
    this.activeDocument = null;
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
        // Place once, then let the player lean in and read without chasing the text.
        camera.getWorldDirection(this.mesh.position).multiplyScalar(1.15).add(this.viewer);
        this.mesh.lookAt(this.viewer);
      } else {
        this.activeDocument = null;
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
    this.mesh.scale.set(0.86, (0.86 * height) / PANEL_WIDTH, 1);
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
