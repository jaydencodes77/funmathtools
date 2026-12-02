// HUD: minimap + GPS, big map with waypoints, stars, health/armor, money,
// weapon/ammo, speedometer, objective & dialogue text, notifications.
import { G } from './state.js';
import { formatMoney, clamp } from './util.js';
import { WEAPONS } from './weapons.js';
import { N, HALF, R, roadC, BEACH_START, SHORE, BOUND, EAST_BOUND } from './world.js';

const $ = (id) => document.getElementById(id);
const MAP_X0 = -BOUND - 20, MAP_Z0 = -BOUND - 20, MAP_W = EAST_BOUND - MAP_X0 + 20, MAP_H = 2 * BOUND + 40;

export class HUD {
  constructor() {
    this.mini = $('minimap');
    this.mctx = this.mini.getContext('2d');
    this.big = $('bigmap');
    this.bctx = this.big.getContext('2d');
    this.notifyT = 0;
    this.bigT = 0;
    this.districtT = 0;
    this.lastDistrict = '';
    this.vehT = 0;
    this.radioT = 0;
    this.mapOpen = false;
    this.renderMapCanvas();
    this.big.addEventListener('click', (e) => this.onMapClick(e));
    this.big.addEventListener('contextmenu', (e) => { e.preventDefault(); G.waypoint = null; });
  }

  // Pre-render the whole city into an offscreen canvas (1px = 1m)
  renderMapCanvas() {
    const c = document.createElement('canvas');
    c.width = MAP_W; c.height = MAP_H;
    const x = c.getContext('2d');
    const X = (wx) => wx - MAP_X0, Z = (wz) => wz - MAP_Z0;
    x.fillStyle = '#3f5f34'; x.fillRect(0, 0, MAP_W, MAP_H);
    x.fillStyle = '#d6c28e'; x.fillRect(X(BEACH_START), 0, SHORE - BEACH_START + 8, MAP_H);
    x.fillStyle = '#2b6f8f'; x.fillRect(X(SHORE + 8), 0, MAP_W, MAP_H);
    const dcol = { 'Downtown': '#56606b', 'Midtown': '#646a70', 'Harbor Flats': '#6b6660', 'Oak Hollow': '#5b7a4b', 'Ironworks': '#6b625a', 'Sandline': '#8a8270' };
    for (const b of G.world.blocks) {
      x.fillStyle = b.special === 'park' ? '#4f8a3c' : dcol[b.district] || '#666';
      x.fillRect(X(b.x0), Z(b.z0), b.x1 - b.x0, b.z1 - b.z0);
    }
    // buildings
    x.fillStyle = 'rgba(30,32,36,0.55)';
    for (const col of G.world.colliders) {
      if (col.tag === 'wall' || col.tag === 'tree' || col.h < 2) continue;
      x.fillRect(X(col.minX), Z(col.minZ), col.maxX - col.minX, col.maxZ - col.minZ);
    }
    // roads
    x.fillStyle = '#c9c9c9';
    for (let i = 0; i <= N; i++) {
      x.fillRect(X(roadC(i) - R / 2), Z(-HALF - R / 2), R, 2 * HALF + R);
      x.fillRect(X(-HALF - R / 2), Z(roadC(i) - R / 2), 2 * HALF + R, R);
    }
    // pier
    const p = G.world.pier;
    x.fillStyle = '#8d6e4f'; x.fillRect(X(p.x0 - 14), Z(p.z0), p.x1 - p.x0 + 14, p.z1 - p.z0);
    x.fillRect(X(500), Z(p.z1), 40, 26);
    // ramps
    x.fillStyle = '#ffb300';
    for (const r of G.world.ramps) x.fillRect(X(r.x) - 4, Z(r.z) - 4, 8, 8);
    this.mapCanvas = c;
    this.X = X; this.Z = Z;
  }

  // ---------- messages ----------
  notify(text) {
    const el = $('notify');
    el.innerHTML = text; el.classList.add('show');
    this.notifyT = 4.5;
  }
  flashMoney(n) {
    const el = $('moneyDelta');
    el.textContent = (n >= 0 ? '+' : '') + formatMoney(n);
    el.classList.remove('pop'); void el.offsetWidth; el.classList.add('pop');
  }
  bigMessage(title, sub = '', dur = 3) {
    $('bigTitle').textContent = title;
    $('bigSub').textContent = sub;
    $('bigtext').classList.add('show');
    this.bigT = dur;
  }
  objective(html) { const el = $('objective'); el.innerHTML = html || ''; el.style.display = html ? 'block' : 'none'; }
  dialog(who, text, color) {
    const el = $('dialog');
    if (!who) { el.style.display = 'none'; return; }
    el.innerHTML = `<span style="color:${color}">${who}:</span> ${text}`;
    el.style.display = 'block';
  }
  prompt(html) {
    if (html === this._lastPrompt) return;
    this._lastPrompt = html;
    const el = $('prompt'); el.innerHTML = html || ''; el.style.display = html ? 'block' : 'none';
  }
  timer(sec) {
    const el = $('timer');
    if (sec === null || sec === undefined) { el.style.display = 'none'; return; }
    el.style.display = 'block';
    const m = Math.floor(sec / 60), s = Math.floor(sec % 60);
    el.textContent = `${m}:${String(s).padStart(2, '0')}`;
    el.classList.toggle('low', sec < 10);
  }
  progress(v, label) {
    const el = $('progress');
    if (v === null || v === undefined) { el.style.display = 'none'; return; }
    el.style.display = 'block';
    $('progressFill').style.width = clamp(v, 0, 1) * 100 + '%';
    $('progressLabel').textContent = label || '';
  }
  vehicleName(n) { const el = $('vehname'); el.textContent = n; el.classList.add('show'); this.vehT = 3; }
  radio(name) { const el = $('radio'); el.textContent = '📻 ' + name; el.classList.add('show'); this.radioT = 2.5; }
  damageFlash() { const el = $('damage'); el.style.opacity = 0.55; }
  deathScreen(title, sub) {
    $('deathTitle').textContent = title; $('deathSub').textContent = sub;
    $('death').classList.add('show');
    $('death').classList.toggle('busted', title === 'ARRESTED');
  }
  hideDeath() { $('death').classList.remove('show'); }

  // ---------- per-frame ----------
  update(dt) {
    const pl = G.player;
    if (!pl) return;
    if (this.notifyT > 0) { this.notifyT -= dt; if (this.notifyT <= 0) $('notify').classList.remove('show'); }
    if (this.bigT > 0) { this.bigT -= dt; if (this.bigT <= 0) $('bigtext').classList.remove('show'); }
    if (this.vehT > 0) { this.vehT -= dt; if (this.vehT <= 0) $('vehname').classList.remove('show'); }
    if (this.radioT > 0) { this.radioT -= dt; if (this.radioT <= 0) $('radio').classList.remove('show'); }
    if (this.districtT > 0) { this.districtT -= dt; if (this.districtT <= 0) $('district').classList.remove('show'); }
    const dmg = $('damage');
    const lowHp = pl.health < 30 && !pl.dead;
    dmg.style.opacity = Math.max(lowHp ? 0.25 + Math.sin(G.time * 5) * 0.1 : 0, parseFloat(dmg.style.opacity || 0) - dt * 1.5);

    $('money').textContent = formatMoney(G.money);
    const h = Math.floor(G.dayTime), mnt = Math.floor((G.dayTime % 1) * 60);
    $('clock').textContent = `${String(h).padStart(2, '0')}:${String(mnt).padStart(2, '0')}`;
    // stars
    const w = G.police.wanted;
    const blink = !G.police.seen && w > 0 && Math.floor(G.time * 3) % 2 === 0;
    const stars = $('stars').children;
    for (let i = 0; i < 5; i++) {
      stars[i].className = i < w ? (blink ? 'star on blink' : 'star on') : 'star';
    }
    // weapon
    const wp = WEAPONS[pl.current];
    $('weaponName').textContent = wp.name;
    $('weaponAmmo').textContent = wp.melee ? '' : (pl.reloading > 0 ? 'Reloading…' : `${pl.clip[pl.current] || 0} / ${pl.ammo[pl.current] || 0}`);
    $('healthFill').style.width = clamp(pl.health, 0, 100) + '%';
    $('armorFill').style.width = clamp(pl.armor, 0, 100) + '%';
    // speedometer
    const sp = $('speedo');
    if (pl.vehicle) {
      sp.style.display = 'block';
      $('speedVal').textContent = Math.round(Math.abs(pl.vehicle.vf) * 3.6);
      $('carHealthFill').style.width = clamp(pl.vehicle.health / pl.vehicle.spec.health * 100, 0, 100) + '%';
    } else sp.style.display = 'none';
    // district
    const pp = pl.position();
    const d = G.world.districtAt(pp.x, pp.z);
    if (d !== this.lastDistrict) {
      this.lastDistrict = d;
      const el = $('district'); el.textContent = d; el.classList.add('show'); this.districtT = 3;
    }
    $('relics').textContent = `Relics ${G.save.relics.length}/${G.pickups.totalRelics} · Stunts ${G.save.stunts.length}/${G.world.ramps.length}`;
    // crosshair
    const armed = !wp.melee;
    $('crosshair').style.display = (armed && (pl.aiming || !pl.vehicle)) && !pl.dead ? 'block' : 'none';
    $('crosshair').classList.toggle('aim', !!pl.aiming);
    this.drawMinimap();
    if (this.mapOpen) this.drawBigMap();
  }

  gpsPoints(target) {
    // Route along the road grid (L-shaped through nearest nodes)
    const pp = G.player.position();
    const w = G.world;
    const a = w.nearestNode(pp.x, pp.z), b = w.nearestNode(target.x, target.z);
    const pts = [{ x: pp.x, z: pp.z }];
    const na = w.nodePos(a.i, a.j);
    pts.push(na);
    // choose order: go along the axis the player is currently on first
    const onX = Math.abs(pp.z - na.z) < Math.abs(pp.x - na.x);
    const mid = onX ? w.nodePos(b.i, a.j) : w.nodePos(a.i, b.j);
    pts.push(mid, w.nodePos(b.i, b.j), { x: target.x, z: target.z });
    return pts;
  }

  drawMinimap() {
    const c = this.mctx, W = this.mini.width, H = this.mini.height;
    const pl = G.player, pp = pl.position();
    const yaw = G.cameraCtl.yaw;
    const zoom = pl.vehicle ? clamp(1.5 - Math.abs(pl.vehicle.vf) * 0.018, 0.8, 1.5) : 1.6;
    c.fillStyle = '#2b6f8f'; c.fillRect(0, 0, W, H);
    const ang = yaw - Math.PI; // rotate so camera-forward points up
    c.save();
    c.translate(W / 2, H * 0.62);
    c.rotate(ang);
    c.scale(zoom, zoom);
    c.drawImage(this.mapCanvas, -(pp.x - MAP_X0), -(pp.z - MAP_Z0));
    // GPS route
    const tgt = G.missions.gpsTarget() || G.waypoint;
    if (tgt) {
      const pts = this.gpsPoints(tgt);
      c.strokeStyle = G.missions.gpsTarget() ? 'rgba(255,213,79,0.9)' : 'rgba(186,104,200,0.9)';
      c.lineWidth = 5 / zoom * 1.4;
      c.lineJoin = 'round';
      c.beginPath();
      pts.forEach((p, i) => { const x = p.x - pp.x, z = p.z - pp.z; i ? c.lineTo(x, z) : c.moveTo(x, z); });
      c.stroke();
    }
    c.restore();
    // blips (kept upright, clamped to edge)
    const blip = (wx, wz, color, size = 5, shape = 'dot', label = '') => {
      let dx = (wx - pp.x) * zoom, dz = (wz - pp.z) * zoom;
      const rx = dx * Math.cos(ang) - dz * Math.sin(ang);
      const rz = dx * Math.sin(ang) + dz * Math.cos(ang);
      let sx = W / 2 + rx, sy = H * 0.62 + rz;
      const m = 8;
      const clamped = sx < m || sx > W - m || sy < m || sy > H - m;
      sx = clamp(sx, m, W - m); sy = clamp(sy, m, H - m);
      c.fillStyle = color;
      c.strokeStyle = '#000'; c.lineWidth = 1.5;
      c.beginPath();
      if (shape === 'square') c.rect(sx - size, sy - size, size * 2, size * 2);
      else c.arc(sx, sy, clamped ? size * 0.8 : size, 0, Math.PI * 2);
      c.fill(); c.stroke();
      if (label) { c.fillStyle = '#000'; c.font = 'bold 9px Arial'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(label, sx, sy + 0.5); }
    };
    // police
    const flash = Math.floor(G.time * 4) % 2;
    for (const v of G.vehicles) {
      if (v.type === 'police' && (v.aiDriver || v.siren) && !v.destroyed) blip(v.pos.x, v.pos.z, v.siren ? (flash ? '#ff3b30' : '#2979ff') : '#90caf9', 3.5);
    }
    for (const p of G.peds) if (p.type === 'cop' && !p.dead && G.police.wanted > 0) blip(p.pos.x, p.pos.z, flash ? '#ff3b30' : '#2979ff', 2.5);
    if (G.police.heli) blip(G.police.heli.pos.x, G.police.heli.pos.z, '#ff3b30', 4.5, 'square');
    // services
    const s = G.world.special;
    blip(s.safehouse.x, s.safehouse.z, '#ffffff', 5, 'square', 'H');
    blip(s.ammo.x, s.ammo.z, '#ef5350', 5, 'square', 'A');
    blip(s.spray.x, s.spray.z, '#ff9800', 5, 'square', 'S');
    blip(s.hospital.x, s.hospital.z, '#f48fb1', 4.5, 'square', '+');
    // mission
    const next = G.missions.nextMission();
    if (next && !G.missions.active) blip(next.start.x, next.start.z, '#ffeb3b', 6, 'dot', next.giver);
    for (const b of G.missions.blips) blip(b.x, b.z, b.color, 5);
    const mt = G.missions.markerTarget;
    if (mt) blip(mt.x, mt.z, '#ffd54f', 5);
    if (G.waypoint) blip(G.waypoint.x, G.waypoint.z, '#ba68c8', 5);
    // player arrow
    c.save();
    c.translate(W / 2, H * 0.62);
    const ph = pl.vehicle ? pl.vehicle.heading : pl.ped.heading;
    c.rotate(-(ph - yaw));
    c.fillStyle = '#fff'; c.strokeStyle = '#000'; c.lineWidth = 1.5;
    c.beginPath(); c.moveTo(0, -8); c.lineTo(6, 6); c.lineTo(0, 3); c.lineTo(-6, 6); c.closePath();
    c.fill(); c.stroke();
    c.restore();
    // search radius when wanted & unseen
    if (G.police.wanted > 0 && !G.police.seen) {
      c.strokeStyle = 'rgba(255,60,60,0.6)'; c.lineWidth = 2;
      c.beginPath(); c.arc(W / 2, H * 0.62, 50, 0, Math.PI * 2); c.stroke();
    }
    // north indicator
    const nr = Math.min(W, H) / 2 - 10;
    const rx = Math.sin(ang) * nr, rz = -Math.cos(ang) * nr;
    c.fillStyle = '#fff'; c.font = 'bold 12px Arial'; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText('N', clamp(W / 2 + rx, 10, W - 10), clamp(H * 0.62 + rz, 10, H - 10));
  }

  toggleMap(open) {
    this.mapOpen = open ?? !this.mapOpen;
    $('mapOverlay').style.display = this.mapOpen ? 'flex' : 'none';
    if (this.mapOpen) {
      const s = Math.min(window.innerWidth * 0.9 / MAP_W, window.innerHeight * 0.8 / MAP_H);
      this.big.width = Math.floor(MAP_W * s); this.big.height = Math.floor(MAP_H * s);
      this.bigScale = s;
      this.drawBigMap();
    }
  }
  onMapClick(e) {
    const r = this.big.getBoundingClientRect();
    const x = (e.clientX - r.left) / this.bigScale + MAP_X0, z = (e.clientY - r.top) / this.bigScale + MAP_Z0;
    G.waypoint = { x, z };
    G.audio.play('blip');
    this.drawBigMap();
  }
  drawBigMap() {
    const c = this.bctx, s = this.bigScale;
    c.drawImage(this.mapCanvas, 0, 0, this.big.width, this.big.height);
    const P = (x, z) => [(x - MAP_X0) * s, (z - MAP_Z0) * s];
    const dot = (x, z, col, r = 6, label = '') => {
      const [px, py] = P(x, z);
      c.fillStyle = col; c.strokeStyle = '#000'; c.lineWidth = 2;
      c.beginPath(); c.arc(px, py, r, 0, Math.PI * 2); c.fill(); c.stroke();
      if (label) { c.fillStyle = '#fff'; c.font = 'bold 12px Arial'; c.textAlign = 'left'; c.strokeStyle = '#000'; c.lineWidth = 3; c.strokeText(label, px + 9, py + 4); c.fillText(label, px + 9, py + 4); }
    };
    // district labels
    c.font = 'bold 13px Arial'; c.textAlign = 'center';
    const labels = { 'Downtown': [0, 0], 'Midtown': [120, -120], 'Oak Hollow': [-200, -290], 'Ironworks': [-240, 300], 'Harbor Flats': [250, 120], 'Sandline Beach': [400, -60], 'Kessler Park': [-160, -160], 'Greenway Park': [160, 240], 'Dustwater Outskirts': [-450, 0] };
    for (const k in labels) {
      const [px, py] = P(...labels[k]);
      c.fillStyle = 'rgba(255,255,255,0.85)'; c.strokeStyle = 'rgba(0,0,0,0.8)'; c.lineWidth = 3;
      c.strokeText(k, px, py); c.fillText(k, px, py);
    }
    const sp = G.world.special;
    dot(sp.safehouse.x, sp.safehouse.z, '#fff', 6, 'Safehouse (save)');
    dot(sp.ammo.x, sp.ammo.z, '#ef5350', 6, 'Ammo Depot');
    dot(sp.spray.x, sp.spray.z, '#ff9800', 6, 'Spray Shack');
    dot(sp.hospital.x, sp.hospital.z, '#f48fb1', 6, 'Hospital');
    dot(sp.police.x, sp.police.z, '#2979ff', 6, 'Police');
    dot(sp.bank.x, sp.bank.z, '#66bb6a', 5, 'Bank of Solace');
    const next = G.missions.nextMission();
    if (next && !G.missions.active) dot(next.start.x, next.start.z, '#ffeb3b', 8, `${next.title} (${next.giver === 'T' ? 'Tess' : 'Dante'})`);
    const mt = G.missions.markerTarget;
    if (mt) dot(mt.x, mt.z, '#ffd54f', 7, 'Objective');
    if (G.waypoint) dot(G.waypoint.x, G.waypoint.z, '#ba68c8', 7, 'Waypoint');
    const pp = G.player.position();
    dot(pp.x, pp.z, '#ffffff', 7, 'You');
  }
}
