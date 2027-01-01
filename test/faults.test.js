// One test per fault: the right fix helps, and each wrong fix does what its on-screen explanation says.
// The driver is a simple aim-ahead controller, far steadier than a thumb, so these are lower bounds on what a player feels.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { buildRoad, createRun, driverSteer, racingLine, stateHash, HZ, RIPPLES } from '../src/sim.js';
import { FAULTS, RIVALS, RIVAL_LEAD, setupFor } from '../src/faults.js';
import { selfTest, EXPECTED } from '../src/selftest.js';

const curves = JSON.parse(fs.readFileSync(new URL('../data/curves.json', import.meta.url)));
const fault = id => FAULTS.find(f => f.id === id);

function drive(setup, opts = {}) {
  const road = buildRoad();
  if (opts.height) road.height = opts.height;
  const run = createRun(road, curves, setup);
  const target = opts.line ? racingLine(road) : road;   // the rival aims at the racing line, everything else at the centre
  const where = {};                                    // sideways position (m, left +) every 20 m
  const m = { v128: 0, dart: 0, dartYaw: 0, bend1: 0, slip: 0, spinAt: 0, minZ: 0, air: 0, off: 0, steerBend1: 0, n: 0, roll2: 0, crestZ: [], firstStop: 0 };
  let crest = 0;
  let seed = opts.seed || 0, wob = 0;
  while (!run.finished) {
    // a thumb is not a robot: with a seed, add a random steering error that changes ten times a second
    if (seed && run.tick % 24 === 0) { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; wob = ((seed >>> 16) % 41) - 20; }
    let st = opts.handsOff && run.s < opts.handsOff ? 0 : driverSteer(target, run) + wob;
    st = st > 127 ? 127 : st < -127 ? -127 : st;
    run.step(st, false);
    const d = Math.abs(run.d), t = run.tick / HZ;
    if (run.s < 128) { m.v128 = run.vx; m.dart = Math.max(m.dart, d); m.dartYaw = Math.max(m.dartYaw, Math.abs(run.r)); }
    else if (run.s < 320) m.bend1 = Math.max(m.bend1, d);
    if (run.s > 170 && run.s < 240) { m.steerBend1 += Math.abs(run.steer); m.n++; }
    if (run.s > 340 && run.s < 450) m.roll2 = Math.max(m.roll2, Math.abs(run.roll));
    const slip = Math.abs(run.vy / Math.max(run.vx, 4));
    m.slip = Math.max(m.slip, slip);
    if (slip > 0.3 && !m.spinAt) m.spinAt = t;
    if (run.s < 320) m.minZ = Math.min(m.minZ, run.z);
    if (run.stops && !m.firstStop) m.firstStop = run.s;
    if (run.air[0] || run.air[1] || run.air[2] || run.air[3]) m.air++;
    if (run.off[0] && run.off[1] && run.off[2] && run.off[3]) m.off++;
    if (run.off[0] || run.off[1] || run.off[2] || run.off[3]) m.anyOff = (m.anyOff || 0) + 1;
    const c = RIPPLES.s0 + (crest + 0.5) * RIPPLES.wave;
    if (c < RIPPLES.s1 && run.s >= c) { m.crestZ.push(run.z); crest++; }
    where[Math.round(run.s / 20) * 20] = run.d;
    if (opts.until && run.s >= opts.until) break;
  }
  m.time = run.finishTick / HZ; m.stops = run.stops; m.steerBend1 /= m.n || 1; m.hash = stateHash(run); m.r = run.r; m.where = where;
  return m;
}
const all = f => ({ broken: drive(setupFor(f, null)), ...Object.fromEntries(f.parts.map(p => [p.id, drive(setupFor(f, p.id))])) });

test('the good car stays on the road and the model is repeatable', () => {
  const a = drive({}), b = drive({});
  assert.equal(a.off, 0);
  assert.ok(a.slip < 0.25, 'good car should not slide: ' + a.slip);
  assert.equal(a.hash, b.hash);
});

test('self-test hash matches the pinned value (same number every browser must show)', () => {
  assert.equal(selfTest(curves), EXPECTED);
});

test('rack: a one-sided bump darts the car, a full-width bump does not', () => {
  const f = fault('rack');
  const fullWidth = s => { const u = (s - 60) / 6; return u > 0 && u < 1 ? 0.06 * 16 * u * u * (1 - u) * (1 - u) : 0; };
  const oneSide = (s, d) => d > 0 ? fullWidth(s) : 0;
  const full = drive(setupFor(f, null), { height: fullWidth, handsOff: 100, until: 100 });
  const side = drive(setupFor(f, null), { height: oneSide, handsOff: 100, until: 100 });
  assert.ok(full.dartYaw < 0.005, 'both front wheels toe equally and opposite: no yaw, got ' + full.dartYaw);
  assert.ok(side.dartYaw > 0.15, 'one wheel up, the car yaws: ' + side.dartYaw);
  assert.ok(side.r !== 0);
});

test('rack: raising the rack cures the dart; softer springs make it worse; toe-in does not touch it', () => {
  const r = all(fault('rack'));
  assert.ok(r.broken.dart > 0.5, 'broken car darts over the planks: ' + r.broken.dart);
  assert.ok(r.rack.dart < 0.2 * r.broken.dart, 'right fix removes the dart');
  assert.ok(r.rack.time < r.broken.time - 0.1, 'and is faster, from the model alone: ' + r.rack.time + ' vs ' + r.broken.time);
  // softer front springs: more wheel travel over the same bump, so more toe change and a bigger dart; slower than broken
  assert.ok(r.frontSprings.dart > 1.05 * r.broken.dart, 'softer springs dart further: ' + r.frontSprings.dart + ' vs ' + r.broken.dart);
  assert.ok(r.frontSprings.time > r.broken.time, 'and are slower: ' + r.frontSprings.time + ' vs ' + r.broken.time);
  // static toe-in: the toe curve is unchanged, so the dart is unchanged; the scrub costs speed on the straight and time overall
  assert.ok(r.toe.dart > 0.9 * r.broken.dart);
  assert.ok(r.toe.v128 < r.broken.v128 - 0.1, 'scrub: ' + r.toe.v128 + ' vs ' + r.broken.v128);
  assert.ok(r.toe.time > r.broken.time + 0.2);
});

test('rebound: the car ratchets down over the ripples; softer rebound cures it; stiffer springs and more ride height do not', () => {
  const r = all(fault('rebound'));
  const b = r.broken.crestZ;
  assert.ok(b[3] < b[0] - 0.008 && b[5] < b[0] - 0.008, 'broken car sits lower ripple after ripple: ' + b.map(z => (z * 1000).toFixed(0)));
  assert.ok(r.broken.stops > 50, 'and reaches its bump stops');
  assert.ok(r.broken.slip > 0.5 && r.broken.spinAt < 7.5, 'then slides in the first bend at about 6.5 s: ' + r.broken.spinAt);
  assert.ok(r.dampers.stops < r.broken.stops / 10, 'the fixed car barely touches its bump stops: ' + r.dampers.stops + ' vs ' + r.broken.stops);
  assert.ok(r.dampers.minZ > -0.015 && r.dampers.slip < 0.25);
  assert.ok(r.dampers.time < r.broken.time - 0.4);
  // stiffer springs: sinks less, still leaves the road more than the right fix, still slides, slower than the right fix
  assert.ok(r.springs.minZ > r.broken.minZ + 0.005);
  assert.ok(r.springs.air > r.dampers.air && r.springs.slip > r.dampers.slip && r.springs.time > r.dampers.time);
  // more ride height: bottoms later, sinks at least as far, still slides
  assert.ok(r.height.firstStop > r.broken.firstStop);
  assert.ok(r.height.minZ <= r.broken.minZ);
  assert.ok(r.height.slip > 2 * r.dampers.slip, 'still slides');
  assert.ok(r.height.time > r.dampers.time);
});

test('rear bar: the stiff rear bar spins the car; softening it cures it; a softer front bar and stiffer rear springs both spin it harder', () => {
  const r = all(fault('rearbar'));
  assert.ok(r.broken.slip > 1 && r.broken.spinAt < 7.5, 'broken car spins in the first bend at about 7 s: ' + r.broken.spinAt);
  assert.ok(r.rearBar.slip < 0.25 && r.rearBar.time < r.broken.time - 1);
  // softer front bar: the front takes even less of the load transfer, so the rear is overloaded sooner and it spins harder
  assert.ok(r.frontBar.slip > 1.5 * r.broken.slip && r.frontBar.spinAt <= r.broken.spinAt + 0.05, 'spins harder, no later: ' + r.frontBar.slip + ' at ' + r.frontBar.spinAt + ' vs ' + r.broken.slip + ' at ' + r.broken.spinAt);
  // stiffer rear springs: still spins, in the same bend
  assert.ok(r.rearSprings.slip > 1 && r.rearSprings.spinAt < 7.5);
});

test('every fault shows itself within about 7 seconds (planks from 2.7 s, first bend from 5 s)', () => {
  assert.ok(drive(setupFor(fault('rack'), null), { until: 128 }).dart > 0.5);     // planks end near 4 s
  assert.ok(drive(setupFor(fault('rebound'), null)).spinAt < 7.2);
  assert.ok(drive(setupFor(fault('rearbar'), null)).spinAt < 7.2);
});

test('with a wobbly thumb (20 different drives each): good and right-fix cars never leave the road, broken cars still fail', () => {
  const seeds = Array.from({ length: 20 }, (_, i) => (i + 1) * 7919);
  const runs = setup => seeds.map(seed => drive(setup, { seed }));
  const lost = m => m.slip > 0.5 || m.bend1 > 4.5 || m.off > 0;
  const count = (setup, f) => runs(setup).filter(f).length;
  assert.equal(count({}, lost), 0, 'good car');
  for (const f of FAULTS) assert.equal(count(setupFor(f, f.parts.find(p => p.right).id), lost), 0, f.id + ' right fix');
  const rack = fault('rack');
  const dartBroken = runs(setupFor(rack, null)).map(m => m.dart), dartFixed = runs(setupFor(rack, 'rack')).map(m => m.dart);
  const med = a => a.slice().sort((x, y) => x - y)[10];
  // a wobbly thumb alone moves the fixed car up to 0.4 m, so single drives overlap: compare the typical drive
  assert.ok(med(dartBroken) > 2 * med(dartFixed), 'typical dart ' + med(dartBroken) + ' vs typical wander ' + med(dartFixed));
  // The gate for a daily car: stars are scored by pick, so "Not fixed" must be something the player saw.
  for (const f of FAULTS) {
    const broken = count(setupFor(f, null), lost);
    assert.ok(broken >= 15, f.id + ' broken car is lost in most drives: ' + broken + '/20');
    for (const p of f.parts) if (!p.right) {
      const n = count(setupFor(f, p.id), lost);
      assert.ok(n >= 5, f.id + ' wrong part ' + p.id + ' must visibly fail: ' + n + '/20');
    }
  }
});

test('the rival is a clean, catchable lap: never lost, about 25 s, and no broken car can beat it even with the robot driving', () => {
  const rival = drive(RIVALS[0], { line: true });
  rival.time -= RIVAL_LEAD / HZ;   // it starts up the road, so on the player's clock it finishes this much sooner
  assert.equal(rival.off, 0);
  assert.ok(rival.slip < 0.25);
  assert.ok(rival.time > 24.5 && rival.time < 25.5, 'rival time ' + rival.time);
  assert.ok(rival.time > drive({}).time + 2, 'well inside what the healthy car can do');
  for (const f of FAULTS) assert.ok(drive(setupFor(f, null)).time > rival.time, f.id + ' broken, driven perfectly, still loses to the rival');
});

test('the rival drives a racing line: wide before each bend, inside at its middle, and it is the quicker way round', () => {
  const road = buildRoad(), line = racingLine(road);
  for (let j = 0; j < road.n; j++) assert.ok(Math.abs(line.d[j]) <= 3, 'the line stays 1.5 m inside the road edge');
  assert.equal(line.d[0], 0, 'it leaves from the player\'s spot');
  const shipped = drive(RIVALS[0], { line: true }), w = shipped.where;   // where the car actually went, not where it aimed
  assert.ok(!shipped.anyOff, 'the rival as shipped never puts a wheel off the road');
  // bend 1 is a left (136 to 270 m), bend 2 a right (326 to 460 m), then a left-right S (506 to 660 m). Left is +.
  assert.ok(w[100] < -2 && w[200] > 2.5, 'bend 1: right side on the way in, left kerb in the middle: ' + w[100] + ', ' + w[200]);
  assert.ok(w[400] < -2.5, 'bend 2: right kerb in the middle: ' + w[400]);
  assert.ok(w[540] > 2.5 && w[620] < -2.5, 'the S: left kerb, then right kerb: ' + w[540] + ', ' + w[620]);
  // same car, same power, same driver: the line alone must be worth time, with less sliding
  const centre = drive({}), onLine = drive({}, { line: true });
  assert.equal(onLine.off, 0);
  assert.ok(onLine.time < centre.time - 0.3, 'the line is quicker: ' + onLine.time + ' vs ' + centre.time);
  assert.ok(onLine.slip < centre.slip, 'and asks less of the tires: ' + onLine.slip + ' vs ' + centre.slip);
});

test('a thumb can copy the rival: 20 wobbly drives along the racing line, good car and every right fix, none lost', () => {
  const lost = m => m.slip > 0.5 || m.off > 0;
  const count = setup => Array.from({ length: 20 }, (_, i) => drive(setup, { line: true, seed: (i + 1) * 7919 })).filter(lost).length;
  assert.equal(count({}), 0, 'good car');
  for (const f of FAULTS) assert.equal(count(setupFor(f, f.parts.find(p => p.right).id)), 0, f.id + ' right fix');
});

test('three rivals: each quicker than the last, none ever lost or a wheel off, the first a stranger can catch and the last near the limit', () => {
  const t = RIVALS.map(r => { const m = drive(r, { line: true }); assert.equal(m.off, 0); assert.ok(!m.anyOff && m.slip < 0.25); return m.time - RIVAL_LEAD / HZ; });
  assert.equal(t.length, 3);
  assert.ok(t[0] > 24.5 && t[0] < 25.5, 'first ' + t[0]);
  assert.ok(t[1] > 23.5 && t[1] < 24.1, 'second ' + t[1]);
  assert.ok(t[2] > 22.5 && t[2] < 22.9, 'third ' + t[2]);
  // the healthy car flat out on the same line must still beat the quickest rival, or nobody can
  assert.ok(drive({}, { line: true }).time < t[2] - 0.3);
});

test('a drive that is ended early still shows its failure: same gate as the full lap, measured only up to the cut', async () => {
  const { driveEnds } = await import('../src/faults.js');
  const road = buildRoad();
  // one wobbly drive, stopped where the game stops it; returns whether the car was visibly lost by then, and when it stopped
  const cut = (f, id, seed0) => {
    const right = !!(id && f.parts.find(p => p.id === id).right), run = createRun(road, curves, setupFor(f, id));
    let seed = seed0, wob = 0, lost = false;
    while (!run.finished && !driveEnds(f, right, run.s, run.tick / HZ)) {
      if (run.tick % 24 === 0) { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; wob = ((seed >>> 16) % 41) - 20; }
      run.step(Math.max(-127, Math.min(127, driverSteer(road, run) + wob)), false);
      if (Math.abs(run.vy / Math.max(run.vx, 4)) > 0.5 || (run.s >= 128 && run.s < 320 && Math.abs(run.d) > 4.5) || run.off.every(Boolean)) lost = true;
    }
    return { lost, t: run.tick / HZ, finished: run.finished };
  };
  const seeds = Array.from({ length: 20 }, (_, i) => (i + 1) * 7919);
  for (const f of FAULTS) {
    const broken = seeds.map(s => cut(f, null, s));
    assert.ok(broken.filter(r => r.lost).length >= 15, `${f.id} broken car is lost before its drive ends: ${broken.filter(r => r.lost).length}/20`);
    assert.ok(broken.every(r => !r.finished && r.t >= f.clipStart + 8 && r.t < 20), `${f.id} broken drive ends between the clip's end and 20 s: ${broken.map(r => r.t.toFixed(1))}`);
    for (const p of f.parts) {
      const runs = seeds.map(s => cut(f, p.id, s));
      if (p.right) assert.ok(runs.every(r => r.finished), `${f.id} fixed car runs to the flag`);
      else assert.ok(runs.filter(r => r.lost).length >= 5, `${f.id} wrong part ${p.id} fails before its drive ends: ${runs.filter(r => r.lost).length}/20`);
    }
  }
});

test('a wrong pick drives as far as the clip shows, so its half of the clip never stands still', async () => {
  const { driveEnds } = await import('../src/faults.js');
  const road = buildRoad();
  const cut = (f, id, seed0, clipEnd) => {
    const run = createRun(road, curves, setupFor(f, id));
    let seed = seed0, wob = 0, at8 = 0;
    while (!run.finished && !driveEnds(f, false, run.s, run.tick / HZ, clipEnd)) {
      if (run.tick % 24 === 0) { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; wob = ((seed >>> 16) % 41) - 20; }
      run.step(Math.max(-127, Math.min(127, driverSteer(road, run) + wob)), false);
      if (run.tick === Math.round((f.clipStart + 8) * HZ)) at8 = run.s;
    }
    return { s: run.s, t: run.tick / HZ, at8 };
  };
  for (const f of FAULTS) for (const p of f.parts) if (!p.right) for (let i = 1; i <= 20; i++) {
    const first = cut(f, null, i * 7919, 0), again = cut(f, p.id, i * 104729, first.at8);
    assert.ok(again.s >= first.at8, `${f.id} ${p.id} drive ${i} stopped ${(first.at8 - again.s).toFixed(0)} m short`);
    assert.ok(again.t < 20, `${f.id} ${p.id} drive ${i} ran ${again.t.toFixed(1)} s`);
  }
});
