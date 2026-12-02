// PORT SOLACE — an original open-world sandbox. Entry point & game loop.
import * as THREE from './vendor/three.module.min.js';
import { G } from './state.js';
import { clamp, lerp, rand, pick, chance, lerpAngle, formatMoney } from './util.js';
import { World, N, P, R, SW, LANE, roadC, HALF } from './world.js';
import { Effects } from './effects.js';
import { Audio } from './audio.js';
import { Ped } from './characters.js';
import { Vehicle, resolveVehicleCollisions, spawnTrafficCar, VTYPES, setVehicleNightLights } from './vehicles.js';
import { Weapons, WEAPONS } from './weapons.js';
import { Player } from './player.js';
import { Police } from './police.js';
import { Pickups } from './pickups.js';
import { Missions } from './missions.js';
import { HUD } from './hud.js';

const SAVE_KEY = 'portsolace_save_v1';
const DAY_SECONDS = 16 * 60; // one in-game day = 16 real minutes
const $ = (id) => document.getElementById(id);

// ---------------- input ----------------
class Input {
  constructor(canvas) {
    this.keys = new Set(); this.down = new Set();
    this.mouse = [false, false, false]; this.mousePressed = [false, false, false];
    this.dx = 0; this.dy = 0; this.wheel = 0;
    addEventListener('keydown', (e) => {
      if (e.code === 'Tab' || e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault();
      if (!this.keys.has(e.code)) this.down.add(e.code);
      this.keys.add(e.code);
    });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    addEventListener('blur', () => { this.keys.clear(); this.mouse = [false, false, false]; });
    canvas.addEventListener('mousedown', (e) => { this.mouse[e.button] = true; this.mousePressed[e.button] = true; });
    addEventListener('mouseup', (e) => { this.mouse[e.button] = false; });
    addEventListener('mousemove', (e) => {
      // ignore the giant spike some browsers send right after pointer lock
      if (G.pointerLocked && Math.abs(e.movementX) < 250 && Math.abs(e.movementY) < 250) { this.dx += e.movementX; this.dy += e.movementY; }
    });
    canvas.addEventListener('wheel', (e) => { this.wheel += Math.sign(e.deltaY); }, { passive: true });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  }
  key(c) { return this.keys.has(c); }
  pressed(c) { return this.down.has(c); }
  endFrame() { this.down.clear(); this.mousePressed = [false, false, false]; this.dx = 0; this.dy = 0; this.wheel = 0; }
}

// ---------------- camera ----------------
class CameraCtl {
  constructor(cam) { this.cam = cam; this.yaw = 0; this.pitch = 0.22; this.recoil = 0; this.autoT = 0; this.dist = 5; this.fov = 65; this.view = 0; }
  update(dt) {
    const inp = G.input, s = G.settings;
    const sens = s.sens;
    if (inp.dx || inp.dy) this.autoT = 0; else this.autoT += dt;
    this.yaw -= inp.dx * sens;
    this.pitch += inp.dy * sens * (s.invertY ? -1 : 1);
    this.pitch -= this.recoil; this.recoil *= Math.max(0, 1 - dt * 12);
    this.pitch = clamp(this.pitch, -0.45, 1.35);
    if (inp.pressed('KeyV')) this.view = (this.view + 1) % 3;
    const pl = G.player;
    const target = new THREE.Vector3();
    let desired, shoulder = 0, fov = 65;
    if (pl.vehicle) {
      const v = pl.vehicle;
      target.set(v.pos.x, v.pos.y + v.spec.h + 0.4, v.pos.z);
      desired = [6.5, 9, 13][this.view] + v.spec.len * 0.3 + Math.abs(v.vf) * 0.05;
      if (this.autoT > 1.2 && Math.abs(v.vf) > 2 && !pl.aiming) {
        const behind = v.vf < -3 ? v.heading + Math.PI : v.heading;
        this.yaw = lerpAngle(this.yaw, behind, Math.min(1, dt * 2.5));
        this.pitch = lerp(this.pitch, 0.2, Math.min(1, dt * 1.5));
      }
      fov = 65 + clamp(Math.abs(v.vf) - 15, 0, 30) * 0.4;
    } else {
      const p = pl.ped;
      target.set(p.pos.x, p.pos.y + 1.55, p.pos.z);
      if (p.swimming) target.y += 0.6;
      desired = pl.aiming ? 2.3 : [4.4, 6.5, 2.8][this.view];
      shoulder = pl.aiming ? 0.7 : 0.35;
      fov = pl.aiming ? 50 : 65;
    }
    this.fov = lerp(this.fov, fov, Math.min(1, dt * 8));
    if (Math.abs(this.cam.fov - this.fov) > 0.05) { this.cam.fov = this.fov; this.cam.updateProjectionMatrix(); }
    // shoulder offset (camera-right)
    const rx = -Math.cos(this.yaw), rz = Math.sin(this.yaw);
    target.x += rx * shoulder; target.z += rz * shoulder;
    const cp = Math.cos(this.pitch), sp = Math.sin(this.pitch);
    const dir = new THREE.Vector3(-Math.sin(this.yaw) * cp, sp, -Math.cos(this.yaw) * cp);
    // camera collision against buildings
    const hit = G.world.raycast(target.x, target.y, target.z, dir.x, dir.y, dir.z, desired + 0.3);
    let dist = Math.min(desired, Math.max(0.6, hit - 0.3));
    this.dist = dist < this.dist ? dist : lerp(this.dist, dist, Math.min(1, dt * 4));
    const pos = target.clone().addScaledVector(dir, this.dist);
    const gh = G.world.groundHeight(pos.x, pos.z) + 0.3;
    if (pos.y < gh) pos.y = gh;
    if (G.shake > 0) {
      pos.x += rand(-1, 1) * G.shake * 0.3; pos.y += rand(-1, 1) * G.shake * 0.3; pos.z += rand(-1, 1) * G.shake * 0.3;
      G.shake = Math.max(0, G.shake - dt * 2);
    }
    this.cam.position.copy(pos);
    this.cam.lookAt(target);
  }
}

// ---------------- sky ----------------
function makeSky() {
  const geo = new THREE.SphereGeometry(1600, 32, 16);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { top: { value: new THREE.Color() }, bottom: { value: new THREE.Color() }, sunDir: { value: new THREE.Vector3() }, sunCol: { value: new THREE.Color() }, night: { value: 0 } },
    vertexShader: 'varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: `uniform vec3 top; uniform vec3 bottom; uniform vec3 sunDir; uniform vec3 sunCol; uniform float night; varying vec3 vP;
      float h(vec3 p){ return fract(sin(dot(p, vec3(12.9898,78.233,45.164))) * 43758.5453); }
      void main(){
        float t = clamp(vP.y * 1.4 + 0.1, 0.0, 1.0);
        vec3 c = mix(bottom, top, pow(t, 0.7));
        float s = max(dot(vP, sunDir), 0.0);
        c += sunCol * (pow(s, 800.0) * 4.0 + pow(s, 12.0) * 0.35);
        vec3 md = -sunDir; float m = max(dot(vP, md), 0.0);
        c += vec3(0.8,0.85,1.0) * pow(m, 1500.0) * 2.0 * night;
        vec3 q = floor(vP * 300.0);
        float st = step(0.9975, h(q)) * night * smoothstep(0.0, 0.3, vP.y);
        c += vec3(st);
        gl_FragColor = vec4(c, 1.0);
      }`,
  });
  return new THREE.Mesh(geo, mat);
}

// ---------------- setup ----------------
const canvas = $('game');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
const scene = new THREE.Scene();
scene.fog = new THREE.Fog(0xa9d3f5, 120, 650);
const camera = new THREE.PerspectiveCamera(65, innerWidth / innerHeight, 0.1, 2000);
G.scene = scene; G.camera = camera; G.renderer = renderer;
window.G = G; // handy for debugging in the browser console

const sky = makeSky();
scene.add(sky);
const hemi = new THREE.HemisphereLight(0xcfe8ff, 0x5a5040, 0.9);
scene.add(hemi);
const sun = new THREE.DirectionalLight(0xffffff, 2.2);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
const sc = sun.shadow.camera;
sc.left = -90; sc.right = 90; sc.top = 90; sc.bottom = -90; sc.near = 1; sc.far = 500;
sun.shadow.bias = -0.0006;
sun.shadow.normalBias = 0.6;
scene.add(sun, sun.target);
const headlight = new THREE.SpotLight(0xfff1cc, 0, 70, 0.55, 0.5, 1.2);
scene.add(headlight, headlight.target);
const heliSpot = new THREE.SpotLight(0xffffff, 0, 140, 0.18, 0.4, 1);
scene.add(heliSpot, heliSpot.target);
G.heliSpot = heliSpot;

function loading(pct, msg) { $('loadFill').style.width = pct + '%'; $('loadMsg').textContent = msg; }

let world, player, hud, cameraCtl, input;
async function boot() {
  loading(10, 'Pouring concrete...');
  await new Promise((r) => setTimeout(r, 30));
  world = new World(scene); G.world = world;
  loading(60, 'Hiring citizens...');
  await new Promise((r) => setTimeout(r, 30));
  G.fx = new Effects(scene);
  G.audio = new Audio();
  G.weapons = new Weapons();
  G.police = new Police();
  input = new Input(canvas); G.input = input;
  cameraCtl = new CameraCtl(camera); G.cameraCtl = cameraCtl;
  const sp = world.special.safehouse;
  player = new Player(sp.x + 3, sp.z + 4, Math.PI); G.player = player;
  G.pickups = new Pickups();
  G.missions = new Missions();
  hud = new HUD(); G.hud = hud;
  cameraCtl.yaw = Math.PI;
  spawnInitial();
  loading(100, 'Ready');
  $('loading').style.display = 'none';
  $('title').style.display = 'flex';
  $('btnContinue').style.display = localStorage.getItem(SAVE_KEY) ? 'block' : 'none';
  renderer.compile(scene, camera);
  requestAnimationFrame(loop);
}

function spawnInitial() {
  // a car parked at the safehouse
  const s = world.special.safehouse;
  const v = new Vehicle('muscle', s.x + 16, s.z - 11, 0, { color: 0x212121 });
  G.vehicles.push(v);
  for (const ps of world.parkingSpots) if (ps.police) G.vehicles.push(new Vehicle('police', ps.x, ps.z, 0, {}));
  for (let i = 0; i < 40; i++) manageSpawns(true);
}

// ---------------- spawning (keeps the world alive around the player) ----------------
let spawnT = 0;
function manageSpawns(force = false) {
  const pp = player.position();
  const dens = G.settings.density;
  // despawn
  for (const v of G.vehicles.slice()) {
    if (v === player.vehicle || v.mission) continue;
    const d = Math.hypot(v.pos.x - pp.x, v.pos.z - pp.z);
    if (d > 260 || (v.destroyed && d > 140) || (v.sunk && d > 80) || (v.copAbandoned && d > 160)) v.remove();
  }
  for (const p of G.peds.slice()) {
    if (p.isPlayer || p.mission) continue;
    const d = Math.hypot(p.pos.x - pp.x, p.pos.z - pp.z);
    if (d > 180 || (p.dead && p.deadTime > 40 && d > 30)) p.remove();
  }
  // traffic
  let traffic = 0, parked = 0, civs = 0;
  for (const v of G.vehicles) { if (v.ai === 'traffic') traffic++; else if (!v.aiDriver && !v.destroyed) parked++; }
  for (const p of G.peds) if (!p.isPlayer && !p.dead) civs++;
  const minD = force ? 15 : 85;
  if (traffic < Math.round(26 * dens)) {
    for (let k = 0; k < 6; k++) {
      const i = Math.floor(rand(0, N + 1)), j = Math.floor(rand(0, N + 1));
      const n = world.nodePos(i, j);
      const d = Math.hypot(n.x - pp.x, n.z - pp.z);
      if (d < minD || d > 200) continue;
      const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]].filter(([dx, dz]) => world.validNode(i + dx, j + dz));
      const [dx, dz] = pick(dirs);
      const along = rand(R, P - R);
      const x = n.x - dz * LANE + dx * along, z = n.z + dx * LANE + dz * along;
      if (G.vehicles.some((o) => Math.hypot(o.pos.x - x, o.pos.z - z) < 12)) continue;
      if (Math.hypot(x - pp.x, z - pp.z) < minD) continue;
      const type = chance(0.06) ? 'police' : undefined;
      spawnTrafficCar(i, j, dx, dz, type, along);
      break;
    }
  }
  // parked cars along curbs
  if (parked < Math.round(10 * dens)) {
    const i = Math.floor(rand(0, N + 1)), j = Math.floor(rand(0, N + 1));
    const [dx, dz] = pick([[1, 0], [0, 1]]);
    if (world.validNode(i + dx, j + dz)) {
      const n = world.nodePos(i, j);
      const along = rand(R + 4, P - R - 4);
      const side = chance(0.5) ? 1 : -1;
      const off = (LANE + 1.7) * side;
      const x = n.x - dz * off + dx * along, z = n.z + dx * off + dz * along;
      const d = Math.hypot(x - pp.x, z - pp.z);
      if (d > minD - 30 && d < 170 && !G.vehicles.some((o) => Math.hypot(o.pos.x - x, o.pos.z - z) < 7)) {
        const h = Math.atan2(dx, dz) + (side < 0 ? Math.PI : 0);
        G.vehicles.push(new Vehicle(pick(['compact', 'sedan', 'suv', 'sports', 'muscle', 'van', 'taxi', 'sedan']), x, z, h, {}));
      }
    }
  }
  // pedestrians on sidewalks
  if (civs < Math.round(38 * dens)) {
    for (let k = 0; k < 4; k++) {
      const b = world.blocks[Math.floor(rand(0, N * N))];
      const side = Math.floor(rand(0, 4)), t = rand(0, 1);
      const inset = SW / 2;
      let x, z;
      if (side === 0) { x = lerp(b.x0, b.x1, t); z = b.z0 + inset; }
      else if (side === 1) { x = lerp(b.x0, b.x1, t); z = b.z1 - inset; }
      else if (side === 2) { x = b.x0 + inset; z = lerp(b.z0, b.z1, t); }
      else { x = b.x1 - inset; z = lerp(b.z0, b.z1, t); }
      const d = Math.hypot(x - pp.x, z - pp.z);
      if (d < (force ? 10 : 50) || d > 140) continue;
      const p = new Ped(x, z, { type: chance(0.04) ? 'cop' : 'civ', weapon: undefined });
      if (p.type === 'cop') { p.weapon = 'pistol'; p.setWeaponVisible(true); p.state = 'walk'; }
      G.peds.push(p);
      break;
    }
  }
}

// ---------------- day / night ----------------
const skyDay = { top: new THREE.Color(0x2f6fd0), bot: new THREE.Color(0xb5daf7) };
const skySet = { top: new THREE.Color(0x3b3f7a), bot: new THREE.Color(0xf29a5c) };
const skyNight = { top: new THREE.Color(0x03050d), bot: new THREE.Color(0x141c33) };
const tmpA = new THREE.Color(), tmpB = new THREE.Color();
function updateDayNight(dt) {
  G.dayTime = (G.dayTime + dt * (24 / DAY_SECONDS) * G.timeScale) % 24;
  const ang = ((G.dayTime - 6) / 12) * Math.PI; // 0 at 6am, PI at 6pm
  const elev = Math.sin(ang);
  const sunDir = new THREE.Vector3(Math.cos(ang) * 0.8, elev, 0.45).normalize();
  const night = clamp((0.12 - elev) / 0.28, 0, 1);
  const dusk = clamp(1 - Math.abs(elev) / 0.3, 0, 1);
  G.night = night;
  tmpA.copy(skyDay.top).lerp(skySet.top, dusk * (1 - night)).lerp(skyNight.top, night);
  tmpB.copy(skyDay.bot).lerp(skySet.bot, dusk * (1 - night)).lerp(skyNight.bot, night);
  const u = sky.material.uniforms;
  u.top.value.copy(tmpA); u.bottom.value.copy(tmpB);
  u.sunDir.value.copy(sunDir);
  u.sunCol.value.setRGB(1, 0.8 - dusk * 0.3, 0.6 - dusk * 0.4).multiplyScalar(1 - night);
  u.night.value = night;
  scene.fog.color.copy(tmpB);
  const pp = player.position();
  const lightDir = elev > -0.05 ? sunDir : sunDir.clone().negate(); // moon at night
  sun.position.set(pp.x + lightDir.x * 200, pp.y + Math.max(lightDir.y, 0.2) * 200, pp.z + lightDir.z * 200);
  sun.target.position.set(pp.x, pp.y, pp.z);
  sun.intensity = elev > -0.05 ? clamp(elev * 4, 0, 1) * 2.4 : 0.25;
  sun.color.setRGB(1, 0.85 + (1 - dusk) * 0.15, 0.7 + (1 - dusk) * 0.3);
  if (night > 0.5) sun.color.setRGB(0.6, 0.7, 1);
  hemi.intensity = lerp(0.95, 0.32, night);
  hemi.color.setRGB(lerp(0.81, 0.35, night), lerp(0.9, 0.42, night), lerp(1, 0.7, night));
  sky.position.copy(camera.position);
  // car headlight emissive
  setVehicleNightLights(night);
  world.update(dt, night);
  // player headlights
  const v = player.vehicle;
  if (v && night > 0.2 && !v.destroyed) {
    const fx = Math.sin(v.heading), fz = Math.cos(v.heading);
    headlight.position.set(v.pos.x + fx * 2.4, v.pos.y + 1, v.pos.z + fz * 2.4);
    headlight.target.position.set(v.pos.x + fx * 20, v.pos.y - 1, v.pos.z + fz * 20);
    headlight.intensity = 140 * night;
  } else headlight.intensity = 0;
}

// ---------------- interactions (shops, spray, save) ----------------
let sprayCd = 0;
function interactions(dt) {
  sprayCd -= dt;
  const s = world.special;
  const pp = player.position();
  if (player.dead || G.missions.active && G.missions.active.def.id === 'race') return;
  const near = (p, r) => Math.hypot(pp.x - p.x, pp.z - p.z) < r;
  // Spray Shack
  if (player.vehicle && near(s.spray, 7) && sprayCd <= 0) {
    if (G.money < 250) { hud.prompt('Spray Shack: you need $250.'); }
    else if (G.police.wanted > 0 && G.police.seen) { hud.prompt('The cops are watching! Lose them first.'); }
    else {
      G.money -= 250;
      const v = player.vehicle;
      v.health = v.spec.health; v.burning = 0;
      const col = pick(v.spec.colors.concat([0xffffff, 0x111111, 0x8e24aa, 0x00897b]));
      v.model.parts.forEach((p) => { if (p.material && p.material.isMeshPhongMaterial) p.material = new THREE.MeshPhongMaterial({ color: col, shininess: 70, specular: 0x666666 }); });
      G.police.clear();
      G.audio.play('pickup');
      hud.bigMessage('RESPRAYED', 'New paint, no heat. -$250', 2.5);
      sprayCd = 10;
    }
  }
  if (player.vehicle) return;
  // Ammo Depot
  if (near(s.ammo, 3)) {
    hud.prompt('Press <b>E</b> to browse the Ammo Depot');
    if (input.pressed('KeyE')) openShop();
  } else if (near(s.safehouse, 3)) {
    hud.prompt('Press <b>E</b> to save your game');
    if (input.pressed('KeyE')) { saveGame(); hud.bigMessage('GAME SAVED', 'Progress stored in this browser.', 2); }
  } else if (near(s.hospital, 3) && player.health < 100) {
    hud.prompt('Press <b>E</b> to get patched up ($100)');
    if (input.pressed('KeyE') && G.money >= 100) { G.money -= 100; player.health = 100; G.audio.play('pickup'); }
  }
}

// ---------------- markers for services ----------------
function serviceMarkers() {
  const mk = (x, z, color) => {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(1.3, 1.3, 1, 24, 1, true),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.35, side: THREE.DoubleSide, depthWrite: false }));
    m.position.set(x, 0.5, z);
    scene.add(m);
  };
  const s = world.special;
  mk(s.ammo.x, s.ammo.z, 0xef5350);
  mk(s.safehouse.x, s.safehouse.z, 0xffffff);
  mk(s.hospital.x, s.hospital.z, 0xf48fb1);
  const sp = new THREE.Mesh(new THREE.CylinderGeometry(5, 5, 0.6, 24, 1, true),
    new THREE.MeshBasicMaterial({ color: 0xff9800, transparent: true, opacity: 0.3, side: THREE.DoubleSide, depthWrite: false }));
  sp.position.set(s.spray.x, 0.3, s.spray.z); scene.add(sp);
}

// ---------------- menus ----------------
function setPaused(p) {
  G.paused = p;
  $('pause').style.display = p && !G.menuOpen ? 'flex' : 'none';
  if (p) document.exitPointerLock?.();
}
function lockPointer() {
  if (G.started && !G.menuOpen && !hud.mapOpen) canvas.requestPointerLock?.();
}
document.addEventListener('pointerlockchange', () => {
  G.pointerLocked = document.pointerLockElement === canvas;
  if (G.pointerLocked) { setPaused(false); $('clickToPlay').style.display = 'none'; }
  else if (G.started && !G.menuOpen && !hud.mapOpen) setPaused(true);
});
canvas.addEventListener('click', () => { if (G.started && !G.pointerLocked && !G.menuOpen) lockPointer(); });

function startGame(cont) {
  G.audio.init();
  if (cont) loadGame(); else newGame();
  $('title').style.display = 'none';
  $('hud').style.display = 'block';
  G.started = true;
  G.paused = false;
  serviceMarkersOnce();
  lockPointer();
  $('clickToPlay').style.display = 'flex';
  if (!cont) {
    hud.bigMessage('PORT SOLACE', 'Welcome to the city.', 3.5);
    setTimeout(() => hud.notify('Head to the yellow <b>T</b> marker on your map to meet Tess. Press <b>M</b> for the map.'), 4000);
  }
}
let markersDone = false;
function serviceMarkersOnce() { if (!markersDone) { serviceMarkers(); markersDone = true; } }

function newGame() {
  G.money = 500;
  G.save = { story: 0, relics: [], stunts: [] };
  G.dayTime = 9;
  player.weapons = { fists: true }; player.ammo = {}; player.clip = {}; player.current = 'fists';
  player.giveWeapon('pistol', 48);
  player.current = 'fists';
  G.pickups.reset(); G.pickups = new Pickups();
  G.missions.refreshStartMarkers();
}

function saveGame() {
  const data = {
    money: G.money, save: G.save, dayTime: G.dayTime, stats: G.stats,
    weapons: player.weapons, ammo: player.ammo, clip: player.clip, health: player.health, armor: player.armor,
  };
  try { localStorage.setItem(SAVE_KEY, JSON.stringify(data)); } catch (e) { /* storage full or blocked */ }
}
G.saveGame = saveGame;
function loadGame() {
  try {
    const d = JSON.parse(localStorage.getItem(SAVE_KEY));
    if (!d) return newGame();
    G.money = d.money; G.save = Object.assign({ story: 0, relics: [], stunts: [] }, d.save); G.dayTime = d.dayTime ?? 9;
    Object.assign(G.stats, d.stats || {});
    player.weapons = d.weapons || { fists: true }; player.ammo = d.ammo || {}; player.clip = d.clip || {};
    player.health = d.health ?? 100; player.armor = d.armor ?? 0;
    player.current = 'fists';
    G.pickups.reset(); G.pickups = new Pickups();
    G.missions.refreshStartMarkers();
  } catch (e) { newGame(); }
}

function openShop() {
  G.menuOpen = true;
  document.exitPointerLock?.();
  const list = $('shopList');
  list.innerHTML = '';
  const add = (label, price, fn, owned = '') => {
    const b = document.createElement('button');
    b.innerHTML = `<span>${label}</span><span class="price">${owned || formatMoney(price)}</span>`;
    b.onclick = () => {
      if (G.money < price) { G.audio.play('empty'); b.classList.add('nope'); setTimeout(() => b.classList.remove('nope'), 300); return; }
      G.money -= price; fn(); G.audio.play('cash'); openShop();
    };
    list.appendChild(b);
  };
  for (const id of ['pistol', 'smg', 'shotgun', 'rifle']) {
    const w = WEAPONS[id];
    if (!player.weapons[id]) add(`Buy ${w.name}`, w.price, () => player.giveWeapon(id, w.clip * 3));
    else add(`${w.name} ammo (+${w.ammoPack})`, w.ammoPrice, () => player.giveWeapon(id, w.ammoPack));
  }
  add('Body Armor', 500, () => { player.armor = 100; });
  add('First Aid Kit', 150, () => { player.health = 100; });
  $('shopMoney').textContent = formatMoney(G.money);
  $('shop').style.display = 'flex';
}
function closeMenus() {
  $('shop').style.display = 'none';
  $('cheats').style.display = 'none';
  $('settings').style.display = 'none';
  $('help').style.display = 'none';
  G.menuOpen = false;
  if (hud.mapOpen) hud.toggleMap(false);
  lockPointer();
}

function spawnNear(type) {
  const p = player.ped.pos;
  const fx = Math.sin(player.ped.heading), fz = Math.cos(player.ped.heading);
  if (player.vehicle) player.exitVehicle(true);
  const v = new Vehicle(type, p.x + fx * 5, p.z + fz * 5, player.ped.heading + Math.PI / 2, {});
  G.vehicles.push(v);
  hud.notify(`Spawned a ${v.spec.name}`);
}

const CHEATS = [
  ['Health & Armor', () => { player.health = 100; player.armor = 100; }],
  ['All Weapons + Ammo', () => { for (const id of ['pistol', 'smg', 'shotgun', 'rifle']) player.giveWeapon(id, 300); }],
  ['+ $10,000', () => { G.money += 10000; }],
  ['Clear Wanted Level', () => G.police.clear()],
  ['Raise Wanted Level', () => G.police.setWanted(G.police.wanted + 1)],
  ['Spawn Vortex GT', () => spawnNear('sports')],
  ['Spawn Stallion 77', () => spawnNear('muscle')],
  ['Spawn Interceptor', () => spawnNear('police')],
  ['Spawn Metro Cab', () => spawnNear('taxi')],
  ['Spawn Bramble XL', () => spawnNear('suv')],
  ['Skip 3 Hours', () => { G.dayTime = (G.dayTime + 3) % 24; }],
  ['Toggle Invincible', () => { G.godMode = !G.godMode; hud.notify('Invincible: ' + (G.godMode ? 'ON' : 'OFF')); }],
  ['Repair Vehicle', () => { if (player.vehicle) { player.vehicle.health = player.vehicle.spec.health; player.vehicle.burning = 0; } }],
  ['Skip Current Mission', () => { if (G.missions.active) G.missions.pass('Skipped'); }],
];
function openCheats() {
  G.menuOpen = true;
  $('pause').style.display = 'none';
  const list = $('cheatList');
  list.innerHTML = '';
  for (const [label, fn] of CHEATS) {
    const b = document.createElement('button');
    b.textContent = label;
    b.onclick = () => { fn(); G.audio.play('pickup'); hud.notify('Cheat activated: ' + label); };
    list.appendChild(b);
  }
  $('cheats').style.display = 'flex';
}
function openSettings() {
  G.menuOpen = true;
  $('pause').style.display = 'none';
  const s = G.settings;
  $('setShadows').checked = s.shadows;
  $('setDensity').value = s.density;
  $('setSens').value = s.sens * 1000;
  $('setInvert').checked = s.invertY;
  $('setVolume').value = s.volume;
  $('setRadio').value = s.radio;
  $('setDraw').value = s.drawDist;
  $('settings').style.display = 'flex';
}
function applySettings() {
  const s = G.settings;
  s.shadows = $('setShadows').checked;
  s.density = parseFloat($('setDensity').value);
  s.sens = parseFloat($('setSens').value) / 1000;
  s.invertY = $('setInvert').checked;
  s.volume = parseFloat($('setVolume').value);
  s.radio = parseFloat($('setRadio').value);
  s.drawDist = parseFloat($('setDraw').value);
  sun.castShadow = s.shadows;
  scene.fog.far = 650 * s.drawDist; scene.fog.near = 120 * s.drawDist;
  camera.far = Math.max(1200, 2000 * s.drawDist); camera.updateProjectionMatrix();
  if (G.audio) G.audio.setVolume();
  try { localStorage.setItem('portsolace_settings', JSON.stringify(s)); } catch (e) { /* ignore */ }
}
try { Object.assign(G.settings, JSON.parse(localStorage.getItem('portsolace_settings')) || {}); } catch (e) { /* ignore */ }

function wireUI() {
  $('btnNew').onclick = () => {
    if (localStorage.getItem(SAVE_KEY) && !confirm('Start a new game? Your saved progress will be overwritten when you next save.')) return;
    startGame(false);
  };
  $('btnContinue').onclick = () => startGame(true);
  $('btnHelpTitle').onclick = () => { $('help').style.display = 'flex'; };
  $('btnResume').onclick = () => { closeMenus(); };
  $('btnMap').onclick = () => { $('pause').style.display = 'none'; G.menuOpen = true; hud.toggleMap(true); };
  $('btnCheats').onclick = openCheats;
  $('btnSettings').onclick = openSettings;
  $('btnHelp').onclick = () => { G.menuOpen = true; $('pause').style.display = 'none'; $('help').style.display = 'flex'; };
  $('btnSave').onclick = () => { saveGame(); $('btnSave').textContent = 'Saved ✓'; setTimeout(() => ($('btnSave').textContent = 'Save Game'), 1200); };
  $('btnQuit').onclick = () => { saveGame(); location.reload(); };
  document.querySelectorAll('.closeMenu').forEach((b) => (b.onclick = () => {
    if (b.closest('#settings')) applySettings();
    if (!G.started) { $('help').style.display = 'none'; return; }
    closeMenus();
  }));
  $('clickToPlay').onclick = () => lockPointer();
  addEventListener('keydown', (e) => {
    if (!G.started) return;
    if (e.code === 'KeyM' && !G.menuOpen) {
      if (hud.mapOpen) { hud.toggleMap(false); lockPointer(); }
      else { hud.toggleMap(true); document.exitPointerLock?.(); }
    } else if (e.code === 'KeyP' || (e.code === 'Escape' && (G.menuOpen || hud.mapOpen))) {
      if (G.menuOpen || hud.mapOpen) closeMenus();
      else if (G.pointerLocked) setPaused(true);
    }
  });
  addEventListener('resize', () => {
    renderer.setSize(innerWidth, innerHeight);
    camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
  });
  if (matchMedia('(pointer: coarse)').matches) $('mobileWarn').style.display = 'block';
}

// ---------------- loop ----------------
const clock = new THREE.Clock();
let fpsT = performance.now(), frames = 0;
const perf = { update: 0, render: 0 };
G.perf = perf;
function loop() {
  requestAnimationFrame(loop);
  const dt = Math.min(clock.getDelta(), 0.05);
  frames++;
  const now = performance.now();
  if (now - fpsT > 1000) { $('fps').textContent = Math.round(frames * 1000 / (now - fpsT)) + ' fps'; frames = 0; fpsT = now; }
  if (!G.started) {
    // title screen: slow orbit over downtown
    const t = performance.now() * 0.00005;
    camera.position.set(Math.cos(t) * 260, 120, Math.sin(t) * 260);
    camera.lookAt(0, 30, 0);
    if (world) { updateDayNight(0); world.update(dt, G.night || 0); }
    renderer.render(scene, camera);
    return;
  }
  const mapPaused = hud.mapOpen;
  const t0 = performance.now();
  if (!G.paused && !mapPaused && !G.menuOpen) update(dt);
  else if (!G.pointerLocked) input.endFrame();
  const t1 = performance.now();
  renderer.render(scene, camera);
  const t2 = performance.now();
  perf.update = perf.update * 0.9 + (t1 - t0) * 0.1;
  perf.render = perf.render * 0.9 + (t2 - t1) * 0.1;
}
// Debug helper: advance the simulation without rendering (used for automated tests).
G.debugStep = (n = 30, dt = 1 / 30) => { for (let i = 0; i < n; i++) update(dt); };

function update(dt) {
  G.time += dt;
  updateDayNight(dt);
  player.update(dt);
  for (const v of G.vehicles.slice()) v.update(dt);
  resolveVehicleCollisions();
  for (const p of G.peds.slice()) p.update(dt);
  G.police.update(dt);
  G.missions.update(dt);
  G.pickups.update(dt);
  interactions(dt);
  G.fx.update(dt);
  spawnT -= dt;
  if (spawnT <= 0) { spawnT = 0.2; manageSpawns(); }
  cameraCtl.update(dt);
  // audio state
  let siren = 0;
  const cp = camera.position;
  for (const v of G.vehicles) if (v.siren && !v.destroyed) siren = Math.max(siren, 1 / (1 + cp.distanceTo(v.pos) / 25));
  const pv = player.vehicle;
  G.audio.update(dt, {
    engine: !!pv && !pv.destroyed && !pv.sunk, speed: pv ? pv.vf : 0, throttle: pv ? Math.abs(pv.input.throttle) : 0,
    siren, horn: !!pv && player.horn, inCar: !!pv,
    heli: G.police.heli ? 1 / (1 + cp.distanceTo(G.police.heli.pos) / 40) : 0,
  });
  hud.update(dt);
  input.endFrame();
}

wireUI();
applySettings();
boot().catch((e) => {
  console.error(e);
  $('loadMsg').textContent = 'Failed to start: ' + e.message;
});
void HALF; void roadC; void VTYPES; void formatMoney;
