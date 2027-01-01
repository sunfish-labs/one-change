// The view without a browser: geometry matches the sim, the car has its named parts, signs are right.
import test from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import * as THREE from '../vendor/three.module.min.js';
import { buildRoad, createRun, driverSteer, racingLine, CAR, PLANKS, RIPPLES } from '../src/sim.js';
import { FAULTS, setupFor } from '../src/faults.js';
import { buildWorld, makeCar, makeGhost, toWorld } from '../src/view.js';

const road = buildRoad();
const curves = JSON.parse(readFileSync(new URL('../data/curves.json', import.meta.url)));
const finite = root => root.traverse(o => {
  if (o.isMesh) assert.ok(o.geometry.attributes.position.array.every(Number.isFinite), o.name);
  assert.ok([...o.position.toArray(), o.rotation.x, o.rotation.y, o.rotation.z].every(Number.isFinite), o.name);
});

test('world', () => {
  const world = buildWorld(road);
  finite(world);
  const p = world.getObjectByName('planks').geometry.attributes.position;
  let top = 0;
  for (let i = 0; i < p.count; i++) top = Math.max(top, p.getY(i));
  assert.ok(Math.abs(top - PLANKS.height - 0.004) < 1e-6);
  assert.ok(road.height(PLANKS.rows[0] + 4.5, 0.75) > 0.05 && road.height(PLANKS.rows[0] + 4.5, -0.75) === 0);
  assert.ok(Math.abs(road.height(RIPPLES.s0 + RIPPLES.wave / 2, 0) - RIPPLES.height) < 1e-9);
  assert.ok(toWorld(road, 0, 1, 0)[2] < 0, 'left is -z');
});

test('car', () => {
  for (const fault of FAULTS) {
    const run = createRun(road, curves, setupFor(fault, null)), car = makeCar();
    while (!run.finished) { run.step(driverSteer(road, run), false); if (run.tick % 60 === 0) car.update(run); }
    car.update(run);
    finite(car.object);
  }
  const car = makeCar();
  for (const n of ['rack', 'frontSprings', 'rearSprings', 'dampers', 'frontBar', 'rearBar', 'body', 'frontWheels'])
    assert.ok(car.object.getObjectByName(n), n);
  car.update({ X: 0, Y: 0, hx: 0, hy: 1, z: 0, roll: 0.1, pitch: 0.1, s: 0, c: [0.03, 0, 0, 0], angle: [0.2, 0, 0, 0] });
  car.object.updateMatrixWorld(true);
  const at = n => car.object.getObjectByName(n).getWorldPosition(new THREE.Vector3());
  assert.ok(at('wheel1').y < at('wheel0').y, 'roll > 0 puts the right side down');
  assert.ok(at('wheel0').y < at('wheel2').y, 'pitch > 0 puts the nose down');
  assert.ok(at('wheel0').z < -1 && at('wheel0').x < 0, 'heading +Y: nose to -z, left to -x');
});

test('every part animation used by a fault moves its mesh and restores it', () => {
  const car = makeCar();
  const state = () => { const out = []; car.object.traverse(o => out.push(o.position.y, ...o.scale.toArray())); return out; };
  for (const { mesh, anim } of FAULTS.flatMap(f => f.parts)) {
    const before = state();
    car.highlight([mesh]);
    car.animate(mesh, anim, 1);
    if (anim === 'toeIn') car.update({ X: 0, Y: 0, hx: 1, hy: 0, z: 0, roll: 0, pitch: 0, s: 0, c: [0, 0, 0, 0], angle: [0, 0, 0, 0] });
    else assert.notDeepStrictEqual(state(), before, `${mesh} ${anim}`);
    if (anim === 'thin' || anim === 'thick') car.object.getObjectByName(mesh).traverse(o => {
      if (o.isMesh) assert.equal(Math.min(...o.scale.toArray()) < 1, anim === 'thin', `${mesh} ${anim}`);
    });
    car.restore();
    if (anim !== 'toeIn') assert.deepStrictEqual(state(), before, `${mesh} restored`);
  }
});

test('the whole scene stays well inside the phone limit of 100 draw calls', () => {
  const count = root => { let n = 0; root.traverse(o => o.isMesh && n++); return n; };
  const world = buildWorld(road, racingLine(road)), ghost = makeGhost(0xffffff, 0.5);
  finite(world);
  assert.ok(world.getObjectByName('rubber'), 'the racing line is drawn');
  assert.equal(count(ghost.object), 5, 'a ghost is a body and four wheels');
  const total = count(world) + count(makeCar().object) + 2 * count(ghost.object) + 5;   // plus sky, smoke, skid marks, sparks and the car's number
  assert.ok(total <= 60, `${total} draw calls`);
});

test('from the first bend on, nothing that stands up is where a lost car can slide (26 m off the edge)', () => {
  // Every object in the world is checked unless it is named here: the flat layers and the terrain.
  const FLAT = ['ground', 'gravel', 'road', 'paint', 'rubber', 'planks', 'ripples', 'shade', 'hills'];
  const world = buildWorld(road, racingLine(road)), m = new THREE.Matrix4(), v = new THREE.Vector3();
  world.updateMatrixWorld(true);
  let checked = 0;
  for (const o of world.children) {
    if (FLAT.includes(o.name)) continue;
    assert.ok(o.name, 'every object in the world has a name');
    const p = o.geometry.attributes.position, n = o.isInstancedMesh ? o.count : p.count;
    for (let k = 0; k < n; k++) {
      if (o.isInstancedMesh) { o.getMatrixAt(k, m); v.setFromMatrixPosition(m); } else v.fromBufferAttribute(p, k);
      v.applyMatrix4(o.matrixWorld);
      if (v.y > 3.5) continue;   // overhead: gantry beams, start lights, roofs, flags
      let best = Infinity, at = 0;
      for (let i = 0; i < road.n; i++) { const d = (road.X[i] - v.x) ** 2 + (-road.Y[i] - v.z) ** 2; if (d < best) { best = d; at = i; } }
      const s = at * road.ds, off = Math.sqrt(best) - road.half;
      // on the straights only gantry posts stand near the edge; nothing stands on the road itself
      assert.ok(off >= (s > 175 && s < road.finish - 2 ? 26 : 0.4), `${o.name} at s ${Math.round(s)} is ${off.toFixed(1)} m off the edge`);
      checked++;
    }
  }
  assert.ok(checked > 5000);
});

test('a tap lands on a part only when that part is in front', () => {
  const car = makeCar(), down = (x, z) => new THREE.Raycaster(new THREE.Vector3(x, 5, z), new THREE.Vector3(0, -1, 0));
  car.update({ X: 0, Y: 0, hx: 1, hy: 0, s: 0, z: 0, roll: 0, pitch: 0, c: [0, 0, 0, 0], angle: [0, 0, 0, 0] });
  const front = ['rack', 'frontSprings', 'frontWheels'];
  assert.equal(car.hit(new THREE.Raycaster(new THREE.Vector3(5, 0.36, -0.45), new THREE.Vector3(-1, 0, 0)), front), 'rack');
  assert.equal(car.hit(down(CAR.a, CAR.track / 2), front), 'frontWheels');
  assert.equal(car.hit(down(CAR.a, 0.4), ['springs', 'dampers']), null, 'a spring under its mount is not in front');
  assert.equal(car.hit(down(5, 5), front), null);
  assert.equal(car.hit(down(0.9, 0.4), ['body']), 'body', 'the floor beside the tub is the ride height part');
  assert.equal(car.hit(down(0.5, 0), ['body']), null, 'the blue bodywork is not: the floor under it must not be picked through it');
  assert.equal(car.hit(down(CAR.a, CAR.track / 2), ['rack']), null, 'a wheel is not a part unless it is one of the choices');
});
