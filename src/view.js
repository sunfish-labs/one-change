// Everything three.js. Reads sim state, never writes it.
// Mapping: three x = sim X, three y = up, three z = -sim Y (so the car's left is -z).
import * as THREE from '../vendor/three.module.min.js';
import { CAR, PLANKS, RIPPLES } from './sim.js';

const R = 0.30;                 // wheel radius, m
const ARM = 0.57;               // suspension arm length, tub to wheel, m

// Road coordinates (s along, d left of centre, h up) to world. Extrapolates past both ends.
export function toWorld(road, s, d, h) {
  const i = Math.max(0, Math.min(road.n - 1, Math.floor(s / road.ds))), t = s - i * road.ds;
  const tx = road.TX[i], ty = road.TY[i];
  return [road.X[i] + tx * t - ty * d, h, -(road.Y[i] + ty * t + tx * d)];
}

// ---------- world ----------
// One mesh from any number of grids in road coordinates: every s in `ss` crossed with every d in `ds`.
function ribbons(road, grids, color, order) {
  const pos = [], idx = [];
  for (const { ss, ds, h } of grids) {
    const base = pos.length / 3, w = ds.length;
    for (const s of ss) for (const d of ds) pos.push(...toWorld(road, s, d, h(s, d)));
    for (let i = 0; i < ss.length - 1; i++) for (let j = 0; j < w - 1; j++) {
      const a = base + i * w + j;
      idx.push(a, a + 1, a + w, a + 1, a + w + 1, a + w);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  const m = new THREE.MeshLambertMaterial({ color, side: THREE.DoubleSide });
  const mesh = new THREE.Mesh(g, m);
  // Flat layers are painted in order without depth writes, so they cannot z-fight.
  if (order !== undefined) { m.depthWrite = false; mesh.renderOrder = order; }
  return mesh;
}

function span(a, b, step) {
  const n = Math.max(1, Math.ceil((b - a) / step));
  return Array.from({ length: n + 1 }, (_, i) => a + (b - a) * i / n);
}

export function buildWorld(road) {
  const world = new THREE.Group();
  const add = (name, mesh) => { mesh.name = name; world.add(mesh); };
  const flat = () => 0, end = road.finish + 70, H = road.half;

  const ground = new THREE.Mesh(new THREE.PlaneGeometry(3000, 3000),
    new THREE.MeshLambertMaterial({ color: 0x58a84a, depthWrite: false }));   // grass
  ground.rotation.x = -Math.PI / 2;
  ground.renderOrder = -4;
  add('ground', ground);

  const length = span(-20, end, 2);
  add('road', ribbons(road, [{ ss: length, ds: [-H, H], h: flat }], 0x3f444c, -3));

  const lines = [H - 0.15, -H + 0.15].map(d => ({ ss: length, ds: [d - 0.07, d + 0.07], h: flat }));
  for (let s = -18; s < end - 3; s += 9) lines.push({ ss: span(s, s + 3, 1), ds: [-0.06, 0.06], h: flat });
  add('lines', ribbons(road, lines, 0xeeeeee, -2));
  add('finish', ribbons(road, [{ ss: [road.finish, road.finish + 1], ds: [-H, H], h: flat }], 0xffffff, -1));
  const checks = [];   // black squares over the white line: a chequered finish
  for (let r = 0; r < 2; r++) for (let c = 0; c < 18; c++) if ((r + c) % 2)
    checks.push({ ss: [road.finish + r * 0.5, road.finish + r * 0.5 + 0.5], ds: [-H + c * 0.5, -H + c * 0.5 + 0.5], h: flat });
  add('checks', ribbons(road, checks, 0x111111, -1));

  // Red and white kerbs along both edges of every bend. Paint only: the model has no kerb to hit.
  const kerbs = [[], []], k = H - 0.95;
  for (let s = 0; s < end; s += 2) {
    const i = Math.min(road.n - 9, Math.floor(s / road.ds));
    const bend = Math.abs(road.TX[i] * road.TY[i + 8] - road.TY[i] * road.TX[i + 8]) > 1e-3;
    if (bend) for (const side of [-1, 1]) kerbs[(s / 2) % 2].push({ ss: [s, s + 2], ds: [side * k, side * (H - 0.3)], h: flat });
  }
  add('kerbRed', ribbons(road, kerbs[0], 0xe2382f, -2));
  add('kerbWhite', ribbons(road, kerbs[1], 0xf6f6f6, -2));

  // Planks and ripples take their shape from the sim's own height function.
  const onRoad = (s, d) => road.height(s, d) + 0.004;
  const planks = [], w = PLANKS.width;
  PLANKS.rows.forEach((s0, n) => {
    for (let col = Math.floor(-H / w); col * w < H; col++) {
      if ((col + n) % 2 !== 0) continue;
      planks.push({ ss: span(s0, s0 + PLANKS.len, 0.5), ds: [0, 0.075, 0.15, 0.5, 0.85, 0.925, 1].map(f => (col + f) * w), h: onRoad });
    }
  });
  add('planks', ribbons(road, planks, 0xe2c48a));   // timber

  const ripples = [];
  for (let s = RIPPLES.s0 + RIPPLES.wave / 2; s < RIPPLES.s1; s += RIPPLES.wave)
    ripples.push({ ss: span(s - 0.6, s + 0.6, 0.3), ds: [-H, H], h: s2 => road.height(s2, 0) + 0.004 });
  add('ripples', ribbons(road, ripples, 0xaeb4bc));

  const at = [];
  for (let s = 0; s <= end; s += 20) at.push(toWorld(road, s, H + 0.6, 0.4), toWorld(road, s, -H - 0.6, 0.4));
  const posts = new THREE.InstancedMesh(new THREE.BoxGeometry(0.15, 0.8, 0.15),
    new THREE.MeshLambertMaterial({ color: 0xd8d8d8 }), at.length);
  const m = new THREE.Matrix4();
  at.forEach((p, i) => posts.setMatrixAt(i, m.makeTranslation(p[0], p[1], p[2])));
  add('posts', posts);

  // Trees on both sides, so speed and bends read against something. Two meshes, however many trees.
  let seed = 7; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const spots = [];
  for (let s = -10; s <= end + 40; s += 11) for (const side of [-1, 1]) spots.push([toWorld(road, s + rnd() * 8, side * (H + 6 + rnd() * 26), 0), 0.7 + rnd() * 0.8]);
  const crowns = new THREE.InstancedMesh(new THREE.ConeGeometry(1.7, 4.6, 6).translate(0, 3.5, 0), new THREE.MeshLambertMaterial({ color: 0x2f7f3c }), spots.length);
  const trunks = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.22, 0.3, 1.4, 5).translate(0, 0.7, 0), new THREE.MeshLambertMaterial({ color: 0x6d4c30 }), spots.length);
  spots.forEach(([p, size], i) => { m.makeScale(size, size, size).setPosition(p[0], 0, p[2]); crowns.setMatrixAt(i, m); trunks.setMatrixAt(i, m); });
  add('crowns', crowns); add('trunks', trunks);

  // A gantry over the finish line.
  const gantry = new THREE.Group(), fi = Math.floor(road.finish / road.ds), f = toWorld(road, road.finish, 0, 0);
  gantry.position.set(f[0], 0, f[2]); gantry.rotation.y = Math.atan2(road.TY[fi], road.TX[fi]);
  const white = new THREE.MeshLambertMaterial({ color: 0xf6f6f6 });
  for (const side of [-1, 1]) { const post = new THREE.Mesh(new THREE.BoxGeometry(0.3, 4.6, 0.3), white); post.position.set(0, 2.3, side * (H + 0.5)); gantry.add(post); }
  const beam = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.9, 2 * H + 1.6), new THREE.MeshLambertMaterial({ color: 0xe2382f }));
  beam.position.y = 4.6; gantry.add(beam);
  add('gantry', gantry);
  return world;
}

// ---------- car ----------
export function makeCar({ color = 0x2b62e3, ghost = false } = {}) {
  const phantom = ghost && new THREE.MeshBasicMaterial({ color: 0x8fd0ff, transparent: true, opacity: 0.35, depthWrite: false });
  const mat = c => phantom || new THREE.MeshLambertMaterial({ color: c });
  const accent = new THREE.MeshLambertMaterial({ color: 0xff8a00, emissive: 0x552d00 });
  const paint = mat(color), dark = mat(0x111111), light = mat(0xe0e0e0), metal = mat(0x777777);
  const group = (name, parent) => { const g = new THREE.Group(); g.name = name; parent.add(g); return g; };
  const mesh = (parent, geo, material, x, y, z, name = '') => {
    const o = new THREE.Mesh(geo, material);
    o.position.set(x, y, z); o.name = name; parent.add(o); return o;
  };
  const box = (parent, material, sx, sy, sz, x, y, z, name) => mesh(parent, new THREE.BoxGeometry(sx, sy, sz), material, x, y, z, name);

  const object = new THREE.Group();            // position and heading
  const attitude = group('attitude', object);  // heave, roll, pitch: body and wheels hang off this
  const body = group('body', attitude);
  const { a, b } = CAR, ht = CAR.track / 2;
  box(body, paint, a + b, 0.26, 0.48, (a - b) / 2 - 0.15, 0.34, 0);  // tub
  box(body, paint, 0.9, 0.16, 0.26, a + 0.2, 0.32, 0);               // nose
  box(body, metal, 0.6, 0.22, 0.36, -0.25, 0.56, 0);                 // cockpit
  box(body, paint, 0.35, 0.05, 1.5, a + 0.7, 0.16, 0);               // front wing
  box(body, paint, 0.4, 0.05, 1.1, -b - 0.45, 0.68, 0);              // rear wing
  box(body, metal, 0.08, 0.3, 0.08, -b - 0.45, 0.52, 0);             // its post
  if (!ghost) mesh(object, new THREE.PlaneGeometry(a + b + 0.7, 1.75).rotateX(-Math.PI / 2),   // a shadow that stays flat, just above plank height
    new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.2, depthWrite: false }), (a - b) / 2, 0.08, 0, 'shadow');

  box(attitude, light, 0.05, 0.05, 1.1, a + 0.16, 0.36, 0, 'rack');
  box(attitude, light, 0.05, 0.05, 0.9, a - 0.24, 0.50, 0, 'frontBar');
  box(attitude, light, 0.05, 0.05, 0.9, -b - 0.2, 0.50, 0, 'rearBar');

  const springs = group('springs', attitude);
  const frontSprings = group('frontSprings', springs), rearSprings = group('rearSprings', springs);
  const dampers = group('dampers', attitude), frontWheels = group('frontWheels', attitude);
  const springGeo = new THREE.CylinderGeometry(0.07, 0.07, 0.24, 8).translate(0, -0.12, 0);  // hangs from its top
  const damperGeo = new THREE.CylinderGeometry(0.035, 0.035, 0.24, 8).translate(0, -0.12, 0);

  const wheels = [0, 1, 2, 3].map(i => {
    const front = i < 2, side = i % 2 ? 1 : -1;  // z sign: left is -z
    const x = front ? a : -b, width = front ? 0.28 : 0.34;
    const steer = group('wheel' + i, front ? frontWheels : attitude);
    steer.position.set(x, R, side * ht);
    const spin = mesh(steer, new THREE.CylinderGeometry(R, R, width, 20).rotateX(Math.PI / 2), dark, 0, 0, 0);
    box(spin, light, 0.07, 0.03, width + 0.02, 0, R, 0);   // one block on the tread: seen from behind
    const arm = group('arm' + i, attitude);      // pivots at the tub
    arm.position.set(x, R, side * (ht - ARM));
    box(arm, metal, 0.05, 0.04, ARM, 0, 0, side * ARM / 2);
    const spring = mesh(front ? frontSprings : rearSprings, springGeo, metal, x, 0.54, side * 0.40);
    const damper = mesh(dampers, damperGeo, light, x - 0.14, 0.54, side * 0.40);
    return { side, steer, spin, arm, spring, damper };
  });

  let toeIn = 0;            // demonstration only, on the parked car
  function update(run) {
    object.position.set(run.X, 0, -run.Y);
    object.rotation.y = Math.atan2(run.hy, run.hx);
    attitude.position.y = run.z;
    attitude.rotation.set(run.roll, 0, -run.pitch);
    wheels.forEach((w, i) => {
      const c = run.c[i];
      w.steer.position.y = R + c;
      w.steer.rotation.y = run.angle[i] + (i < 2 ? (i ? toeIn : -toeIn) : 0);
      w.spin.rotation.z = -run.s / R;
      w.arm.rotation.x = -w.side * Math.atan2(c, ARM);
      w.spring.scale.y = w.damper.scale.y = Math.max(0.2, 1 - c / 0.24);
    });
  }

  // ---- part picker: highlight, anchor, the change animation ----
  const saved = new Map();
  const meshes = name => { const out = []; object.getObjectByName(name).traverse(o => o.isMesh && out.push(o)); return out; };
  function highlight(names) {
    restore();
    for (const name of names) {
      const part = object.getObjectByName(name);
      for (const o of [part, ...meshes(name)]) if (!saved.has(o)) saved.set(o, { material: o.material, y: o.position.y });
      for (const o of meshes(name)) o.material = accent;
    }
  }
  function restore() {
    for (const [o, was] of saved) {
      if (o.isMesh) o.material = was.material;
      o.position.y = was.y; o.scale.set(1, 1, 1);
    }
    saved.clear();
    toeIn = 0;
  }
  // k runs 0..1. Call after highlight.
  function animate(name, anim, k) {
    const e = k * k * (3 - 2 * k), part = object.getObjectByName(name);
    if (anim === 'up') part.position.y = saved.get(part).y + 0.10 * e;
    else if (anim === 'toeIn') toeIn = 8 * Math.PI / 180 * e;
    else for (const o of meshes(name)) {
      // the two thin dimensions are all but the longest
      o.geometry.computeBoundingBox();
      const size = o.geometry.boundingBox.getSize(new THREE.Vector3()).toArray(), long = size.indexOf(Math.max(...size));
      const f = 1 + (anim === 'thick' ? 0.7 : -0.5) * e;
      ['x', 'y', 'z'].forEach((axis, i) => { if (i !== long) o.scale[axis] = f; });
    }
  }
  // Where a label points, in world space. side: which flank the camera is on (-1 left).
  function anchor(name, side = -1) {
    const [x, y, z] = {
      rack: [a + 0.16, 0.36, 0.52], frontSprings: [a, 0.46, 0.40], rearSprings: [-b, 0.46, 0.40],
      springs: [-b, 0.46, 0.40], dampers: [a - 0.14, 0.46, 0.40], frontBar: [a - 0.24, 0.50, 0.30],
      rearBar: [-b - 0.2, 0.50, 0.30], body: [-0.25, 0.68, 0], frontWheels: [a, 0.58, CAR.track / 2]
    }[name];
    object.updateMatrixWorld(true);
    return attitude.localToWorld(new THREE.Vector3(x, y, side * z));
  }
  return { object, update, highlight, restore, animate, anchor };
}

// The rival ghost: body and four wheels only, to stay well under the phone's draw-call limit.
export function makeRival() {
  const material = new THREE.MeshBasicMaterial({ color: 0xffd24a, transparent: true, opacity: 0.7, depthWrite: false });
  const object = new THREE.Group(), { a, b } = CAR;
  const add = (geo, x, y, z) => { const o = new THREE.Mesh(geo, material); o.position.set(x, y, z); object.add(o); };
  add(new THREE.BoxGeometry(a + b + 0.5, 0.26, 0.48), (a - b) / 2, 0.34, 0);
  for (const [x, width] of [[a, 0.28], [-b, 0.34]]) for (const side of [-1, 1])
    add(new THREE.CylinderGeometry(R, R, width, 12).rotateX(Math.PI / 2), x, R, side * CAR.track / 2);
  function update(run) {
    object.position.set(run.X, 0, -run.Y);
    object.rotation.y = Math.atan2(run.hy, run.hx);
  }
  // yellow, orange, red: each rival is quicker than the last
  return { object, update, setLevel: n => material.color.setHex([0xffd24a, 0xff8f2e, 0xff4a3d][n] || 0xffd24a) };
}

// Raised three-quarter view from the front left, backed off until the car nearly fills the width.
export function questionPose(camera, run) {
  const yaw = Math.atan2(run.hy, run.hx), turn = yaw + 0.66, rise = 0.66;
  const centre = new THREE.Vector3(run.X + 0.16 * run.hx, 0.35, -(run.Y + 0.16 * run.hy));
  const out = new THREE.Vector3(Math.cos(turn) * Math.cos(rise), Math.sin(rise), -Math.sin(turn) * Math.cos(rise));
  const corners = [];
  for (const f of [-1.9, 2.22]) for (const l of [-0.93, 0.93]) for (const y of [0, 0.75])
    corners.push(new THREE.Vector3(run.X + f * run.hx - l * run.hy, y, -(run.Y + f * run.hy + l * run.hx)));
  const probe = camera.clone();
  let dist = 9;
  for (let i = 0; i < 6; i++) {
    probe.position.copy(out).multiplyScalar(dist).add(centre);
    probe.lookAt(centre);
    probe.updateMatrixWorld(true);
    let wide = 0, high = 0;
    for (const c of corners) {
      const p = c.clone().project(probe);
      wide = Math.max(wide, Math.abs(p.x)); high = Math.max(high, Math.abs(p.y));
    }
    dist *= Math.max(wide / 0.92, high / 0.6);
  }
  return { pos: out.multiplyScalar(dist).add(centre), look: centre };
}

// ---------- renderer and camera ----------
export function createView(canvas, road) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  let ratio = Math.min(window.devicePixelRatio || 1, 2), width = 0, height = 0, yaw = null;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xa6d8f7);
  scene.fog = new THREE.Fog(0xa6d8f7, 200, 690);   // the far ground fades into the sky
  const sun = new THREE.DirectionalLight(0xfff2d6, 1.7);
  sun.position.set(-4, 10, 6);
  const car = makeCar();
  const ghostCar = makeCar({ ghost: true });
  const rivalCar = makeRival();
  // Tyre smoke: puffs from the rear wheels whenever the car slides or leaves the road. One mesh for all of them.
  const PUFFS = 36, puffs = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.5, 1),
    new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.3, depthWrite: false }), PUFFS);
  puffs.frustumCulled = false;
  const puff = Array.from({ length: PUFFS }, () => ({ age: 9, x: 0, z: 0 })), pm = new THREE.Matrix4();
  let nextPuff = 0, sincePuff = 0;
  function smoke(run, dt) {
    sincePuff += dt;
    const sliding = run && run.vx > 3 && (Math.abs(run.vy) / Math.max(run.vx, 4) > 0.18 || run.off[0] || run.off[1] || run.off[2] || run.off[3]);
    if (sliding && sincePuff > 0.035) {
      sincePuff = 0;
      for (const side of [-1, 1]) {
        const p = puff[nextPuff]; nextPuff = (nextPuff + 1) % PUFFS; p.age = 0;
        p.x = run.X - CAR.b * run.hx - side * CAR.track / 2 * run.hy; p.z = -(run.Y - CAR.b * run.hy + side * CAR.track / 2 * run.hx);
      }
    }
    puff.forEach((p, i) => {
      p.age += dt;
      const size = p.age < 0.6 ? 0.25 + 1.3 * p.age : 0;
      puffs.setMatrixAt(i, pm.makeScale(size, size, size).setPosition(p.x, 0.2 + 1.3 * p.age, p.z));
    });
    puffs.instanceMatrix.needsUpdate = true;
  }
  scene.add(new THREE.HemisphereLight(0xffffff, 0x6f8f5f, 1.7), sun, buildWorld(road), car.object, ghostCar.object, rivalCar.object, puffs);
  const camera = new THREE.PerspectiveCamera(62, 1, 0.3, 700);
  const look = new THREE.Vector3();
  let asking = null;          // the question view: { parked, from, fromLook, t }

  function render(run, dt, ghost, rival) {
    // Checked every frame: in-app toolbars resize the page without a reliable event.
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (w && h && (w !== width || h !== height)) {
      width = w; height = h;
      renderer.setPixelRatio(ratio);
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.fov = h >= w ? 62 : 50;
      camera.updateProjectionMatrix();
    }
    ghostCar.object.visible = !!ghost;
    if (ghost) ghostCar.update(ghost);
    rivalCar.object.visible = !!rival;
    if (rival) rivalCar.update(rival);
    smoke(asking ? null : run, dt);
    if (asking) {
      car.update(asking.parked);
      asking.t = Math.min(1, asking.t + dt / 0.6);
      const e = asking.t * asking.t * (3 - 2 * asking.t), to = questionPose(camera, asking.parked);
      camera.position.lerpVectors(asking.from, to.pos, e);
      look.lerpVectors(asking.fromLook, to.look, e);
      camera.lookAt(look);
    } else {
      car.update(run);
      // follow where the car is going, not where it points, so a dart or a spin shows as the car turning in the frame
      const wx = run.hx * run.vx - run.hy * run.vy, wy = run.hy * run.vx + run.hx * run.vy;
      const heading = wx * wx + wy * wy > 9 ? Math.atan2(wy, wx) : Math.atan2(run.hy, run.hx);
      if (yaw === null) yaw = heading;
      yaw += Math.atan2(Math.sin(heading - yaw), Math.cos(heading - yaw)) * (1 - Math.exp(-dt / 0.25));
      const fx = Math.cos(yaw), fz = -Math.sin(yaw), { x, z } = car.object.position;
      camera.position.set(x - 6.5 * fx, 3.0, z - 6.5 * fz);
      look.set(x + 9 * fx, 0, z + 9 * fz);
      camera.lookAt(look);
    }
    renderer.render(scene, camera);
  }

  return {
    render,
    reset() { yaw = null; asking = null; car.restore(); },
    setRivalLevel(n) { rivalCar.setLevel(n); },
    // Park the finished car flat with straight wheels, light up the candidate parts and move the camera round.
    ask(run, names) {
      const parked = { X: run.X, Y: run.Y, hx: run.hx, hy: run.hy, s: run.s, z: 0, roll: 0, pitch: 0, c: [0, 0, 0, 0], angle: [0, 0, 0, 0] };
      asking = { parked, from: camera.position.clone(), fromLook: look.clone(), t: 0 };
      car.highlight(names);
    },
    animatePart(name, anim, k) { car.animate(name, anim, k); },
    // screen position of a part, in CSS pixels
    partPoint(name) {
      camera.updateMatrixWorld(true);
      const p = car.anchor(name).project(camera);
      return { x: (p.x + 1) / 2 * canvas.clientWidth, y: (1 - p.y) / 2 * canvas.clientHeight };
    },
    lowerResolution() { if (ratio > 1) { ratio = Math.max(1, ratio - 0.25); width = 0; } },
    drawCalls: () => renderer.info.render.calls
  };
}
