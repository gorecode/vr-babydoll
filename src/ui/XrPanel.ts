import { Camera, CanvasTexture, Mesh, MeshBasicMaterial, PlaneGeometry, SRGBColorSpace, Vector3 } from 'three';
import type { NoteDef, ObjectiveId, ProgressSnapshot } from '../game/logic';
import { CRADLE_POSITION } from '../game/world';

const hints: Record<ObjectiveId, string> = {
  touch: 'Задержи луч или палец на Пупсе',
  tickle: 'Погладь живот без нажатия',
  hold: 'Зажми триггер или сделай щипок и покачай',
  cradle: 'Отпусти над кольцом колыбели',
  lullaby: 'Погладь голову или живот',
};

/** World-space instructions, visible to both eyes without DOM Overlay. */
export class XrPanel {
  private readonly canvas = document.createElement('canvas');
  private readonly texture = new CanvasTexture(this.canvas);
  readonly mesh = new Mesh(new PlaneGeometry(1, 1), new MeshBasicMaterial({
    map: this.texture, toneMapped: false, transparent: true, depthWrite: false,
  }));
  private readonly viewer = new Vector3();
  private key = '';
  note: NoteDef | null = null;

  constructor() {
    this.canvas.width = 960;
    this.canvas.height = 600;
    this.texture.colorSpace = SRGBColorSpace;
    this.mesh.visible = false;
  }

  update(camera: Camera, state: ProgressSnapshot, doll: Vector3, carried: boolean): void {
    camera.getWorldPosition(this.viewer);
    const note = this.note;
    const percent = Math.round(state.lullabyProgress * 20) * 5;
    const key = note?.id ?? [state.objective.id, state.asleep, state.inCradle, state.trust, percent].join('/');
    if (key !== this.key) {
      this.key = key;
      const title = note?.title ?? (state.asleep ? 'Пупс уснул' : state.objective.title);
      const text = note?.text ?? (state.asleep ? 'Укрой одеялом или выйди через дверь' : hints[state.objective.id]);
      const caption = note ? 'ТРИГГЕР ИЛИ ЩИПОК   ·   ЗАКРЫТЬ'
        : state.inCradle ? `СОН   ${percent}%` : `ДОВЕРИЕ   ${state.trust}`;
      this.paint(title, text, caption);
      if (note) {
        // Place once, then let the player lean in and read without chasing the text.
        camera.getWorldDirection(this.mesh.position).multiplyScalar(1.15).add(this.viewer);
        this.mesh.lookAt(this.viewer);
      }
    }
    if (!note) {
      const base = carried ? CRADLE_POSITION : doll;
      const position = this.mesh.position.copy(base);
      position.y += 0.44;
      position.z -= 0.45;
      this.mesh.lookAt(this.viewer);
    }
    this.mesh.visible = true;
  }

  private paint(title: string, text: string, caption: string): void {
    const height = this.note ? 600 : 240;
    // Keep the GPU allocation stable when opening and closing a note.
    this.texture.repeat.y = height / this.canvas.height;
    this.texture.offset.y = 1 - this.texture.repeat.y;
    this.mesh.scale.set(0.86, 0.86 * height / 960, 1);
    const ctx = this.canvas.getContext('2d')!;
    ctx.fillStyle = 'rgba(14, 14, 12, 0.94)';
    ctx.clearRect(0, 0, 960, this.canvas.height);
    ctx.fillRect(0, 0, 960, height);
    ctx.fillStyle = '#d24d37';
    ctx.fillRect(0, 0, 10, height);
    ctx.fillStyle = '#edbb76';
    ctx.font = '500 32px Oswald, sans-serif';
    ctx.fillText(caption, 42, 52);
    ctx.fillStyle = '#fff4e2';
    ctx.font = '600 52px Oswald, sans-serif';
    ctx.fillText(title, 42, 123, 874);
    ctx.font = '36px "PT Serif", serif';
    let line = '';
    let y = 193;
    for (const word of text.split(' ')) {
      if (ctx.measureText(line + word).width > 874) {
        ctx.fillText(line, 42, y);
        y += 50;
        line = '';
      }
      line += word + ' ';
    }
    ctx.fillText(line, 42, y);
    this.texture.needsUpdate = true;
  }
}
