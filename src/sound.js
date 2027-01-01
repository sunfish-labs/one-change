// Sound, made in the browser: no files. Every sound follows something the player can already see, so the game
// reads the same with the phone on silent. Nothing here feeds back into the run.
import { roadHeight } from './sim.js';

// The slide and bump-stop rules. The skid marks and sparks in view.js use these same ones, so a sound never
// disagrees with the picture, and a fixed car can never sound worse than it looks.
export const GRIND = 16;
export const slipping = run => run.vx > 3 && Math.abs(run.vy) / Math.max(run.vx, 4) > 0.18;
// True while the car keeps landing on its bump stops; one landing is not enough. mem: { stops, grind }.
export function grinding(mem, run, dt) {
  const hit = Math.max(0, run.stops - mem.stops);
  mem.stops = run.stops;
  mem.grind = mem.grind * Math.exp(-dt / 0.2) + hit;
  return hit > 0 && mem.grind > GRIND;
}

// What each voice should do this frame: engine in Hz, the rest 0 to 1. mem: { stops, grind, high }.
export function levels(run, mem, dt) {
  const moving = run.vx > 3, allOff = run.off.every(Boolean);
  const slide = Math.abs(run.vy) / Math.max(run.vx, 4);
  const high = roadHeight(run.s, run.d) > 0.02, thump = moving && high && !mem.high;   // the front of a plank or a ripple
  mem.high = high;
  return {
    engine: 90 + 6 * Math.max(0, run.vx),
    squeal: slipping(run) && !allOff ? Math.min(1, 0.3 + (slide - 0.18) / 0.2) : 0,   // tires only squeal on the road
    rumble: moving && run.off.some(Boolean) ? Math.min(1, run.vx / 20) : 0,
    scrape: grinding(mem, run, dt) ? 1 : 0,
    thump
  };
}

const STARS = [523, 659, 784];   // one rising note per star

export function createSound() {
  const AC = typeof window !== 'undefined' && (window.AudioContext || window.webkitAudioContext);
  const mem = { stops: 0, grind: 0, high: false };
  let ctx = null, v = null, on = true, ranAt = 0;
  const live = () => on && ctx && ctx.state === 'running';

  function build() {
    ctx = new AC();
    const out = ctx.createGain();
    out.gain.value = 0.7; out.connect(ctx.destination);
    const noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate), data = noise.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    // a looping hiss through one filter; returns its volume
    const hiss = (type, freq, q) => {
      const src = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
      src.buffer = noise; src.loop = true; f.type = type; f.frequency.value = freq; f.Q.value = q; g.gain.value = 0;
      src.connect(f); f.connect(g); g.connect(out); src.start();
      return g.gain;
    };
    const osc = ctx.createOscillator(), low = ctx.createBiquadFilter(), g = ctx.createGain();
    osc.type = 'sawtooth'; low.type = 'lowpass'; low.frequency.value = 1100; g.gain.value = 0;
    osc.connect(low); low.connect(g); g.connect(out); osc.start();
    v = { out, pitch: osc.frequency, engine: g.gain, squeal: hiss('bandpass', 1700, 9), rumble: hiss('lowpass', 320, 0.7), scrape: hiss('highpass', 3500, 0.7) };
  }

  // iOS only lets sound start from a touch, and sometimes only when the finger lifts: main.js calls this on both.
  function unlock() {
    if (!on || !AC) return;
    if (!ctx) build();
    const ran = () => { if (!ranAt) ranAt = performance.now(); };
    if (ctx.state === 'running') return ran();
    const p = ctx.resume();
    if (p && p.then) p.then(ran, () => {});
  }

  function note(freq, at, len, type, vol, to = freq) {
    const o = ctx.createOscillator(), g = ctx.createGain(), t = ctx.currentTime + at;
    o.type = type; o.frequency.setValueAtTime(freq, t);
    if (to !== freq) o.frequency.exponentialRampToValueAtTime(to, t + len);
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + len);
    o.connect(g); g.connect(v.out); o.start(t); o.stop(t + len + 0.02);
  }

  function play(name, stars = 0) {
    if (!live()) return;
    if (name === 'thump') note(190, 0, 0.11, 'triangle', 0.4, 70);
    if (name === 'pick') { note(520, 0, 0.07, 'square', 0.07); note(780, 0.07, 0.1, 'square', 0.07); }
    if (name === 'fixed') for (let i = 0; i < stars; i++) note(STARS[i], 0.15 + i * 0.12, 0.3, 'triangle', 0.2);   // in step with the stars popping in
    if (name === 'notFixed') { note(220, 0.1, 0.22, 'sawtooth', 0.09, 170); note(165, 0.32, 0.4, 'sawtooth', 0.09, 110); }
  }

  // The engine and tire sounds are left running between frames, so anything that stops the frames must call this.
  function quiet() {
    if (!v) return;
    for (const k of ['engine', 'squeal', 'rumble', 'scrape']) { v[k].cancelScheduledValues(ctx.currentTime); v[k].setTargetAtTime(0, ctx.currentTime, 0.04); }
  }
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => { if (document.hidden) quiet(); });

  return {
    unlock, play, quiet,
    // once a frame while driving
    drive(run, dt) {
      const l = levels(run, mem, dt);   // every frame, so the memory follows the run even while silent
      if (!live()) return;
      const t = ctx.currentTime;
      v.pitch.setTargetAtTime(l.engine, t, 0.06);
      v.engine.setTargetAtTime(0.06, t, 0.1);
      v.squeal.setTargetAtTime(0.16 * l.squeal, t, 0.04);
      v.rumble.setTargetAtTime(0.4 * l.rumble, t, 0.06);
      v.scrape.setTargetAtTime(0.2 * l.scrape, t, l.scrape ? 0.01 : 0.12);
      if (l.thump) play('thump');
    },
    toggle() { on = !on; if (on) unlock(); else quiet(); return on; },
    // for the numbers screen: did the phone let sound start, and when
    status: () => !AC ? 'not supported' : !on ? 'muted' : !ctx ? 'not started (no touch yet)' : ctx.state + (ranAt ? ` since ${(ranAt / 1000).toFixed(1)} s` : '')
  };
}
