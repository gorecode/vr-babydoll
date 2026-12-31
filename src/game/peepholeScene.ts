import {
  BoxGeometry,
  CanvasTexture,
  CapsuleGeometry,
  Color,
  CylinderGeometry,
  Group,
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
import { Basement } from './Basement';
import {
  PEEPHOLE_ANNOUNCEMENT,
  PEEPHOLE_CHECK_TEXT,
  PEEPHOLE_DATE,
  PEEPHOLE_PHOTO_STAMP,
  PeepholeAction,
  PeepholeSnapshot,
  peepholeActionLabel,
} from './peephole';
import { DOOR } from './world';

const DOOR_PEEP = new Vector3(DOOR.hingeX + DOOR.width / 2, 1.34, DOOR.z + 0.16);
const FEED_FPS = 8;
const OLIVE = '#4e5637';
const OLIVE_DARK = '#333a24';

function get2d(canvas: HTMLCanvasElement | null): CanvasRenderingContext2D | null {
  return canvas?.getContext('2d') ?? null;
}

function ensureCanvas(id: string, width: number, height: number): HTMLCanvasElement {
  const existing = document.getElementById(id) as HTMLCanvasElement | null;
  if (existing) {
    if (existing.width !== width) existing.width = width;
    if (existing.height !== height) existing.height = height;
    return existing;
  }
  const canvas = document.createElement('canvas');
  canvas.id = id;
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function makeTexture(width: number, height: number, draw: (ctx: CanvasRenderingContext2D) => void): CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (ctx) draw(ctx);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  return texture;
}

function wrapText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, maxWidth: number, lineHeight: number): number {
  const words = text.split(' ');
  let line = '';
  let yy = y;
  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (ctx.measureText(candidate).width > maxWidth && line) {
      ctx.fillText(line, x, yy);
      yy += lineHeight;
      line = word;
    } else {
      line = candidate;
    }
  }
  if (line) {
    ctx.fillText(line, x, yy);
    yy += lineHeight;
  }
  return yy;
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
  ctx.lineTo(x + w, y + h - rr);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
  ctx.lineTo(x + rr, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
  ctx.lineTo(x, y + rr);
  ctx.quadraticCurveTo(x, y, x + rr, y);
  ctx.closePath();
}

/** Draw the overexposed intercom hallway with the olive-sweater double. */
function drawHallFeed(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  empty: boolean,
  sleevesTied: boolean,
  time: number,
): void {
  // Blown-out ceiling and wall.
  const grad = ctx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, '#fff7d6');
  grad.addColorStop(0.35, '#e9dfb4');
  grad.addColorStop(0.68, '#a9b08a');
  grad.addColorStop(1, '#686b56');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Ceiling lamp bloom.
  const lamp = ctx.createRadialGradient(w * 0.5, h * 0.1, 4, w * 0.5, h * 0.1, w * 0.42);
  lamp.addColorStop(0, 'rgba(255,255,245,0.98)');
  lamp.addColorStop(0.35, 'rgba(255,244,190,0.55)');
  lamp.addColorStop(1, 'rgba(255,244,190,0)');
  ctx.fillStyle = lamp;
  ctx.fillRect(0, 0, w, h * 0.55);

  // Cheap hallway geometry: floor tiles, walls, pipes, door outlines.
  ctx.fillStyle = '#77745f';
  ctx.beginPath();
  ctx.moveTo(0, h * 0.72);
  ctx.lineTo(w, h * 0.72);
  ctx.lineTo(w, h);
  ctx.lineTo(0, h);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = 'rgba(35,32,24,0.35)';
  ctx.lineWidth = 3;
  for (let i = 0; i <= 8; i += 1) {
    ctx.beginPath();
    ctx.moveTo((i / 8) * w, h * 0.72);
    ctx.lineTo((i / 8) * w + (i - 4) * 26, h);
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.moveTo(0, h * 0.84);
  ctx.lineTo(w, h * 0.84);
  ctx.stroke();

  // Left apartment door and dark elevator on the right.
  ctx.fillStyle = '#6b543c';
  ctx.fillRect(w * 0.02, h * 0.27, w * 0.23, h * 0.48);
  ctx.strokeStyle = '#33261a';
  ctx.lineWidth = 7;
  ctx.strokeRect(w * 0.02, h * 0.27, w * 0.23, h * 0.48);
  ctx.fillStyle = '#c6a056';
  ctx.beginPath();
  ctx.arc(w * 0.22, h * 0.53, 6, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#777c7a';
  ctx.fillRect(w * 0.74, h * 0.25, w * 0.22, h * 0.5);
  ctx.strokeStyle = '#343836';
  ctx.lineWidth = 7;
  ctx.strokeRect(w * 0.74, h * 0.25, w * 0.22, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(w * 0.85, h * 0.25);
  ctx.lineTo(w * 0.85, h * 0.75);
  ctx.stroke();

  // Pipe and cable.
  ctx.fillStyle = 'rgba(224,224,210,0.75)';
  ctx.fillRect(w * 0.285, 0, 10, h * 0.75);
  ctx.fillStyle = 'rgba(40,36,26,0.55)';
  ctx.fillRect(w * 0.62, 0, 5, h * 0.7);

  // Wall announcement, cheap stencil typography.
  ctx.save();
  ctx.translate(w * 0.66, h * 0.62);
  ctx.rotate(-0.035);
  ctx.fillStyle = 'rgba(236,230,208,0.88)';
  ctx.fillRect(-w * 0.17, -h * 0.085, w * 0.34, h * 0.16);
  ctx.strokeStyle = 'rgba(63,56,42,0.55)';
  ctx.lineWidth = 3;
  ctx.strokeRect(-w * 0.17, -h * 0.085, w * 0.34, h * 0.16);
  ctx.fillStyle = '#2f2c24';
  ctx.font = '700 17px Oswald, Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('НЕ ОТКРЫВАЙТЕ СЕБЕ.', 0, -h * 0.025);
  ctx.fillText('САМИ ОТКРОЮТ', 0, h * 0.032);
  ctx.restore();

  // Draw the double: olive sweater, empty cuffs, no hands.
  if (!empty) {
    const cx = w * 0.5;
    const baseY = h * 0.93;
    const jitter = Math.sin(time * 2.1) * 1.2;
    // legs
    ctx.fillStyle = '#2c302b';
    roundRect(ctx, cx - 46, baseY - 150, 36, 150, 12);
    ctx.fill();
    roundRect(ctx, cx + 10, baseY - 150, 36, 150, 12);
    ctx.fill();
    // shoes
    ctx.fillStyle = '#1d1d1b';
    roundRect(ctx, cx - 54, baseY - 18, 52, 22, 8);
    ctx.fill();
    roundRect(ctx, cx + 4, baseY - 18, 52, 22, 8);
    ctx.fill();
    // olive sweater torso
    ctx.fillStyle = OLIVE;
    roundRect(ctx, cx - 78 + jitter * 0.4, baseY - 330, 156, 195, 34);
    ctx.fill();
    ctx.strokeStyle = OLIVE_DARK;
    ctx.lineWidth = 5;
    ctx.stroke();
    // collar
    ctx.fillStyle = OLIVE_DARK;
    roundRect(ctx, cx - 34, baseY - 340, 68, 30, 14);
    ctx.fill();
    // sleeves with empty dark cuffs (no hands)
    ctx.lineWidth = 28;
    ctx.lineCap = 'round';
    ctx.strokeStyle = OLIVE;
    if (sleevesTied) {
      ctx.beginPath();
      ctx.moveTo(cx - 72, baseY - 298);
      ctx.quadraticCurveTo(cx - 44, baseY - 238, cx - 5, baseY - 244);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(cx + 72, baseY - 298);
      ctx.quadraticCurveTo(cx + 44, baseY - 238, cx + 5, baseY - 244);
      ctx.stroke();
      // knot loops
      ctx.strokeStyle = OLIVE_DARK;
      ctx.lineWidth = 7;
      ctx.beginPath();
      ctx.arc(cx, baseY - 243, 17, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(cx - 12, baseY - 232);
      ctx.lineTo(cx - 28, baseY - 198);
      ctx.moveTo(cx + 12, baseY - 232);
      ctx.lineTo(cx + 30, baseY - 202);
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.moveTo(cx - 72, baseY - 298);
      ctx.quadraticCurveTo(cx - 98, baseY - 220, cx - 86, baseY - 162);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(cx + 72, baseY - 298);
      ctx.quadraticCurveTo(cx + 98, baseY - 220, cx + 86, baseY - 162);
      ctx.stroke();
      // empty dark cuff openings
      ctx.fillStyle = '#161713';
      ctx.beginPath();
      ctx.ellipse(cx - 86, baseY - 152, 19, 14, 0.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.ellipse(cx + 86, baseY - 152, 19, 14, -0.2, 0, Math.PI * 2);
      ctx.fill();
      // sleeve ribbing
      ctx.strokeStyle = '#2f3522';
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.moveTo(cx - 101, baseY - 174);
      ctx.lineTo(cx - 70, baseY - 164);
      ctx.moveTo(cx + 101, baseY - 174);
      ctx.lineTo(cx + 70, baseY - 164);
      ctx.stroke();
    }
    // neck + head
    ctx.fillStyle = '#c7b19a';
    ctx.fillRect(cx - 15, baseY - 372, 30, 42);
    ctx.fillStyle = '#d8c1aa';
    ctx.beginPath();
    ctx.ellipse(cx + jitter, baseY - 420, 56, 68, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#9f8872';
    ctx.lineWidth = 4;
    ctx.stroke();
    // cheap face: hollow eyes, thin mouth
    ctx.fillStyle = '#2b2623';
    ctx.beginPath();
    ctx.ellipse(cx - 20 + jitter, baseY - 428, 9, 6, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(cx + 20 + jitter, baseY - 428, 9, 6, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#3a302b';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(cx - 14, baseY - 392);
    ctx.quadraticCurveTo(cx, baseY - 388, cx + 14, baseY - 392);
    ctx.stroke();
  }

  // Overexposure bloom and camera artefacts.
  ctx.fillStyle = 'rgba(255,250,222,0.18)';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = 'rgba(13,15,11,0.35)';
  const band = Math.floor(time * 8) % 6;
  ctx.fillRect(0, (band / 6) * h, w, 3);
  ctx.strokeStyle = 'rgba(20,18,14,0.3)';
  ctx.lineWidth = 10;
  ctx.strokeRect(5, 5, w - 10, h - 10);
}

function drawEyeFeed(ctx: CanvasRenderingContext2D, w: number, h: number, blink: number, time: number): void {
  ctx.fillStyle = '#0b0908';
  ctx.fillRect(0, 0, w, h);
  const cx = w * 0.5;
  const cy = h * 0.5;
  const rx = w * 0.37;
  const ry = h * 0.34;
  // Skin around the peephole.
  ctx.fillStyle = '#57423a';
  ctx.fillRect(0, 0, w, h);
  // Eye globe.
  if (blink > 0.02) {
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry * blink, 0, 0, Math.PI * 2);
    ctx.clip();
    const sclera = ctx.createRadialGradient(cx, cy, 10, cx, cy, rx);
    sclera.addColorStop(0, '#fbf8ea');
    sclera.addColorStop(0.82, '#e2dfd1');
    sclera.addColorStop(1, '#b8b4a3');
    ctx.fillStyle = sclera;
    ctx.fillRect(cx - rx, cy - ry, rx * 2, ry * 2);
    // red veins
    ctx.strokeStyle = 'rgba(150,48,38,0.45)';
    ctx.lineWidth = 3;
    for (let i = 0; i < 7; i += 1) {
      const a = (i / 7) * Math.PI * 2 + 0.4;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * rx * 0.92, cy + Math.sin(a) * ry * 0.88);
      ctx.quadraticCurveTo(
        cx + Math.cos(a + 0.2) * rx * 0.62,
        cy + Math.sin(a + 0.2) * ry * 0.58,
        cx + Math.cos(a - 0.06) * rx * 0.35,
        cy + Math.sin(a - 0.06) * ry * 0.34,
      );
      ctx.stroke();
    }
    const lookX = Math.sin(time * 1.7) * rx * 0.15;
    const lookY = Math.cos(time * 1.3) * ry * 0.1;
    const irisR = ry * 0.48;
    ctx.fillStyle = '#4e5f55';
    ctx.beginPath();
    ctx.arc(cx + lookX, cy + lookY, irisR, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#20261f';
    ctx.lineWidth = 8;
    ctx.stroke();
    ctx.fillStyle = '#090909';
    ctx.beginPath();
    ctx.arc(cx + lookX, cy + lookY, irisR * 0.38, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.beginPath();
    ctx.arc(cx + lookX - irisR * 0.38, cy + lookY - irisR * 0.36, irisR * 0.14, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  // Eyelids / cheap flesh cover.
  ctx.fillStyle = '#6b4f43';
  const lidClose = 1 - blink;
  ctx.beginPath();
  ctx.ellipse(cx, cy, rx * 1.2, ry * 1.25, 0, 0, Math.PI * 2);
  ctx.ellipse(cx, cy, rx, ry * Math.max(0.001, blink), 0, 0, Math.PI * 2, true);
  ctx.fill();
  ctx.fillStyle = '#4e382f';
  if (blink <= 0.02) {
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx * 1.02, 8, 0, 0, Math.PI * 2);
    ctx.fill();
  } else {
    ctx.fillRect(cx - rx, cy - ry * blink - 5, rx * 2, 10);
    ctx.fillRect(cx - rx, cy + ry * blink - 5, rx * 2, 10);
  }
  ctx.fillStyle = `rgba(255,245,220,${0.15 + lidClose * 0.25})`;
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = 'rgba(10,8,7,0.4)';
  ctx.fillRect(0, 0, w, h * 0.08);
  ctx.fillRect(0, h * 0.92, w, h * 0.08);
}

function drawMirror(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  snapshot: PeepholeSnapshot,
  time: number,
): void {
  // Mirror surface and frame.
  const bg = ctx.createLinearGradient(0, 0, w, h);
  bg.addColorStop(0, '#1c2420');
  bg.addColorStop(0.55, '#27302b');
  bg.addColorStop(1, '#121614');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = '#6e7468';
  ctx.lineWidth = 10;
  roundRect(ctx, 6, 6, w - 12, h - 12, 22);
  ctx.stroke();
  const stage = snapshot.infiltrateStage;
  const cx = w * 0.5;
  // reflected door at the back
  if (stage < 3) {
    ctx.fillStyle = '#2f403d';
    ctx.fillRect(w * 0.32, h * 0.18, w * 0.36, h * 0.62);
    ctx.strokeStyle = '#151d1c';
    ctx.lineWidth = 5;
    ctx.strokeRect(w * 0.32, h * 0.18, w * 0.36, h * 0.62);
    ctx.fillStyle = '#202b29';
    ctx.fillRect(w * 0.34, h * 0.2, w * 0.32, h * 0.58);
    if (stage >= 1) {
      // boots under the door
      ctx.fillStyle = '#171513';
      roundRect(ctx, w * 0.4, h * 0.72, w * 0.08, h * 0.15, 8);
      ctx.fill();
      roundRect(ctx, w * 0.52, h * 0.72, w * 0.08, h * 0.15, 8);
      ctx.fill();
      ctx.fillStyle = '#0c0b0a';
      ctx.fillRect(w * 0.39, h * 0.84, w * 0.1, h * 0.04);
      ctx.fillRect(w * 0.51, h * 0.84, w * 0.1, h * 0.04);
    }
    if (stage >= 2) {
      // olive sleeve crawling over the floor
      ctx.strokeStyle = OLIVE;
      ctx.lineWidth = 30;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(w * 0.68, h * 0.86);
      ctx.quadraticCurveTo(w * 0.52, h * 0.74, w * 0.36 + Math.sin(time * 2.6) * 8, h * 0.86);
      ctx.stroke();
      ctx.fillStyle = '#13140f';
      ctx.beginPath();
      ctx.ellipse(w * 0.35 + Math.sin(time * 2.6) * 8, h * 0.86, 18, 13, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  } else {
    // nape in the mirror — huge close-up
    ctx.fillStyle = OLIVE;
    roundRect(ctx, w * 0.16, h * 0.58, w * 0.68, h * 0.5, 30);
    ctx.fill();
    ctx.fillStyle = '#c2a58e';
    ctx.beginPath();
    ctx.ellipse(cx + Math.sin(time * 1.1) * 2, h * 0.45, w * 0.25, h * 0.34, 0, 0, Math.PI * 2);
    ctx.fill();
    // ears
    ctx.fillStyle = '#b3947d';
    ctx.beginPath();
    ctx.ellipse(w * 0.24, h * 0.47, w * 0.035, h * 0.09, -0.15, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(w * 0.76, h * 0.47, w * 0.035, h * 0.09, 0.15, 0, Math.PI * 2);
    ctx.fill();
    // collar and stubble
    ctx.fillStyle = OLIVE_DARK;
    roundRect(ctx, w * 0.3, h * 0.65, w * 0.4, h * 0.12, 16);
    ctx.fill();
    ctx.strokeStyle = 'rgba(70,55,42,0.55)';
    ctx.lineWidth = 2;
    for (let i = 0; i < 9; i += 1) {
      ctx.beginPath();
      ctx.moveTo(w * (0.36 + i * 0.035), h * 0.62);
      ctx.lineTo(w * (0.35 + i * 0.035), h * 0.68);
      ctx.stroke();
    }
  }
  // reflection streak and grain
  ctx.strokeStyle = 'rgba(220,238,228,0.22)';
  ctx.lineWidth = 16;
  ctx.beginPath();
  ctx.moveTo(w * 0.12, h * 0.88);
  ctx.lineTo(w * 0.86, h * 0.12);
  ctx.stroke();
  ctx.fillStyle = 'rgba(200,220,210,0.05)';
  for (let i = 0; i < 5; i += 1) {
    ctx.fillRect(0, ((i * 61 + Math.floor(time * 8) * 17) % h), w, 2);
  }
}

function drawPhoto(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  // 3×4 mugshot / ID photo, overexposed flash.
  const bg = ctx.createLinearGradient(0, 0, 0, h);
  bg.addColorStop(0, '#9aa6ab');
  bg.addColorStop(0.58, '#8e989b');
  bg.addColorStop(0.585, '#6e7678');
  bg.addColorStop(1, '#586062');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);
  // height lines
  ctx.strokeStyle = 'rgba(28,30,31,0.25)';
  ctx.lineWidth = 2;
  for (let y = 70; y < h * 0.58; y += 46) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
    ctx.stroke();
  }
  const cx = w * 0.5;
  // olive sweater torso with empty shoulders/cuffs
  ctx.fillStyle = OLIVE;
  roundRect(ctx, cx - 122, h * 0.5, 244, 245, 36);
  ctx.fill();
  ctx.strokeStyle = OLIVE_DARK;
  ctx.lineWidth = 6;
  ctx.stroke();
  ctx.lineWidth = 36;
  ctx.lineCap = 'round';
  ctx.strokeStyle = OLIVE;
  ctx.beginPath();
  ctx.moveTo(cx - 106, h * 0.57);
  ctx.quadraticCurveTo(cx - 142, h * 0.72, cx - 132, h * 0.86);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(cx + 106, h * 0.57);
  ctx.quadraticCurveTo(cx + 142, h * 0.72, cx + 132, h * 0.86);
  ctx.stroke();
  ctx.fillStyle = '#12130f';
  ctx.beginPath();
  ctx.ellipse(cx - 132, h * 0.875, 24, 17, 0.15, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(cx + 132, h * 0.875, 24, 17, -0.15, 0, Math.PI * 2);
  ctx.fill();
  // neck, head, simple face
  ctx.fillStyle = '#c5ad98';
  ctx.fillRect(cx - 23, h * 0.48, 46, 46);
  ctx.fillStyle = '#d7c1ac';
  ctx.beginPath();
  ctx.ellipse(cx, h * 0.34, 80, 102, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#967f6d';
  ctx.lineWidth = 5;
  ctx.stroke();
  ctx.fillStyle = '#2a2522';
  ctx.beginPath();
  ctx.ellipse(cx - 29, h * 0.33, 13, 8, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(cx + 29, h * 0.33, 13, 8, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#40342e';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(cx - 19, h * 0.42);
  ctx.quadraticCurveTo(cx, h * 0.425, cx + 19, h * 0.42);
  ctx.stroke();
  // plaque
  ctx.fillStyle = '#e6e2d4';
  ctx.fillRect(18, 16, 142, 56);
  ctx.fillStyle = '#262420';
  ctx.font = '700 26px Oswald, Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(PEEPHOLE_DATE, 89, 52);
  // flash glare
  const glare = ctx.createLinearGradient(0, 0, w, 0);
  glare.addColorStop(0, 'rgba(255,255,255,0.28)');
  glare.addColorStop(0.45, 'rgba(255,255,255,0.05)');
  glare.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = glare;
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = 'rgba(0,0,0,0.35)';
  ctx.lineWidth = 14;
  ctx.strokeRect(7, 7, w - 14, h - 14);
}

function drawReverse(ctx: CanvasRenderingContext2D, w: number, h: number, snapshot: PeepholeSnapshot, time: number): void {
  const warm = snapshot.variant === 'warm';
  const bg = ctx.createLinearGradient(0, 0, w, h);
  if (warm) {
    bg.addColorStop(0, '#f0e4b7');
    bg.addColorStop(0.5, '#c9c08f');
    bg.addColorStop(1, '#77745f');
  } else {
    bg.addColorStop(0, '#c9c7ad');
    bg.addColorStop(0.5, '#9c9a82');
    bg.addColorStop(1, '#5d5c50');
  }
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = warm ? '#8a836b' : '#6d695c';
  ctx.fillRect(0, h * 0.7, w, h * 0.3);
  ctx.strokeStyle = 'rgba(30,28,22,0.28)';
  ctx.lineWidth = 4;
  for (let i = 0; i <= 8; i += 1) {
    ctx.beginPath();
    ctx.moveTo((i / 8) * w, h * 0.7);
    ctx.lineTo((i / 8) * w + (i - 4) * 34, h);
    ctx.stroke();
  }
  // ceiling lamp
  ctx.fillStyle = 'rgba(255,248,214,0.92)';
  ctx.beginPath();
  ctx.ellipse(w * 0.52, h * 0.08, w * 0.16, h * 0.045, 0, 0, Math.PI * 2);
  ctx.fill();

  // baseline skirting
  ctx.fillStyle = 'rgba(60,54,42,0.35)';
  ctx.fillRect(0, h * 0.67, w, 9);

  // elevator on the right
  const liftX = w * 0.68;
  const liftY = h * 0.24;
  const liftW = w * 0.25;
  const liftH = h * 0.46;
  ctx.fillStyle = warm ? '#747a78' : '#4f5452';
  ctx.fillRect(liftX, liftY, liftW, liftH);
  ctx.strokeStyle = '#2f3332';
  ctx.lineWidth = 8;
  ctx.strokeRect(liftX, liftY, liftW, liftH);
  ctx.beginPath();
  ctx.moveTo(liftX + liftW / 2, liftY);
  ctx.lineTo(liftX + liftW / 2, liftY + liftH);
  ctx.stroke();
  if (!warm) {
    // empty enormous boots in the lift doorway
    ctx.fillStyle = '#151514';
    roundRect(ctx, liftX + liftW * 0.15, liftY + liftH * 0.3, liftW * 0.28, liftH * 0.62, 10);
    ctx.fill();
    roundRect(ctx, liftX + liftW * 0.57, liftY + liftH * 0.3, liftW * 0.28, liftH * 0.62, 10);
    ctx.fill();
    ctx.fillStyle = '#0b0b0a';
    ctx.fillRect(liftX + liftW * 0.13, liftY + liftH * 0.84, liftW * 0.32, liftH * 0.08);
    ctx.fillRect(liftX + liftW * 0.55, liftY + liftH * 0.84, liftW * 0.32, liftH * 0.08);
  }

  // basement door (peeling green) on the left, slightly open with the double inside
  const doorX = w * 0.06;
  const doorY = h * 0.17;
  const doorW = w * 0.31;
  const doorH = h * 0.66;
  ctx.fillStyle = '#2b3b36';
  ctx.fillRect(doorX, doorY, doorW, doorH);
  ctx.fillStyle = '#237f76';
  ctx.fillRect(doorX + 10, doorY + 10, doorW - 20, doorH - 20);
  ctx.fillStyle = '#b96a3c';
  for (let i = 0; i < 9; i += 1) {
    const px = doorX + 22 + ((i * 53) % Math.max(20, doorW - 60));
    const py = doorY + 30 + ((i * 71) % Math.max(20, doorH - 70));
    ctx.beginPath();
    ctx.ellipse(px, py, 12 + (i % 3) * 6, 8 + (i % 4) * 5, i * 0.6, 0, Math.PI * 2);
    ctx.fill();
  }
  // open crack with dark basement and the double standing inside
  const crackX = doorX + doorW - 66;
  ctx.fillStyle = '#0c0e0c';
  ctx.fillRect(crackX, doorY + 12, 54, doorH - 24);
  ctx.fillStyle = OLIVE;
  roundRect(ctx, crackX + 6, doorY + doorH * 0.42, 42, doorH * 0.4, 10);
  ctx.fill();
  ctx.fillStyle = '#d4bea9';
  ctx.beginPath();
  ctx.ellipse(crackX + 28, doorY + doorH * 0.33, 18, 23, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#171713';
  ctx.beginPath();
  ctx.arc(crackX + 19, doorY + doorH * 0.33, 3.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(crackX + 37, doorY + doorH * 0.33, 3.2, 0, Math.PI * 2);
  ctx.fill();
  // peephole
  ctx.fillStyle = '#15100c';
  ctx.beginPath();
  ctx.arc(doorX + doorW * 0.46, doorY + doorH * 0.35, 17, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#c6a056';
  ctx.lineWidth = 5;
  ctx.stroke();
  // door handle
  ctx.fillStyle = '#c6a056';
  ctx.beginPath();
  ctx.arc(doorX + doorW * 0.33, doorY + doorH * 0.62, 9, 0, Math.PI * 2);
  ctx.fill();

  // wall between door and lift: variant props
  if (warm) {
    // windowsill + pot of green onion
    ctx.fillStyle = '#e7dfc8';
    ctx.fillRect(w * 0.405, h * 0.61, w * 0.22, 15);
    ctx.fillStyle = '#9a5b3a';
    roundRect(ctx, w * 0.47, h * 0.48, w * 0.09, h * 0.135, 9);
    ctx.fill();
    ctx.fillStyle = '#2c2118';
    ctx.fillRect(w * 0.474, h * 0.478, w * 0.082, 5);
    ctx.strokeStyle = '#3f8f38';
    ctx.lineWidth = 6;
    ctx.lineCap = 'round';
    for (let i = 0; i < 6; i += 1) {
      const baseX = w * 0.5 + (i - 2.5) * 6;
      const sx = w * 0.5 + Math.cos(i * 1.04) * 26;
      ctx.beginPath();
      ctx.moveTo(baseX, h * 0.48);
      ctx.quadraticCurveTo(sx, h * 0.37, sx + Math.sin(time * 1.4 + i) * 8, h * 0.25 - (i % 3) * 10);
      ctx.stroke();
    }
    // lift button + finger pressing it
    ctx.fillStyle = '#2d302e';
    ctx.fillRect(liftX - 34, liftY + 88, 24, 86);
    ctx.fillStyle = '#ffd873';
    ctx.beginPath();
    ctx.arc(liftX - 22, liftY + 118, 9, 0, Math.PI * 2);
    ctx.fill();
    ctx.save();
    ctx.translate(liftX - 50, liftY + 92);
    ctx.rotate(-0.9);
    ctx.fillStyle = '#d2a381';
    roundRect(ctx, -14, -64, 28, 112, 14);
    ctx.fill();
    ctx.fillStyle = '#f4e2d6';
    ctx.beginPath();
    ctx.ellipse(-2, -58, 9, 14, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  } else {
    // notice with glove silhouettes
    ctx.save();
    ctx.translate(w * 0.5, h * 0.36);
    ctx.rotate(-0.04);
    ctx.fillStyle = '#ece7d8';
    ctx.fillRect(-w * 0.13, -h * 0.16, w * 0.26, h * 0.32);
    ctx.strokeStyle = '#4f483d';
    ctx.lineWidth = 4;
    ctx.strokeRect(-w * 0.13, -h * 0.16, w * 0.26, h * 0.32);
    ctx.fillStyle = '#26241f';
    ctx.font = '700 22px Oswald, Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('ЭТИ ДВЕ ЗАБРАЛИ', 0, -h * 0.095);
    ctx.fillText('РОДИТЕЛИ', 0, -h * 0.05);
    ctx.fillStyle = '#b9a58b';
    for (let i = 0; i < 2; i += 1) {
      const gx = -w * 0.05 + i * w * 0.1;
      ctx.beginPath();
      ctx.ellipse(gx, h * 0.055, 18, 26, 0, 0, Math.PI * 2);
      ctx.fill();
      for (let f = 0; f < 4; f += 1) {
        ctx.beginPath();
        ctx.ellipse(gx - 14 + f * 9, h * 0.055 - 32, 5, 17, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.fillStyle = '#3a352d';
    ctx.font = '500 17px "PT Serif", serif';
    ctx.fillText('Подвал не отпустил.', 0, h * 0.135);
    ctx.restore();
  }

  // «32 МАЯ» OSD
  ctx.fillStyle = 'rgba(15,15,12,0.65)';
  ctx.fillRect(18, 16, 126, 38);
  ctx.fillStyle = '#f1ead6';
  ctx.font = '700 22px monospace';
  ctx.textAlign = 'left';
  ctx.fillText(PEEPHOLE_DATE, 28, 42);
  ctx.fillStyle = 'rgba(255,250,225,0.14)';
  ctx.fillRect(0, 0, w, h);
}

export class PeepholeScene {
  readonly group = new Group();
  private readonly bootsGroup = new Group();
  private readonly sleeveGroup = new Group();
  private readonly recorderLight: PointLight;
  private readonly peepholeLight: PointLight;
  private readonly clueLight: PointLight;
  private readonly recorderLabel: Sprite;
  private readonly peepholeLabel: Sprite;
  private readonly peepholeMarker: Mesh;
  private readonly recorderMarker: Mesh;

  private readonly feedCanvas: HTMLCanvasElement;
  private readonly mirrorCanvas: HTMLCanvasElement;
  private readonly photoCanvas: HTMLCanvasElement;
  private readonly reverseCanvas: HTMLCanvasElement;
  private readonly feedTexture: CanvasTexture;
  private readonly mirrorTexture: CanvasTexture;
  private readonly photoTexture: CanvasTexture;
  private readonly reverseTexture: CanvasTexture;

  private readonly xrRoot = new Group();
  private readonly xrPanelCanvas: HTMLCanvasElement;
  private readonly xrPanelTexture: CanvasTexture;
  private readonly xrPanel: Mesh;
  private readonly xrDisplay: Mesh;
  private readonly xrDisplayMaterial: MeshBasicMaterial;
  private readonly xrButtonGroup = new Group();
  private xrButtons: Array<{ mesh: Mesh; action: PeepholeAction; label: string }> = [];
  private xrKey = '';
  private xrPanelText = '';

  private visible = false;
  private feedClock = 1;
  private lastFeedSig = '';
  private lastMirrorSig = '';
  private lastPhotoDrawn = false;
  private lastReverseSig = '';
  private feedUpdates = 0;
  private drawTime = 0;
  private lastSnapshot: PeepholeSnapshot | null = null;
  private readonly recorderPos = new Vector3();
  private readonly tempV = new Vector3();

  constructor(scene: Object3D, private readonly basement: Basement) {
    this.group.name = 'Peephole_Chapter3';
    this.group.visible = false;
    scene.add(this.group);

    // Boots appearing under the door at stage 1.
    const bootMat = new MeshStandardMaterial({ color: 0x1a1917, roughness: 0.78, emissive: 0x1d140d, emissiveIntensity: 0.7 });
    for (const side of [-1, 1]) {
      const boot = new Group();
      const shaft = new Mesh(new BoxGeometry(0.12, 0.28, 0.1), bootMat);
      shaft.position.y = 0.2;
      const foot = new Mesh(new BoxGeometry(0.16, 0.1, 0.28), bootMat);
      foot.position.set(0, 0.07, 0.08);
      boot.add(shaft, foot);
      boot.position.set(2.55 + side * 0.13, 0.01, DOOR.z + 0.32);
      boot.rotation.y = side * 0.12;
      this.bootsGroup.add(boot);
    }
    this.bootsGroup.visible = false;
    this.group.add(this.bootsGroup);

    // Olive sleeve with empty cuff creeping over the floor at stage 2.
    const oliveMat = new MeshStandardMaterial({ color: 0x55603c, roughness: 0.95, emissive: 0x1b2013, emissiveIntensity: 0.7 });
    const sleeve = new Mesh(new CapsuleGeometry(0.075, 0.62, 8, 12), oliveMat);
    sleeve.rotation.x = Math.PI / 2;
    sleeve.rotation.z = 0.42;
    sleeve.position.set(0, 0, 0);
    const cuff = new Mesh(
      new CylinderGeometry(0.095, 0.085, 0.12, 12, 1, true),
      new MeshStandardMaterial({ color: 0x333a24, roughness: 0.95, side: 2 }),
    );
    cuff.rotation.x = Math.PI / 2;
    cuff.rotation.z = 0.42;
    cuff.position.set(0.15, 0.0, -0.3);
    const cuffHole = new Mesh(new SphereGeometry(0.078, 12, 8), new MeshBasicMaterial({ color: 0x090a08 }));
    cuffHole.scale.set(1, 0.25, 0.9);
    cuffHole.position.set(0.15, 0.0, -0.34);
    this.sleeveGroup.add(sleeve, cuff, cuffHole);
    this.sleeveGroup.position.set(2.25, 0.07, -2.95);
    this.sleeveGroup.visible = false;
    this.group.add(this.sleeveGroup);

    // Door peephole marker and glow.
    this.peepholeMarker = new Mesh(
      new SphereGeometry(0.025, 12, 10),
      new MeshBasicMaterial({ color: 0x3a2c1d, transparent: true, opacity: 0.35 }),
    );
    this.peepholeMarker.position.copy(DOOR_PEEP);
    this.group.add(this.peepholeMarker);
    this.peepholeLight = new PointLight(0xffdca8, 0.7, 2.4, 2);
    this.peepholeLight.position.set(DOOR_PEEP.x, DOOR_PEEP.y + 0.1, DOOR_PEEP.z + 0.3);
    this.group.add(this.peepholeLight);
    this.clueLight = new PointLight(0xffd9a8, 0, 2.8, 2);
    this.clueLight.position.set(2.1, 0.55, -2.7);
    this.group.add(this.clueLight);
    this.peepholeLabel = this.makeLabel('Глазок · посмотреть', 0.5);
    this.peepholeLabel.position.set(DOOR_PEEP.x, DOOR_PEEP.y + 0.3, DOOR_PEEP.z + 0.08);
    this.group.add(this.peepholeLabel);

    // Recorder marker at the existing tape recorder prop.
    this.refreshPositions();
    this.recorderMarker = new Mesh(
      new SphereGeometry(0.026, 12, 10),
      new MeshBasicMaterial({ color: 0x3a2c1d, transparent: true, opacity: 0.4 }),
    );
    this.recorderMarker.position.copy(this.recorderPos);
    this.group.add(this.recorderMarker);
    this.recorderLight = new PointLight(0xffdca8, 0.6, 2.2, 2);
    this.recorderLight.position.set(this.recorderPos.x, this.recorderPos.y + 0.35, this.recorderPos.z + 0.25);
    this.group.add(this.recorderLight);
    this.recorderLabel = this.makeLabel('Магнитофон · записать стук', 0.66);
    this.recorderLabel.position.set(this.recorderPos.x, this.recorderPos.y + 0.42, this.recorderPos.z + 0.05);
    this.group.add(this.recorderLabel);

    // 2D canvases shared by DOM overlays and XR planes.
    this.feedCanvas = ensureCanvas('peephole-feed', 640, 480);
    this.mirrorCanvas = ensureCanvas('peephole-mirror-canvas', 320, 240);
    this.photoCanvas = ensureCanvas('peephole-photo-canvas', 360, 480);
    this.reverseCanvas = ensureCanvas('peephole-reverse-canvas', 640, 480);
    this.feedTexture = new CanvasTexture(this.feedCanvas);
    this.mirrorTexture = new CanvasTexture(this.mirrorCanvas);
    this.photoTexture = new CanvasTexture(this.photoCanvas);
    this.reverseTexture = new CanvasTexture(this.reverseCanvas);
    for (const t of [this.feedTexture, this.mirrorTexture, this.photoTexture, this.reverseTexture]) {
      t.colorSpace = SRGBColorSpace;
    }

    // World XR UI: panel, 4:3 display plane and buttons.
    this.xrPanelCanvas = document.createElement('canvas');
    this.xrPanelCanvas.width = 1024;
    this.xrPanelCanvas.height = 420;
    this.xrPanelTexture = new CanvasTexture(this.xrPanelCanvas);
    this.xrPanelTexture.colorSpace = SRGBColorSpace;
    this.xrPanel = new Mesh(
      new PlaneGeometry(1.16, 0.475),
      new MeshBasicMaterial({ map: this.xrPanelTexture, transparent: true, depthTest: false, depthWrite: false, toneMapped: false }),
    );
    this.xrPanel.position.set(0, 0.42, 0);
    this.xrPanel.renderOrder = 950;
    this.xrDisplayMaterial = new MeshBasicMaterial({
      map: this.feedTexture,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });
    this.xrDisplay = new Mesh(new PlaneGeometry(0.76, 0.57), this.xrDisplayMaterial);
    this.xrDisplay.position.set(0, -0.06, 0.005);
    this.xrDisplay.renderOrder = 955;
    this.xrDisplay.visible = false;
    this.xrRoot.add(this.xrPanel, this.xrDisplay, this.xrButtonGroup);
    this.xrRoot.visible = false;
    this.group.add(this.xrRoot);
  }

  private makeLabel(text: string, scaleX: number): Sprite {
    const texture = makeTexture(512, 96, (ctx) => {
      ctx.clearRect(0, 0, 512, 96);
      ctx.fillStyle = 'rgba(10, 10, 8, 0.78)';
      ctx.fillRect(4, 12, 504, 72);
      ctx.strokeStyle = 'rgba(215, 160, 90, 0.55)';
      ctx.lineWidth = 2;
      ctx.strokeRect(4, 12, 504, 72);
      ctx.fillStyle = '#f0d8ad';
      ctx.font = '600 30px Oswald, Arial, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, 256, 49, 486);
    });
    const sprite = new Sprite(
      new SpriteMaterial({ map: texture, transparent: true, depthTest: false, depthWrite: false }),
    );
    sprite.scale.set(scaleX, (scaleX * 96) / 512, 1);
    sprite.renderOrder = 850;
    return sprite;
  }

  private refreshPositions(): void {
    this.recorderPos.copy(this.basement.radioFocus);
    this.recorderPos.y += 0.04;
  }

  start(): void {
    this.refreshPositions();
    this.visible = true;
    this.group.visible = true;
    this.bootsGroup.visible = false;
    this.sleeveGroup.visible = false;
    this.xrRoot.visible = false;
    this.xrButtonGroup.visible = false;
    this.xrKey = '';
    this.xrPanelText = '';
    this.drawTime = 0;
    this.feedClock = 1;
    this.lastFeedSig = '';
    this.lastMirrorSig = '';
    this.lastReverseSig = '';
    this.lastPhotoDrawn = false;
    this.feedUpdates = 0;
    this.lastSnapshot = null;
    this.peepholeMarker.visible = true;
    this.peepholeLabel.visible = true;
    this.recorderMarker.visible = true;
    this.recorderLabel.visible = true;
  }

  stop(): void {
    this.visible = false;
    this.group.visible = false;
    this.bootsGroup.visible = false;
    this.sleeveGroup.visible = false;
    this.xrRoot.visible = false;
    this.xrButtonGroup.visible = false;
    this.clearXrButtons();
    this.lastSnapshot = null;
  }

  get isActive(): boolean {
    return this.visible;
  }

  targetPosition(action: PeepholeAction): Vector3 {
    this.refreshPositions();
    if (action === 'look') return DOOR_PEEP.clone();
    if (action === 'record') return this.recorderPos.clone();
    return new Vector3();
  }

  pickWorldTarget(raycaster: Raycaster, snapshot: PeepholeSnapshot, handPoint?: Vector3): PeepholeAction | null {
    if (!this.visible) return null;
    const actions = snapshot.actions;
    const candidates: PeepholeAction[] = [];
    if (actions.includes('look')) candidates.push('look');
    if (actions.includes('record')) candidates.push('record');
    if (candidates.length === 0) return null;
    if (handPoint) {
      let best: { action: PeepholeAction; dist: number } | null = null;
      for (const action of candidates) {
        const pos = this.targetPosition(action);
        const d = pos.distanceTo(handPoint);
        if (d <= 0.45 && (!best || d < best.dist)) best = { action, dist: d };
      }
      return best?.action ?? null;
    }
    let best: { action: PeepholeAction; dist: number } | null = null;
    for (const action of candidates) {
      const pos = this.targetPosition(action);
      const delta = pos.clone().sub(raycaster.ray.origin);
      const along = delta.dot(raycaster.ray.direction);
      if (along < 0.25 || along > 4.5) continue;
      const closest = raycaster.ray.origin.clone().addScaledVector(raycaster.ray.direction, along);
      const perp = closest.distanceTo(pos);
      if (perp <= 0.34 && (!best || along < best.dist)) best = { action, dist: along };
    }
    return best?.action ?? null;
  }

  xrButtonPosition(action: PeepholeAction): Vector3 | null {
    if (!this.xrRoot.visible || !this.xrButtonGroup.visible) return null;
    const button = this.xrButtons.find((b) => b.action === action);
    if (!button) return null;
    this.xrRoot.updateMatrixWorld(true);
    return button.mesh.getWorldPosition(new Vector3());
  }

  pickXrButton(raycaster: Raycaster, handPoint?: Vector3): PeepholeAction | null {
    if (!this.xrRoot.visible || !this.xrButtonGroup.visible) return null;
    this.xrRoot.updateMatrixWorld(true);
    if (handPoint) {
      let best: { action: PeepholeAction; dist: number } | null = null;
      for (const button of this.xrButtons) {
        const p = button.mesh.getWorldPosition(new Vector3());
        const dist = p.distanceTo(handPoint);
        if (dist <= 0.3 && (!best || dist < best.dist)) best = { action: button.action, dist };
      }
      return best?.action ?? null;
    }
    const hits = raycaster.intersectObjects(
      this.xrButtons.map((b) => b.mesh),
      false,
    );
    return (hits[0]?.object.userData.peepholeAction as PeepholeAction | undefined) ?? null;
  }

  update(
    snapshot: PeepholeSnapshot,
    camera: Object3D,
    dt: number,
    options: { xrActive: boolean; reducedMotion: boolean; playerPos?: { x: number; z: number } },
  ): void {
    if (!this.visible) return;
    this.lastSnapshot = snapshot;
    this.refreshPositions();
    this.drawTime += dt;
    this.feedClock += dt;
    const active = snapshot.active && snapshot.stage !== 'done';
    this.group.visible = active;

    // 3D clues: boots under the door (1), sleeve on the floor (2–3).
    const inTaskOrCaught =
      snapshot.stage === 'task' || snapshot.stage === 'caught' || snapshot.stage === 'resolution';
    this.bootsGroup.visible = active && snapshot.infiltrateStage >= 1 && inTaskOrCaught;
    this.sleeveGroup.visible = active && snapshot.infiltrateStage >= 2 && inTaskOrCaught;
    if (this.sleeveGroup.visible) {
      const k = snapshot.infiltrateStage >= 3 ? 1 : 0.35;
      const slide = Math.sin(this.drawTime * 1.6) * 0.035;
      this.sleeveGroup.position.set(
        2.25 - k * 0.75 - snapshot.unobservedTime * 0.03,
        0.07,
        -2.95 + k * 0.65 + slide,
      );
      this.sleeveGroup.rotation.y = Math.sin(this.drawTime * 1.2) * 0.08 - 0.2;
    }

    const available = snapshot.actions;
    const showLook = available.includes('look') && snapshot.stage !== 'intro';
    const showRecord = available.includes('record');
    this.peepholeMarker.visible = active && showLook;
    this.peepholeLabel.visible = active && showLook;
    this.recorderMarker.visible = active && showRecord;
    this.recorderLabel.visible = active && showRecord;
    const pulse = 0.55 + 0.25 * Math.sin(this.drawTime * 4.2);
    (this.peepholeMarker.material as MeshBasicMaterial).opacity = pulse;
    (this.recorderMarker.material as MeshBasicMaterial).opacity = pulse;
    this.peepholeLight.intensity = showLook ? 0.65 + pulse * 0.35 : 0.2;
    this.recorderLight.intensity = showRecord ? 0.6 + pulse * 0.35 : 0.15;
    this.clueLight.intensity = this.sleeveGroup.visible ? 1.25 : this.bootsGroup.visible ? 1.0 : 0;

    // 8 fps canvases.
    const needFeed = snapshot.viewOpen && snapshot.viewMode !== 'closed' && snapshot.viewMode !== 'reverse';
    const needMirror = snapshot.mirrorHeld && !snapshot.viewOpen && active;
    const needPhoto = snapshot.photoVisible;
    const needReverse = snapshot.reverseVisible;
    const feedSig = `${snapshot.viewMode}|${snapshot.sleevesTied}|${snapshot.eyeBlink}|${snapshot.infiltrateStage}`;
    const mirrorSig = `${snapshot.infiltrateStage}|${snapshot.variant}|${snapshot.viewOpen}`;
    const reverseSig = `${snapshot.variant}|${snapshot.stage}|${snapshot.checkVisible}`;
    const due = this.feedClock >= 1 / FEED_FPS;
    if (due) this.feedClock = this.feedClock % (1 / FEED_FPS);
    if (needFeed && (due || feedSig !== this.lastFeedSig)) {
      this.drawFeed(snapshot);
      this.lastFeedSig = feedSig;
      this.lastMirrorSig = '';
    }
    if (needMirror && (due || mirrorSig !== this.lastMirrorSig)) {
      this.drawMirrorCanvas(snapshot);
      this.lastMirrorSig = mirrorSig;
    }
    if (needPhoto && !this.lastPhotoDrawn) {
      this.drawPhotoCanvas();
      this.lastPhotoDrawn = true;
    }
    if (!needPhoto) this.lastPhotoDrawn = false;
    if (needReverse && (due || reverseSig !== this.lastReverseSig)) {
      this.drawReverseCanvas(snapshot);
      this.lastReverseSig = reverseSig;
    }
    this.feedTexture.needsUpdate = true;
    this.mirrorTexture.needsUpdate = true;
    this.photoTexture.needsUpdate = true;
    this.reverseTexture.needsUpdate = true;

    if (options.xrActive) {
      this.updateXrUi(snapshot, camera);
    } else {
      this.xrRoot.visible = false;
    }
  }

  private drawFeed(snapshot: PeepholeSnapshot): void {
    const ctx = get2d(this.feedCanvas);
    if (!ctx) return;
    const w = this.feedCanvas.width;
    const h = this.feedCanvas.height;
    ctx.clearRect(0, 0, w, h);
    if (snapshot.viewMode === 'eye') {
      drawEyeFeed(ctx, w, h, snapshot.eyeBlink, this.drawTime);
    } else if (snapshot.viewMode === 'empty') {
      drawHallFeed(ctx, w, h, true, false, this.drawTime);
    } else if (snapshot.viewMode === 'hall') {
      drawHallFeed(ctx, w, h, false, snapshot.sleevesTied, this.drawTime);
    } else {
      ctx.fillStyle = '#0c0d0b';
      ctx.fillRect(0, 0, w, h);
    }
    this.feedUpdates += 1;
  }

  private drawMirrorCanvas(snapshot: PeepholeSnapshot): void {
    const ctx = get2d(this.mirrorCanvas);
    if (!ctx) return;
    ctx.clearRect(0, 0, this.mirrorCanvas.width, this.mirrorCanvas.height);
    drawMirror(ctx, this.mirrorCanvas.width, this.mirrorCanvas.height, snapshot, this.drawTime);
  }

  private drawPhotoCanvas(): void {
    const ctx = get2d(this.photoCanvas);
    if (!ctx) return;
    ctx.clearRect(0, 0, this.photoCanvas.width, this.photoCanvas.height);
    drawPhoto(ctx, this.photoCanvas.width, this.photoCanvas.height);
  }

  private drawReverseCanvas(snapshot: PeepholeSnapshot): void {
    const ctx = get2d(this.reverseCanvas);
    if (!ctx) return;
    ctx.clearRect(0, 0, this.reverseCanvas.width, this.reverseCanvas.height);
    drawReverse(ctx, this.reverseCanvas.width, this.reverseCanvas.height, snapshot, this.drawTime);
  }

  private xrPanelContent(snapshot: PeepholeSnapshot): string {
    const lines: string[] = [snapshot.title, snapshot.hint];
    if (snapshot.subtitle) lines.push(snapshot.subtitle);
    if (snapshot.inventory) lines.push(snapshot.inventory);
    if (snapshot.alertText) lines.push(snapshot.alertText);
    if (snapshot.viewOpen && snapshot.viewMode !== 'reverse' && snapshot.viewMode !== 'eye') {
      lines.push(`${PEEPHOLE_DATE} · ${PEEPHOLE_ANNOUNCEMENT}`);
    }
    if (snapshot.checkVisible) lines.push(PEEPHOLE_CHECK_TEXT);
    if (snapshot.photoVisible) lines.push(PEEPHOLE_PHOTO_STAMP);
    return lines.join('\n');
  }

  private xrDisplayInfo(snapshot: PeepholeSnapshot): { texture: CanvasTexture; w: number; h: number } | null {
    if (snapshot.photoVisible) return { texture: this.photoTexture, w: 0.45, h: 0.6 };
    if (snapshot.reverseVisible) return { texture: this.reverseTexture, w: 0.76, h: 0.57 };
    if (snapshot.viewOpen && snapshot.viewMode !== 'closed' && snapshot.viewMode !== 'reverse') {
      return { texture: this.feedTexture, w: 0.76, h: 0.57 };
    }
    if (snapshot.mirrorHeld && !snapshot.viewOpen && snapshot.stage === 'task') {
      return { texture: this.mirrorTexture, w: 0.56, h: 0.42 };
    }
    return null;
  }

  private updateXrUi(snapshot: PeepholeSnapshot, camera: Object3D): void {
    this.xrRoot.visible = this.visible;
    const cameraPos = camera.getWorldPosition(new Vector3());
    const cameraQuat = camera.getWorldQuaternion(new Quaternion());
    const forward = new Vector3(0, 0, -1).applyQuaternion(cameraQuat);
    const up = new Vector3(0, 1, 0).applyQuaternion(cameraQuat);
    this.xrRoot.position.copy(cameraPos).addScaledVector(forward, 1.4).addScaledVector(up, 0.02);
    this.xrRoot.quaternion.copy(cameraQuat);

    const display = this.xrDisplayInfo(snapshot);
    this.xrDisplay.visible = display !== null && snapshot.active;
    if (display) {
      this.xrDisplay.scale.set(display.w / 0.76, display.h / 0.57, 1);
      this.xrDisplay.position.set(0, -0.1, 0.005);
      if (this.xrDisplayMaterial.map !== display.texture) {
        this.xrDisplayMaterial.map = display.texture;
        this.xrDisplayMaterial.needsUpdate = true;
      }
    }
    this.xrPanel.position.set(0, display ? 0.44 : 0.12, 0);
    this.xrButtonGroup.position.set(0, display ? -0.46 : -0.42, 0);

    const actions = snapshot.actions;
    const labels = actions.map((a) => `${a}:${peepholeActionLabel(a, snapshot)}`);
    const key = `${snapshot.stage}|${labels.join(',')}|${snapshot.mirrorHeld ? 1 : 0}`;
    if (key !== this.xrKey) {
      this.xrKey = key;
      this.rebuildXrButtons(actions, snapshot);
    }
    this.xrButtonGroup.visible = actions.length > 0;
    const panelText = this.xrPanelContent(snapshot);
    if (panelText !== this.xrPanelText) {
      this.xrPanelText = panelText;
      this.paintXrPanel(panelText);
    }
  }

  private clearXrButtons(): void {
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
  }

  private rebuildXrButtons(actions: PeepholeAction[], snapshot: PeepholeSnapshot): void {
    this.clearXrButtons();
    const count = actions.length;
    if (count === 0) return;
    const buttonW = count > 1 ? 0.5 : 0.64;
    const buttonH = 0.18;
    const gap = 0.045;
    const total = count * buttonW + (count - 1) * gap;
    actions.forEach((action, index) => {
      const label = peepholeActionLabel(action, snapshot);
      const texture = makeTexture(512, 144, (ctx) => {
        ctx.fillStyle = '#1a1712';
        ctx.fillRect(0, 0, 512, 144);
        ctx.strokeStyle = '#d7a05a';
        ctx.lineWidth = 6;
        ctx.strokeRect(6, 6, 500, 132);
        ctx.fillStyle = '#f6e8cc';
        ctx.font = '600 34px Oswald, Arial, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, 256, 73, 470);
      });
      const mesh = new Mesh(
        new PlaneGeometry(buttonW, buttonH),
        new MeshBasicMaterial({ map: texture, transparent: true, depthTest: false, toneMapped: false }),
      );
      mesh.position.set(-total / 2 + buttonW / 2 + index * (buttonW + gap), 0, 0);
      mesh.renderOrder = 970;
      mesh.userData.peepholeAction = action;
      this.xrButtonGroup.add(mesh);
      this.xrButtons.push({ mesh, action, label });
    });
  }

  private paintXrPanel(text: string): void {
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
    ctx.font = '600 28px Oswald, Arial, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText('КТО ТАМ? — Я', 42, 26);
    ctx.fillStyle = '#f5e9d4';
    ctx.font = '26px "PT Serif", Arial, serif';
    let y = 72;
    for (const line of text.split('\n')) {
      if (!line) continue;
      if (y > h - 48) break;
      y = wrapText(ctx, line, 42, y, w - 84, 32);
      y += 4;
    }
    this.xrPanelTexture.needsUpdate = true;
  }

  debugState(): Record<string, unknown> {
    const snap = this.lastSnapshot;
    return {
      visible: this.visible,
      bootsVisible: this.bootsGroup.visible,
      sleeveVisible: this.sleeveGroup.visible,
      feedVisible: Boolean(snap && snap.viewOpen && snap.viewMode !== 'closed' && snap.viewMode !== 'reverse'),
      feedMode: snap?.viewMode ?? 'closed',
      feedUpdates: this.feedUpdates,
      mirrorVisible: Boolean(snap && snap.mirrorHeld),
      photoVisible: snap?.photoVisible ?? false,
      reverseVisible: snap?.reverseVisible ?? false,
      checkVisible: snap?.checkVisible ?? false,
      xrVisible: this.xrRoot.visible,
      xrDisplayVisible: this.xrDisplay.visible,
      xrButtons: this.xrButtons.map((b) => b.label),
      xrPanelText: this.xrPanelText,
      peepholeMarkerVisible: this.peepholeMarker.visible,
      recorderMarkerVisible: this.recorderMarker.visible,
      recorderPosition: this.recorderPos.toArray(),
      peepholePosition: DOOR_PEEP.toArray(),
      sleevesTied: snap?.sleevesTied ?? false,
    };
  }
}
