// Story missions (original storyline), taxi side-job, 3D markers, objectives.
import * as THREE from './vendor/three.module.min.js';
import { G } from './state.js';
import { rand, pick, formatMoney, chance } from './util.js';
import { roadC, N, LANE } from './world.js';
import { Vehicle } from './vehicles.js';
import { Ped } from './characters.js';

// ---------- 3D marker ----------
class Marker {
  constructor(color, radius = 2.5, beam = true) {
    this.group = new THREE.Group();
    const m = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.35, side: THREE.DoubleSide, depthWrite: false });
    const cyl = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, 1.4, 32, 1, true), m);
    cyl.position.y = 0.7;
    this.group.add(cyl);
    const ring = new THREE.Mesh(new THREE.RingGeometry(radius * 0.85, radius, 32).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.7, depthWrite: false }));
    ring.position.y = 0.06;
    this.group.add(ring);
    if (beam) {
      const b = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.25, 60, 8, 1, true),
        new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.18, depthWrite: false }));
      b.position.y = 30;
      this.group.add(b);
    }
    this.radius = radius;
    G.scene.add(this.group);
  }
  set(x, z, y) { this.x = x; this.z = z; this.group.position.set(x, y ?? G.world.groundHeight(x, z), z); this.group.visible = true; }
  hide() { this.group.visible = false; }
  remove() { G.scene.remove(this.group); }
  update(t) { this.group.children[0].scale.y = 1 + Math.sin(t * 3) * 0.1; this.group.rotation.y += 0.01; }
}

const nodeXZ = (i, j) => ({ x: roadC(i), z: roadC(j) });
const curbPos = (i, j, dx, dz, along) => {
  // parking spot along the right-hand curb of the road leaving node (i,j) in direction (dx,dz)
  const n = nodeXZ(i, j);
  const rx = -dz, rz = dx;
  return { x: n.x + rx * (LANE + 1.6) + dx * along, z: n.z + rz * (LANE + 1.6) + dz * along, heading: Math.atan2(dx, dz) };
};

// ---------- mission definitions ----------
const CONTACTS = {
  T: { name: 'Tess Moreno', color: '#ffb74d' },
  D: { name: 'Dante Reyes', color: '#81c784' },
};

function storyMissions() {
  const tessGarage = { x: -240, z: 205 };
  const danteSpot = { x: 210, z: -128 };
  return [
    {
      id: 'wheels', title: 'Wheels Up', giver: 'T', start: tessGarage, reward: 1500,
      intro: [['T', "So you're the new driver Vic told me about. Fresh off the bus, huh?"],
              ['T', "A Vortex GT is parked up in Oak Hollow. The owner owes me money."],
              ['T', "Bring it back to my garage. Try not to scratch it, and don't bring the cops here."]],
      begin(m) {
        const p = curbPos(3, 1, 1, 0, 40);
        m.car = m.spawnVehicle('sports', p.x, p.z, p.heading, { color: 0xff3b30 });
        m.step = 0;
      },
      update(m) {
        if (m.car.destroyed || m.car.sunk) return m.failWith('The Vortex GT was destroyed.');
        if (m.step === 0) {
          m.objective('Steal the <b style="color:#4fc3f7">Vortex GT</b> in Oak Hollow.');
          m.blip(m.car.pos, '#4fc3f7', 'car');
          if (G.player.vehicle === m.car) { m.step = 1; G.hud.notify('Nice ride. Now get it to Tess.'); }
        } else if (m.step === 1) {
          if (G.player.vehicle !== m.car) { m.objective('Get back in the <b style="color:#4fc3f7">Vortex GT</b>.'); m.blip(m.car.pos, '#4fc3f7', 'car'); m.hideMarker(); return; }
          if (G.police.wanted > 0) { m.objective('<b style="color:#ef5350">Lose the cops</b> before going to the garage.'); m.hideMarker(); return; }
          m.objective("Deliver the car to <b style=\"color:#ffd54f\">Tess's garage</b>.");
          m.marker(tessGarage.x, tessGarage.z, 0xffd54f, 4);
          if (m.reached(4) && Math.abs(m.car.vf) < 6) {
            const bonus = Math.floor(Math.max(0, m.car.health / m.car.spec.health) * 1000);
            m.bonus = bonus;
            m.car.mission = false;
            return m.pass(`Car condition bonus: ${formatMoney(bonus)}`);
          }
        }
      },
      outro: [['T', 'Not bad, kid. Not bad at all. Come see me when you want more work.']],
    },
    {
      id: 'rush', title: 'Rush Hour', giver: 'T', start: tessGarage, reward: 2500,
      intro: [['T', "A client downtown needs a package moved. Fast."],
              ['T', "Don't ask what's in it, and don't stop for red lights."]],
      begin(m) {
        m.step = 0;
        m.pts = [{ x: -40 + 8, z: -40 - 9 }, { x: 287, z: 200 + 9 }, { x: 452, z: 0 }];
        m.times = [0, 75, 65];
      },
      update(m) {
        const p = m.pts[m.step];
        if (m.step === 0) {
          m.objective('Pick up the <b style="color:#ffd54f">package</b> downtown.');
          m.marker(p.x, p.z, 0xffd54f, 3);
          if (m.reached(3)) { m.step = 1; m.startTimer(m.times[1]); G.audio.play('checkpoint'); G.hud.notify('Package collected!'); }
        } else if (m.step === 1) {
          m.objective('Deliver the package to <b style="color:#ffd54f">Harbor Flats</b>.');
          m.marker(p.x, p.z, 0xffd54f, 3.5);
          if (m.reached(3.5)) { m.step = 2; m.startTimer(m.times[2]); G.audio.play('checkpoint'); G.hud.notify('Drop-off one done. Next: the pier.'); }
        } else if (m.step === 2) {
          m.objective('Final drop: <b style="color:#ffd54f">Sandline Pier</b>.');
          m.marker(p.x, p.z, 0xffd54f, 4, 1.4);
          if (m.reached(4)) return m.pass();
        }
        if (m.timerLeft !== null && m.timerLeft <= 0) m.failWith('Too slow — the client walked.');
      },
      outro: [['T', "Client's happy. That means I'm happy. Dante wants to meet you — he's in Midtown."]],
    },
    {
      id: 'race', title: 'Street Kings', giver: 'D', start: danteSpot, reward: 4000,
      intro: [['D', "So you're Tess's new wheelman. Let's see if you can actually drive."],
              ['D', 'Street race, one lap around town. Take the Stallion. First place or nothing.']],
      begin(m) {
        m.noCops = true;
        const route = [[7, 1], [3, 1], [3, 5], [1, 5], [1, 8], [5, 8], [5, 6], [8, 6], [8, 3], [7, 3]];
        // expand: add intermediate nodes so cars stay on roads
        const pts = [];
        let prev = [7, 3];
        for (const nd of route) {
          const di = Math.sign(nd[0] - prev[0]), dj = Math.sign(nd[1] - prev[1]);
          let c = [...prev];
          while (c[0] !== nd[0] || c[1] !== nd[1]) { c = [c[0] + di, c[1] + dj]; pts.push(nodeXZ(c[0], c[1])); }
          prev = nd;
        }
        m.route = pts;
        m.cp = 0;
        // clear traffic nearby
        for (const v of G.vehicles.slice()) if (v !== G.player.vehicle && !v.mission && v.pos.distanceTo(new THREE.Vector3(200, 0, -120)) < 60) v.remove();
        if (G.player.vehicle) G.player.exitVehicle(true);
        const sx = 200, sz = -120;
        m.playerCar = m.spawnVehicle('muscle', sx + 3, sz + 16, Math.PI, { color: 0x0d47a1 });
        G.player.enterVehicle(m.playerCar);
        G.cameraCtl.yaw = Math.PI;
        m.racers = [];
        const grid = [[-3, 16, 'sports', 0.86], [3, 26, 'muscle', 0.9], [-3, 26, 'sports', 0.82]];
        for (const [ox, oz, t, skill] of grid) {
          const v = m.spawnVehicle(t, sx + ox, sz + oz, Math.PI, {});
          v.setAIDriver(true);
          v.ai = 'racer';
          v.race = { points: pts, idx: 0, skill, done: false, frozen: true };
          v.health = v.spec.health * 2.5;
          m.racers.push(v);
        }
        m.countdown = 4;
        m.step = 0;
      },
      update(m, dt) {
        if (m.step === 0) {
          m.countdown -= dt;
          const n = Math.ceil(m.countdown - 1);
          if (n !== m.lastN) { m.lastN = n; G.hud.bigMessage(n > 0 ? String(n) : 'GO!', '', 0.8); G.audio.play(n > 0 ? 'blip' : 'checkpoint'); }
          for (const r of m.racers) { r.race.done = m.countdown > 1; }
          if (G.player.vehicle) G.player.vehicle.input.throttle = Math.min(0, G.player.vehicle.input.throttle);
          if (G.player.vehicle) { G.player.vehicle.vel.set(0, 0, 0); }
          if (m.countdown <= 1) { m.step = 1; for (const r of m.racers) r.race.done = false; m.raceStart = G.time; }
          m.objective('Get ready...');
          return;
        }
        const cp = m.route[m.cp];
        m.marker(cp.x, cp.z, 0xffeb3b, 7, undefined, false);
        const next = m.route[m.cp + 1];
        m.blip2 = next ? { x: next.x, z: next.z } : null;
        // position
        const myProg = m.cp;
        let place = 1;
        for (const r of m.racers) if (r.race.done || r.race.idx > myProg) place++;
        m.objective(`Race! Checkpoint <b>${m.cp + 1}/${m.route.length}</b> — Position <b style="color:#ffd54f">${place}/4</b>`);
        if (m.reached(12)) {
          m.cp++;
          G.audio.play('checkpoint');
          if (m.cp >= m.route.length) {
            let finished = m.racers.filter((r) => r.race.done).length;
            if (finished === 0) return m.pass(`Race time: ${(G.time - m.raceStart).toFixed(1)}s`);
            return m.failWith(`You finished in position ${finished + 1}. Only winners get paid.`);
          }
        }
        if (G.player.vehicle !== m.playerCar && !G.player.vehicle) m.objective('Get back in a car!');
        if (m.playerCar.destroyed) m.failWith('Your race car was wrecked.');
      },
      cleanup(m) { for (const r of m.racers || []) { r.ai = 'traffic'; r.race = null; r.snapToRoad(); r.mission = false; } },
      outro: [['D', "Hah! You drive like you stole it. Which, I guess, you did. I've got real work for you."]],
    },
    {
      id: 'loose', title: 'Loose Ends', giver: 'D', start: danteSpot, reward: 5000,
      intro: [['D', "Ricky Fenn has been talking to the cops about our crew."],
              ['D', 'He is hiding out in Greenway Park with two bodyguards. Make sure he stops talking.']],
      begin(m) {
        const cx = 160, cz = 240;
        m.target = m.spawnPed(cx, cz - 8, { type: 'thug', colors: { skin: 0xe0ac69, shirt: 0xf1c40f, pants: 0x222222, hair: 0x8b3a1e, cap: null } });
        m.target.health = 80;
        m.target.aiOverride = (p) => { p.moveSpeed = 0; p.cower = false; };
        m.guards = [m.spawnPed(cx - 3, cz - 6, { type: 'thug', weapon: 'pistol' }), m.spawnPed(cx + 3, cz - 6, { type: 'thug', weapon: 'smg' })];
        for (const g of m.guards) { g.aiOverride = (p) => { p.moveSpeed = 0; }; g.health = 120; }
        const cp = curbPos(6, 8, 1, 0, 30);
        m.getaway = m.spawnVehicle('sedan', cp.x, cp.z, cp.heading, { color: 0xf1c40f });
        m.step = 0;
      },
      update(m) {
        const t = m.target;
        if (m.step < 3) {
          const targetDead = (t.dead && !t.vehicle) || (m.getaway.destroyed && m.targetInCar);
          if (targetDead) { m.step = 3; G.hud.notify('Ricky Fenn has been dealt with.'); G.police.setWanted(Math.max(G.police.wanted, 2)); }
        }
        if (m.step === 0) {
          m.objective('Go to <b style="color:#ef5350">Greenway Park</b> and take out <b style="color:#ef5350">Ricky Fenn</b>.');
          m.blip(t.pos, '#ef5350', 'target');
          if (G.player.position().distanceTo(t.pos) < 35 || t.health < 80) {
            m.step = 1;
            G.hud.notify('Ricky spotted you! He is running for his car!');
            for (const g of m.guards) { g.aiOverride = null; g.state = 'fight'; g.provoked = true; }
            t.aiOverride = (p, dt) => {
              const dx = m.getaway.pos.x - p.pos.x, dz = m.getaway.pos.z - p.pos.z;
              const d = Math.hypot(dx, dz);
              p.heading = Math.atan2(dx, dz); p.moveSpeed = 5.6; p.moveDir = null;
              if (d < 2.6 && !m.getaway.destroyed && !G.player.vehicle?.mission) {
                if (G.player.vehicle === m.getaway) return;
                p.vehicle = m.getaway; p.model.root.visible = false;
                m.getaway.setAIDriver(true); m.getaway.ai = 'flee'; m.getaway.fleeSpeed = 27; m.getaway.aiState = {};
                m.targetInCar = true; m.step = 2;
                G.hud.notify('He got away in a car — chase him down!');
              }
              void dt;
            };
          }
        } else if (m.step === 1) {
          m.objective('Take out <b style="color:#ef5350">Ricky Fenn</b> before he escapes.');
          m.blip(t.pos, '#ef5350', 'target');
        } else if (m.step === 2) {
          m.objective('Destroy <b style="color:#ef5350">Ricky\'s car</b> or drag him out!');
          m.blip(m.getaway.pos, '#ef5350', 'target');
          t.pos.copy(m.getaway.pos);
          if (!m.getaway.aiDriver && !m.getaway.destroyed) {
            // player jacked the car or it sank — Ricky bails out on foot
            t.vehicle = null; t.model.root.visible = true;
            t.pos.set(m.getaway.pos.x + 2, 0, m.getaway.pos.z + 2);
            t.aiOverride = null; t.type = 'civ'; t.flee(G.player.position(), 99);
            m.targetInCar = false; m.step = 1;
          }
          if (m.getaway.sunk) { t.dead = true; }
          if (G.player.position().distanceTo(m.getaway.pos) > 320) m.failWith('Ricky got away.');
        } else if (m.step === 3) {
          m.hideMarker();
          if (G.police.wanted > 0) m.objective('<b style="color:#ef5350">Lose the cops.</b>');
          else return m.pass();
        }
      },
      outro: [['D', "Clean work. Tess has a big one lined up. The biggest. Go see her."]],
    },
    {
      id: 'vault', title: 'The Vault', giver: 'T', start: tessGarage, reward: 50000,
      intro: [['T', 'This is it. The Bank of Solace vault.'],
              ['T', "Dante cracked the security codes, you bring the nerve. Here's an SMG and some armor."],
              ['T', 'Get in, crack the vault, and lose the heat. Then lie low at the safehouse.']],
      begin(m) {
        G.player.giveWeapon('smg', 180);
        G.player.armor = 100;
        m.step = 0; m.crack = 0;
        m.bank = G.world.special.bank;
      },
      update(m, dt) {
        const b = m.bank;
        if (m.step === 0) {
          m.objective('Go to the <b style="color:#66bb6a">Bank of Solace</b> downtown.');
          m.marker(b.door.x, b.door.z + 1.5, 0x66bb6a, 2.5);
          if (m.reached(2.5) && !G.player.vehicle) { m.step = 1; }
        } else if (m.step === 1) {
          m.objective('Hold <b>E</b> to crack the vault.');
          m.marker(b.door.x, b.door.z + 1.5, 0x66bb6a, 2.5);
          if (!m.reached(3) || G.player.vehicle) { m.step = 0; G.hud.progress(null); return; }
          if (G.input.key('KeyE')) {
            m.crack += dt / 8;
            G.hud.progress(m.crack, 'Cracking vault...');
            if (chance(dt * 2)) G.audio.play('blip');
            if (m.crack >= 1) {
              G.hud.progress(null);
              m.step = 2;
              G.police.setWanted(4);
              G.hud.bigMessage('VAULT CRACKED', 'Alarm triggered! Lose the cops!', 2.5);
              G.audio.play('wanted');
              for (const p of G.peds) if (p.type === 'civ' && p.pos.distanceTo(G.player.ped.pos) < 60) p.flee(G.player.ped.pos, 20);
            }
          } else G.hud.progress(m.crack, 'Hold E');
        } else if (m.step === 2) {
          m.hideMarker();
          m.objective('<b style="color:#ef5350">Lose the cops!</b>');
          if (G.police.wanted === 0) m.step = 3;
        } else if (m.step === 3) {
          const s = G.world.special.safehouse;
          m.objective('Lie low at the <b style="color:#ffd54f">safehouse</b>.');
          m.marker(s.x, s.z, 0xffd54f, 3);
          if (G.police.wanted > 0) m.step = 2;
          if (m.reached(3.5)) return m.pass('STORY COMPLETE — Port Solace is yours.');
        }
      },
      cleanup() { G.hud.progress(null); },
      outro: [['T', "Fifty grand, clean. Kid, you're a legend in this town now."],
              ['D', "Enjoy the city. We'll call you when there's more work."]],
    },
  ];
}

export class Missions {
  constructor() {
    this.list = storyMissions();
    this.active = null;
    this.marker = new Marker(0xffd54f, 3);
    this.marker.hide();
    this.startMarkers = [];
    this.spawned = [];
    this.timerLeft = null;
    this.blips = [];
    this.cooldown = 0;
    this.dialogQueue = [];
    this.taxi = null;
    this.giverMarkers = {};
    this.refreshStartMarkers();
  }

  get progress() { return G.save.story; }
  get noCops() { return this.active && this.active.def.noCops; }

  refreshStartMarkers() {
    for (const k in this.giverMarkers) this.giverMarkers[k].remove();
    this.giverMarkers = {};
    const next = this.list[this.progress];
    if (next) {
      const mk = new Marker(0xffeb3b, 1.6);
      mk.set(next.start.x, next.start.z);
      this.giverMarkers[next.id] = mk;
    }
  }

  nextMission() { return this.list[this.progress] || null; }

  // ---- helpers used by mission scripts ----
  ctx() {
    const self = this;
    const m = this.active;
    return Object.assign(m, {
      objective: (t) => G.hud.objective(t),
      marker: (x, z, color, r, y, beam) => { self.markerTarget = { x, z, r, color }; self.marker.group.children.forEach((c) => c.material.color.setHex(color)); self.marker.set(x, z, y); self.marker.group.scale.setScalar(r / 3); self.marker.group.children[2] && (self.marker.group.children[2].visible = beam !== false); },
      hideMarker: () => { self.marker.hide(); self.markerTarget = null; },
      blip: (pos, color, kind) => { self.blips = [{ x: pos.x, z: pos.z, color, kind }]; },
      reached: (r) => self.markerTarget && G.player.position().distanceTo(new THREE.Vector3(self.markerTarget.x, G.player.position().y, self.markerTarget.z)) < r,
      startTimer: (s) => { self.timerLeft = s; },
      spawnVehicle: (type, x, z, h, opt) => { const v = new Vehicle(type, x, z, h, opt || {}); v.mission = true; G.vehicles.push(v); self.spawned.push(v); return v; },
      spawnPed: (x, z, opt) => { const p = new Ped(x, z, { ...opt, mission: true, noPath: true }); G.peds.push(p); self.spawned.push(p); return p; },
      pass: (extra) => self.pass(extra),
      failWith: (r) => self.fail(r),
    });
  }

  start(def) {
    if (!def || G.player.dead) return;
    this.active = { def, step: 0 };
    const m = this.ctx();
    for (const k in this.giverMarkers) this.giverMarkers[k].hide();
    G.hud.bigMessage(def.title.toUpperCase(), 'Mission ' + (this.list.indexOf(def) + 1) + ' of ' + this.list.length, 2.5);
    this.say(def.intro);
    def.begin(m);
  }

  say(lines) {
    if (!lines) return;
    for (const [who, text] of lines) this.dialogQueue.push({ who, text, t: Math.max(3, text.length * 0.055) });
  }

  pass(extra) {
    const m = this.active;
    if (!m) return;
    const def = m.def;
    const total = def.reward + (m.bonus || 0);
    G.money += total;
    G.audio.play('passed');
    G.hud.bigMessage('MISSION PASSED', `${formatMoney(total)}${extra ? '  •  ' + extra : ''}`, 4.5);
    this.say(def.outro);
    this.end();
    G.save.story = Math.max(G.save.story, this.list.indexOf(def) + 1);
    if (G.save.story >= this.list.length) setTimeout(() => G.hud.notify('Story complete! Keep exploring: relics, stunt jumps, taxi fares, and the Ammo Depot await.'), 5000);
    G.saveGame && G.saveGame();
    this.refreshStartMarkers();
    this.cooldown = 4;
  }

  fail(reason) {
    if (this.taxi) this.endTaxi('Fare cancelled.');
    if (!this.active) return;
    G.audio.play('failed');
    G.hud.bigMessage('MISSION FAILED', reason || '', 4);
    this.end();
    this.refreshStartMarkers();
    this.cooldown = 6;
  }

  end() {
    const m = this.active;
    if (m && m.def.cleanup) m.def.cleanup(m);
    for (const e of this.spawned) {
      e.mission = false;
      if (e instanceof Ped && e !== G.player.ped && !e.dead) { e.aiOverride = null; if (e.type !== 'cop') { e.type = 'civ'; e.weapon = null; e.setWeaponVisible(false); e.state = 'walk'; e.pickPathNear(); } }
    }
    this.spawned = [];
    this.active = null;
    this.marker.hide();
    this.markerTarget = null;
    this.timerLeft = null;
    this.blips = [];
    G.hud.objective('');
    G.hud.timer(null);
  }

  // ---- taxi side job ----
  startTaxi() {
    this.taxi = { fares: 0, earned: 0, stage: 'pickup' };
    this.newFare();
    G.hud.bigMessage('TAXI FARES', 'Pick up passengers and drive them to their destination.', 2.5);
  }
  newFare() {
    const pp = G.player.position();
    let b;
    for (let k = 0; k < 30; k++) {
      b = G.world.blocks[Math.floor(rand(0, N * N))];
      const d = Math.hypot((b.x0 + b.x1) / 2 - pp.x, (b.z0 + b.z1) / 2 - pp.z);
      if (d > 80 && d < 260) break;
    }
    const x = (b.x0 + b.x1) / 2, z = b.z1 - 1.5;
    this.taxi.pickup = { x, z: z + 4 };
    const pax = new Ped(x, z, { noPath: true, mission: true });
    pax.aiOverride = (p) => { p.moveSpeed = 0; };
    G.peds.push(pax);
    this.taxi.pax = pax;
    this.taxi.stage = 'pickup';
  }
  endTaxi(msg) {
    const t = this.taxi;
    if (!t) return;
    if (t.pax && !t.pax.removed) {
      t.pax.mission = false; t.pax.aiOverride = null;
      if (t.pax.vehicle) { t.pax.vehicle = null; const v = G.player.vehicle || G.player.ped; t.pax.pos.set(v.pos.x + 2, 0, v.pos.z); }
      t.pax.pickPathNear();
    }
    G.hud.notify(`${msg} Fares: ${t.fares}, earned ${formatMoney(t.earned)}.`);
    this.taxi = null;
    this.marker.hide(); this.markerTarget = null; this.blips = [];
    G.hud.objective(''); G.hud.timer(null); this.timerLeft = null;
  }
  updateTaxi(dt) {
    const t = this.taxi;
    const v = G.player.vehicle;
    if (!v || v.type !== 'taxi') return this.endTaxi('You left the cab.');
    const m = { ...this };
    void m;
    if (t.stage === 'pickup') {
      if (t.pax.dead) { this.newFare(); return; }
      G.hud.objective('Pick up the <b style="color:#4fc3f7">passenger</b>.');
      this.blips = [{ x: t.pax.pos.x, z: t.pax.pos.z, color: '#4fc3f7' }];
      this.markerTarget = { x: t.pickup.x, z: t.pickup.z, r: 5 };
      this.marker.set(t.pickup.x, t.pickup.z); this.marker.group.scale.setScalar(5 / 3);
      if (v.pos.distanceTo(new THREE.Vector3(t.pickup.x, v.pos.y, t.pickup.z)) < 6 && Math.abs(v.vf) < 2) {
        t.pax.vehicle = v; t.pax.model.root.visible = false;
        let b, d;
        for (let k = 0; k < 30; k++) {
          b = G.world.blocks[Math.floor(rand(0, N * N))];
          d = Math.hypot((b.x0 + b.x1) / 2 - v.pos.x, (b.z0 + b.z1) / 2 - v.pos.z);
          if (d > 150 && d < 450) break;
        }
        t.dest = { x: (b.x0 + b.x1) / 2, z: b.z1 + 4 };
        this.timerLeft = Math.ceil(d / 9 + 15);
        t.fareValue = Math.floor(d * 1.5 + 50);
        t.stage = 'drive';
        G.audio.play('door');
        G.hud.notify(pick(['"Step on it!"', '"Take me to ' + G.world.districtAt(t.dest.x, t.dest.z) + ', please."', '"I\'m late, hurry!"']));
      }
    } else {
      G.hud.objective(`Drive the passenger to <b style="color:#ffd54f">${G.world.districtAt(t.dest.x, t.dest.z)}</b>.`);
      this.blips = [];
      this.markerTarget = { x: t.dest.x, z: t.dest.z, r: 5 };
      this.marker.set(t.dest.x, t.dest.z); this.marker.group.scale.setScalar(5 / 3);
      if (v.pos.distanceTo(new THREE.Vector3(t.dest.x, v.pos.y, t.dest.z)) < 6 && Math.abs(v.vf) < 3) {
        const tip = Math.max(0, Math.floor(this.timerLeft * 4));
        const pay = t.fareValue + tip;
        G.money += pay; t.earned += pay; t.fares++;
        G.audio.play('cash');
        G.hud.bigMessage('FARE COMPLETE', `${formatMoney(t.fareValue)} + ${formatMoney(tip)} tip`, 2);
        t.pax.vehicle = null; t.pax.model.root.visible = true;
        t.pax.pos.set(v.pos.x + Math.cos(v.heading) * 2, 0, v.pos.z - Math.sin(v.heading) * 2);
        t.pax.mission = false; t.pax.aiOverride = null; t.pax.pickPathNear();
        this.timerLeft = null;
        this.newFare();
      } else if (this.timerLeft <= 0) {
        G.hud.notify('The passenger got fed up and left.');
        t.pax.vehicle = null; t.pax.model.root.visible = true; t.pax.pos.set(v.pos.x + 2, 0, v.pos.z);
        t.pax.mission = false; t.pax.aiOverride = null; t.pax.pickPathNear();
        this.timerLeft = null;
        this.newFare();
      }
    }
  }

  update(dt) {
    this.cooldown -= dt;
    this.marker.update(G.time);
    for (const k in this.giverMarkers) this.giverMarkers[k].update(G.time);
    // dialogue
    if (this.dialogQueue.length) {
      const d = this.dialogQueue[0];
      if (!d.shown) { d.shown = true; const c = CONTACTS[d.who]; G.hud.dialog(c.name, d.text, c.color); }
      d.t -= dt;
      if (d.t <= 0) { this.dialogQueue.shift(); if (!this.dialogQueue.length) G.hud.dialog(null); }
    }
    if (this.timerLeft !== null) {
      this.timerLeft -= dt;
      G.hud.timer(Math.max(0, this.timerLeft));
    } else G.hud.timer(null);

    if (this.taxi) { this.updateTaxi(dt); return; }
    if (this.active) {
      this.active.def.update(this.active, dt);
      return;
    }
    // taxi job prompt
    const v = G.player.vehicle;
    if (v && v.type === 'taxi' && !G.player.dead) {
      G.hud.prompt('Press <b>E</b> to start taxi fares');
      if (G.input.pressed('KeyE')) this.startTaxi();
    }
    // mission start markers
    const next = this.nextMission();
    if (next && this.cooldown <= 0 && !G.player.dead) {
      const pp = G.player.position();
      const d = Math.hypot(pp.x - next.start.x, pp.z - next.start.z);
      if (d < 2.6 && G.player.speed() < 6) {
        if (G.police.wanted > 0) G.hud.prompt('Lose the cops before starting a mission.');
        else this.start(next);
      }
    }
  }

  // Where should the GPS/minimap point?
  gpsTarget() {
    if (this.markerTarget) return this.markerTarget;
    if (this.blips.length) return this.blips[0];
    return null;
  }
}

export { CONTACTS };
