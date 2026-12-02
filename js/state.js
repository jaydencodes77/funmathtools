// Global game state shared across modules. main.js fills it in.
export const G = {
  scene: null,
  camera: null,
  renderer: null,
  world: null,
  player: null,
  input: null,
  hud: null,
  audio: null,
  fx: null,
  police: null,
  missions: null,
  pickups: null,
  vehicles: [],
  peds: [],
  time: 0,          // seconds since start (real game time, pauses with game)
  dayTime: 9.0,     // in-game hour 0-24
  timeScale: 1,     // minutes of game time per real second (x/60 hrs)
  paused: true,
  started: false,
  menuOpen: false,
  money: 0,
  shake: 0,
  stats: { kills: 0, copsKilled: 0, carsStolen: 0, stunts: 0, distance: 0 },
  save: { story: 0, relics: [], stunts: [] },
  settings: {
    shadows: true,
    density: 1,       // traffic/ped multiplier
    sens: 0.0024,
    invertY: false,
    volume: 0.7,
    radio: 0.45,
    drawDist: 1,
  },
};
