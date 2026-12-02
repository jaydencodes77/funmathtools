// Procedurally drawn canvas textures (no external image assets needed).
import * as THREE from './vendor/three.module.min.js';

function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return [c, c.getContext('2d')];
}

function toTex(canvas, repeat = true, srgb = true) {
  const t = new THREE.CanvasTexture(canvas);
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}

function noise(ctx, w, h, amount, alpha = 0.08) {
  for (let i = 0; i < amount; i++) {
    const v = Math.random() > 0.5 ? 255 : 0;
    ctx.fillStyle = `rgba(${v},${v},${v},${Math.random() * alpha})`;
    ctx.fillRect(Math.random() * w, Math.random() * h, 1 + Math.random() * 2, 1 + Math.random() * 2);
  }
}

// Building facade: `cols` windows across x `rows` floors per texture tile.
export function buildingTexture(style, rng) {
  const S = 256;
  const [c, x] = makeCanvas(S, S);
  const [ec, ex] = makeCanvas(S, S);
  x.fillStyle = style.base; x.fillRect(0, 0, S, S);
  noise(x, S, S, 1500, 0.06);
  ex.fillStyle = '#000'; ex.fillRect(0, 0, S, S);
  const cols = style.cols, rows = style.rows;
  const cw = S / cols, rh = S / rows;
  for (let i = 0; i < cols; i++) {
    for (let j = 0; j < rows; j++) {
      let wx, wy, ww, wh;
      if (style.glass) { wx = i * cw + 1; wy = j * rh + 2; ww = cw - 2; wh = rh - 4; }
      else { wx = i * cw + cw * 0.18; wy = j * rh + rh * 0.22; ww = cw * 0.64; wh = rh * 0.56; }
      const shade = 0.85 + rng() * 0.3;
      x.fillStyle = shadeColor(style.win, shade);
      x.fillRect(wx, wy, ww, wh);
      // reflection streak
      const g = x.createLinearGradient(wx, wy, wx + ww, wy + wh);
      g.addColorStop(0, 'rgba(255,255,255,0.18)');
      g.addColorStop(0.5, 'rgba(255,255,255,0)');
      g.addColorStop(1, 'rgba(255,255,255,0.08)');
      x.fillStyle = g; x.fillRect(wx, wy, ww, wh);
      if (!style.glass) {
        x.fillStyle = 'rgba(0,0,0,0.25)';
        x.fillRect(wx, wy + wh, ww, 2);
      }
      if (rng() < (style.lit ?? 0.35)) {
        const warm = rng() < 0.75;
        ex.fillStyle = warm ? `rgba(255,${200 + rng() * 40 | 0},${120 + rng() * 60 | 0},${0.6 + rng() * 0.4})`
                            : `rgba(${170 + rng() * 40 | 0},210,255,${0.5 + rng() * 0.4})`;
        ex.fillRect(wx + 1, wy + 1, ww - 2, wh - 2);
      }
    }
  }
  if (style.glass) { // horizontal floor bands
    x.fillStyle = 'rgba(0,0,0,0.35)';
    for (let j = 0; j < rows; j++) x.fillRect(0, j * rh, S, 2);
  }
  return { map: toTex(c), emissiveMap: toTex(ec) };
}

function shadeColor(hex, f) {
  const n = parseInt(hex.slice(1), 16);
  const r = Math.min(255, ((n >> 16) & 255) * f) | 0;
  const g = Math.min(255, ((n >> 8) & 255) * f) | 0;
  const b = Math.min(255, (n & 255) * f) | 0;
  return `rgb(${r},${g},${b})`;
}

// Road: u spans road width (14m), v spans 14m of length.
export function roadTexture() {
  const W = 256, H = 256;
  const [c, x] = makeCanvas(W, H);
  x.fillStyle = '#3a3b3f'; x.fillRect(0, 0, W, H);
  noise(x, W, H, 9000, 0.12);
  // edge lines
  x.fillStyle = '#d8d8d0';
  x.fillRect(10, 0, 4, H); x.fillRect(W - 14, 0, 4, H);
  // double yellow center
  x.fillStyle = '#e6b422';
  x.fillRect(W / 2 - 6, 0, 4, H); x.fillRect(W / 2 + 2, 0, 4, H);
  // lane dashes (2 lanes per direction look)
  x.fillStyle = 'rgba(230,230,220,0.85)';
  for (let y = 0; y < H; y += 64) { x.fillRect(W * 0.25 - 2, y, 3, 32); x.fillRect(W * 0.75 - 1, y, 3, 32); }
  // tire wear
  x.fillStyle = 'rgba(0,0,0,0.12)';
  [0.13, 0.36, 0.64, 0.87].forEach((p) => x.fillRect(W * p - 8, 0, 16, H));
  return toTex(c);
}

export function intersectionTexture() {
  const W = 256;
  const [c, x] = makeCanvas(W, W);
  x.fillStyle = '#3a3b3f'; x.fillRect(0, 0, W, W);
  noise(x, W, W, 9000, 0.12);
  x.fillStyle = 'rgba(235,235,230,0.9)';
  // crosswalk stripes on all four sides
  for (let i = 0; i < 9; i++) {
    const p = 22 + i * 24;
    x.fillRect(p, 4, 12, 26);
    x.fillRect(p, W - 30, 12, 26);
    x.fillRect(4, p, 26, 12);
    x.fillRect(W - 30, p, 26, 12);
  }
  return toTex(c, false);
}

export function tileTexture(base, line, size = 128, tiles = 4, noiseAmt = 3000) {
  const [c, x] = makeCanvas(size, size);
  x.fillStyle = base; x.fillRect(0, 0, size, size);
  noise(x, size, size, noiseAmt, 0.1);
  x.strokeStyle = line; x.lineWidth = 2;
  const s = size / tiles;
  for (let i = 0; i <= tiles; i++) {
    x.beginPath(); x.moveTo(i * s, 0); x.lineTo(i * s, size); x.stroke();
    x.beginPath(); x.moveTo(0, i * s); x.lineTo(size, i * s); x.stroke();
  }
  return toTex(c);
}

export function grassTexture() {
  const S = 256;
  const [c, x] = makeCanvas(S, S);
  x.fillStyle = '#4f7a35'; x.fillRect(0, 0, S, S);
  for (let i = 0; i < 6000; i++) {
    const g = 90 + Math.random() * 70 | 0;
    x.fillStyle = `rgba(${40 + Math.random() * 40 | 0},${g},${30 + Math.random() * 25 | 0},0.5)`;
    x.fillRect(Math.random() * S, Math.random() * S, 2, 3);
  }
  return toTex(c);
}

export function sandTexture() {
  const S = 256;
  const [c, x] = makeCanvas(S, S);
  x.fillStyle = '#d9c38f'; x.fillRect(0, 0, S, S);
  noise(x, S, S, 12000, 0.15);
  return toTex(c);
}

export function waterTexture() {
  const S = 256;
  const [c, x] = makeCanvas(S, S);
  x.fillStyle = '#1f6f8b'; x.fillRect(0, 0, S, S);
  for (let i = 0; i < 400; i++) {
    x.strokeStyle = `rgba(255,255,255,${Math.random() * 0.18})`;
    x.lineWidth = 1 + Math.random() * 2;
    const px = Math.random() * S, py = Math.random() * S, l = 6 + Math.random() * 20;
    x.beginPath(); x.moveTo(px, py); x.quadraticCurveTo(px + l / 2, py - 3, px + l, py); x.stroke();
  }
  return toTex(c);
}

export function signTexture(text, bg = '#1b3a8a', fg = '#ffffff', w = 512, h = 128) {
  const [c, x] = makeCanvas(w, h);
  x.fillStyle = bg; x.fillRect(0, 0, w, h);
  x.strokeStyle = 'rgba(255,255,255,0.6)'; x.lineWidth = 6; x.strokeRect(6, 6, w - 12, h - 12);
  x.fillStyle = fg;
  x.font = `bold ${Math.floor(h * 0.55)}px Arial Black, Arial, sans-serif`;
  x.textAlign = 'center'; x.textBaseline = 'middle';
  x.fillText(text, w / 2, h / 2 + 4, w - 30);
  return toTex(c, false);
}
