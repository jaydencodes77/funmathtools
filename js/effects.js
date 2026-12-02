// Particles (single draw call per blend mode), bullet tracers, flashes, explosions.
import * as THREE from './vendor/three.module.min.js';
import { G } from './state.js';
import { rand } from './util.js';

const VS = `
attribute float size;
attribute vec4 pcolor;
varying vec4 vColor;
void main(){
  vColor = pcolor;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = size * (420.0 / max(0.1, -mv.z));
  gl_Position = projectionMatrix * mv;
}`;
const FS = `
varying vec4 vColor;
void main(){
  vec2 c = gl_PointCoord - 0.5;
  float d = length(c);
  if (d > 0.5) discard;
  gl_FragColor = vec4(vColor.rgb, vColor.a * smoothstep(0.5, 0.15, d));
}`;

class ParticleSystem {
  constructor(scene, max, additive) {
    this.max = max;
    this.pos = new Float32Array(max * 3);
    this.col = new Float32Array(max * 4);
    this.size = new Float32Array(max);
    this.p = [];
    for (let i = 0; i < max; i++) this.p.push({ alive: false });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('pcolor', new THREE.BufferAttribute(this.col, 4).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('size', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    const m = new THREE.ShaderMaterial({
      vertexShader: VS, fragmentShader: FS, transparent: true, depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.points = new THREE.Points(g, m);
    this.points.frustumCulled = false;
    scene.add(this.points);
    this.cursor = 0;
  }
  emit(o) {
    for (let k = 0; k < this.max; k++) {
      this.cursor = (this.cursor + 1) % this.max;
      const p = this.p[this.cursor];
      if (p.alive && k < this.max - 1) continue;
      p.alive = true;
      p.x = o.x; p.y = o.y; p.z = o.z;
      p.vx = o.vx || 0; p.vy = o.vy || 0; p.vz = o.vz || 0;
      p.life = 0; p.max = o.life || 1;
      p.s0 = o.s0 ?? 1; p.s1 = o.s1 ?? p.s0;
      p.c0 = o.c0 || [1, 1, 1, 1]; p.c1 = o.c1 || [p.c0[0], p.c0[1], p.c0[2], 0];
      p.g = o.g || 0; p.drag = o.drag || 0;
      return;
    }
  }
  update(dt) {
    const P = this.pos, C = this.col, S = this.size;
    for (let i = 0; i < this.max; i++) {
      const p = this.p[i];
      if (!p.alive) { S[i] = 0; C[i * 4 + 3] = 0; continue; }
      p.life += dt;
      if (p.life >= p.max) { p.alive = false; S[i] = 0; C[i * 4 + 3] = 0; continue; }
      const t = p.life / p.max;
      p.vy -= p.g * dt;
      const dr = Math.max(0, 1 - p.drag * dt);
      p.vx *= dr; p.vy *= dr; p.vz *= dr;
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      if (p.y < 0.05 && p.g > 0) { p.y = 0.05; p.vy *= -0.3; p.vx *= 0.6; p.vz *= 0.6; }
      P[i * 3] = p.x; P[i * 3 + 1] = p.y; P[i * 3 + 2] = p.z;
      S[i] = p.s0 + (p.s1 - p.s0) * t;
      for (let c = 0; c < 4; c++) C[i * 4 + c] = p.c0[c] + (p.c1[c] - p.c0[c]) * t;
    }
    const g = this.points.geometry;
    g.attributes.position.needsUpdate = true;
    g.attributes.pcolor.needsUpdate = true;
    g.attributes.size.needsUpdate = true;
  }
}

export class Effects {
  constructor(scene) {
    this.scene = scene;
    this.add = new ParticleSystem(scene, 1200, true);
    this.norm = new ParticleSystem(scene, 1600, false);
    this.tracers = [];
    const tm = new THREE.LineBasicMaterial({ color: 0xffe9a0, transparent: true, opacity: 0.9 });
    for (let i = 0; i < 24; i++) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
      const l = new THREE.Line(g, tm.clone());
      l.visible = false; l.frustumCulled = false;
      scene.add(l);
      this.tracers.push({ line: l, life: 0 });
    }
    this.tIdx = 0;
    // Pre-allocated lights (never added/removed, avoids shader recompiles)
    this.flash = new THREE.PointLight(0xffc870, 0, 12, 2);
    this.boom = new THREE.PointLight(0xff8833, 0, 40, 2);
    scene.add(this.flash, this.boom);
  }

  tracer(a, b, color = 0xffe9a0) {
    const t = this.tracers[this.tIdx = (this.tIdx + 1) % this.tracers.length];
    const arr = t.line.geometry.attributes.position.array;
    arr[0] = a.x; arr[1] = a.y; arr[2] = a.z; arr[3] = b.x; arr[4] = b.y; arr[5] = b.z;
    t.line.geometry.attributes.position.needsUpdate = true;
    t.line.material.color.setHex(color);
    t.line.material.opacity = 0.9;
    t.line.visible = true; t.life = 0.07;
  }

  muzzle(p) {
    this.flash.position.copy(p); this.flash.intensity = 30;
    for (let i = 0; i < 3; i++) this.add.emit({ x: p.x, y: p.y, z: p.z, vx: rand(-1, 1), vy: rand(-1, 1), vz: rand(-1, 1), life: 0.06, s0: 0.5, s1: 0.1, c0: [1, 0.85, 0.4, 1] });
  }

  impact(p, kind = 'spark') {
    if (kind === 'blood') {
      for (let i = 0; i < 8; i++) this.norm.emit({ x: p.x, y: p.y, z: p.z, vx: rand(-2, 2), vy: rand(0, 3), vz: rand(-2, 2), g: 12, life: 0.5, s0: 0.18, s1: 0.1, c0: [0.6, 0.02, 0.02, 1], c1: [0.4, 0, 0, 0] });
    } else {
      for (let i = 0; i < 6; i++) this.add.emit({ x: p.x, y: p.y, z: p.z, vx: rand(-4, 4), vy: rand(0, 4), vz: rand(-4, 4), g: 15, life: 0.25, s0: 0.12, s1: 0.02, c0: [1, 0.8, 0.4, 1] });
      this.norm.emit({ x: p.x, y: p.y, z: p.z, vy: 0.5, life: 0.6, s0: 0.3, s1: 1.2, c0: [0.6, 0.6, 0.6, 0.5], c1: [0.6, 0.6, 0.6, 0] });
    }
  }

  smoke(p, dark = false, amount = 1) {
    const c = dark ? 0.12 : 0.55;
    this.norm.emit({ x: p.x + rand(-0.3, 0.3), y: p.y, z: p.z + rand(-0.3, 0.3), vx: rand(-0.4, 0.4), vy: rand(1.2, 2.5) * amount, vz: rand(-0.4, 0.4), life: rand(1.2, 2.2), s0: 0.6, s1: 2.6, c0: [c, c, c, 0.55], c1: [c, c, c, 0] });
  }

  fire(p) {
    this.add.emit({ x: p.x + rand(-0.5, 0.5), y: p.y, z: p.z + rand(-0.5, 0.5), vx: rand(-0.3, 0.3), vy: rand(2, 4), vz: rand(-0.3, 0.3), life: rand(0.3, 0.6), s0: 1.2, s1: 0.2, c0: [1, 0.55, 0.1, 0.9], c1: [0.8, 0.1, 0, 0] });
  }

  dust(p, amount = 1) {
    this.norm.emit({ x: p.x + rand(-0.3, 0.3), y: p.y + 0.2, z: p.z + rand(-0.3, 0.3), vx: rand(-0.5, 0.5), vy: rand(0.2, 0.8), vz: rand(-0.5, 0.5), life: 0.9, s0: 0.5 * amount, s1: 2 * amount, c0: [0.75, 0.75, 0.75, 0.35], c1: [0.8, 0.8, 0.8, 0] });
  }

  splash(p) {
    for (let i = 0; i < 20; i++) this.norm.emit({ x: p.x, y: p.y, z: p.z, vx: rand(-3, 3), vy: rand(3, 7), vz: rand(-3, 3), g: 15, life: 0.8, s0: 0.4, s1: 0.2, c0: [0.85, 0.95, 1, 0.8], c1: [0.85, 0.95, 1, 0] });
  }

  explosion(p) {
    this.boom.position.set(p.x, p.y + 2, p.z); this.boom.intensity = 400;
    for (let i = 0; i < 60; i++) {
      const a = Math.random() * Math.PI * 2, s = rand(3, 14);
      this.add.emit({ x: p.x, y: p.y + 1, z: p.z, vx: Math.cos(a) * s, vy: rand(2, 12), vz: Math.sin(a) * s, drag: 3, life: rand(0.5, 1.1), s0: rand(2, 4), s1: 0.5, c0: [1, rand(0.5, 0.8), 0.2, 1], c1: [0.7, 0.1, 0, 0] });
    }
    for (let i = 0; i < 40; i++) {
      this.norm.emit({ x: p.x + rand(-2, 2), y: p.y + rand(0, 3), z: p.z + rand(-2, 2), vx: rand(-3, 3), vy: rand(2, 6), vz: rand(-3, 3), drag: 1, life: rand(2, 4), s0: 2, s1: 7, c0: [0.15, 0.15, 0.15, 0.7], c1: [0.2, 0.2, 0.2, 0] });
    }
    for (let i = 0; i < 25; i++) {
      this.add.emit({ x: p.x, y: p.y + 1, z: p.z, vx: rand(-15, 15), vy: rand(5, 18), vz: rand(-15, 15), g: 20, life: rand(0.8, 1.6), s0: 0.25, s1: 0.1, c0: [1, 0.7, 0.3, 1] });
    }
    const d = G.camera ? G.camera.position.distanceTo(new THREE.Vector3(p.x, p.y, p.z)) : 50;
    G.shake = Math.max(G.shake, Math.max(0, 1.2 - d / 60));
  }

  update(dt) {
    this.add.update(dt);
    this.norm.update(dt);
    for (const t of this.tracers) {
      if (!t.line.visible) continue;
      t.life -= dt;
      t.line.material.opacity = Math.max(0, t.life / 0.07);
      if (t.life <= 0) t.line.visible = false;
    }
    this.flash.intensity = Math.max(0, this.flash.intensity - dt * 600);
    this.boom.intensity = Math.max(0, this.boom.intensity - dt * 500);
  }
}
