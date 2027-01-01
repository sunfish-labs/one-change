import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from '../vendor/three.module.min.js';
import { buildRoad, createRun, driverSteer, stateHash, HZ } from '../src/sim.js';
import { FAULTS, setupFor } from '../src/faults.js';
import { makeCar, questionPose } from '../src/view.js';
import { replay, ticksAt, clipDistances, topView, buildClip } from '../src/clip.js';
import { workbenchLink, diffText, resultLine, rivalText, verdict, lockedStars, layoutLabels, nextStreak, nextCarText } from '../src/text.js';

const road = buildRoad();
const curves = JSON.parse(readFileSync(new URL('../data/curves.json', import.meta.url)));

test('distance to tick: forward only, across a put-back, clamped at the end', () => {
  const s = [0, 1, 2, 3, 2, 3, 4, 5];           // put back after tick 3
  assert.deepEqual(ticksAt(s, [0, 2, 3, 3.5, 4, 99]), [0, 2, 3, 6, 6, 7]);
  const d = clipDistances([0, -1, -2], 1.6);    // shorter than clipStart and running backwards
  assert.ok(d.length === 240 && d.every((v, i) => !i || v > d[i - 1]));
});

test('a recording replays to the same run, and a clip can be built from it', () => {
  for (const fault of FAULTS) {
    const setup = setupFor(fault, null), run = createRun(road, curves, setup);
    const rec = { steer: new Int8Array(10800), brake: new Uint8Array(10800), n: 0 };
    while (!run.finished) {
      rec.steer[rec.n] = driverSteer(road, run);
      run.step(rec.steer[rec.n], false);
      rec.n++;
    }
    assert.equal(stateHash(replay(road, curves, setup, rec).run), stateHash(run));
    const clip = buildClip({ road, curves, fault, first: { setup, rec }, attempt: { setup, rec }, text: '' });
    assert.ok(clip.halves[0].ticks.every(t => t < rec.n));
  }
  assert.ok(topView(road, 0, 180, 600, 10).xy(0, 1)[0] < 180, 'left of the road is left on screen');
});

test('workbench link keeps an existing query and hash', () => {
  const tags = 'utm_source=onechange&utm_medium=game&utm_campaign=onechange-rack&utm_content=rack';
  assert.equal(workbenchLink('https://example.com/p', 'rack'), `https://example.com/p?${tags}`);
  assert.equal(workbenchLink('https://example.com/p?a=1#h', 'rack'), `https://example.com/p?a=1&${tags}#h`);
});

test('result text', () => {
  assert.equal(diffText(1000, 558), '1.84 s faster');
  assert.equal(diffText(1000, 1101), '0.42 s slower');
  assert.equal(resultLine(12, 3, 5000, 5075), 'ONE CHANGE #12 🔧 ★★★ · first pick · beat rival 1 of 3 by 0.31 s');
  assert.equal(resultLine(12, 3, 5000, 5075, 1), 'ONE CHANGE #12 🔧 ★★★ · first pick · beat rival 2 of 3 by 0.31 s');
  assert.equal(resultLine(12, 3, 5000, 5075, 2), 'ONE CHANGE #12 🔧 ★★★ · first pick · beat rival 3 of 3 by 0.31 s');
  assert.equal(resultLine(12, 2, 5000, 5000), 'ONE CHANGE #12 🔧 ★★☆ · second pick');
  assert.equal(resultLine(12, 1, 5000, 4000), 'ONE CHANGE #12 🔧 ★☆☆ · third pick');
});

test('every part resolves, lights up, moves and restores; labels stay apart on screen', () => {
  const parked = { X: 700, Y: 90, hx: 0, hy: 1, z: 0, roll: 0, pitch: 0, s: 0, c: [0, 0, 0, 0], angle: [0, 0, 0, 0] };
  for (const [W, H] of [[375, 640], [414, 896], [844, 340]]) {
    const camera = new THREE.PerspectiveCamera(H >= W ? 62 : 50, W / H, 0.3, 700);
    const pose = questionPose(camera, parked);
    camera.position.copy(pose.pos); camera.lookAt(pose.look); camera.updateMatrixWorld(true);
    for (const car of [makeCar(), makeCar({ ghost: true })]) for (const fault of FAULTS) {
      car.update(parked);
      car.highlight(fault.parts.map(p => p.mesh));
      for (const p of fault.parts) { car.animate(p.mesh, p.anim, 1); car.update(parked); }
      const items = fault.parts.map(p => {
        const v = car.anchor(p.mesh).project(camera);
        assert.ok(Math.abs(v.x) < 1 && Math.abs(v.y) < 1, `${p.mesh} on screen at ${W}x${H}`);
        return { x: (v.x + 1) / 2 * W, y: (1 - v.y) / 2 * H, w: 220, h: 56 };
      });
      assert.equal(new Set(items.map(i => Math.round(i.x) + ',' + Math.round(i.y))).size, 3, 'distinct anchors');
      const boxes = layoutLabels(items, W, 80, H - 16).sort((a, b) => a.top - b.top);
      boxes.forEach((b, i) => {
        assert.ok(b.left >= 0 && b.left + 220 <= W && b.top >= 80 && b.top + 56 <= H - 16, 'on screen');
        if (i) assert.ok(b.top >= boxes[i - 1].top + 56, 'no overlap');
      });
      car.restore();
      car.object.traverse(o => { if (o.name === 'rack' || o.name === 'rearBar') assert.deepEqual(o.scale.toArray(), [1, 1, 1]); });
    }
  }
});

test('the headline says what happened: not fixed, fixed, then only a quicker run is a new best', () => {
  const v = (right, ticks, prevBest, changes = 2, stars) => verdict({ right, changes, ticks, prevBest, rivalTicks: 5400, stars });
  assert.deepEqual(v(false, 5000, null), { head: 'Not fixed', stars: 0, meta: 'Change 2 of 3', rival: '' });
  assert.deepEqual(v(true, 5000, null, 1), { head: 'Fixed', stars: 3, meta: 'First pick', rival: 'Beat rival 1 of 3 by 1.67 s · a faster one is next' });
  assert.deepEqual(v(true, 5630, null), { head: 'Fixed', stars: 2, meta: 'Second pick', rival: 'Rival 1 of 3 ahead by 0.96 s' });
  assert.deepEqual(v(true, 5400, null, 3), { head: 'Fixed', stars: 1, meta: 'Third pick', rival: 'Level with rival 1 of 3' });
  // a repeat run that beats the rival leads with that, quicker or not; one that loses to it says New best or No faster
  assert.deepEqual(v(true, 5280, 5400, 2, 2), { head: 'Rival 1 beaten', stars: 2, meta: '22.00 s · 0.50 s faster than your best', rival: 'Beat rival 1 of 3 by 0.50 s · a faster one is next' });
  assert.equal(verdict({ right: true, changes: 1, ticks: 5390, prevBest: 5300, rivalTicks: 5400, level: 1 }).head, 'Rival 2 beaten');
  assert.equal(verdict({ right: true, changes: 1, ticks: 5450, prevBest: 5500, rivalTicks: 5400 }).head, 'New best');
  assert.deepEqual(v(true, 5520, 5400, 2, 2), { head: 'No faster', stars: 2, meta: '23.00 s · 0.50 s slower than your best', rival: 'Rival 1 of 3 ahead by 0.50 s' });
  assert.equal(v(true, 5400, 5400).meta, '22.50 s · same time as your best');
});

test('the rival line names the level raced', () => {
  const line = (ticks, level) => verdict({ right: true, changes: 1, ticks, prevBest: null, rivalTicks: 5400, level }).rival;
  assert.equal(line(5280, 1), 'Beat rival 2 of 3 by 0.50 s · a faster one is next');
  assert.equal(line(5280, 2), 'Beat rival 3 of 3 by 0.50 s · that was the fastest');
  assert.equal(line(5520, 1), 'Rival 2 of 3 ahead by 0.50 s');
  assert.equal(line(5400, 2), 'Level with rival 3 of 3');
  assert.equal(rivalText(5280, 5400, 2), 'Beat rival 3 of 3 by 0.50 s');   // the session screen: no suffix
});

test('stars are locked by what was stored; anything else counts the picks', () => {
  // a second visit the same day keeps the first visit's stars, and the pick word must agree with them
  assert.equal(verdict({ right: true, changes: 1, ticks: 5000, prevBest: null, rivalTicks: 5000, stars: 2 }).meta, 'Second pick');
  assert.equal(lockedStars('3', 3), 3);   // storage hands back strings
  assert.equal(lockedStars(1, 1), 1);
  for (const bad of [null, undefined, '', '0', '4', 'x']) assert.equal(lockedStars(bad, 2), 2, String(bad));
});

test('a one-tick win over the rival reads as a win, and only a dead heat reads as level', () => {
  assert.equal(rivalText(4999, 5000, 0), 'Beat rival 1 of 3 by 0.01 s');
  assert.equal(rivalText(5001, 5000, 1), 'Rival 2 of 3 ahead by 0.01 s');
  assert.equal(rivalText(5000, 5000, 2), 'Level with rival 3 of 3');
});

test('the clip shows tire marks and sparks on the broken car and not on the fixed one', () => {
  const drive = (fault, part) => {
    const setup = setupFor(fault, part), run = createRun(road, curves, setup);
    const rec = { steer: new Int8Array(10800), brake: new Uint8Array(10800), n: 0 };
    while (!run.finished) { rec.steer[rec.n] = driverSteer(road, run); run.step(rec.steer[rec.n], false); rec.n++; }
    return { setup, rec };
  };
  const halves = (id, part) => {
    const fault = FAULTS.find(f => f.id === id), first = drive(fault, null);
    return buildClip({ road, curves, fault, first, attempt: drive(fault, part), text: '' }).halves;
  };
  const sparking = h => { let most = 0; for (let t = 48; t < h.data.length / 16; t += 8) { let n = 0; for (let k = t - 48; k <= t; k++) n += h.data[k * 16 + 15]; most = Math.max(most, n); } return most > 16; };
  const [spun, held] = halves('rearbar', 'rearBar');
  assert.ok(spun.marks.length > 20 && held.marks.length === 0, `spin ${spun.marks.length} marks, fixed ${held.marks.length}`);
  assert.ok(spun.marks.every(([, s0, d0, s1, d1]) => Math.hypot(s1 - s0, d1 - d0) < 4), 'no mark jumps across a put-back');
  const [sank, rode] = halves('rebound', 'dampers');
  assert.ok(sparking(sank) && !sparking(rode));
});

test('sound follows the picture: the sinking car scrapes, the fixed one does not, and a straight healthy car is quiet', async () => {
  const { levels } = await import('../src/sound.js');
  const fault = FAULTS[1];
  const hear = setup => {
    const run = createRun(road, curves, setup), mem = { stops: 0, grind: 0, high: false }, heard = { scrape: 0, thump: 0, squeal: 0, early: 0 };
    let low = Infinity, high = 0;
    while (!run.finished) {
      for (let i = 0; i < 4 && !run.finished; i++) run.step(driverSteer(road, run), false);   // 60 frames a second
      const l = levels(run, mem, 1 / 60);
      heard.scrape += l.scrape; heard.thump += l.thump ? 1 : 0; heard.squeal += l.squeal > 0 ? 1 : 0;
      if (run.tick < 2 * HZ) heard.early += l.squeal + l.rumble + l.scrape;
      low = Math.min(low, l.engine); high = Math.max(high, l.engine);
    }
    return { ...heard, low, high };
  };
  const broken = hear(setupFor(fault, null)), fixed = hear(setupFor(fault, 'dampers')), good = hear({});
  assert.ok(broken.scrape > 20, `broken car scraped on ${broken.scrape} frames`);
  assert.equal(fixed.scrape, 0);
  assert.equal(good.scrape + good.squeal + good.early, 0, 'the healthy car makes no tire or floor noise with the robot driving');
  assert.ok(good.thump >= 6, `planks and ripples thump: ${good.thump}`);
  assert.ok(good.low > 100 && good.high < 400 && good.high > good.low + 40, `engine ${good.low.toFixed(0)} to ${good.high.toFixed(0)} Hz`);
});

test('streak: same day keeps, next day adds, a gap or a bad value starts at one', () => {
  const at = (day, n) => JSON.stringify({ day, n });
  assert.deepEqual(nextStreak(at(100, 3), 100), { day: 100, n: 3 });
  assert.deepEqual(nextStreak(at(99, 3), 100), { day: 100, n: 4 });
  for (const stored of [at(98, 3), at(101, 3), null, '', 'x', 'null', '5', '{}', at(99, 'a'), at(99, -2)])
    assert.deepEqual(nextStreak(stored, 100), { day: 100, n: 1 }, String(stored));
});

test('next car timer: real time to the midnight UTC that ends the car\u2019s day', () => {
  const left = ms => nextCarText(101 * 86400000 - ms, 100);
  assert.equal(left(5 * 3600000 + 12 * 60000), 'Next car in 5 h 12 min');
  assert.equal(left(3600000), 'Next car in 1 h');
  assert.equal(left(3600000 - 60000), 'Next car in 59 min');
  assert.equal(left(1), 'Next car in 1 min');
  assert.equal(left(0), 'A new car is out');
  assert.equal(left(-60000), 'A new car is out');
});

test('the copied result tells a friend what is wrong and where to try it, and never names the fix', async () => {
  const { shareText } = await import('../src/text.js');
  const { FAULTS } = await import('../src/faults.js');
  for (const f of FAULTS) {
    const t = shareText('ONE CHANGE #2 🔧 ★★★ · first pick', f.share, 'https://example.com/game/');
    assert.ok(t.endsWith('\nhttps://example.com/game/') && t.includes('One change fixes it.'));
    for (const p of f.parts) for (const word of [p.label, p.action]) assert.ok(!t.toLowerCase().includes(word.toLowerCase()), `${f.id} gives away "${word}"`);
  }
  assert.equal(nextCarText(0, 0, 'purple'), 'Next: purple car in 24 h');
});

test('visit row: events in seconds, app and OS families, nothing empty, nothing that identifies', async () => {
  const { visitFields, visit, id } = await import('../src/log.js');
  assert.match(id, /^[a-z0-9]{8,16}$/);
  const ev = (name, t, detail) => ({ name, t, detail });
  const blank = { ...visit }, desktop = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605.1.15';
  assert.deepEqual(visitFields([ev('first_frame', 400), ev('first_steer', 3200, '2.8 s after first frame'), ev('run_finished', 14500)], blank, 'abc123defg', desktop),
    { 'form-name': 'one-change-visit', visit: 'abc123defg', app: 'other', os: 'other', events: 'first_frame:0.4,first_steer:3.2,run_finished:14.5' });
  assert.equal(visitFields([ev('shared', 1000, 'copy'), ev('offer_clicked', 2000, 'email'), ev('offer_clicked', 3000, 'workbench'), ev('change_made', 4000, 1)], blank, id, '').events,
    'shared_copy:1.0,offer_clicked_email:2.0,offer_clicked_workbench:3.0,change_made:4.0');
  const filled = visitFields([], { ...blank, car: 'x', picks: 'a,b', fps: '60,41' }, id, '');
  assert.deepEqual([filled.car, filled.picks, filled.fps, 'stars' in filled, 'events' in filled], ['x', 'a,b', '60,41', false, false]);
  assert.match(visitFields([ev('shared', 1000, 'A b&c=d,e:f.9 \u00e9\u6f22'), ev('shared', 2000, '& &')], blank, id, '').events, /^shared_abcdef9:1\.0,shared:2\.0$/);

  const many = Array.from({ length: 100 }, (_, i) => ev('played_again', i * 1000));
  const cut = visitFields(many, blank, id, '').events, n = cut.split(',').length;
  assert.equal(cut, many.slice(0, n).map((e, i) => `played_again:${i}.0`).join(','));
  assert.ok(cut.length <= 600 && cut.length + `,played_again:${n}.0`.length > 600);

  const family = ua => { const f = visitFields([], blank, id, ua); return [f.app, f.os]; };
  assert.deepEqual(family('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile/15E148 Instagram 350.0'), ['instagram', 'ios']);
  assert.deepEqual(family('Mozilla/5.0 (Linux; Android 14; wv) Chrome/120 musical_ly_2023 BytedanceWebview/d8a21c6'), ['tiktok', 'android']);
  assert.deepEqual(family(desktop), ['other', 'other']);
});
