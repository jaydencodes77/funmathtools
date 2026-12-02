// Vehicles: models, arcade physics (drift, jumps, damage), and AI drivers
// (traffic that obeys lights, police pursuit, street racers, fleeing targets).
import * as THREE from './vendor/three.module.min.js';
import { G } from './state.js';
import { clamp, rand, pick, angleWrap, chance } from './util.js';
import { LANE, P, R } from './world.js';
import { mat } from './characters.js';

export const VTYPES = {
  compact: { name: 'Pip Hatch', len: 3.9, w: 1.75, h: 1.45, maxSpeed: 30, accel: 9, brake: 22, grip: 7, steer: 0.75, health: 800, cabinLen: 0.55, cabinZ: -0.1, colors: [0xe74c3c, 0x3498db, 0xf1c40f, 0x2ecc71, 0xecf0f1, 0x9b59b6], mass: 0.9 },
  sedan: { name: 'Meridian Sedan', len: 4.7, w: 1.9, h: 1.42, maxSpeed: 34, accel: 9.5, brake: 24, grip: 7, steer: 0.7, health: 1000, cabinLen: 0.48, cabinZ: -0.15, colors: [0x2c3e50, 0x7f8c8d, 0xbdc3c7, 0x8e1b1b, 0x1e3a5f, 0xf5f5f5, 0x111111], mass: 1.1 },
  sports: { name: 'Vortex GT', len: 4.5, w: 2.0, h: 1.15, maxSpeed: 48, accel: 16, brake: 30, grip: 8.5, steer: 0.72, health: 850, cabinLen: 0.38, cabinZ: -0.2, colors: [0xff3b30, 0xffcc00, 0x00b0ff, 0xff6d00, 0x76ff03, 0x111111], mass: 1.0 },
  muscle: { name: 'Stallion 77', len: 4.9, w: 2.0, h: 1.3, maxSpeed: 44, accel: 14, brake: 24, grip: 6, steer: 0.68, health: 1100, cabinLen: 0.4, cabinZ: -0.25, colors: [0x0d47a1, 0x1b5e20, 0xb71c1c, 0x212121, 0xff8f00], mass: 1.3 },
  suv: { name: 'Bramble XL', len: 4.9, w: 2.1, h: 1.85, maxSpeed: 31, accel: 9, brake: 22, grip: 6.5, steer: 0.62, health: 1400, cabinLen: 0.6, cabinZ: -0.2, colors: [0x37474f, 0x5d4037, 0xeceff1, 0x263238, 0x33691e], mass: 1.6 },
  taxi: { name: 'Metro Cab', len: 4.7, w: 1.9, h: 1.45, maxSpeed: 33, accel: 9, brake: 24, grip: 7, steer: 0.7, health: 1000, cabinLen: 0.48, cabinZ: -0.15, colors: [0xffc107], mass: 1.1 },
  van: { name: 'Dockside Van', len: 5.4, w: 2.15, h: 2.4, maxSpeed: 27, accel: 7, brake: 20, grip: 6, steer: 0.6, health: 1500, cabinLen: 0.25, cabinZ: 0.3, colors: [0xffffff, 0x90a4ae, 0x6d4c41, 0x1565c0], mass: 2.0, van: true },
  police: { name: 'Interceptor', len: 4.8, w: 1.95, h: 1.45, maxSpeed: 42, accel: 13, brake: 28, grip: 8, steer: 0.72, health: 1300, cabinLen: 0.46, cabinZ: -0.15, colors: [0x111418], mass: 1.3 },
};
const TRAFFIC_TYPES = ['compact', 'sedan', 'sedan', 'sedan', 'suv', 'suv', 'taxi', 'van', 'sports', 'muscle'];

const SHARED = {};
function shared() {
  if (SHARED.ready) return SHARED;
  SHARED.glass = new THREE.MeshPhongMaterial({ color: 0x1a2733, shininess: 100, specular: 0x8899aa });
  SHARED.tire = new THREE.MeshLambertMaterial({ color: 0x151515 });
  SHARED.rim = new THREE.MeshLambertMaterial({ color: 0xaaaaaa });
  SHARED.trim = new THREE.MeshLambertMaterial({ color: 0x222222 });
  SHARED.head = new THREE.MeshLambertMaterial({ color: 0xffffee, emissive: 0xffffcc, emissiveIntensity: 0.3 });
  SHARED.tail = new THREE.MeshLambertMaterial({ color: 0x880000, emissive: 0xff1111, emissiveIntensity: 0.3 });
  SHARED.burnt = new THREE.MeshLambertMaterial({ color: 0x1c1a19 });
  SHARED.wheelGeo = new THREE.CylinderGeometry(0.36, 0.36, 0.26, 12).rotateZ(Math.PI / 2);
  SHARED.rimGeo = new THREE.CylinderGeometry(0.2, 0.2, 0.28, 8).rotateZ(Math.PI / 2);
  SHARED.ready = true;
  return SHARED;
}
const paintCache = new Map();
function paint(color) {
  let m = paintCache.get(color);
  if (!m) { m = new THREE.MeshPhongMaterial({ color, shininess: 70, specular: 0x666666 }); paintCache.set(color, m); }
  return m;
}

function buildCar(spec, color, type) {
  const S = shared();
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);
  const L = spec.len, W = spec.w, H = spec.h;
  const clear = 0.3;
  const box = (w, h, d, m, x, y, z, shadow = true) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
    mesh.position.set(x, y, z); mesh.castShadow = shadow;
    body.add(mesh); return mesh;
  };
  const pm = paint(color);
  const parts = [];
  if (spec.van) {
    parts.push(box(W, H * 0.8, L * 0.78, pm, 0, clear + H * 0.4, -L * 0.11));
    parts.push(box(W, H * 0.45, L * 0.22, pm, 0, clear + H * 0.225, L * 0.39));
    box(W * 0.92, H * 0.3, 0.1, S.glass, 0, clear + H * 0.6, L * 0.28, false);
    box(0.05, H * 0.28, L * 0.15, S.glass, W / 2, clear + H * 0.62, L * 0.2, false);
    box(0.05, H * 0.28, L * 0.15, S.glass, -W / 2, clear + H * 0.62, L * 0.2, false);
  } else {
    const lowH = H * 0.46;
    parts.push(box(W, lowH, L, pm, 0, clear + lowH / 2, 0));
    const cabH = H * 0.42;
    const cab = box(W * 0.86, cabH, L * spec.cabinLen, S.glass, 0, clear + lowH + cabH / 2, L * spec.cabinZ);
    void cab;
    parts.push(box(W * 0.84, 0.07, L * spec.cabinLen * 0.92, pm, 0, clear + lowH + cabH, L * spec.cabinZ));
    // pillars
    parts.push(box(W * 0.87, cabH * 0.9, 0.12, pm, 0, clear + lowH + cabH / 2, L * spec.cabinZ - L * spec.cabinLen / 2 + 0.06));
    if (type === 'sports' || type === 'muscle') box(W * 0.9, 0.08, 0.4, S.trim, 0, clear + lowH + 0.25, -L / 2 + 0.25); // spoiler
  }
  box(W + 0.04, 0.22, 0.2, S.trim, 0, clear + 0.15, L / 2 - 0.05);
  box(W + 0.04, 0.22, 0.2, S.trim, 0, clear + 0.15, -L / 2 + 0.05);
  box(0.36, 0.16, 0.06, S.head, W / 2 - 0.3, clear + H * 0.3, L / 2 + 0.01, false);
  box(0.36, 0.16, 0.06, S.head, -W / 2 + 0.3, clear + H * 0.3, L / 2 + 0.01, false);
  box(0.36, 0.14, 0.06, S.tail, W / 2 - 0.3, clear + H * 0.3, -L / 2 - 0.01, false);
  box(0.36, 0.14, 0.06, S.tail, -W / 2 + 0.3, clear + H * 0.3, -L / 2 - 0.01, false);
  // wheels
  const wheels = [];
  const wz = L * 0.32, wx = W / 2 - 0.12;
  for (const [x, z, front] of [[wx, wz, 1], [-wx, wz, 1], [wx, -wz, 0], [-wx, -wz, 0]]) {
    const pivot = new THREE.Group(); pivot.position.set(x, 0.36, z);
    const t = new THREE.Mesh(S.wheelGeo, S.tire); t.castShadow = true;
    const r = new THREE.Mesh(S.rimGeo, S.rim);
    const spin = new THREE.Group(); spin.add(t, r);
    pivot.add(spin); root.add(pivot);
    wheels.push({ pivot, spin, front });
  }
  // driver silhouette
  const driver = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.55, 0.35), mat(0x3a2a20));
  driver.position.set(W * 0.22, clear + H * 0.46 + 0.25, L * spec.cabinZ + 0.1);
  body.add(driver);
  let bar = null, sign = null;
  if (type === 'police') {
    parts[0].material = paint(0x111418);
    // white doors
    box(W + 0.02, H * 0.25, L * 0.42, paint(0xf2f2f2), 0, clear + H * 0.28, -0.1);
    const red = new THREE.MeshLambertMaterial({ color: 0x550000, emissive: 0xff0000, emissiveIntensity: 0 });
    const blue = new THREE.MeshLambertMaterial({ color: 0x000055, emissive: 0x2255ff, emissiveIntensity: 0 });
    const top = clear + H * 0.46 + H * 0.42 + 0.12;
    const r = box(0.6, 0.14, 0.3, red, -0.35, top, L * spec.cabinZ);
    const b = box(0.6, 0.14, 0.3, blue, 0.35, top, L * spec.cabinZ);
    bar = { red: r.material, blue: b.material };
  }
  if (type === 'taxi') {
    sign = box(0.7, 0.25, 0.3, new THREE.MeshLambertMaterial({ color: 0xffeb3b, emissive: 0xffeb3b, emissiveIntensity: 0.4 }), 0, clear + H * 0.46 + H * 0.42 + 0.15, L * spec.cabinZ);
    box(W + 0.02, 0.12, L * 0.6, paint(0x111111), 0, clear + H * 0.32, 0);
  }
  root.traverse((o) => { if (o.isMesh) o.receiveShadow = false; });
  return { root, body, wheels, driver, bar, sign, parts };
}

const _v = new THREE.Vector3();

export class Vehicle {
  constructor(type, x, z, heading, opts = {}) {
    this.type = type;
    this.spec = VTYPES[type];
    this.pos = new THREE.Vector3(x, G.world.groundHeight(x, z), z);
    this.heading = heading;
    this.vel = new THREE.Vector3();
    this.vy = 0;
    this.airborne = false;
    this.airTime = 0;
    this.steerAngle = 0;
    this.pitch = 0; this.roll = 0;
    this.health = this.spec.health;
    this.color = opts.color ?? pick(this.spec.colors);
    this.model = buildCar(this.spec, this.color, type);
    G.scene.add(this.model.root);
    this.driver = null;          // Ped (player) when player drives
    this.aiDriver = !!opts.aiDriver;
    this.ai = opts.ai || null;   // 'traffic' | 'police' | 'racer' | 'flee' | null (parked/abandoned)
    this.aiState = {};
    this.siren = false;
    this.burning = 0;
    this.destroyed = false;
    this.sunk = false;
    this.input = { throttle: 0, steer: 0, handbrake: false };
    this.cops = type === 'police' && this.aiDriver ? 2 : 0;
    this.mission = !!opts.mission;
    this.vf = 0;
    this.uid = Math.floor(Math.random() * 1000);
    this.wheelSpin = 0;
    this.lastHitT = 0;
    this.model.driver.visible = this.aiDriver;
    this.updateMesh(0);
  }

  get speed() { return this.vf; }
  forward() { return { x: Math.sin(this.heading), z: Math.cos(this.heading) }; }

  remove() {
    G.scene.remove(this.model.root);
    const i = G.vehicles.indexOf(this);
    if (i >= 0) G.vehicles.splice(i, 1);
    this.removed = true;
  }

  setAIDriver(on) {
    this.aiDriver = on;
    this.model.driver.visible = on;
  }

  // ----- AI -----
  initRoad(fi, fj, dx, dz) {
    this.aiState = { fi, fj, ti: fi + dx, tj: fj + dz, dx, dz, stuck: 0, rev: 0 };
  }
  snapToRoad() {
    const w = G.world;
    const n = w.nearestNode(this.pos.x, this.pos.z);
    const fx = Math.sin(this.heading), fz = Math.cos(this.heading);
    let best = null, bd = -2;
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      if (!w.validNode(n.i + dx, n.j + dz)) continue;
      const d = dx * fx + dz * fz;
      if (d > bd) { bd = d; best = [dx, dz]; }
    }
    const np = w.nodePos(n.i, n.j);
    const ahead = (this.pos.x - np.x) * best[0] + (this.pos.z - np.z) * best[1];
    if (ahead < 0 && w.validNode(n.i - best[0], n.j - best[1])) this.initRoad(n.i - best[0], n.j - best[1], best[0], best[1]);
    else this.initRoad(n.i, n.j, best[0], best[1]);
  }

  chooseNext(chooser) {
    const s = this.aiState, w = G.world;
    const opts = [];
    for (const [dx, dz, kind] of [[s.dx, s.dz, 's'], [-s.dz, s.dx, 'l'], [s.dz, -s.dx, 'r']]) {
      if (w.validNode(s.ti + dx, s.tj + dz)) opts.push({ dx, dz, kind });
    }
    if (!opts.length) opts.push({ dx: -s.dx, dz: -s.dz, kind: 'u' });
    return chooser ? chooser(opts, s) : (opts.find((o) => o.kind === 's' && chance(0.5)) || pick(opts));
  }

  // Road-following driving: lane keeping, lights, obstacles.
  aiRoad(dt, opt, depth = 0) {
    if (depth > 4) return;
    if (this.aiState.dx === undefined || depth > 3) this.snapToRoad();
    const s = this.aiState, w = G.world;
    const A = w.nodePos(s.fi, s.fj);
    const rx = -s.dz, rz = s.dx;
    const lox = A.x + rx * LANE, loz = A.z + rz * LANE;
    const along = (this.pos.x - lox) * s.dx + (this.pos.z - loz) * s.dz;
    const distToNode = P - along;
    if (!s.next) s.next = this.chooseNext(opt.chooser);
    if (distToNode < 7.5) {
      s.fi = s.ti; s.fj = s.tj; s.dx = s.next.dx; s.dz = s.next.dz;
      s.ti = s.fi + s.dx; s.tj = s.fj + s.dz; s.next = null;
      return this.aiRoad(dt, opt, depth + 1);
    }
    const look = Math.max(along, 0) + 7 + Math.abs(this.vf) * 0.25;
    const tx = lox + s.dx * look, tz = loz + s.dz * look;
    let desired = opt.speed;
    if (s.next.kind !== 's' && distToNode < 30) desired = Math.min(desired, opt.turnSpeed ?? 8);
    if (!opt.ignoreLights) {
      const light = w.lightState(s.dx !== 0 ? 'x' : 'z');
      if (light !== 'green' && distToNode > 8.5 && distToNode < 40) {
        if (!(light === 'yellow' && distToNode < 14)) desired = Math.min(desired, Math.max(0, (distToNode - 9.5) * 0.7));
      }
    }
    this.steerToward(tx, tz, desired, dt, opt.avoid !== false);
  }

  steerToward(tx, tz, desired, dt, avoid = true) {
    const s = this.aiState;
    const fx = Math.sin(this.heading), fz = Math.cos(this.heading);
    const rx = -fz, rz = fx;
    const wanted = desired;
    if (s.ghost > 0) { s.ghost -= dt; avoid = false; }
    if (avoid) {
      for (const o of G.vehicles) {
        if (o === this || o.removed) continue;
        const ox = o.pos.x - this.pos.x, oz = o.pos.z - this.pos.z;
        if (ox * ox + oz * oz > 500) continue;
        const lz = ox * fx + oz * fz, lx = ox * rx + oz * rz;
        if (lz > 0 && lz < 20 && Math.abs(lx) < 2.4) desired = Math.min(desired, Math.max(0, (lz - 6.5) * 0.9));
      }
      for (const p of G.peds) {
        if (p.dead || p.vehicle) continue;
        const ox = p.pos.x - this.pos.x, oz = p.pos.z - this.pos.z;
        if (ox * ox + oz * oz > 300) continue;
        const lz = ox * fx + oz * fz, lx = ox * rx + oz * rz;
        if (lz > 0 && lz < 14 && Math.abs(lx) < 1.9) desired = Math.min(desired, Math.max(0, (lz - 4) * 1.1));
      }
    }
    // jam breaker: if blocked by others for a while (not by a red light), squeeze through
    if (avoid && wanted > 3 && desired < 1 && Math.abs(this.vf) < 1) {
      s.blockT = (s.blockT || 0) + dt;
      if (s.blockT > 5 + (this.uid || 0) % 3) { s.blockT = 0; s.ghost = 2.2; }
    } else s.blockT = 0;
    const th = Math.atan2(tx - this.pos.x, tz - this.pos.z);
    const err = angleWrap(th - this.heading);
    let steer = clamp(err * 2.2, -1, 1);
    let throttle = clamp((desired - this.vf) * 0.4, -1, 1);
    if (Math.abs(err) > 1.6 && this.vf < 4) throttle = Math.max(throttle, 0.4);
    let hb = false;
    if (desired < 0.3 && this.vf < 1) { throttle = 0; hb = true; }
    // stuck recovery
    if (s.rev > 0) {
      s.rev -= dt; throttle = -1; steer = -s.revSteer; hb = false;
    } else if (throttle > 0.3 && Math.abs(this.vf) < 1 && desired > 3) {
      s.stuck = (s.stuck || 0) + dt;
      if (s.stuck > 1.3) { s.stuck = 0; s.rev = 1.1; s.revSteer = steer || 1; }
    } else s.stuck = 0;
    this.input.throttle = throttle; this.input.steer = steer; this.input.handbrake = hb;
  }

  aiPolice(dt) {
    const pol = G.police;
    const target = pol.seen ? G.player.position() : pol.lastSeen;
    const dx = target.x - this.pos.x, dz = target.z - this.pos.z;
    const d = Math.hypot(dx, dz);
    const los = d < 70 && G.world.lineOfSight(this.pos.x, this.pos.z, target.x, target.z);
    const pv = G.player.vehicle;
    if (pol.wanted === 0) { this.siren = false; this.ai = 'traffic'; this.snapToRoad(); return; }
    this.siren = true;
    if (los && d < 55) {
      let tx = target.x, tz = target.z;
      if (pv && pol.seen) { tx += pv.vel.x * 0.6; tz += pv.vel.z * 0.6; }
      let desired = 45;
      const onFoot = !pv;
      if (onFoot && d < 16) desired = 0;
      if (pv && d < 12) desired = Math.max(Math.abs(pv.vf) + 6, 10);
      this.aiState.dx = undefined;
      this.steerToward(tx, tz, desired, dt, false);
      if (onFoot && d < 18 && this.cops > 0 && Math.abs(this.vf) < 3) pol.deployCops(this);
    } else {
      this.aiRoad(dt, {
        speed: 34, turnSpeed: 13, ignoreLights: true, avoid: true,
        chooser: (opts, s) => {
          let best = opts[0], bd = 1e9;
          for (const o of opts) {
            const n = G.world.nodePos(s.ti + o.dx, s.tj + o.dz);
            const dd = Math.abs(n.x - target.x) + Math.abs(n.z - target.z);
            if (dd < bd) { bd = dd; best = o; }
          }
          return best;
        },
      });
      if (!pol.seen && d < 15 && this.cops > 0) pol.deployCops(this);
    }
  }

  aiFlee(dt) {
    const pp = G.player.position();
    this.aiRoad(dt, {
      speed: this.fleeSpeed || 30, turnSpeed: 12, ignoreLights: true,
      chooser: (opts, s) => {
        let best = opts[0], bd = -1;
        for (const o of opts) {
          const n = G.world.nodePos(s.ti + o.dx, s.tj + o.dz);
          const dd = Math.hypot(n.x - pp.x, n.z - pp.z) + rand(0, 30);
          if (dd > bd) { bd = dd; best = o; }
        }
        return best;
      },
    });
  }

  aiRacer(dt) {
    const r = this.race;
    if (!r || r.done) { this.input.throttle = 0; this.input.handbrake = true; this.input.steer = 0; return; }
    const cp = r.points[r.idx];
    const d = Math.hypot(cp.x - this.pos.x, cp.z - this.pos.z);
    if (d < 7.5) {
      r.idx++;
      if (r.idx >= r.points.length) { r.done = true; r.finishTime = G.time; return; }
    }
    const nxt = r.points[Math.min(r.idx + 1, r.points.length - 1)];
    // slow down for sharp corners
    const ax = cp.x - this.pos.x, az = cp.z - this.pos.z;
    const bx = nxt.x - cp.x, bz = nxt.z - cp.z;
    const la = Math.hypot(ax, az) || 1, lb = Math.hypot(bx, bz) || 1;
    const cos = (ax * bx + az * bz) / (la * lb);
    let desired = this.spec.maxSpeed * r.skill;
    // brake in time for sharp corners: v^2 = v0^2 + 2ad
    if (cos < 0.5) desired = Math.min(desired, Math.sqrt(10 * 10 + 2 * 16 * Math.max(0, d - 6)));
    this.steerToward(cp.x, cp.z, desired, dt, true);
  }

  // ----- physics -----
  update(dt) {
    if (this.destroyed) {
      this.input.throttle = 0; this.input.steer = 0; this.input.handbrake = true;
    } else if (this.driver && this.driver.isPlayer) {
      // input set by player module
    } else if (this.aiDriver && !this.sunk) {
      if (this.ai === 'traffic') this.aiRoad(dt, { speed: this.panic > 0 ? 22 : 12.5, ignoreLights: this.panic > 0 });
      else if (this.ai === 'police') this.aiPolice(dt);
      else if (this.ai === 'flee') this.aiFlee(dt);
      else if (this.ai === 'racer') this.aiRacer(dt);
      else if (this.ai === 'custom' && this.aiCustom) this.aiCustom(this, dt);
      if (this.panic > 0) this.panic -= dt;
    } else {
      this.input.throttle = 0; this.input.steer = 0; this.input.handbrake = !this.destroyed && Math.abs(this.vf) < 3;
    }
    this.physics(dt);
    this.updateDamageFx(dt);
    this.updateMesh(dt);
  }

  physics(dt) {
    const s = this.spec, inp = this.input;
    const w = G.world;
    // steering smoothing
    const tgt = inp.steer * s.steer;
    this.steerAngle += (tgt - this.steerAngle) * Math.min(1, dt * 8);
    let fx = Math.sin(this.heading), fz = Math.cos(this.heading);
    let vf = this.vel.x * fx + this.vel.z * fz;
    if (!this.airborne && !this.sunk) {
      const sf = clamp(vf / 5, -1, 1);
      const yaw = this.steerAngle * sf * (2.4 / (1 + Math.abs(vf) * 0.035)) * (inp.handbrake ? 1.45 : 1);
      this.heading += yaw * dt;
    }
    fx = Math.sin(this.heading); fz = Math.cos(this.heading);
    const rx = -fz, rz = fx;
    vf = this.vel.x * fx + this.vel.z * fz;
    let vl = this.vel.x * rx + this.vel.z * rz;
    const healthF = this.health < s.health * 0.25 ? 0.6 : 1;
    if (!this.airborne && !this.sunk) {
      const t = this.destroyed ? 0 : inp.throttle;
      if (t > 0) {
        if (vf < -0.5) vf += s.brake * t * dt;
        else vf += s.accel * healthF * t * dt * Math.max(0, 1 - Math.max(0, vf) / s.maxSpeed);
      } else if (t < 0) {
        if (vf > 0.5) vf += s.brake * t * dt;
        else vf = Math.max(-s.maxSpeed * 0.3, vf + s.accel * 0.7 * t * dt);
      } else {
        vf -= Math.sign(vf) * Math.min(Math.abs(vf), 2.2 * dt);
      }
      if (inp.handbrake) vf -= Math.sign(vf) * Math.min(Math.abs(vf), 7 * dt);
      const before = Math.hypot(vf, vl);
      const grip = inp.handbrake ? 1.3 : s.grip;
      const nvl = vl * Math.exp(-grip * dt);
      if (!inp.handbrake && Math.abs(vf) > 0.1) {
        // redirect lost lateral speed forward (keeps momentum through turns)
        const keep = Math.sqrt(Math.max(0, before * before - nvl * nvl)) * 0.995;
        vf = Math.sign(vf) * Math.max(Math.abs(vf), Math.min(keep, s.maxSpeed * 1.05));
      }
      vl = nvl;
      this.drifting = Math.abs(vl) > 3.5;
    } else if (this.sunk) {
      vf *= Math.exp(-3 * dt); vl *= Math.exp(-3 * dt);
    }
    this.vel.x = fx * vf + rx * vl;
    this.vel.z = fz * vf + rz * vl;
    this.vf = vf;
    this.pos.x += this.vel.x * dt;
    this.pos.z += this.vel.z * dt;

    // vertical
    const gh = w.groundHeight(this.pos.x, this.pos.z);
    if (this.airborne) {
      this.vy -= 22 * dt;
      this.pos.y += this.vy * dt;
      this.airTime += dt;
      this.pitch += (clamp(-this.vy * 0.03, -0.5, 0.5) - this.pitch) * Math.min(1, dt * 2);
      if (this.pos.y <= gh) {
        this.pos.y = gh;
        if (this.vy < -10) { this.damage((-this.vy - 10) * 15, null); G.audio.play('crash', this.pos); G.fx.dust(this.pos, 2); }
        this.vy = 0;
        this.airborne = false;
        if (this.onLand) this.onLand(this.airTime);
        this.airTime = 0;
      }
    } else {
      const dy = gh - this.pos.y;
      if (dy < -0.35) { this.airborne = true; this.vy = this.lastVy || 0; if (this.onTakeoff) this.onTakeoff(); }
      else {
        this.lastVy = clamp(dy / Math.max(dt, 1e-3), -6, 25);
        this.pos.y = gh;
        // pitch from slope
        const ahead = w.groundHeight(this.pos.x + fx * 1.5, this.pos.z + fz * 1.5);
        const behind = w.groundHeight(this.pos.x - fx * 1.5, this.pos.z - fz * 1.5);
        this.pitch += (-Math.atan2(ahead - behind, 3) - this.pitch) * Math.min(1, dt * 12);
      }
    }
    // water
    if (!this.sunk && !this.airborne && gh < -1.6) this.sink();
    if (this.sunk) { this.pos.y = Math.max(gh, this.pos.y - dt * 1.5); }

    // world collision with 3 circles along the body
    const r = s.w * 0.5;
    const off = s.len / 2 - r;
    for (const o of [off, 0, -off]) {
      const cx = this.pos.x + fx * o, cz = this.pos.z + fz * o;
      const res = w.collideCircle(cx, cz, r, this.pos.y + 0.3);
      if (res.hit) {
        this.pos.x += res.x - cx; this.pos.z += res.z - cz;
        const vn = this.vel.x * res.nx + this.vel.z * res.nz;
        if (vn < 0) {
          this.vel.x -= res.nx * vn * 1.3; this.vel.z -= res.nz * vn * 1.3;
          const impact = -vn;
          if (impact > 6) {
            this.damage(impact * impact * 0.9, null);
            if (G.time - this.lastHitT > 0.3) {
              G.audio.play('crash', this.pos); G.fx.impact(_v.set(cx + res.nx * -r, this.pos.y + 0.6, cz + res.nz * -r));
              this.lastHitT = G.time;
            }
            if (this.driver && this.driver.isPlayer) G.shake = Math.max(G.shake, Math.min(0.8, impact / 30));
          }
        }
      }
    }
    // ped impacts
    if (Math.abs(vf) > 1) this.hitPeds();
  }

  hitPeds() {
    const fx = Math.sin(this.heading), fz = Math.cos(this.heading);
    const rx = -fz, rz = fx;
    const hx = this.spec.w / 2 + 0.3, hz = this.spec.len / 2 + 0.3;
    for (const p of G.peds) {
      if (p.vehicle || p.ragdoll) continue;
      const dx = p.pos.x - this.pos.x, dz = p.pos.z - this.pos.z;
      if (dx * dx + dz * dz > 16) continue;
      if (p.pos.y > this.pos.y + this.spec.h + 0.2) continue;
      const lx = dx * rx + dz * rz, lz = dx * fx + dz * fz;
      if (Math.abs(lx) < hx && Math.abs(lz) < hz) {
        const spd = Math.hypot(this.vel.x, this.vel.z);
        if (spd > 5) {
          const src = this.driver && this.driver.isPlayer ? 'player' : 'car';
          if (p.isPlayer) {
            G.player.takeDamage(spd * 2.5, this);
            G.player.ped.knock(this.vel.x * 0.9, 3 + spd * 0.15, this.vel.z * 0.9);
          } else {
            p.damage(spd * 4, src, null, 'car');
            if (!p.removed) p.knock(this.vel.x * 1.1, 3 + spd * 0.2, this.vel.z * 1.1);
          }
          G.audio.play('hit', p.pos);
          this.vel.multiplyScalar(0.93);
        }
      }
    }
  }

  pushOutPed(p) {
    const fx = Math.sin(this.heading), fz = Math.cos(this.heading);
    const rx = -fz, rz = fx;
    const hx = this.spec.w / 2 + 0.35, hz = this.spec.len / 2 + 0.35;
    const dx = p.pos.x - this.pos.x, dz = p.pos.z - this.pos.z;
    const lx = dx * rx + dz * rz, lz = dx * fx + dz * fz;
    if (Math.abs(lx) >= hx || Math.abs(lz) >= hz) return;
    const px = hx - Math.abs(lx), pz = hz - Math.abs(lz);
    if (px < pz) { const s = Math.sign(lx) * px; p.pos.x += rx * s; p.pos.z += rz * s; }
    else { const s = Math.sign(lz) * pz; p.pos.x += fx * s; p.pos.z += fz * s; }
  }

  sink() {
    this.sunk = true;
    G.fx.splash(_v.copy(this.pos).setY(-0.5));
    G.audio.play('splash', this.pos);
    this.health = 0;
    this.siren = false;
    if (this.driver && this.driver.isPlayer) G.player.exitVehicle(true);
    this.setAIDriver(false);
  }

  damage(amount, source) {
    if (this.destroyed || this.sunk) return;
    this.health -= amount;
    if (source === 'player') {
      this.panic = 8;
      if (this.type === 'police' && this.aiDriver) G.police.crime('copAssault', this.pos);
    }
    if (this.health <= 0 && this.burning <= 0) {
      this.burning = 4.5;
      this.lastSource = source;
    }
  }

  updateDamageFx(dt) {
    if (this.sunk) return;
    const hp = this.health / this.spec.health;
    const front = _v.set(this.pos.x + Math.sin(this.heading) * this.spec.len * 0.38, this.pos.y + this.spec.h * 0.7, this.pos.z + Math.cos(this.heading) * this.spec.len * 0.38);
    if (this.destroyed) { if (chance(dt * 6)) G.fx.smoke(front, true); return; }
    if (hp < 0.4 && chance(dt * (hp < 0.2 ? 18 : 8))) G.fx.smoke(front, hp < 0.2);
    if (this.burning > 0) {
      this.burning -= dt;
      G.fx.fire(front); G.fx.fire(front);
      if (this.burning <= 0) this.explode();
    }
    if (this.drifting && !this.airborne && Math.abs(this.vf) > 4 && chance(dt * 30)) {
      const bx = this.pos.x - Math.sin(this.heading) * this.spec.len * 0.35, bz = this.pos.z - Math.cos(this.heading) * this.spec.len * 0.35;
      G.fx.dust(_v.set(bx, this.pos.y, bz), 1.2);
    }
  }

  explode() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.burning = 0;
    this.siren = false;
    G.fx.explosion(this.pos);
    G.audio.play('explosion', this.pos);
    this.vy = 7; this.airborne = true;
    this.model.parts.forEach((p) => (p.material = SHARED.burnt));
    if (this.model.bar) { this.model.bar.red.emissiveIntensity = 0; this.model.bar.blue.emissiveIntensity = 0; }
    this.setAIDriver(false);
    const src = this.lastSource;
    if (this.driver && this.driver.isPlayer) { G.player.takeDamage(999, this); }
    // blast damage
    for (const p of G.peds.slice()) {
      const d = p.pos.distanceTo(this.pos);
      if (d < 9) {
        const dir = _v.copy(p.pos).sub(this.pos).setY(0).normalize();
        if (p.isPlayer) { if (!G.player.inVehicle()) { G.player.takeDamage(90 * (1 - d / 9), this); p.knock(dir.x * 8, 6, dir.z * 8); } }
        else p.damage(160 * (1 - d / 9), src === 'player' ? 'player' : 'explosion', dir, 'explosion');
      }
    }
    for (const v of G.vehicles) {
      if (v === this || v.destroyed) continue;
      const d = v.pos.distanceTo(this.pos);
      if (d < 10) {
        v.damage(700 * (1 - d / 10), src);
        const dir = _v.copy(v.pos).sub(this.pos).setY(0).normalize();
        v.vel.x += dir.x * 8; v.vel.z += dir.z * 8;
      }
    }
    if (this.type === 'police' && src === 'player') G.police.crime('copKill', this.pos);
    if (this.onDestroyed) this.onDestroyed(this);
  }

  updateMesh(dt) {
    const m = this.model;
    m.root.position.copy(this.pos);
    m.root.rotation.order = 'YXZ';
    const fx = Math.sin(this.heading), fz = Math.cos(this.heading);
    const vl = this.vel.x * -fz + this.vel.z * fx;
    this.roll += (clamp(-vl * 0.02 - this.steerAngle * this.vf * 0.004, -0.12, 0.12) - this.roll) * Math.min(1, dt * 6);
    m.root.rotation.set(this.pitch, this.heading, this.roll);
    this.wheelSpin += this.vf * dt / 0.36;
    for (const wh of m.wheels) {
      wh.spin.rotation.x = this.wheelSpin;
      if (wh.front) wh.pivot.rotation.y = this.steerAngle * 0.7;
    }
    if (m.bar) {
      const on = this.siren;
      const ph = Math.floor(G.time * 6) % 2;
      m.bar.red.emissiveIntensity = on && ph ? 3 : 0;
      m.bar.blue.emissiveIntensity = on && !ph ? 3 : 0;
    }
  }
}

export function setVehicleNightLights(night) {
  const S = shared();
  S.head.emissiveIntensity = 0.3 + night * 2.5;
  S.tail.emissiveIntensity = 0.3 + night * 1.5;
}

// Car vs car collisions (3 circles per car).
export function resolveVehicleCollisions() {
  const vs = G.vehicles;
  for (let i = 0; i < vs.length; i++) {
    const a = vs[i];
    for (let j = i + 1; j < vs.length; j++) {
      const b = vs[j];
      const dx = b.pos.x - a.pos.x, dz = b.pos.z - a.pos.z;
      if (dx * dx + dz * dz > 49) continue;
      if (Math.abs(a.pos.y - b.pos.y) > 1.6) continue;
      const afx = Math.sin(a.heading), afz = Math.cos(a.heading);
      const bfx = Math.sin(b.heading), bfz = Math.cos(b.heading);
      const ra = a.spec.w * 0.5, rb = b.spec.w * 0.5;
      const oa = a.spec.len / 2 - ra, ob = b.spec.len / 2 - rb;
      let hit = false;
      for (const s1 of [oa, 0, -oa]) {
        for (const s2 of [ob, 0, -ob]) {
          const ax = a.pos.x + afx * s1, az = a.pos.z + afz * s1;
          const bx = b.pos.x + bfx * s2, bz = b.pos.z + bfz * s2;
          let nx = bx - ax, nz = bz - az;
          const d = Math.hypot(nx, nz), min = ra + rb;
          if (d >= min || d < 1e-5) continue;
          nx /= d; nz /= d;
          const pen = min - d;
          const ma = a.spec.mass * (a.destroyed ? 1.5 : 1), mb = b.spec.mass * (b.destroyed ? 1.5 : 1);
          const ta = mb / (ma + mb), tb = ma / (ma + mb);
          a.pos.x -= nx * pen * ta; a.pos.z -= nz * pen * ta;
          b.pos.x += nx * pen * tb; b.pos.z += nz * pen * tb;
          const rv = (b.vel.x - a.vel.x) * nx + (b.vel.z - a.vel.z) * nz;
          if (rv < 0 && !hit) {
            hit = true;
            const jimp = -(1.25) * rv / (1 / ma + 1 / mb);
            a.vel.x -= (jimp / ma) * nx; a.vel.z -= (jimp / ma) * nz;
            b.vel.x += (jimp / mb) * nx; b.vel.z += (jimp / mb) * nz;
            const imp = -rv;
            if (imp > 4) {
              const pa = a.driver && a.driver.isPlayer, pb = b.driver && b.driver.isPlayer;
              a.damage(imp * imp * 0.6, pb ? 'player' : null);
              b.damage(imp * imp * 0.6, pa ? 'player' : null);
              if (G.time - a.lastHitT > 0.3) { G.audio.play('crash', a.pos); a.lastHitT = G.time; }
              if (pa || pb) G.shake = Math.max(G.shake, Math.min(0.7, imp / 25));
              if ((pa && b.aiDriver) || (pb && a.aiDriver)) { (pa ? b : a).panic = 6; }
            }
          }
        }
      }
    }
  }
}

// Spawn a traffic car on a lane near a node
export function spawnTrafficCar(i, j, dx, dz, type, offset = null) {
  const w = G.world;
  const A = w.nodePos(i, j);
  const rx = -dz, rz = dx;
  const along = offset ?? rand(R, P - R);
  const x = A.x + rx * LANE + dx * along, z = A.z + rz * LANE + dz * along;
  const t = type || pick(TRAFFIC_TYPES);
  const v = new Vehicle(t, x, z, Math.atan2(dx, dz), { aiDriver: true, ai: 'traffic' });
  v.initRoad(i, j, dx, dz);
  v.vel.set(dx * 8, 0, dz * 8);
  G.vehicles.push(v);
  return v;
}

export { TRAFFIC_TYPES };
