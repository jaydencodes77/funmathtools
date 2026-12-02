// Pedestrians, cops and the player's on-foot body.
import * as THREE from './vendor/three.module.min.js';
import { G } from './state.js';
import { clamp, rand, pick, angleWrap, lerpAngle, chance } from './util.js';
import { N, SW } from './world.js';

const GEO = {
  leg: new THREE.BoxGeometry(0.2, 0.86, 0.22).translate(0, -0.43, 0),
  shoe: new THREE.BoxGeometry(0.21, 0.1, 0.3).translate(0, -0.86, 0.04),
  torso: new THREE.BoxGeometry(0.5, 0.62, 0.28),
  arm: new THREE.BoxGeometry(0.14, 0.6, 0.16).translate(0, -0.3, 0),
  hand: new THREE.BoxGeometry(0.12, 0.12, 0.12).translate(0, -0.64, 0),
  head: new THREE.BoxGeometry(0.28, 0.3, 0.29),
  hair: new THREE.BoxGeometry(0.3, 0.1, 0.31),
  cap: new THREE.BoxGeometry(0.32, 0.08, 0.42).translate(0, 0, 0.05),
  gun: new THREE.BoxGeometry(0.07, 0.11, 0.34).translate(0, -0.64, 0.12),
  badge: new THREE.BoxGeometry(0.08, 0.08, 0.02),
};
const matCache = new Map();
export function mat(color) {
  let m = matCache.get(color);
  if (!m) { m = new THREE.MeshLambertMaterial({ color }); matCache.set(color, m); }
  return m;
}
const SKIN = [0xf1c27d, 0xe0ac69, 0xc68642, 0x8d5524, 0xffdbac, 0x6b4226, 0xd4a373];
const SHIRT = [0xc0392b, 0x2980b9, 0x27ae60, 0xf1c40f, 0x8e44ad, 0xecf0f1, 0x34495e, 0xe67e22, 0x16a085, 0xd35400, 0x7f8c8d, 0xff6f91];
const PANTS = [0x2c3e50, 0x34495e, 0x1f2a36, 0x6d5843, 0x3d3d3d, 0x4a5d7a, 0x8b7d6b];
const HAIR = [0x1b1b1b, 0x3b2a1a, 0x6a4e2f, 0xc9a35b, 0x8b3a1e, 0x9e9e9e];

export function randomColors(type) {
  if (type === 'cop') return { skin: pick(SKIN), shirt: 0x1d2f5e, pants: 0x14203d, hair: pick(HAIR), cap: 0x0f1a33, cop: true };
  if (type === 'thug') return { skin: pick(SKIN), shirt: pick([0x6a1b9a, 0x222222, 0x8e2424]), pants: 0x1a1a1a, hair: pick(HAIR), cap: chance(0.5) ? 0x222222 : null };
  return { skin: pick(SKIN), shirt: pick(SHIRT), pants: pick(PANTS), hair: pick(HAIR), cap: chance(0.15) ? pick(SHIRT) : null };
}

export function buildHuman(c) {
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);
  const add = (geo, color, parent, x, y, z) => {
    const m = new THREE.Mesh(geo, mat(color));
    m.position.set(x, y, z); m.castShadow = true;
    parent.add(m); return m;
  };
  const legL = new THREE.Group(); legL.position.set(-0.13, 0.9, 0); body.add(legL);
  const legR = new THREE.Group(); legR.position.set(0.13, 0.9, 0); body.add(legR);
  add(GEO.leg, c.pants, legL, 0, 0, 0); add(GEO.shoe, 0x222222, legL, 0, 0, 0);
  add(GEO.leg, c.pants, legR, 0, 0, 0); add(GEO.shoe, 0x222222, legR, 0, 0, 0);
  const torso = add(GEO.torso, c.shirt, body, 0, 1.22, 0);
  const armL = new THREE.Group(); armL.position.set(-0.33, 1.5, 0); body.add(armL);
  const armR = new THREE.Group(); armR.position.set(0.33, 1.5, 0); body.add(armR);
  add(GEO.arm, c.shirt, armL, 0, 0, 0); add(GEO.hand, c.skin, armL, 0, 0, 0);
  add(GEO.arm, c.shirt, armR, 0, 0, 0); add(GEO.hand, c.skin, armR, 0, 0, 0);
  const head = add(GEO.head, c.skin, body, 0, 1.7, 0);
  add(GEO.hair, c.hair, body, 0, 1.88, -0.01);
  if (c.cap) add(GEO.cap, c.cap, body, 0, 1.9, 0);
  if (c.cop) add(GEO.badge, 0xffd54f, body, 0.13, 1.35, 0.15);
  if (c.jacket) { add(new THREE.BoxGeometry(0.54, 0.4, 0.31), c.jacket, body, 0, 1.36, 0); }
  const gun = add(GEO.gun, 0x1a1a1a, armR, 0, 0, 0);
  gun.visible = false;
  // eyes
  add(new THREE.BoxGeometry(0.05, 0.04, 0.02), 0x111111, head, -0.07, 0.03, 0.15);
  add(new THREE.BoxGeometry(0.05, 0.04, 0.02), 0x111111, head, 0.07, 0.03, 0.15);
  void torso;
  return { root, body, legL, legR, armL, armR, gun, head };
}

const _v = new THREE.Vector3();

export class Ped {
  constructor(x, z, opts = {}) {
    this.type = opts.type || 'civ';
    this.isPlayer = !!opts.isPlayer;
    this.pos = new THREE.Vector3(x, G.world.groundHeight(x, z), z);
    this.vel = new THREE.Vector3();
    this.heading = opts.heading ?? rand(0, Math.PI * 2);
    this.maxHealth = opts.health ?? (this.type === 'cop' ? 120 : 100);
    this.health = this.maxHealth;
    this.armor = 0;
    this.colors = opts.colors || randomColors(this.type);
    this.model = buildHuman(this.colors);
    G.scene.add(this.model.root);
    this.state = 'walk';
    this.walkSpeed = rand(1.2, 1.6);
    this.anim = rand(0, 6);
    this.vehicle = null;
    this.weapon = opts.weapon || null;   // 'pistol', 'smg' ...
    this.fireCd = rand(0.5, 1.5);
    this.dead = false;
    this.deadTime = 0;
    this.onGround = true;
    this.radius = 0.35;
    this.fleeFrom = new THREE.Vector3();
    this.fleeTime = 0;
    this.downTime = 0;
    this.spin = 0;
    this.mission = !!opts.mission;
    this.provoked = false;
    this.lastHitBy = null;
    this.moveSpeed = 0;
    this.aiming = false;
    this.punchT = 0;
    this.path = null;
    if (!this.isPlayer && !opts.noPath) this.pickPathNear();
    this.setWeaponVisible(!!this.weapon);
  }

  setWeaponVisible(v) { this.model.gun.visible = v; }

  remove() {
    G.scene.remove(this.model.root);
    const i = G.peds.indexOf(this);
    if (i >= 0) G.peds.splice(i, 1);
    this.removed = true;
  }

  // ----- sidewalk navigation -----
  corner(b, k) {
    const inset = SW / 2;
    const xs = [b.x0 + inset, b.x1 - inset, b.x1 - inset, b.x0 + inset];
    const zs = [b.z0 + inset, b.z0 + inset, b.z1 - inset, b.z1 - inset];
    return { x: xs[k], z: zs[k] };
  }
  pickPathNear() {
    const b = G.world.blockAt(this.pos.x, this.pos.z);
    if (!b) { this.path = null; return; }
    // nearest corner
    let best = 0, bd = 1e9;
    for (let k = 0; k < 4; k++) {
      const c = this.corner(b, k);
      const d = (c.x - this.pos.x) ** 2 + (c.z - this.pos.z) ** 2;
      if (d < bd) { bd = d; best = k; }
    }
    this.path = { b, k: best, dir: chance(0.5) ? 1 : -1 };
    this.target = this.corner(b, best);
  }
  nextPathTarget() {
    const p = this.path;
    if (!p) return;
    if (chance(0.22)) {
      // cross the street to a neighbouring block
      const opts = {
        0: [[-1, 0, 1], [0, -1, 3]], 1: [[1, 0, 0], [0, -1, 2]],
        2: [[1, 0, 3], [0, 1, 1]], 3: [[-1, 0, 2], [0, 1, 0]],
      }[p.k];
      const o = pick(opts);
      const ni = p.b.bi + o[0], nj = p.b.bj + o[1];
      if (ni >= 0 && ni < N && nj >= 0 && nj < N) {
        p.b = G.world.blocks[ni * N + nj]; p.k = o[2];
        this.target = this.corner(p.b, p.k);
        return;
      }
    }
    p.k = (p.k + p.dir + 4) % 4;
    this.target = this.corner(p.b, p.k);
  }

  // ----- damage -----
  damage(amount, source, dir, kind = 'bullet') {
    if (this.dead) return;
    if (this.isPlayer) { G.player.takeDamage(amount, source); return; }
    this.health -= amount;
    this.lastHitBy = source;
    if (source === 'player') {
      this.provoked = true;
      if (this.type === 'cop') G.police.crime(this.health <= 0 ? 'copKill' : 'copAssault', this.pos);
      else G.police.crime(this.health <= 0 ? 'kill' : 'assault', this.pos);
    }
    G.fx.impact(_v.copy(this.pos).setY(this.pos.y + 1.2), 'blood');
    if (this.health <= 0) this.die(dir, kind);
    else if (this.type === 'civ') this.flee(G.player.position(), 12);
    if (kind === 'melee' && this.health > 0 && dir) this.knock(dir.x * 3, 2, dir.z * 3);
  }
  die(dir, kind) {
    this.dead = true;
    this.health = 0;
    this.state = 'dead';
    if (this.vehicle) return;
    const f = kind === 'explosion' ? 10 : kind === 'car' ? 0 : 2;
    if (dir && kind !== 'car') this.knock(dir.x * f, f * 0.5 + 1.5, dir.z * f);
    else if (!this.ragdoll) this.knock(0, 1, 0);
    if (this.lastHitBy === 'player') {
      G.stats.kills++;
      if (this.type === 'cop') G.stats.copsKilled++;
      if (!this.isPlayer && chance(0.8)) G.pickups.spawnCash(this.pos.x, this.pos.z, Math.floor(rand(10, 60) * (this.type === 'thug' ? 3 : 1)));
      if (this.weapon && chance(0.6)) G.pickups.spawnWeapon(this.pos.x + 0.6, this.pos.z, this.weapon);
    }
    if (this.onDeath) this.onDeath(this);
  }
  knock(vx, vy, vz) {
    this.ragdoll = true;
    this.onGround = false;
    this.vel.set(vx, vy, vz);
    this.spin = rand(-6, 6);
    this.state = this.dead ? 'dead' : 'down';
  }
  flee(from, time = 10) {
    if (this.dead || this.type !== 'civ' || this.vehicle) return;
    this.state = 'flee';
    this.fleeFrom.copy(from);
    this.fleeTime = time;
  }

  // ----- per-frame -----
  update(dt) {
    if (this.vehicle) { this.model.root.visible = false; return; }
    this.model.root.visible = true;
    if (this.ragdoll) this.updateRagdoll(dt);
    else if (this.dead) this.deadTime += dt;
    else if (!this.isPlayer) this.think(dt);
    if (!this.ragdoll && !this.dead) this.physics(dt);
    this.animate(dt);
  }

  think(dt) {
    if (this.aiOverride) { this.aiOverride(this, dt); return; }
    if (this.type === 'cop') { G.police.updateCop(this, dt); return; }
    if (this.state === 'down') {
      this.downTime += dt;
      this.moveSpeed = 0;
      if (this.downTime > 1.6) { this.downTime = 0; this.flee(G.player.position(), 12); }
      return;
    }
    if (this.state === 'flee') {
      this.fleeTime -= dt;
      let dx = this.pos.x - this.fleeFrom.x, dz = this.pos.z - this.fleeFrom.z;
      const d = Math.hypot(dx, dz) || 1;
      this.heading = lerpAngle(this.heading, Math.atan2(dx / d, dz / d), Math.min(1, dt * 6));
      this.moveSpeed = 5.4;
      if (this.fleeTime <= 0) { this.state = 'walk'; this.pickPathNear(); }
      return;
    }
    if (this.state === 'fight') { this.fightAI(dt); return; }
    // walking along sidewalks
    if (!this.path || !this.target) { this.pickPathNear(); this.moveSpeed = 0; if (!this.path) return; }
    const dx = this.target.x - this.pos.x, dz = this.target.z - this.pos.z;
    const d = Math.hypot(dx, dz);
    if (d < 0.8) { this.nextPathTarget(); return; }
    // stop for cars when on the road
    let spd = this.walkSpeed;
    if (G.world.onRoad(this.pos.x, this.pos.z) || G.world.onRoad(this.pos.x + dx / d * 2, this.pos.z + dz / d * 2)) spd *= 1.6;
    this.heading = lerpAngle(this.heading, Math.atan2(dx, dz), Math.min(1, dt * 5));
    this.moveSpeed = spd;
  }

  fightAI(dt) {
    const pp = G.player.position();
    const dx = pp.x - this.pos.x, dz = pp.z - this.pos.z;
    const d = Math.hypot(dx, dz);
    this.heading = lerpAngle(this.heading, Math.atan2(dx, dz), Math.min(1, dt * 8));
    if (G.player.dead || d > 30) { this.state = 'walk'; this.pickPathNear(); return; }
    if (this.weapon) {
      this.aiming = true;
      this.moveSpeed = d > 14 ? 4.5 : 0;
      this.fireCd -= dt;
      if (this.fireCd <= 0 && G.world.lineOfSight(this.pos.x, this.pos.z, pp.x, pp.z)) {
        this.fireCd = this.weapon === 'smg' ? rand(0.15, 0.3) : rand(0.6, 1.1);
        G.weapons.npcFire(this, pp, 0.35);
      }
    } else {
      this.moveSpeed = d > 1.3 ? 5 : 0;
      this.punchT -= dt;
      if (d < 1.5 && this.punchT <= 0 && !G.player.inVehicle()) {
        this.punchT = 0.9;
        G.audio.play('punch', this.pos);
        G.player.takeDamage(8, this);
      }
    }
  }

  physics(dt) {
    const fx = this.moveDir ? this.moveDir.x : Math.sin(this.heading);
    const fz = this.moveDir ? this.moveDir.z : Math.cos(this.heading);
    const tvx = fx * this.moveSpeed, tvz = fz * this.moveSpeed;
    const k = Math.min(1, dt * 10);
    this.vel.x += (tvx - this.vel.x) * k;
    this.vel.z += (tvz - this.vel.z) * k;
    const gh = G.world.groundHeight(this.pos.x, this.pos.z);
    if (!this.onGround || this.vel.y > 0) {
      this.vel.y -= 22 * dt;
      this.pos.y += this.vel.y * dt;
      if (this.pos.y <= gh) { this.pos.y = gh; this.vel.y = 0; this.onGround = true; }
    } else {
      if (gh < this.pos.y - 0.5) { this.onGround = false; this.vel.y = 0; }
      else this.pos.y = gh;
    }
    // swimming
    this.swimming = gh < -1.4;
    if (this.swimming) { this.pos.y = -1.45; this.onGround = true; this.vel.x *= 0.96; this.vel.z *= 0.96; }
    this.pos.x += this.vel.x * dt;
    this.pos.z += this.vel.z * dt;
    const r = G.world.collideCircle(this.pos.x, this.pos.z, this.radius, this.pos.y);
    if (r.hit) {
      this.pos.x = r.x; this.pos.z = r.z;
      if (!this.isPlayer && this.state === 'walk') this.blocked = (this.blocked || 0) + dt;
      if (this.blocked > 1.5) { this.blocked = 0; this.heading += Math.PI / 2; this.path && this.nextPathTarget(); }
    }
    // push out of vehicles
    for (const v of G.vehicles) {
      const dx = this.pos.x - v.pos.x, dz = this.pos.z - v.pos.z;
      if (dx * dx + dz * dz > 16) continue;
      if (this.pos.y > v.pos.y + v.spec.h + 0.3) continue;
      v.pushOutPed(this);
    }
  }

  updateRagdoll(dt) {
    this.vel.y -= 22 * dt;
    this.pos.addScaledVector(this.vel, dt);
    const r = G.world.collideCircle(this.pos.x, this.pos.z, 0.4, this.pos.y);
    if (r.hit) { this.pos.x = r.x; this.pos.z = r.z; this.vel.x *= -0.3; this.vel.z *= -0.3; }
    const gh = G.world.groundHeight(this.pos.x, this.pos.z);
    this.heading += this.spin * dt;
    this.model.body.rotation.x = clamp(this.model.body.rotation.x - dt * 6, -Math.PI / 2, 0);
    if (this.pos.y <= gh) {
      this.pos.y = gh;
      if (this.vel.y < -6) { this.vel.y *= -0.3; }
      else this.vel.y = 0;
      this.vel.x *= 0.82; this.vel.z *= 0.82;
      this.spin *= 0.8;
      if (Math.hypot(this.vel.x, this.vel.z) < 0.4 && Math.abs(this.vel.y) < 0.5) {
        this.ragdoll = false;
        this.onGround = true;
        this.vel.set(0, 0, 0);
        if (!this.dead) { this.state = 'down'; this.downTime = 0; }
      }
    }
    if (this.pos.y < -1.4 && G.world.groundHeight(this.pos.x, this.pos.z) < -1.4) {
      // fell into deep water
      this.pos.y = -1.45; this.ragdoll = false; this.onGround = true; this.vel.set(0, 0, 0);
      if (!this.dead) this.state = 'walk';
    }
  }

  animate(dt) {
    const m = this.model;
    m.root.position.copy(this.pos);
    m.root.rotation.y = this.heading;
    const lying = this.dead || this.ragdoll || this.state === 'down';
    if (lying) {
      if (!this.ragdoll) m.body.rotation.x += (-Math.PI / 2 - m.body.rotation.x) * Math.min(1, dt * 10);
      m.body.position.y = 0.15;
      m.legL.rotation.x = 0.2; m.legR.rotation.x = -0.1;
      m.armL.rotation.x = -2.6; m.armR.rotation.x = -2.8;
      m.armL.rotation.z = 0.3; m.armR.rotation.z = -0.3;
      return;
    }
    m.body.rotation.x += (0 - m.body.rotation.x) * Math.min(1, dt * 12);
    m.body.position.y = 0;
    m.armL.rotation.z = 0; m.armR.rotation.z = 0;
    const spd = Math.hypot(this.vel.x, this.vel.z);
    this.anim += dt * (3 + spd * 2.2);
    const amp = clamp(spd / 6, 0, 1) * (this.swimming ? 0.4 : 0.9);
    const s = Math.sin(this.anim);
    m.legL.rotation.x = s * amp;
    m.legR.rotation.x = -s * amp;
    if (this.swimming) {
      m.armL.rotation.x = -2.5 + Math.sin(this.anim * 1.3) * 1.5;
      m.armR.rotation.x = -2.5 - Math.sin(this.anim * 1.3) * 1.5;
      m.body.rotation.x = 0.9;
      return;
    }
    m.armL.rotation.x = -s * amp * 0.8;
    if (this.aiming) m.armR.rotation.x = -Math.PI / 2 + (this.aimPitch || 0);
    else if (this.punchT > 0.6 && !this.weapon) m.armR.rotation.x = -Math.PI / 2;
    else m.armR.rotation.x = s * amp * 0.8;
    if (!this.onGround) { m.legL.rotation.x = 0.5; m.legR.rotation.x = -0.3; }
    if (this.state === 'flee' && this.type === 'civ') { m.armL.rotation.x = -2.8; m.armR.rotation.x = -2.8; }
    if (this.cower) { m.armL.rotation.x = -2.6; m.armR.rotation.x = -2.6; }
    void angleWrap;
  }
}
