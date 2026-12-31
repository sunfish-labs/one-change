// Boot, game loop, input, HUD.
import { buildRoad, createRun, HZ } from './sim.js';
import { FAULTS, setupFor, faultIndex } from './faults.js';
import { createView } from './view.js';

const $ = id => document.getElementById(id);
const pad = $('pad'), MAX_TICKS = 45 * HZ;   // the sim ends a run at 45 s
const stats = window.__stats = { fps: 0, minFps: 0, drawCalls: 0, firstFrameMs: 0, firstSteerMs: 0 };

export const recording = { steer: new Int8Array(MAX_TICKS), brake: new Uint8Array(MAX_TICKS), n: 0 };

// ---------- input ----------
const pointers = new Set(), keys = new Set();
let steerId = null, startX = 0, touchSteer = 0, keySteer = 0, finishedAt = 0;
let run, view, newRun;

function release(e) {
  pointers.delete(e.pointerId);
  if (e.pointerId === steerId) { steerId = null; touchSteer = 0; }
}
function releaseAll() { pointers.clear(); keys.clear(); steerId = null; touchSteer = 0; keySteer = 0; }

pad.addEventListener('pointerdown', e => {
  if (run && run.finished) {
    if (performance.now() - finishedAt > 400) restart();   // a late brake tap must not hide the time
    return;
  }
  pad.setPointerCapture(e.pointerId);
  pointers.add(e.pointerId);
  if (steerId === null) { steerId = e.pointerId; startX = e.clientX; }
});
pad.addEventListener('pointermove', e => {
  if (e.pointerId !== steerId) return;
  const u = Math.max(-1, Math.min(1, (e.clientX - startX) / (0.22 * window.innerWidth)));
  touchSteer = Math.round(-u * 127) || 0;                  // drag left = positive = left
});
for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) pad.addEventListener(type, release);
for (const type of ['touchstart', 'touchmove', 'gesturestart', 'contextmenu'])
  document.addEventListener(type, e => e.preventDefault(), { passive: false });

const LEFT = ['ArrowLeft', 'KeyA'], RIGHT = ['ArrowRight', 'KeyD'], BRAKE = ['Space', 'ArrowDown'];
const held = codes => codes.some(c => keys.has(c));
window.addEventListener('keydown', e => {
  if ([...LEFT, ...RIGHT, ...BRAKE].includes(e.code)) { keys.add(e.code); e.preventDefault(); }
});
window.addEventListener('keyup', e => keys.delete(e.code));
window.addEventListener('blur', releaseAll);

// ---------- loop ----------
function tick() {
  const want = (held(LEFT) ? 127 : 0) - (held(RIGHT) ? 127 : 0), rate = 127 / (0.15 * HZ);
  keySteer += Math.max(-rate, Math.min(rate, want - keySteer));
  const steer = steerId !== null ? touchSteer : Math.round(keySteer) || 0;
  const brake = pointers.size > (steerId !== null ? 1 : 0) || held(BRAKE);
  if (steer && !stats.firstSteerMs) stats.firstSteerMs = Math.round(performance.now());
  recording.steer[recording.n] = steer;
  recording.brake[recording.n] = brake ? 1 : 0;
  recording.n++;
  run.step(steer, brake);
}

function restart() {
  run = newRun();
  recording.n = 0;
  releaseAll();
  view.reset();
  $('end').hidden = true;
}

let last = 0, acc = 0, frames = 0, span = 0, slow = 0, shownSteer = 0, resets = 0;

function frame(now) {
  requestAnimationFrame(frame);
  const raw = last ? Math.max(0, (now - last) / 1000) : 0, dt = Math.min(raw, 0.1);
  last = now;

  if (!run.finished) {
    acc += dt;
    const n = Math.floor(acc * HZ);
    acc -= n / HZ;
    for (let i = 0; i < n && !run.finished; i++) tick();
    if (run.finished) {
      finishedAt = performance.now();
      acc = 0;
      releaseAll();
      $('time').textContent = (run.finishTick / HZ).toFixed(2);
      $('dbg').textContent = `${stats.fps} fps, lowest ${stats.minFps} · ${stats.drawCalls} draws · first frame ${(stats.firstFrameMs / 1000).toFixed(1)} s · first steer ${(stats.firstSteerMs / 1000).toFixed(1)} s`;
      $('end').hidden = false;
    }
  }

  if (run.resets !== resets) { resets = run.resets; view.reset(); }   // the car was put back on the road: snap the camera
  view.render(run, dt);
  if (!stats.firstFrameMs) stats.firstFrameMs = Math.round(performance.now());
  stats.drawCalls = view.drawCalls();

  $('speed').textContent = Math.round(run.vx * 3.6) + ' km/h';
  $('clock').textContent = (run.tick / HZ).toFixed(1) + ' s';
  const steer = recording.n ? recording.steer[recording.n - 1] : 0;
  if (steer !== shownSteer) { shownSteer = steer; $('dot').style.left = 50 - steer / 127 * 50 + '%'; }

  // frame rate over 1 s windows; stalls (tab hidden, app switch) do not count
  if (raw > 0 && raw <= 0.1) { frames++; span += raw; }
  if (span >= 1) {
    stats.fps = Math.round(frames / span);
    stats.minFps = stats.minFps ? Math.min(stats.minFps, stats.fps) : stats.fps;
    slow = stats.fps < 50 ? slow + span : 0;
    if (slow >= 2) { view.lowerResolution(); slow = 0; }
    frames = 0; span = 0;
  }
}

async function boot() {
  const res = await fetch('data/curves.json');
  if (!res.ok) throw new Error('curves.json: ' + res.status);
  const curves = await res.json();
  const road = buildRoad();
  const params = new URLSearchParams(location.search), fix = params.get('fix');
  const fault = FAULTS[faultIndex(Date.now(), params.get('d'))] || FAULTS[faultIndex(Date.now())];
  newRun = () => createRun(road, curves, fix === 'good' ? {} : setupFor(fault, fix));
  view = createView($('view'), road);
  run = newRun();
  requestAnimationFrame(frame);
}

boot().catch(err => {
  console.error(err);
  $('time').textContent = '';
  $('again').textContent = 'Could not start. Reload the page.';
  $('end').hidden = false;
});
