// Fully procedural WebAudio: engine, weapons, sirens, horn, UI blips and
// original generated radio music (simple step-sequencer stations).
import { G } from './state.js';

export class Audio {
  constructor() {
    this.ctx = null;
    this.ok = false;
    this.station = 0;
    this.stations = [
      { name: 'Radio Off' },
      { name: 'Solace FM — Synth Pop', bpm: 112, root: 57, scale: [0, 2, 4, 7, 9], prog: [0, 5, 3, 4], wave: 'square', drums: 'four', seed: 3 },
      { name: 'Low Tide — Chill Beats', bpm: 84, root: 50, scale: [0, 3, 5, 7, 10], prog: [0, 3, 5, 4], wave: 'triangle', drums: 'boom', seed: 11 },
      { name: 'Neon 88 — Retro Wave', bpm: 124, root: 52, scale: [0, 2, 3, 7, 8], prog: [0, 6, 3, 5], wave: 'sawtooth', drums: 'four', seed: 27 },
      { name: 'Dustwater Country-ish', bpm: 100, root: 55, scale: [0, 2, 4, 7, 9], prog: [0, 3, 4, 0], wave: 'triangle', drums: 'train', seed: 41 },
    ];
  }

  init() {
    if (this.ctx) { this.ctx.resume(); return; }
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AC();
    } catch (e) { return; }
    const c = this.ctx;
    this.master = c.createGain(); this.master.gain.value = G.settings.volume; this.master.connect(c.destination);
    this.sfx = c.createGain(); this.sfx.gain.value = 1; this.sfx.connect(this.master);
    this.music = c.createGain(); this.music.gain.value = G.settings.radio; this.music.connect(this.master);
    // white-noise buffer
    const len = c.sampleRate;
    this.noise = c.createBuffer(1, len, c.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    // engine
    this.engOsc = c.createOscillator(); this.engOsc.type = 'sawtooth';
    this.engOsc2 = c.createOscillator(); this.engOsc2.type = 'square';
    this.engFilter = c.createBiquadFilter(); this.engFilter.type = 'lowpass'; this.engFilter.frequency.value = 400;
    this.engGain = c.createGain(); this.engGain.gain.value = 0;
    this.engOsc.connect(this.engFilter); this.engOsc2.connect(this.engFilter);
    this.engFilter.connect(this.engGain); this.engGain.connect(this.sfx);
    this.engOsc.start(); this.engOsc2.start();
    // siren
    this.sirenOsc = c.createOscillator(); this.sirenOsc.type = 'triangle';
    this.sirenGain = c.createGain(); this.sirenGain.gain.value = 0;
    this.sirenOsc.connect(this.sirenGain); this.sirenGain.connect(this.sfx);
    this.sirenOsc.start();
    // horn
    this.hornGain = c.createGain(); this.hornGain.gain.value = 0;
    const h1 = c.createOscillator(); h1.type = 'square'; h1.frequency.value = 392;
    const h2 = c.createOscillator(); h2.type = 'square'; h2.frequency.value = 494;
    const hf = c.createBiquadFilter(); hf.type = 'lowpass'; hf.frequency.value = 1400;
    h1.connect(hf); h2.connect(hf); hf.connect(this.hornGain); this.hornGain.connect(this.sfx);
    h1.start(); h2.start();
    // heli
    this.heliGain = c.createGain(); this.heliGain.gain.value = 0;
    const hn = c.createBufferSource(); hn.buffer = this.noise; hn.loop = true;
    const hlp = c.createBiquadFilter(); hlp.type = 'lowpass'; hlp.frequency.value = 300;
    this.heliLfo = c.createGain(); this.heliLfo.gain.value = 0;
    hn.connect(hlp); hlp.connect(this.heliLfo); this.heliLfo.connect(this.heliGain); this.heliGain.connect(this.sfx);
    const lfo = c.createOscillator(); lfo.frequency.value = 14; const lfoG = c.createGain(); lfoG.gain.value = 0.5;
    lfo.connect(lfoG); lfoG.connect(this.heliLfo.gain); this.heliLfo.gain.value = 0.5;
    lfo.start(); hn.start();
    this.ok = true;
    // radio scheduler
    this.step = 0; this.nextNote = c.currentTime + 0.1;
    setInterval(() => this.schedule(), 25);
  }

  setVolume() {
    if (!this.ok) return;
    this.master.gain.value = G.settings.volume;
    this.music.gain.value = G.settings.radio;
  }

  distGain(pos) {
    if (!pos || !G.camera) return 1;
    const d = G.camera.position.distanceTo(pos);
    return 1 / (1 + d / 12);
  }

  noiseBurst(dur, freq, gain, type = 'lowpass', q = 1) {
    const c = this.ctx, t = c.currentTime;
    const src = c.createBufferSource(); src.buffer = this.noise;
    src.playbackRate.value = 0.8 + Math.random() * 0.4;
    const f = c.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
    const g = c.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    src.connect(f); f.connect(g); g.connect(this.sfx);
    src.start(t, Math.random() * 0.5); src.stop(t + dur + 0.05);
  }

  tone(freq, dur, gain, type = 'sine', when = 0, slide = 0) {
    const c = this.ctx, t = c.currentTime + when;
    const o = c.createOscillator(); o.type = type; o.frequency.setValueAtTime(freq, t);
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(20, freq * slide), t + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g); g.connect(this.sfx);
    o.start(t); o.stop(t + dur + 0.05);
  }

  play(name, pos) {
    if (!this.ok) return;
    const v = this.distGain(pos);
    if (v < 0.02) return;
    switch (name) {
      case 'pistol': this.noiseBurst(0.18, 2500, 0.9 * v); this.tone(160, 0.12, 0.5 * v, 'sine', 0, 0.4); break;
      case 'smg': this.noiseBurst(0.1, 3200, 0.6 * v); this.tone(200, 0.07, 0.3 * v, 'sine', 0, 0.5); break;
      case 'rifle': this.noiseBurst(0.16, 2800, 0.8 * v); this.tone(130, 0.12, 0.5 * v, 'sine', 0, 0.4); break;
      case 'shotgun': this.noiseBurst(0.4, 1400, 1.1 * v); this.tone(90, 0.25, 0.7 * v, 'sine', 0, 0.4); break;
      case 'punch': this.tone(110, 0.09, 0.6 * v, 'sine', 0, 0.5); this.noiseBurst(0.05, 900, 0.3 * v); break;
      case 'swing': this.noiseBurst(0.12, 1800, 0.12 * v, 'bandpass', 2); break;
      case 'hit': this.noiseBurst(0.06, 1200, 0.4 * v, 'bandpass', 3); break;
      case 'crash': this.noiseBurst(0.35, 700, 0.9 * v); this.tone(70, 0.3, 0.5 * v, 'square', 0, 0.5); break;
      case 'explosion': this.noiseBurst(1.8, 500, 1.4 * v); this.tone(55, 1.2, 0.9 * v, 'sine', 0, 0.3); break;
      case 'reload': this.tone(900, 0.04, 0.2 * v, 'square'); this.tone(600, 0.05, 0.2 * v, 'square', 0.15); break;
      case 'empty': this.tone(1200, 0.03, 0.15 * v, 'square'); break;
      case 'door': this.tone(180, 0.1, 0.3 * v, 'triangle', 0, 0.7); break;
      case 'pickup': [660, 880, 1320].forEach((f, i) => this.tone(f, 0.12, 0.2, 'square', i * 0.06)); break;
      case 'cash': [1320, 1760].forEach((f, i) => this.tone(f, 0.1, 0.15, 'triangle', i * 0.05)); break;
      case 'checkpoint': [880, 1175].forEach((f, i) => this.tone(f, 0.15, 0.25, 'triangle', i * 0.08)); break;
      case 'passed': [523, 659, 784, 1046, 784, 1046].forEach((f, i) => this.tone(f, 0.3, 0.22, 'triangle', i * 0.13)); break;
      case 'failed': [392, 330, 262].forEach((f, i) => this.tone(f, 0.4, 0.25, 'sawtooth', i * 0.22)); break;
      case 'wanted': [700, 500].forEach((f, i) => this.tone(f, 0.15, 0.2, 'square', i * 0.15)); break;
      case 'splash': this.noiseBurst(0.6, 900, 0.7 * v); break;
      case 'blip': this.tone(1000, 0.05, 0.12, 'square'); break;
      case 'death': this.tone(220, 1.6, 0.4, 'sawtooth', 0, 0.25); break;
    }
  }

  // Called every frame
  update(dt, st) {
    if (!this.ok) return;
    const t = this.ctx.currentTime;
    // engine
    if (st.engine) {
      const spd = Math.abs(st.speed);
      const gear = Math.min(5, Math.floor(spd / 9));
      const rpm = 0.25 + ((spd - gear * 9) / 9) * 0.75;
      const f = 38 + rpm * 70 + gear * 6 + st.throttle * 10;
      this.engOsc.frequency.setTargetAtTime(f, t, 0.05);
      this.engOsc2.frequency.setTargetAtTime(f * 0.5, t, 0.05);
      this.engFilter.frequency.setTargetAtTime(300 + rpm * 900 + st.throttle * 500, t, 0.05);
      this.engGain.gain.setTargetAtTime(0.09 + st.throttle * 0.05, t, 0.1);
    } else this.engGain.gain.setTargetAtTime(0, t, 0.1);
    // siren
    if (st.siren > 0.01) {
      const ph = (G.time * 0.55) % 1;
      this.sirenOsc.frequency.setTargetAtTime(ph < 0.5 ? 650 + ph * 1300 : 1300 - (ph - 0.5) * 1300, t, 0.03);
    }
    this.sirenGain.gain.setTargetAtTime(st.siren * 0.12, t, 0.1);
    this.hornGain.gain.setTargetAtTime(st.horn ? 0.12 : 0, t, 0.02);
    this.heliGain.gain.setTargetAtTime(st.heli * 0.8, t, 0.2);
    this.music.gain.setTargetAtTime(st.inCar && this.station > 0 ? G.settings.radio : 0, t, 0.3);
  }

  nextStation() {
    this.station = (this.station + 1) % this.stations.length;
    return this.stations[this.station].name;
  }

  // ---------- radio sequencer ----------
  schedule() {
    if (!this.ok) return;
    const c = this.ctx;
    const st = this.stations[this.station];
    if (!st.bpm) { this.nextNote = c.currentTime + 0.05; return; }
    const stepDur = 60 / st.bpm / 4;
    while (this.nextNote < c.currentTime + 0.12) {
      this.playStep(st, this.step, this.nextNote, stepDur);
      this.nextNote += stepDur;
      this.step++;
    }
  }

  musicNote(freq, t, dur, gain, type, filt = 2000) {
    const c = this.ctx;
    const o = c.createOscillator(); o.type = type; o.frequency.value = freq;
    const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = filt;
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(f); f.connect(g); g.connect(this.music);
    o.start(t); o.stop(t + dur + 0.05);
  }
  drum(kind, t) {
    const c = this.ctx;
    if (kind === 'kick') {
      const o = c.createOscillator(); o.frequency.setValueAtTime(140, t); o.frequency.exponentialRampToValueAtTime(40, t + 0.15);
      const g = c.createGain(); g.gain.setValueAtTime(0.8, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.25);
      o.connect(g); g.connect(this.music); o.start(t); o.stop(t + 0.3);
    } else {
      const src = c.createBufferSource(); src.buffer = this.noise;
      const f = c.createBiquadFilter();
      f.type = kind === 'hat' ? 'highpass' : 'bandpass'; f.frequency.value = kind === 'hat' ? 7000 : 1800;
      const g = c.createGain(); const dur = kind === 'hat' ? 0.04 : 0.15;
      g.gain.setValueAtTime(kind === 'hat' ? 0.15 : 0.45, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
      src.connect(f); f.connect(g); g.connect(this.music); src.start(t, Math.random() * 0.5); src.stop(t + dur + 0.02);
    }
  }
  playStep(st, step, t, sd) {
    const s16 = step % 16, bar = Math.floor(step / 16);
    const chordDeg = st.prog[bar % st.prog.length];
    const midi = (m) => 440 * Math.pow(2, (m - 69) / 12);
    const scaleNote = (deg, oct = 0) => {
      const L = st.scale.length;
      const o = Math.floor(deg / L), i = ((deg % L) + L) % L;
      return st.root + st.scale[i] + 12 * (o + oct);
    };
    // drums
    if (st.drums === 'four') {
      if (s16 % 4 === 0) this.drum('kick', t);
      if (s16 % 8 === 4) this.drum('snare', t);
      if (s16 % 2 === 1) this.drum('hat', t);
    } else if (st.drums === 'boom') {
      if (s16 === 0 || s16 === 10) this.drum('kick', t);
      if (s16 === 4 || s16 === 12) this.drum('snare', t);
      if (s16 % 2 === 0) this.drum('hat', t);
    } else {
      if (s16 % 8 === 0) this.drum('kick', t);
      if (s16 % 4 === 2) this.drum('snare', t);
      this.drum('hat', t);
    }
    // bass
    if (s16 % 4 === 0 || (st.drums === 'four' && s16 % 4 === 2)) this.musicNote(midi(scaleNote(chordDeg, -1)), t, sd * 1.8, 0.22, 'triangle', 600);
    // pad chord on bar start
    if (s16 === 0) [0, 2, 4].forEach((k) => this.musicNote(midi(scaleNote(chordDeg + k)), t, sd * 15, 0.045, 'sine', 1500));
    // melody: deterministic pseudo-random from seed
    const h = Math.sin((step % 64) * 12.9898 + st.seed * 78.233) * 43758.5453;
    const r = h - Math.floor(h);
    if (s16 % 2 === 0 && r < 0.55) {
      const deg = chordDeg + Math.floor(r * 10) - 2;
      this.musicNote(midi(scaleNote(deg, 1)), t, sd * (r < 0.2 ? 3 : 1.6), 0.07, st.wave, 2400);
    }
  }
}
