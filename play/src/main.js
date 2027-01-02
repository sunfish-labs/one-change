// Boot, game loop, input, and the order of screens: drive -> question -> change -> drive -> result.
import { buildRoad, createRun, driverSteer, racingLine, HZ } from './sim.js';
import { FAULTS, RIVALS, RIVAL_LEAD, setupFor, faultIndex, driveEnds } from './faults.js';
import { selfTest, EXPECTED } from './selftest.js';
import { createView } from './view.js';
import * as ui from './ui.js';
import { lockedStars, nextStreak, resultLine, rivalText, shareText, starRow, verdict } from './text.js';
import { log, events, checkReturn, id as visitId, visit, isLocal } from './log.js';
import { createSound } from './sound.js';
import { SOUND, LOOKS } from './config.js';

const $ = id => document.getElementById(id);
const pad = $('pad'), MAX_TICKS = 45 * HZ;   // the sim ends a run at 45 s
const stats = window.__stats = { fps: 0, minFps: 0, drawCalls: 0, firstFrameMs: 0, firstSteerMs: 0, capped: false };

const sound = createSound();
// Sound may only start from a touch or a key, and on iOS sometimes only when the finger lifts.
// On an iPhone a drag does not count: only a plain tap starts it (checked in the simulator).
if (SOUND) for (const type of ['pointerdown', 'pointerup', 'touchend', 'keydown']) window.addEventListener(type, sound.unlock, true);
$('mute').hidden = !SOUND;
$('mute').onclick = () => $('mute').classList.toggle('muted', !sound.toggle());

const newRecording = () => ({ steer: new Int8Array(MAX_TICKS), brake: new Uint8Array(MAX_TICKS), n: 0 });

// ---------- input ----------
const pointers = new Set(), keys = new Set();
let steerId = null, startX = 0, touchSteer = 0, keySteer = 0;
let run, view, road, curves, fault, faultNo, carDay, clipEnd = 0;
const params = new URLSearchParams(location.search);
const auto = isLocal() && params.has('auto'), all = params.has('all');   // ?all: one link for every car; ?auto is local only
visit.link = all ? 'all' : params.has('d') ? 'd' : 'day';
visit.src = (params.get('s') || '').toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 16);
visit.build = location.pathname.split('/').slice(0, -1).filter(Boolean).slice(-2).join('/').toLowerCase().replace(/[^a-z0-9./-]/g, '').slice(0, 16);
let state = 'drive', recording, setup;
let first = null;      // the first broken run { setup, rec, ticks }: never overwritten
let best = null;       // quickest run of the fixed car, in ticks
let ghost = null, part = null, changeT = 0, sessionOpen = false, resultSeen = false;
const tried = [];      // part ids, in the order tried
const played = [];     // one entry per run, for the session screen: which car, and how it went
let carName = 'broken';
let solve = null;      // the first solve: { stars, changes, ticks }
let rival, line;       // the ghost to race and the line the rivals drive
let losses = 0;        // races lost in a row to the rival now on the road
let level = 0;         // which rival the next drive races; each car starts at the first and it never goes down
const rivalTicks = []; // each level's finish time on the player's clock, which never changes
// Worked out when the first drive ends, not at the start: three whole laps of sums the opening does not need,
// and doing them mid-drive would drop frames.
function rivalPaces() {
  for (let n = rivalTicks.length; n < RIVALS.length; n++) {
    const pace = createRun(road, curves, RIVALS[n]);
    while (!pace.finished) stepRival(pace);
    rivalTicks.push(pace.finishTick - RIVAL_LEAD);   // on the player's clock
  }
}
const solved = new Set();   // fault ids solved in this visit

const stepRival = r => { if (!r.finished) r.step(driverSteer(line, r), false); };
const newRival = () => { const r = createRun(road, curves, RIVALS[level]); for (let i = 0; i < RIVAL_LEAD; i++) stepRival(r); return r; };   // it starts up the road

function release(e) {
  pointers.delete(e.pointerId);
  if (e.pointerId === steerId) { steerId = null; touchSteer = 0; }
}
function releaseAll() { pointers.clear(); keys.clear(); steerId = null; touchSteer = 0; keySteer = 0; }

pad.addEventListener('pointerdown', e => {
  // on the question screen a tap on a glowing part counts as a tap on its label
  if (state === 'question') {
    const near = view.partAt(e.clientX, e.clientY, fault.parts.filter(p => !tried.includes(p.id)).map(p => p.mesh));
    if (near) ui.nudge(near);
    return;
  }
  if (!run || run.finished) return;
  pad.setPointerCapture(e.pointerId);
  pointers.add(e.pointerId);
  if (steerId === null) { steerId = e.pointerId; startX = e.clientX; }
});
pad.addEventListener('pointermove', e => {
  // A thumb that was already down when the drive began (the page was still loading, or a new drive started under
  // it) steers from where it is now. Without this, "Drag to steer" did nothing until the thumb lifted.
  if (steerId === null && !pointers.size && e.buttons && state === 'drive' && run && !run.finished) {
    steerId = e.pointerId; startX = e.clientX; pointers.add(e.pointerId);
  }
  if (e.pointerId !== steerId) return;
  const u = Math.max(-1, Math.min(1, (e.clientX - startX) / (0.22 * window.innerWidth)));
  touchSteer = Math.round(-u * 127) || 0;                  // drag left = positive = left
});
for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) pad.addEventListener(type, release);
// The overlay keeps its native taps, typing and scrolling; everywhere else the page is pinned.
const inUi = e => !!(e.target.closest && e.target.closest('#ui'));
for (const type of ['touchstart', 'touchmove', 'gesturestart', 'contextmenu'])
  document.addEventListener(type, e => { if (type === 'gesturestart' || !inUi(e)) e.preventDefault(); }, { passive: false });

const LEFT = ['ArrowLeft', 'KeyA'], RIGHT = ['ArrowRight', 'KeyD'], BRAKE = ['Space', 'ArrowDown', 'KeyS'];
const held = codes => codes.some(c => keys.has(c));
window.addEventListener('keydown', e => {
  if (!inUi(e) && [...LEFT, ...RIGHT, ...BRAKE].includes(e.code)) { keys.add(e.code); e.preventDefault(); }
  // the rest of the game by keyboard: 1, 2 or 3 picks a part, Enter presses the main button
  if (e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
  if (state === 'question' && /^(Digit|Numpad)[1-3]$/.test(e.code)) ui.pressKey(e.code.slice(-1));
  if (state === 'result' && e.code === 'Enter' && !sessionOpen && !/^(INPUT|BUTTON|A)$/.test(e.target.tagName)) ui.pressMain();
});
window.addEventListener('keyup', e => keys.delete(e.code));
window.addEventListener('blur', releaseAll);

// ---------- loop ----------
let braking = false;   // for the rear light
function tick() {
  const want = (held(LEFT) ? 127 : 0) - (held(RIGHT) ? 127 : 0), rate = 127 / (0.15 * HZ);
  keySteer += Math.max(-rate, Math.min(rate, want - keySteer));
  // ?auto lets the test driver steer, so the whole loop can be checked without a thumb
  const steer = auto ? driverSteer(road, run) : steerId !== null ? touchSteer : Math.round(keySteer) || 0;
  const brake = pointers.size > (steerId !== null ? 1 : 0) || held(BRAKE);
  braking = brake;
  if (steer && !stats.firstSteerMs) {
    stats.firstSteerMs = Math.round(performance.now());
    log('first_steer', `${((stats.firstSteerMs - stats.firstFrameMs) / 1000).toFixed(1)} s after first frame`);
  }
  const runInfo = played[played.length - 1];
  if (steer && runInfo.steerAt === undefined) { runInfo.steerAt = run.tick / HZ; ui.tipGo(); }
  recording.steer[recording.n] = steer;
  recording.brake[recording.n] = brake ? 1 : 0;
  recording.n++;
  run.step(steer, brake);
  stepRival(rival);
  if (ghost && ghost.tick < first.rec.n) ghost.step(first.rec.steer[ghost.tick], first.rec.brake[ghost.tick] === 1);
}

// ---------- screens ----------
function enter(next) {
  state = next;
  if (next !== 'drive') sound.quiet();   // no frame will turn the engine down once driving stops
  releaseAll();
  ui.changed();
  document.body.classList.toggle('driving', next === 'drive');
}

function setLevel(n) {
  level = n;
  losses = 0;
  view.setRivalLevel && view.setRivalLevel(level);
}

// Everything that belongs to one car. The session list and the solved set last the whole visit.
function loadCar(index) {
  fault = FAULTS[index];
  faultNo = index + 1;
  first = best = solve = ghost = part = null;
  carName = 'broken';
  tried.length = 0;
  visit.car = fault.id;
  visit.picks = visit.stars = '';
  setLevel(0);
  view.setLook(index);   // each car has its own paint and sky
}

function nextCar() {
  loadCar(faultNo % FAULTS.length);
  log('next_car', fault.id);
  drive(setupFor(fault, null));
}

function drive(runSetup) {
  setup = runSetup;
  run = createRun(road, curves, setup);
  recording = newRecording();
  ghost = first ? createRun(road, curves, first.setup) : null;
  rival = newRival();
  played.push({ fault: fault.id, car: part ? part.id : carName, resets: 0 });
  ui.clear();
  // What this drive is for, said once over the road. The car is already rolling: there is no page to get past.
  const steerHint = matchMedia('(pointer: coarse)').matches ? 'Drag to steer.' : 'Arrow keys steer, Space brakes.';
  if (!first) ui.tip('This car is broken.', `${steerHint} Then fix one part.`, true);
  else if (state === 'change') ui.tip(`${part.label}: changed.`, 'Beat your ghost and the yellow car.');
  else ui.tip(`Rival ${level + 1} of ${RIVALS.length}`, ['The yellow car.', 'A faster one: the orange car.', 'The fastest: the red car.'][level]);
  $('gap').style.setProperty('--rival', ['#ffd24a', '#ff8f2e', '#ff4a3d'][level]);   // the colors view.js gives the rivals
  view.reset();
  acc = 0; resets = 0;
  enter('drive');
}

function ask() {
  enter('question');
  ui.showQuestion(fault, tried, chosen => {
    part = chosen;
    sound.play('pick');
    tried.push(part.id);
    visit.picks = tried.join(',');
    log('change_made', tried.length);
    ui.choose(part.id);
    changeT = 0;
    enter('change');
  });
  view.ask(run, fault.parts.map(p => p.mesh));
}

// Stars are locked for the day. ?d= and ?all pages are test links: they neither read nor write.
function dayStars(changes) {
  const test = params.has('d') || all, key = 'oc_stars_' + Math.floor(Date.now() / 86400000);
  let stored = null;
  try { if (!test) stored = localStorage.getItem(key); } catch (err) {}
  const stars = lockedStars(stored, changes);
  try { if (!test) localStorage.setItem(key, stars); } catch (err) {}  // in-app browsers may block storage
  return stars;
}

// Test links, and browsers that block storage, get 0, which shows nothing.
function dayStreak() {
  if (params.has('d') || all) return 0;
  try {
    const streak = nextStreak(localStorage.getItem('oc_streak'), Math.floor(Date.now() / 86400000));
    localStorage.setItem('oc_streak', JSON.stringify(streak));
    return streak.n;
  } catch (err) { return 0; }
}

function finish() {
  const runInfo = played[played.length - 1];
  runInfo.stars = 0;
  rivalPaces();
  const raced = level, paceTicks = rivalTicks[raced];
  runInfo.rival = run.finished ? rivalText(run.finishTick, paceTicks, raced) : '';   // a drive that was ended early has no lap time
  if (!first) {
    first = { setup, rec: recording, ticks: run.tick };
    log('run_finished');
    ask();
    return;
  }
  enter('result');
  resultSeen = true;
  const prevBest = best;
  if (part.right) {
    if (best === null) {
      log('solved');
      solve = { stars: dayStars(tried.length), changes: tried.length, ticks: run.finishTick, streak: dayStreak() };
      visit.stars = String(solve.stars);
    }
    solved.add(fault.id);
    runInfo.stars = solve.stars;
    if (best === null || run.finishTick < best) best = run.finishTick;
  }
  const result = verdict({ right: part.right, changes: tried.length, ticks: run.finishTick, prevBest, rivalTicks: paceTicks, level: raced, stars: solve ? solve.stars : undefined });
  if (result.head !== 'No faster') sound.play(part.right ? 'fixed' : 'notFixed', result.stars);
  const unlocked = part.right && run.finishTick < paceTicks && raced < RIVALS.length - 1;
  // Where a visit tends to end: the last rival is beaten, or the same one has won twice running.
  const won = part.right && run.finishTick < paceTicks, ladderDone = won && raced === RIVALS.length - 1;
  if (part.right) { losses = won ? 0 : losses + 1; if (!won) log('rival_lost', raced + 1); }
  if (ladderDone) log('ladder_done');
  if (unlocked) { setLevel(raced + 1); log('rival_up', level + 1); }
  ui.showResult({
    fault, part,
    ...result,
    streak: part.right ? solve.streak : 0,
    carDay: part.right && !params.has('d') && !all ? carDay : null,   // null: no next-car line
    nextName: LOOKS[faultIndex((carDay + 1) * 86400000) % LOOKS.length].name,   // tomorrow's car by its paint, a true teaser
    clip: { road, curves, fault, first, attempt: { setup, rec: recording }, paint: '#' + LOOKS[(faultNo - 1) % LOOKS.length].paint.toString(16).padStart(6, '0'), text: part.right ? `Fixed ${starRow(result.stars)}` : 'Not fixed' },
    filename: `one-change-${faultNo}`,
    copyText: part.right ? shareText(resultLine(faultNo, solve.stars, run.finishTick, paceTicks, raced), fault.share, location.origin + location.pathname) : '',   // the result line is for a solve
    onTry: ask,
    onAgain: () => { log('played_again'); drive(setup); },   // only a free choice to drive again counts, not trying another part
    repeat: part.right && prevBest !== null,
    promote: ladderDone ? 'main' : losses >= 2 ? 'alt' : '',
    againLabel: unlocked ? `Race rival ${level + 1} of ${RIVALS.length}` : 'Drive again',
    onNext: all && part.right && solved.size < FAULTS.length ? nextCar : null,
    onSession: openSession
  });
}

// For the person watching a play test.
function openSession() {
  sessionOpen = true;
  sound.quiet();
  releaseAll();
  const info = () => [
    ...(all ? [`all cars · ${[...new Set(played.map(p => p.fault))].join(', ')}`] : []),
    ...events.map(e => `${(e.t / 1000).toFixed(1).padStart(6)}  ${e.name}${e.detail === undefined ? '' : ' ' + e.detail}`),
    '',
    `fps ${stats.fps}${stats.capped ? ' capped at 30 (Low Power Mode?)' : ''} · lowest ${stats.minFps} · draw calls ${stats.drawCalls}`,
    `visit ${visitId}`,
    `sound ${SOUND ? sound.status() : 'off in this build'}`,
    `fault ${fault.id} · tried ${tried.join(', ') || '-'}`,
    ...played.map((p, i) => `run ${i + 1}: ${p.fault} ${p.car} · ${p.time !== undefined ? p.time.toFixed(2) + ' s' : p.cutAt ? 'ended at ' + p.cutAt.toFixed(1) + ' s' : 'unfinished'} · put back ${p.resets}× · first steer ${p.steerAt === undefined ? 'none' : p.steerAt.toFixed(1) + ' s'}${p.time === undefined ? '' : ` · ${p.stars} stars · ${p.rival}`}`)
  ];
  const close = () => { sessionOpen = false; last = 0; ui.changed(); };
  const show = code => ui.showSession([...info(), code, navigator.userAgent].join('\n'), close);
  show('self-test running…');
  setTimeout(() => {
    const code = selfTest(curves);
    if (sessionOpen) show(`self-test ${code} ${code === EXPECTED ? 'MATCH' : 'DIFFERENT from ' + EXPECTED}`);
  }, 50);
}

// ---------- frame ----------
let last = 0, acc = 0, frames = 0, span = 0, slow = 0, shownSteer = 0, resets = 0, lastFps = 0;

function frame(now) {
  requestAnimationFrame(frame);
  if (sessionOpen) return;
  const raw = last ? Math.max(0, (now - last) / 1000) : 0, dt = Math.min(raw, 0.1);
  last = now;

  if (state === 'drive') {
    acc += dt;
    const n = Math.floor(acc * HZ);
    acc -= n / HZ;
    for (let i = 0; i < n && !run.finished; i++) tick();
    sound.drive(run, dt);
    if (run.resets !== resets) { resets = run.resets; view.reset(true); }   // the car was put back on the road: snap the camera
    const runInfo = played[played.length - 1];
    runInfo.resets = run.resets;
    if (run.finished) { runInfo.time = run.finishTick / HZ; finish(); }
    // the first drive and a wrong part stop once the fault has shown (?fix= is a test lap and runs whole)
    else if (!params.has('fix') && driveEnds(fault, !!(part && part.right), run.s, run.tick / HZ, first ? clipEnd : 0)) { runInfo.cutAt = run.tick / HZ; finish(); }
    if (!first && run.tick === Math.round((fault.clipStart + 8) * HZ)) clipEnd = run.s;   // where the clip's road ends
  } else if (state === 'change') {
    changeT += dt;
    view.animatePart(part.mesh, part.anim, Math.min(1, changeT / 0.9));
    if (changeT >= 0.9) drive(setupFor(fault, part.id));
  }
  if (state === 'result') return;          // the panel covers the car; leave the time to the clip

  view.render(run, dt, state === 'drive' && ghost && ghost.tick < first.rec.n ? ghost : null, state === 'drive' && !rival.finished ? rival : null, state === 'drive' && braking);
  if (state === 'question') ui.placeLabels(name => view.partPoint(name));
  if (!stats.firstFrameMs) { stats.firstFrameMs = Math.round(performance.now()); log('first_frame'); document.body.classList.add('up'); }
  if (state !== 'drive') return;
  stats.drawCalls = Math.max(stats.drawCalls, view.drawCalls());   // the peak, which is with the ghost on screen

  $('clock').textContent = (run.tick / HZ).toFixed(1) + ' s';
  // The gap to the yellow car, once there is a changed car to race it with. Passing it on the road is beating it.
  const gap = part && !rival.finished ? (rival.s - run.s) / Math.max(10, run.vx) : null;
  $('gap').hidden = gap === null;
  if (gap !== null) { $('gap').textContent = `${Math.abs(gap).toFixed(1)} s ${gap > 0 ? 'behind' : 'ahead'}`; $('gap').classList.toggle('ahead', gap <= 0); }
  const steer = recording.n ? recording.steer[recording.n - 1] : 0;
  if (steer !== shownSteer) { shownSteer = steer; $('dot').style.left = 50 - steer / 127 * 50 + '%'; }

  // frame rate over 1 s windows; stalls (tab hidden, app switch) do not count
  if (raw > 0 && raw <= 0.1) { frames++; span += raw; }
  if (span >= 1) {
    stats.fps = Math.round(frames / span);
    stats.minFps = stats.minFps ? Math.min(stats.minFps, stats.fps) : stats.fps;
    if (stats.fps > 0 && stats.minFps > 0) visit.fps = `${stats.fps},${stats.minFps}`;
    // iOS Low Power Mode caps frames at 30, and fewer pixels would not raise that: leave the resolution alone.
    const atCap = stats.fps >= 28 && stats.fps <= 31;
    stats.capped = atCap && lastFps >= 28 && lastFps <= 31;
    lastFps = stats.fps;
    slow = stats.fps < 50 && !atCap ? slow + span : 0;
    if (slow >= 2) { view.lowerResolution(); slow = 0; }
    frames = 0; span = 0;
  }
}

async function boot() {
  checkReturn();
  const res = await fetch('data/curves.json');
  if (!res.ok) throw new Error('curves.json: ' + res.status);
  curves = await res.json();
  road = buildRoad();
  line = racingLine(road);
  const fix = params.get('fix');
  carDay = Math.floor(Date.now() / 86400000);
  let index = faultIndex(Date.now(), params.get('d'));
  if (!FAULTS[index]) index = faultIndex(Date.now());
  if (all) index = Math.floor(Math.random() * FAULTS.length);
  view = createView($('view'), road, line);
  loadCar(index);
  if (fix === 'good' || fault.parts.some(p => p.id === fix)) carName = fix;
  drive(fix === 'good' ? {} : setupFor(fault, fix));
  requestAnimationFrame(frame);
  if (params.has('session')) openSession();
}

boot().catch(err => {
  console.error(err);
  ui.message('Could not start. Reload the page.');
});
