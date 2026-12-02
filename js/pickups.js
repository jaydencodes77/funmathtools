// Pickups: cash drops, health, armor, weapons and hidden "Solace Relics".
import * as THREE from './vendor/three.module.min.js';
import { G } from './state.js';
import { pick, formatMoney } from './util.js';
import { WEAPONS } from './weapons.js';

const KINDS = ['health', 'armor', 'pistol', 'smg', 'shotgun', 'rifle', 'health', 'armor'];

function buildModel(kind) {
  const g = new THREE.Group();
  const glow = (c) => new THREE.MeshLambertMaterial({ color: c, emissive: c, emissiveIntensity: 0.5 });
  if (kind === 'cash') {
    const m = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.15, 0.3), glow(0x2ecc71));
    g.add(m);
  } else if (kind === 'health') {
    g.add(new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.7, 0.25), glow(0xffffff)));
    const r = glow(0xe53935);
    g.add(new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.15, 0.27), r));
    g.add(new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.5, 0.27), r));
  } else if (kind === 'armor') {
    g.add(new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.3, 0.7, 6), glow(0x2196f3)));
  } else if (kind === 'relic') {
    g.add(new THREE.Mesh(new THREE.OctahedronGeometry(0.55), glow(0xff9800)));
  } else {
    // weapon
    const m = glow(0x90a4ae);
    const len = kind === 'pistol' ? 0.5 : kind === 'smg' ? 0.7 : 1.1;
    g.add(new THREE.Mesh(new THREE.BoxGeometry(len, 0.18, 0.12), m));
    const grip = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.3, 0.1), m);
    grip.position.set(-len * 0.25, -0.18, 0); g.add(grip);
  }
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.7, 0.04, 6, 24),
    new THREE.MeshBasicMaterial({ color: kind === 'relic' ? 0xff9800 : kind === 'cash' ? 0x2ecc71 : 0xffffff, transparent: true, opacity: 0.5 }));
  ring.rotation.x = Math.PI / 2; ring.position.y = -0.6;
  g.add(ring);
  return g;
}

export class Pickups {
  constructor() {
    this.items = [];
    const w = G.world;
    w.pickupSpots.forEach((s, i) => this.add(s.x, s.z, KINDS[i % KINDS.length], { respawn: 60, y: s.y }));
    w.relicSpots.forEach((s, i) => {
      if (!G.save.relics.includes(i)) this.add(s.x, s.z, 'relic', { relicId: i, y: s.y - 1.2 });
    });
    this.totalRelics = w.relicSpots.length;
  }

  add(x, z, kind, opt = {}) {
    const m = buildModel(kind);
    const y = (opt.y ?? G.world.groundHeight(x, z)) + 1;
    m.position.set(x, y, z);
    G.scene.add(m);
    const it = { x, z, y, kind, mesh: m, active: true, timer: 0, ...opt };
    this.items.push(it);
    return it;
  }

  spawnCash(x, z, amount) { const it = this.add(x, z, 'cash', { amount, life: 40 }); it.mesh.position.y -= 0.7; }
  spawnWeapon(x, z, id) { if (WEAPONS[id]) { const it = this.add(x, z, id, { life: 40, ammo: Math.ceil(WEAPONS[id].clip * 1.5) }); it.mesh.position.y -= 0.6; } }

  reset() {
    for (const it of this.items) G.scene.remove(it.mesh);
    this.items = [];
  }

  collect(it) {
    const pl = G.player;
    switch (it.kind) {
      case 'cash': G.money += it.amount; G.audio.play('cash'); G.hud.flashMoney(it.amount); break;
      case 'health':
        if (pl.health >= 100) return false;
        pl.health = 100; G.audio.play('pickup'); G.hud.notify('Health restored'); break;
      case 'armor':
        if (pl.armor >= 100) return false;
        pl.armor = 100; G.audio.play('pickup'); G.hud.notify('Body armor equipped'); break;
      case 'relic': {
        G.save.relics.push(it.relicId);
        G.money += 1000;
        G.audio.play('passed');
        G.hud.bigMessage('RELIC FOUND', `${G.save.relics.length} / ${this.totalRelics}  •  +$1,000`, 3);
        G.saveGame && G.saveGame();
        break;
      }
      default: {
        const w = WEAPONS[it.kind];
        pl.giveWeapon(it.kind, it.ammo ?? w.clip * 3);
        G.audio.play('pickup');
        G.hud.notify(`Picked up ${w.name}`);
      }
    }
    return true;
  }

  update(dt) {
    const pl = G.player;
    if (!pl) return;
    const pp = pl.position();
    const r = pl.vehicle ? 3 : 1.4;
    for (let i = this.items.length - 1; i >= 0; i--) {
      const it = this.items[i];
      if (!it.active) {
        it.timer -= dt;
        if (it.timer <= 0) { it.active = true; it.mesh.visible = true; }
        continue;
      }
      it.mesh.rotation.y += dt * 2;
      it.mesh.children[0].position.y = Math.sin(G.time * 3 + i) * 0.12;
      if (it.life !== undefined) {
        it.life -= dt;
        if (it.life <= 0) { G.scene.remove(it.mesh); this.items.splice(i, 1); continue; }
      }
      const dx = it.mesh.position.x - pp.x, dz = it.mesh.position.z - pp.z;
      if (dx * dx + dz * dz < r * r && Math.abs(it.mesh.position.y - pp.y) < 2.5 && !pl.dead) {
        if (!this.collect(it)) continue;
        if (it.respawn) { it.active = false; it.timer = it.respawn; it.mesh.visible = false; if (it.kind !== 'relic') it.kind = it.kind; }
        else { G.scene.remove(it.mesh); this.items.splice(i, 1); }
      }
    }
    void pick; void formatMoney;
  }
}
