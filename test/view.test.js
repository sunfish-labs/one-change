// The view without a browser: geometry matches the sim, the car has its named parts, signs are right.
import test from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import * as THREE from '../vendor/three.module.min.js';
import { buildRoad, createRun, driverSteer, PLANKS, RIPPLES } from '../src/sim.js';
import { FAULTS, setupFor } from '../src/faults.js';
import { buildWorld, makeCar, toWorld } from '../src/view.js';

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
