// One fixed set of runs whose combined hash must be identical in every browser and in Node.
import { buildRoad, createRun, driverSteer, stateHash } from './sim.js';
import { FAULTS, setupFor } from './faults.js';

export const EXPECTED = 'b8190906';

export function selfTest(curves) {
  const road = buildRoad();
  let all = '', seed = 12345;
  for (const fault of FAULTS) {
    for (const partId of [null].concat(fault.parts.map(p => p.id))) {
      const run = createRun(road, curves, setupFor(fault, partId));
      while (!run.finished) {
        seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;       // integer noise so the inputs are not too tidy
        let steer = driverSteer(road, run) + ((seed >>> 16) % 41) - 20;
        steer = steer > 127 ? 127 : steer < -127 ? -127 : steer;
        run.step(steer, (seed >>> 8) % 97 === 0);
      }
      all += stateHash(run);
    }
  }
  let h = 0x811c9dc5;
  for (let i = 0; i < all.length; i++) { h ^= all.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return ('0000000' + h.toString(16)).slice(-8);
}
