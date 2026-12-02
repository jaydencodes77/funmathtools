// The player: on-foot controls, driving, weapons inventory, health/armor, death & arrest.
import * as THREE from './vendor/three.module.min.js';
import { G } from './state.js';
import { clamp, lerpAngle, angleWrap, formatMoney } from './util.js';
import { Ped } from './characters.js';
import { WEAPONS, ORDER } from './weapons.js';

const _a = new THREE.Vector3(), _b = new THREE.Vector3();

export class Player {
  constructor(x, z, heading = 0) {
    this.ped = new Ped(x, z, {
      isPlayer: true, noPath: true, heading,
      colors: { skin: 0xc68642, shirt: 0xf5f5f5, pants: 0x34495e, hair: 0x1b1b1b, jacket: 0x3e2723 },
    });
    G.peds.push(this.ped);
    this.vehicle = null;
    this.health = 100;
    this.armor = 0;
    this.weapons = { fists: true };
    this.ammo = {};
    this.clip = {};
    this.current = 'fists';
    this.fireCd = 0;
    this.reloading = 0;
    this.dead = false;
    this.lastDamage = -99;
    this.aiming = false;
    this.lastShot = -99;
    this.deathTimer = 0;
  }

  position() { return this.vehicle ? this.vehicle.pos : this.ped.pos; }
  inVehicle() { return !!this.vehicle; }
  speed() { return this.vehicle ? Math.abs(this.vehicle.vf) : Math.hypot(this.ped.vel.x, this.ped.vel.z); }
  velocity() { return this.vehicle ? this.vehicle.vel : this.ped.vel; }

  giveWeapon(id, ammo) {
    if (id === 'fists') return;
    const w = WEAPONS[id];
    if (!this.weapons[id]) { this.weapons[id] = true; this.clip[id] = Math.min(w.clip, ammo); ammo -= this.clip[id]; this.current = id; }
    this.ammo[id] = (this.ammo[id] || 0) + Math.max(0, ammo);
  }

  switchWeapon(dir) {
    const owned = ORDER.filter((id) => this.weapons[id]);
    let i = owned.indexOf(this.current);
    i = (i + dir + owned.length) % owned.length;
    this.current = owned[i];
    this.reloading = 0;
    G.audio.play('blip');
  }
  selectWeapon(idx) {
    const id = ORDER[idx];
    if (id && this.weapons[id]) { this.current = id; this.reloading = 0; G.audio.play('blip'); }
  }

  reload() {
    const id = this.current, w = WEAPONS[id];
    if (w.melee || this.reloading > 0) return;
    if ((this.clip[id] || 0) >= w.clip || !(this.ammo[id] > 0)) return;
    this.reloading = id === 'shotgun' ? 1.6 : 1.3;
    G.audio.play('reload', this.ped.pos);
  }

  takeDamage(amount, source) {
    if (this.dead || G.godMode) return;
    if (this.armor > 0) {
      const a = Math.min(this.armor, amount * 0.7);
      this.armor -= a; amount -= a;
    }
    this.health -= amount;
    this.lastDamage = G.time;
    G.hud.damageFlash();
    if (this.health <= 0) this.die();
    void source;
  }

  die() {
    if (this.dead) return;
    this.dead = true;
    this.health = 0;
    if (this.vehicle) this.exitVehicle(true);
    this.ped.dead = true;
    if (!this.ped.ragdoll) this.ped.knock(0, 1, 0);
    G.audio.play('death');
    G.hud.deathScreen('YOU DIED', 'You died. The hospital patched you up for $500.');
    G.missions.fail('You died.');
    this.deathTimer = 5;
    this.respawnAt = 'hospital';
  }

  arrest() {
    if (this.dead) return;
    this.dead = true;
    if (this.vehicle) this.exitVehicle(true);
    this.ped.state = 'down';
    G.audio.play('failed');
    G.hud.deathScreen('ARRESTED', 'The cops took your guns and 10% of your cash.');
    G.missions.fail('You were arrested.');
    this.deathTimer = 5;
    this.respawnAt = 'police';
  }

  respawn() {
    const w = G.world;
    const sp = this.respawnAt === 'police' ? w.special.police : w.special.hospital;
    if (this.respawnAt === 'police') {
      G.money = Math.floor(G.money * 0.9);
      this.weapons = { fists: true }; this.ammo = {}; this.clip = {}; this.current = 'fists';
    } else {
      G.money = Math.max(0, G.money - 500);
    }
    G.police.clear();
    this.dead = false;
    this.health = 100;
    this.armor = 0;
    const p = this.ped;
    p.dead = false; p.ragdoll = false; p.state = 'idle'; p.health = 100;
    p.pos.set(sp.x, 0, sp.z); p.vel.set(0, 0, 0); p.heading = sp.heading || 0;
    p.model.body.rotation.x = 0;
    G.hud.hideDeath();
    G.cameraCtl.yaw = p.heading;
    G.dayTime = (G.dayTime + 6) % 24;
  }

  // ---------- vehicles ----------
  nearestVehicle() {
    let best = null, bd = 1e9;
    for (const v of G.vehicles) {
      if (v.destroyed || v.sunk || v.removed) continue;
      const d = v.pos.distanceTo(this.ped.pos);
      const reach = v.spec.len / 2 + 1.8;
      if (d < reach && d < bd) { bd = d; best = v; }
    }
    return best;
  }

  enterVehicle(v) {
    if (v.aiDriver) {
      // carjack!
      const lx = Math.cos(v.heading), lz = -Math.sin(v.heading);
      const ex = v.pos.x + lx * (v.spec.w / 2 + 1), ez = v.pos.z + lz * (v.spec.w / 2 + 1);
      const isCop = v.type === 'police';
      if (isCop) {
        const cops = v.cops;
        v.cops = 0;
        for (let i = 0; i < Math.max(1, cops); i++) G.police.spawnCopPed(ex + i, ez, true);
        G.police.crime('copAssault', v.pos);
      } else {
        const d = new Ped(ex, ez, { type: 'civ' });
        G.peds.push(d);
        d.knock(lx * 3, 2, lz * 3);
        G.police.crime('carjack', v.pos);
      }
      v.setAIDriver(false);
      G.stats.carsStolen++;
    }
    if (v.type === 'police') v.cops = 0;
    v.ai = null;
    v.siren = false;
    v.driver = this.ped;
    this.vehicle = v;
    this.ped.vehicle = v;
    this.ped.model.root.visible = false;
    v.onTakeoff = () => { this.takeoff = { x: v.pos.x, z: v.pos.z }; };
    v.onLand = (air) => this.onLand(air);
    G.audio.play('door', v.pos);
    G.hud.vehicleName(v.spec.name);
    G.cameraCtl.autoT = 0;
  }

  exitVehicle(force = false) {
    const v = this.vehicle;
    if (!v) return;
    const lx = Math.cos(v.heading), lz = -Math.sin(v.heading);
    let side = 1;
    const tryPos = (s) => {
      const x = v.pos.x + lx * s * (v.spec.w / 2 + 0.9), z = v.pos.z + lz * s * (v.spec.w / 2 + 0.9);
      const r = G.world.collideCircle(x, z, 0.35, v.pos.y);
      return { x, z, ok: !r.hit };
    };
    let p = tryPos(1);
    if (!p.ok) { const p2 = tryPos(-1); if (p2.ok) { p = p2; side = -1; } }
    if (!p.ok && !force) {
      // try roof exit as a last resort
      p = { x: v.pos.x, z: v.pos.z };
    }
    void side;
    v.driver = null;
    v.onLand = null; v.onTakeoff = null;
    this.vehicle = null;
    const ped = this.ped;
    ped.vehicle = null;
    ped.pos.set(p.x, Math.max(v.pos.y, G.world.groundHeight(p.x, p.z)), p.z);
    ped.heading = v.heading;
    ped.model.root.visible = true;
    ped.vel.set(0, 0, 0);
    G.audio.play('door', v.pos);
    const spd = Math.hypot(v.vel.x, v.vel.z);
    if (spd > 10 && !this.dead) {
      ped.knock(v.vel.x * 0.6, 2, v.vel.z * 0.6);
      this.takeDamage(Math.min(25, spd * 0.6), null);
    }
  }

  onLand(air) {
    if (air < 1.0 || !this.vehicle) return;
    let bonus = Math.floor(air * 300);
    let msg = `Air time: ${air.toFixed(1)}s`;
    const t = this.takeoff;
    if (t) {
      for (const r of G.world.ramps) {
        if (Math.hypot(r.x - t.x, r.z - t.z) < 14) {
          if (!G.save.stunts.includes(r.id)) {
            G.save.stunts.push(r.id);
            bonus += 1500;
            msg = `UNIQUE STUNT ${G.save.stunts.length}/${G.world.ramps.length}  •  ` + msg;
          }
        }
      }
    }
    G.money += bonus;
    G.stats.stunts++;
    G.hud.bigMessage('STUNT BONUS ' + formatMoney(bonus), msg, 2.5);
    G.audio.play('cash');
  }

  // ---------- per-frame ----------
  update(dt) {
    const inp = G.input;
    const cam = G.cameraCtl;
    if (this.dead) {
      this.deathTimer -= dt;
      if (this.deathTimer <= 0) this.respawn();
      return;
    }
    // regen up to 60%
    if (G.time - this.lastDamage > 6 && this.health < 60) this.health = Math.min(60, this.health + dt * 3);
    this.fireCd -= dt;
    if (this.reloading > 0) {
      this.reloading -= dt;
      if (this.reloading <= 0) {
        const id = this.current, w = WEAPONS[id];
        const need = w.clip - (this.clip[id] || 0);
        const take = Math.min(need, this.ammo[id] || 0);
        this.clip[id] = (this.clip[id] || 0) + take;
        this.ammo[id] -= take;
      }
    }
    // weapon switching
    for (let i = 0; i < 5; i++) if (inp.pressed('Digit' + (i + 1))) this.selectWeapon(i);
    if (inp.wheel) { this.switchWeapon(inp.wheel > 0 ? 1 : -1); }
    if (inp.pressed('KeyR')) this.reload();

    if (inp.pressed('KeyF')) {
      if (this.vehicle) { if (Math.abs(this.vehicle.vf) < 30 || true) this.exitVehicle(); }
      else if (!this.ped.ragdoll && this.ped.state !== 'down') {
        const v = this.nearestVehicle();
        if (v) this.enterVehicle(v);
      }
    }

    if (this.vehicle) this.updateDriving(dt, inp, cam);
    else this.updateOnFoot(dt, inp, cam);

    // shooting (on foot or drive-by)
    const w = WEAPONS[this.current];
    const fireHeld = inp.mouse[0];
    const firePressed = inp.mousePressed[0];
    if (!this.ped.ragdoll && this.ped.state !== 'down' && G.pointerLocked) {
      if (w.melee) {
        if (firePressed && !this.vehicle && this.fireCd <= 0) {
          this.fireCd = w.rate;
          this.ped.punchT = 1;
          G.weapons.playerMelee();
        }
      } else if ((w.auto ? fireHeld : firePressed) && this.fireCd <= 0 && this.reloading <= 0) {
        if ((this.clip[this.current] || 0) > 0) {
          this.fireCd = w.rate;
          this.clip[this.current]--;
          this.lastShot = G.time;
          const camPos = G.camera.position;
          const dir = G.camera.getWorldDirection(_a);
          const muzzle = this.muzzlePos(_b);
          const minT = camPos.distanceTo(this.position()) + (this.vehicle ? this.vehicle.spec.len * 0.5 : 0.2);
          G.weapons.playerFire(this.current, camPos, dir, muzzle, Math.max(0, minT - 1));
          cam.recoil += w.pellets ? 0.05 : 0.012;
          if (this.clip[this.current] === 0) this.reload();
        } else if (firePressed) {
          G.audio.play('empty');
          this.reload();
        }
      }
    }
    if (this.ped.punchT > 0) this.ped.punchT -= dt * 2;
  }

  muzzlePos(out) {
    if (this.vehicle) {
      const v = this.vehicle;
      const dir = G.camera.getWorldDirection(_a);
      return out.set(v.pos.x + dir.x * 1.2, v.pos.y + v.spec.h + 0.2, v.pos.z + dir.z * 1.2);
    }
    const p = this.ped;
    const fx = Math.sin(p.heading), fz = Math.cos(p.heading);
    return out.set(p.pos.x + fx * 0.75 - fz * 0.33, p.pos.y + 1.45, p.pos.z + fz * 0.75 + fx * 0.33);
  }

  updateOnFoot(dt, inp, cam) {
    const p = this.ped;
    if (p.ragdoll || p.state === 'down') {
      if (p.state === 'down') { p.downTime += dt; if (p.downTime > 1.2) { p.state = 'idle'; p.downTime = 0; } }
      p.moveSpeed = 0;
      return;
    }
    const mx = (inp.key('KeyD') || inp.key('ArrowRight') ? 1 : 0) - (inp.key('KeyA') || inp.key('ArrowLeft') ? 1 : 0);
    const mz = (inp.key('KeyW') || inp.key('ArrowUp') ? 1 : 0) - (inp.key('KeyS') || inp.key('ArrowDown') ? 1 : 0);
    const fx = Math.sin(cam.yaw), fz = Math.cos(cam.yaw);
    const rx = -fz, rz = fx;
    let wx = fx * mz + rx * mx, wz = fz * mz + rz * mx;
    const len = Math.hypot(wx, wz);
    const armed = !WEAPONS[this.current].melee;
    this.aiming = inp.mouse[2] || (armed && G.time - this.lastShot < 0.6);
    p.aiming = this.aiming && armed;
    p.setWeaponVisible(armed);
    p.aimPitch = clamp(-cam.pitch + 0.25, -0.8, 0.8);
    const sprint = inp.key('ShiftLeft') || inp.key('ShiftRight');
    if (len > 0.01) {
      wx /= len; wz /= len;
      const spd = p.swimming ? (sprint ? 3 : 2) : this.aiming ? 2.6 : sprint ? 7.6 : 4.6;
      p.moveSpeed = spd;
      p.moveDir = { x: wx, z: wz };
      if (!this.aiming) p.heading = lerpAngle(p.heading, Math.atan2(wx, wz), Math.min(1, dt * 12));
    } else {
      p.moveSpeed = 0;
    }
    if (this.aiming) p.heading = lerpAngle(p.heading, cam.yaw, Math.min(1, dt * 20));
    if (inp.pressed('Space') && p.onGround && !p.swimming) { p.vel.y = 7.2; p.onGround = false; }
    // interaction prompt
    const v = this.nearestVehicle();
    G.hud.prompt(v ? `Press <b>F</b> to ${v.aiDriver ? 'jack' : 'enter'} the ${v.spec.name}` : '');
  }

  updateDriving(dt, inp, cam) {
    const v = this.vehicle;
    const up = inp.key('KeyW') || inp.key('ArrowUp');
    const down = inp.key('KeyS') || inp.key('ArrowDown');
    v.input.throttle = (up ? 1 : 0) - (down ? 1 : 0);
    v.input.steer = (inp.key('KeyA') || inp.key('ArrowLeft') ? 1 : 0) - (inp.key('KeyD') || inp.key('ArrowRight') ? 1 : 0);
    v.input.handbrake = inp.key('Space');
    this.horn = inp.key('KeyH');
    if (inp.pressed('KeyQ')) G.hud.radio(G.audio.nextStation());
    if (inp.pressed('KeyE') && v.type === 'police') { v.siren = !v.siren; }
    this.ped.pos.copy(v.pos);
    this.aiming = inp.mouse[2];
    G.hud.prompt('');
    void angleWrap;
  }
}
