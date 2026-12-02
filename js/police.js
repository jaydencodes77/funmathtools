// Wanted level (0-5 stars), crime reporting, police dispatch (cars, foot cops,
// helicopter), line-of-sight search & evasion, and arrests.
import * as THREE from './vendor/three.module.min.js';
import { G } from './state.js';
import { rand, clamp, lerpAngle, chance, pick } from './util.js';
import { Ped } from './characters.js';
import { Vehicle } from './vehicles.js';
import { N, LANE } from './world.js';

const HEAT_FOR_STAR = [0, 1, 160, 420, 850, 1500];
const CRIMES = {
  assault: { heat: 25, witness: true },
  gunfire: { heat: 12, witness: true },
  carjack: { heat: 30, witness: true },
  kill: { heat: 80, witness: false },
  copAssault: { heat: 110, witness: false, min: 2 },
  copKill: { heat: 230, witness: false, min: 3 },
};

class Helicopter {
  constructor(x, z) {
    const g = new THREE.Group();
    const body = new THREE.MeshPhongMaterial({ color: 0x1b2a49, shininess: 60 });
    const white = new THREE.MeshLambertMaterial({ color: 0xeeeeee });
    const glass = new THREE.MeshPhongMaterial({ color: 0x223344, shininess: 100 });
    const add = (geo, m, x, y, z) => { const o = new THREE.Mesh(geo, m); o.position.set(x, y, z); o.castShadow = true; g.add(o); return o; };
    add(new THREE.BoxGeometry(2.2, 2, 4.2), body, 0, 0, 0);
    add(new THREE.BoxGeometry(2, 1.4, 1.4), glass, 0, 0.1, 2.4);
    add(new THREE.BoxGeometry(0.5, 0.5, 5), body, 0, 0.3, -4.3);
    add(new THREE.BoxGeometry(0.15, 1.6, 0.9), white, 0, 1, -6.6);
    add(new THREE.BoxGeometry(2.25, 0.4, 2), white, 0, -0.3, 0);
    add(new THREE.BoxGeometry(0.15, 0.15, 3.8), white, 1.1, -1.3, 0);
    add(new THREE.BoxGeometry(0.15, 0.15, 3.8), white, -1.1, -1.3, 0);
    this.rotor = add(new THREE.BoxGeometry(11, 0.08, 0.4), new THREE.MeshLambertMaterial({ color: 0x111111 }), 0, 1.2, 0);
    this.rotor2 = add(new THREE.BoxGeometry(0.4, 0.08, 11), this.rotor.material, 0, 1.2, 0);
    this.group = g;
    G.scene.add(g);
    this.pos = new THREE.Vector3(x, 60, z);
    this.vel = new THREE.Vector3();
    this.heading = 0;
    this.health = 600;
    this.angle = rand(0, 6);
    this.fireCd = 2;
    this.destroyed = false;
    this.falling = false;
    this.spot = G.heliSpot;
  }
  remove() { G.scene.remove(this.group); }
  update(dt) {
    const pl = G.player;
    if (this.falling) {
      this.vel.y -= 15 * dt;
      this.pos.addScaledVector(this.vel, dt);
      this.group.rotation.y += dt * 4;
      G.fx.smoke(this.pos, true); G.fx.fire(this.pos);
      if (this.pos.y <= G.world.groundHeight(this.pos.x, this.pos.z) + 1) {
        G.fx.explosion(this.pos); G.audio.play('explosion', this.pos);
        this.destroyed = true;
      }
      this.group.position.copy(this.pos);
      return;
    }
    const target = G.police.seen ? pl.position() : G.police.lastSeen;
    this.angle += dt * 0.25;
    const goal = new THREE.Vector3(target.x + Math.cos(this.angle) * 32, target.y + 34, target.z + Math.sin(this.angle) * 32);
    const d = goal.clone().sub(this.pos);
    this.vel.lerp(d.multiplyScalar(0.8).clampLength(0, 40), Math.min(1, dt * 1.5));
    this.pos.addScaledVector(this.vel, dt);
    const look = Math.atan2(target.x - this.pos.x, target.z - this.pos.z);
    this.heading = lerpAngle(this.heading, look, Math.min(1, dt * 2));
    this.group.position.copy(this.pos);
    this.group.rotation.set(clamp(this.vel.length() * 0.01, 0, 0.25), this.heading, 0, 'YXZ');
    this.rotor.rotation.y += dt * 30; this.rotor2.rotation.y = this.rotor.rotation.y;
    // spotlight
    this.spot.position.copy(this.pos);
    this.spot.target.position.set(target.x, target.y, target.z);
    // shooting
    if (G.police.wanted >= 4 && G.police.seen && !pl.dead) {
      this.fireCd -= dt;
      if (this.fireCd <= 0) {
        this.fireCd = this.burst > 0 ? 0.12 : rand(2.5, 4);
        this.burst = this.burst > 0 ? this.burst - 1 : 6;
        const fake = { pos: new THREE.Vector3(this.pos.x, this.pos.y - 2.5, this.pos.z), heading: this.heading, weapon: 'smg' };
        const spd = pl.speed();
        G.weapons.npcFire(fake, pl.position(), clamp(0.3 - spd * 0.01, 0.06, 0.3), 7);
      }
    }
    if (this.health <= 0) { this.falling = true; this.vel.set(rand(-5, 5), 0, rand(-5, 5)); G.police.crime('copKill', this.pos); }
  }
}

export class Police {
  constructor() {
    this.wanted = 0;
    this.heat = 0;
    this.seen = false;
    this.unseen = 0;
    this.lastSeen = new THREE.Vector3();
    this.spawnCd = 0;
    this.heli = null;
    this.pendingReport = 0;
  }

  get copCars() { return G.vehicles.filter((v) => v.type === 'police' && v.ai === 'police' && !v.destroyed); }
  get footCops() { return G.peds.filter((p) => p.type === 'cop' && !p.dead && !p.vehicle); }

  crime(type, pos) {
    const c = CRIMES[type];
    if (!c || G.player.dead) return;
    if (G.missions && G.missions.noCops) return;
    if (c.witness && this.wanted === 0) {
      // a cop must be close, or a civilian calls it in (random)
      const copNear = G.peds.some((p) => p.type === 'cop' && !p.dead && p.pos.distanceTo(pos) < 55)
        || G.vehicles.some((v) => v.type === 'police' && v.aiDriver && v.pos.distanceTo(pos) < 60);
      if (!copNear) {
        if (type !== 'gunfire' && chance(0.3)) this.pendingReport = 4;
        else if (type === 'gunfire' && chance(0.08)) this.pendingReport = 6;
        return;
      }
    }
    this.heat += c.heat;
    let stars = 0;
    for (let s = 5; s >= 1; s--) if (this.heat >= HEAT_FOR_STAR[s]) { stars = s; break; }
    if (c.min) stars = Math.max(stars, Math.min(c.min, this.wanted + 1));
    this.setWanted(Math.max(this.wanted, stars), pos);
  }

  setWanted(n, pos) {
    n = clamp(n, 0, 5);
    const was = this.wanted;
    this.wanted = n;
    this.heat = Math.max(this.heat, HEAT_FOR_STAR[n]);
    if (n > 0) {
      this.lastSeen.copy(pos || G.player.position());
      this.seen = true; this.unseen = 0;
      if (n > was) G.audio.play('wanted');
      // ambient police cars nearby join the chase
      for (const v of G.vehicles) if (v.type === 'police' && v.aiDriver && v.ai === 'traffic') { v.ai = 'police'; v.aiState = {}; }
    }
  }

  clear() {
    this.wanted = 0; this.heat = 0; this.unseen = 0;
    for (const v of G.vehicles) if (v.type === 'police' && v.ai === 'police') { v.siren = false; }
    if (this.heli) { this.heli.remove(); this.heli = null; G.heliSpot.intensity = 0; }
    for (const p of G.peds) if (p.type === 'cop') p.provoked = false;
  }

  spawnCopPed(x, z, provoked = false) {
    const c = new Ped(x, z, { type: 'cop', weapon: 'pistol', noPath: true });
    c.provoked = provoked;
    c.state = 'chase';
    G.peds.push(c);
    return c;
  }

  deployCops(v) {
    const lx = Math.cos(v.heading), lz = -Math.sin(v.heading);
    for (let i = 0; i < v.cops; i++) {
      const s = i === 0 ? 1 : -1;
      this.spawnCopPed(v.pos.x + lx * s * (v.spec.w / 2 + 0.8), v.pos.z + lz * s * (v.spec.w / 2 + 0.8));
    }
    v.cops = 0;
    v.setAIDriver(false);
    v.ai = null;
    v.siren = true;
    v.copAbandoned = G.time;
  }

  spawnPoliceCar() {
    const pp = G.player.position();
    const w = G.world;
    for (let tries = 0; tries < 20; tries++) {
      const i = Math.floor(rand(0, N + 1)), j = Math.floor(rand(0, N + 1));
      const np = w.nodePos(i, j);
      const d = Math.hypot(np.x - pp.x, np.z - pp.z);
      if (d < 90 || d > 200) continue;
      // direction toward the player
      const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]].filter(([dx, dz]) => w.validNode(i + dx, j + dz));
      dirs.sort((a, b) => ((pp.x - np.x) * b[0] + (pp.z - np.z) * b[1]) - ((pp.x - np.x) * a[0] + (pp.z - np.z) * a[1]));
      const [dx, dz] = dirs[0];
      const x = np.x - dz * LANE + dx * 12, z = np.z + dx * LANE + dz * 12;
      const v = new Vehicle('police', x, z, Math.atan2(dx, dz), { aiDriver: true, ai: 'police' });
      v.siren = true;
      v.vel.set(dx * 15, 0, dz * 15);
      G.vehicles.push(v);
      return v;
    }
    return null;
  }

  canSee(fromPos, range) {
    const pp = G.player.position();
    const d = fromPos.distanceTo(pp);
    if (d > range) return false;
    return G.world.lineOfSight(fromPos.x, fromPos.z, pp.x, pp.z);
  }

  update(dt) {
    const pl = G.player;
    if (this.pendingReport > 0) {
      this.pendingReport -= dt;
      if (this.pendingReport <= 0 && this.wanted === 0 && !pl.dead) {
        this.setWanted(1);
        G.hud.notify('A witness called the police!');
      }
    }
    if (this.wanted === 0) {
      // police cars despawn naturally via spawn manager; foot cops go back to patrol
      if (this.heli) { this.heli.remove(); this.heli = null; G.heliSpot.intensity = 0; }
      return;
    }
    // --- line of sight / evasion ---
    let seen = false;
    for (const v of G.vehicles) {
      if (v.type !== 'police' || v.destroyed || !(v.aiDriver || v.copAbandoned)) continue;
      if (this.canSee(v.pos, 75)) { seen = true; break; }
    }
    if (!seen) for (const p of G.peds) if (p.type === 'cop' && !p.dead && this.canSee(p.pos, 60)) { seen = true; break; }
    if (!seen && this.heli && !this.heli.falling && this.heli.pos.distanceTo(pl.position()) < 90) seen = true;
    this.seen = seen;
    if (seen) { this.unseen = 0; this.lastSeen.copy(pl.position()); }
    else {
      this.unseen += dt;
      if (this.unseen > 7 + this.wanted * 3.5) {
        this.clear();
        G.hud.notify('You lost the cops.');
        G.audio.play('checkpoint');
        return;
      }
    }
    // --- dispatch ---
    const wantCars = [0, 1, 2, 3, 4, 6][this.wanted];
    this.spawnCd -= dt;
    if (this.spawnCd <= 0) {
      this.spawnCd = 2.5;
      if (this.copCars.length < wantCars && G.vehicles.length < 60) this.spawnPoliceCar();
      if (this.wanted >= 4 && !this.heli) {
        const pp = pl.position();
        this.heli = new Helicopter(pp.x + 150, pp.z + 150);
      }
    }
    if (this.heli) {
      this.heli.update(dt);
      if (this.heli.destroyed) { this.heli.remove(); this.heli = null; G.heliSpot.intensity = 0; }
      else G.heliSpot.intensity = G.night > 0.3 ? 900 : 0;
    }
    // remove far away foot cops
    for (const p of G.peds.slice()) {
      if (p.type === 'cop' && p.pos.distanceTo(pl.position()) > 220) p.remove();
    }
  }

  // Foot cop AI
  updateCop(c, dt) {
    const pl = G.player;
    if (c.state === 'down') {
      c.downTime += dt; c.moveSpeed = 0;
      if (c.downTime > 1.5) { c.state = 'chase'; c.downTime = 0; c.provoked = true; }
      return;
    }
    if (this.wanted === 0 && !c.provoked) {
      c.aiming = false;
      // patrol like a civilian
      if (c.state !== 'walk') { c.state = 'walk'; c.pickPathNear(); }
      if (!c.path) { c.moveSpeed = 0; return; }
      const dx = c.target.x - c.pos.x, dz = c.target.z - c.pos.z, d = Math.hypot(dx, dz);
      if (d < 0.8) c.nextPathTarget();
      c.heading = lerpAngle(c.heading, Math.atan2(dx, dz), Math.min(1, dt * 5));
      c.moveSpeed = 1.5;
      c.moveDir = null;
      return;
    }
    if (pl.dead) { c.moveSpeed = 0; c.aiming = false; return; }
    const target = this.seen ? pl.position() : this.lastSeen;
    const dx = target.x - c.pos.x, dz = target.z - c.pos.z;
    const d = Math.hypot(dx, dz);
    c.heading = lerpAngle(c.heading, Math.atan2(dx, dz), Math.min(1, dt * 8));
    c.moveDir = null;
    const los = d < 50 && G.world.lineOfSight(c.pos.x, c.pos.z, target.x, target.z);
    const lethal = this.wanted >= 2 || c.provoked;
    c.aiming = lethal && los;
    if (lethal && los && this.seen) {
      c.moveSpeed = d > 15 ? 5 : d < 5 ? 0 : (Math.sin(G.time + c.anim) > 0.3 ? 2 : 0);
      c.fireCd -= dt;
      if (c.fireCd <= 0) {
        c.fireCd = rand(0.7, 1.3);
        const acc = clamp(0.5 - d * 0.009 - pl.speed() * 0.02, 0.07, 0.5);
        G.weapons.npcFire(c, target, acc, 8);
      }
    } else {
      // run to arrest
      c.moveSpeed = d > 1.3 ? 5.6 : 0;
      if (this.wanted <= 1 && d < 1.8 && !pl.vehicle && this.seen) {
        c.arrestT = (c.arrestT || 0) + dt;
        G.hud.prompt('<b style="color:#4fc3f7">The cop is arresting you — get away!</b>');
        if (c.arrestT > 1.6 && pl.speed() < 3) pl.arrest();
      } else c.arrestT = 0;
      if (!this.seen && d < 4) { // reached last known position: look around
        c.heading += dt * 1.5;
        c.moveSpeed = 0;
      }
    }
    void pick;
  }
}
