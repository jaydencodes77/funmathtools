// Weapons: definitions, hitscan shooting, melee, NPC fire.
import * as THREE from './vendor/three.module.min.js';
import { G } from './state.js';
import { rand, rayAABB, chance } from './util.js';

export const WEAPONS = {
  fists: { name: 'Fists', melee: true, dmg: 18, rate: 0.45 },
  pistol: { name: 'Pistol', dmg: 34, rate: 0.22, clip: 12, spread: 0.008, range: 150, auto: false, sound: 'pistol', price: 250, ammoPrice: 60, ammoPack: 48 },
  smg: { name: 'Micro SMG', dmg: 19, rate: 0.075, clip: 30, spread: 0.028, range: 110, auto: true, sound: 'smg', price: 1200, ammoPrice: 150, ammoPack: 120 },
  shotgun: { name: 'Pump Shotgun', dmg: 16, pellets: 8, rate: 0.85, clip: 8, spread: 0.065, range: 45, auto: false, sound: 'shotgun', price: 900, ammoPrice: 100, ammoPack: 24 },
  rifle: { name: 'Carbine Rifle', dmg: 30, rate: 0.1, clip: 30, spread: 0.01, range: 220, auto: true, sound: 'rifle', price: 2500, ammoPrice: 200, ammoPack: 120 },
};
export const ORDER = ['fists', 'pistol', 'smg', 'shotgun', 'rifle'];

const _o = new THREE.Vector3(), _d = new THREE.Vector3(), _p = new THREE.Vector3(), _m = new THREE.Vector3();

export class Weapons {
  // Returns nearest hit along a ray.
  hitscan(o, d, maxT, ignorePed = null, ignoreVeh = null, minT = 0) {
    let best = { t: G.world.raycast(o.x, o.y, o.z, d.x, d.y, d.z, maxT), ped: null, veh: null };
    for (const p of G.peds) {
      if (p === ignorePed || p.vehicle || p.removed) continue;
      const lying = p.dead || p.ragdoll || p.state === 'down';
      const h = lying ? 0.5 : 1.95;
      const r = lying ? 0.8 : 0.38;
      const t = rayAABB(o.x, o.y, o.z, d.x, d.y, d.z, p.pos.x - r, p.pos.y, p.pos.z - r, p.pos.x + r, p.pos.y + h, p.pos.z + r);
      if (t >= minT && t < best.t) best = { t, ped: p, veh: null };
    }
    for (const v of G.vehicles) {
      if (v === ignoreVeh || v.removed) continue;
      const dx = v.pos.x - o.x, dz = v.pos.z - o.z;
      if (dx * dx + dz * dz > (maxT + 6) * (maxT + 6)) continue;
      const c = Math.cos(v.heading), s = Math.sin(v.heading);
      const rx = o.x - v.pos.x, ry = o.y - v.pos.y, rz = o.z - v.pos.z;
      const lox = rx * c - rz * s, loz = rx * s + rz * c;
      const ldx = d.x * c - d.z * s, ldz = d.x * s + d.z * c;
      const hw = v.spec.w / 2, hl = v.spec.len / 2;
      const t = rayAABB(lox, ry, loz, ldx, d.y, ldz, -hw, 0.25, -hl, hw, v.spec.h + 0.35, hl);
      if (t >= minT && t < best.t) best = { t, ped: null, veh: v };
    }
    best.point = new THREE.Vector3(o.x + d.x * best.t, o.y + d.y * best.t, o.z + d.z * best.t);
    return best;
  }

  // Player shoots along camera ray. muzzle = world position of the gun.
  playerFire(id, camPos, camDir, muzzle, minT) {
    const w = WEAPONS[id];
    const pellets = w.pellets || 1;
    G.audio.play(w.sound, muzzle);
    G.fx.muzzle(muzzle);
    const vehicle = G.player.vehicle;
    for (let i = 0; i < pellets; i++) {
      const sp = w.spread * (G.player.ped.moveSpeed > 3 ? 1.8 : 1) * (G.player.aiming ? 0.6 : 1);
      _d.copy(camDir);
      _d.x += rand(-sp, sp); _d.y += rand(-sp, sp); _d.z += rand(-sp, sp);
      _d.normalize();
      const hit = this.hitscan(camPos, _d, w.range, G.player.ped, vehicle, minT);
      const heli = G.police.heli;
      if (heli && !heli.falling) {
        // ray vs sphere around the helicopter
        const ox = heli.pos.x - camPos.x, oy = heli.pos.y - camPos.y, oz = heli.pos.z - camPos.z;
        const tc = ox * _d.x + oy * _d.y + oz * _d.z;
        const d2 = ox * ox + oy * oy + oz * oz - tc * tc;
        if (tc > 0 && tc < hit.t && d2 < 9) {
          heli.health -= w.dmg;
          hit.point.set(camPos.x + _d.x * tc, camPos.y + _d.y * tc, camPos.z + _d.z * tc);
          G.fx.impact(hit.point);
          G.fx.tracer(muzzle, hit.point);
          continue;
        }
      }
      G.fx.tracer(muzzle, hit.point);
      this.applyHit(hit, w.dmg, 'player', _d);
    }
    // world reaction
    G.police.crime('gunfire', muzzle);
    for (const p of G.peds) {
      if (p.type === 'civ' && !p.dead && p.pos.distanceToSquared(muzzle) < 1600) p.flee(muzzle, 12);
    }
    for (const v of G.vehicles) if (v.aiDriver && v.ai === 'traffic' && v.pos.distanceToSquared(muzzle) < 2500) v.panic = 10;
  }

  applyHit(hit, dmg, source, dir) {
    if (hit.ped) {
      const head = hit.point.y - hit.ped.pos.y > 1.58 && !hit.ped.dead;
      hit.ped.damage(dmg * (head ? 2.5 : 1), source, dir, 'bullet');
      if (hit.ped.isPlayer) return;
      G.fx.impact(hit.point, 'blood');
    } else if (hit.veh) {
      hit.veh.damage(dmg * 1.6, source);
      G.fx.impact(hit.point, 'spark');
      // stray bullet can hit the player inside
      if (hit.veh === G.player.vehicle && source !== 'player' && chance(0.35)) G.player.takeDamage(dmg * 0.4, source);
    } else {
      G.fx.impact(hit.point, 'spark');
    }
  }

  playerMelee() {
    const ped = G.player.ped;
    const fx = Math.sin(ped.heading), fz = Math.cos(ped.heading);
    let hitAny = false;
    for (const p of G.peds) {
      if (p === ped || p.dead || p.vehicle) continue;
      const dx = p.pos.x - ped.pos.x, dz = p.pos.z - ped.pos.z;
      const d = Math.hypot(dx, dz);
      if (d > 1.9 || Math.abs(p.pos.y - ped.pos.y) > 1.2) continue;
      if ((dx * fx + dz * fz) / (d || 1) < 0.4) continue;
      _m.set(fx, 0, fz);
      p.damage(WEAPONS.fists.dmg, 'player', _m, 'melee');
      if (p.type === 'civ' && !p.dead && chance(0.25)) p.state = 'fight';
      hitAny = true;
    }
    G.audio.play(hitAny ? 'punch' : 'swing', ped.pos);
  }

  // NPC fires at a target position with hit probability `acc`.
  npcFire(ped, target, acc, dmg = 9, sound = 'pistol') {
    const from = _o.set(ped.pos.x + Math.sin(ped.heading) * 0.5, ped.pos.y + 1.45, ped.pos.z + Math.cos(ped.heading) * 0.5);
    G.audio.play(ped.weapon === 'smg' ? 'smg' : sound, from);
    G.fx.muzzle(from);
    const pl = G.player;
    const tp = _p.set(target.x, target.y + 1.1, target.z);
    const hit = chance(acc);
    if (!hit) tp.add(new THREE.Vector3(rand(-2, 2), rand(-0.8, 1.2), rand(-2, 2)));
    _d.copy(tp).sub(from).normalize();
    const dist = from.distanceTo(tp);
    const res = this.hitscan(from, _d, dist + 2, ped, null);
    G.fx.tracer(from, res.point, 0xffd080);
    if (hit && (res.ped === pl.ped || (pl.vehicle && res.veh === pl.vehicle) || res.t >= dist - 0.6)) {
      if (pl.vehicle) { pl.vehicle.damage(dmg * 1.2, ped); if (chance(0.3)) pl.takeDamage(dmg * 0.5, ped); }
      else pl.takeDamage(dmg, ped);
    } else if (res.ped && res.ped !== pl.ped) {
      res.ped.damage(dmg, 'npc', _d, 'bullet');
    } else if (res.veh) {
      res.veh.damage(dmg, 'npc');
      G.fx.impact(res.point);
    } else G.fx.impact(res.point);
  }
}
