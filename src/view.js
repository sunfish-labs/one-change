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
    new THREE.MeshLambertMaterial({ color: 0x1b1b1b, depthWrite: false }));
  ground.rotation.x = -Math.PI / 2;
  ground.renderOrder = -4;
  add('ground', ground);

  const length = span(-20, end, 2);
  add('road', ribbons(road, [{ ss: length, ds: [-H, H], h: flat }], 0x4a4a4a, -3));

  const lines = [H - 0.15, -H + 0.15].map(d => ({ ss: length, ds: [d - 0.07, d + 0.07], h: flat }));
  for (let s = -18; s < end - 3; s += 9) lines.push({ ss: span(s, s + 3, 1), ds: [-0.06, 0.06], h: flat });
  add('lines', ribbons(road, lines, 0xeeeeee, -2));
  add('finish', ribbons(road, [{ ss: [road.finish, road.finish + 1], ds: [-H, H], h: flat }], 0xffffff, -1));

  // Planks and ripples take their shape from the sim's own height function.
  const onRoad = (s, d) => road.height(s, d) + 0.004;
  const planks = [], w = PLANKS.width;
  PLANKS.rows.forEach((s0, n) => {
    for (let col = Math.floor(-H / w); col * w < H; col++) {
      if ((col + n) % 2 !== 0) continue;
      planks.push({ ss: span(s0, s0 + PLANKS.len, 0.5), ds: [0, 0.075, 0.15, 0.5, 0.85, 0.925, 1].map(f => (col + f) * w), h: onRoad });
    }
  });
  add('planks', ribbons(road, planks, 0xbdbdbd));

  const ripples = [];
  for (let s = RIPPLES.s0 + RIPPLES.wave / 2; s < RIPPLES.s1; s += RIPPLES.wave)
    ripples.push({ ss: span(s - 0.6, s + 0.6, 0.3), ds: [-H, H], h: s2 => road.height(s2, 0) + 0.004 });
  add('ripples', ribbons(road, ripples, 0xaaaaaa));

  const at = [];
  for (let s = 0; s <= end; s += 20) at.push(toWorld(road, s, H + 0.6, 0.4), toWorld(road, s, -H - 0.6, 0.4));
  const posts = new THREE.InstancedMesh(new THREE.BoxGeometry(0.15, 0.8, 0.15),
    new THREE.MeshLambertMaterial({ color: 0xd8d8d8 }), at.length);
  const m = new THREE.Matrix4();
  at.forEach((p, i) => posts.setMatrixAt(i, m.makeTranslation(p[0], p[1], p[2])));
  add('posts', posts);
  return world;
}

// ---------- car ----------
export function makeCar({ color = 0x9a9a9a } = {}) {
  const mat = c => new THREE.MeshLambertMaterial({ color: c });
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

  function update(run) {
    object.position.set(run.X, 0, -run.Y);
    object.rotation.y = Math.atan2(run.hy, run.hx);
    attitude.position.y = run.z;
    attitude.rotation.set(run.roll, 0, -run.pitch);
    wheels.forEach((w, i) => {
      const c = run.c[i];
      w.steer.position.y = R + c;
      w.steer.rotation.y = run.angle[i];
      w.spin.rotation.z = -run.s / R;
      w.arm.rotation.x = -w.side * Math.atan2(c, ARM);
      w.spring.scale.y = w.damper.scale.y = Math.max(0.2, 1 - c / 0.24);
    });
  }
  return { object, update };
}

// ---------- renderer and camera ----------
export function createView(canvas, road) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  let ratio = Math.min(window.devicePixelRatio || 1, 2), width = 0, height = 0, yaw = null;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x33383d);
  const sun = new THREE.DirectionalLight(0xffffff, 1.6);
  sun.position.set(-4, 10, 6);
  const car = makeCar();
  scene.add(new THREE.HemisphereLight(0xffffff, 0x444444, 1.8), sun, buildWorld(road), car.object);
  const camera = new THREE.PerspectiveCamera(62, 1, 0.3, 700);

  function render(run, dt) {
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
    car.update(run);
    // follow where the car is going, not where it points, so a dart or a spin shows as the car turning in the frame
    const wx = run.hx * run.vx - run.hy * run.vy, wy = run.hy * run.vx + run.hx * run.vy;
    const heading = wx * wx + wy * wy > 9 ? Math.atan2(wy, wx) : Math.atan2(run.hy, run.hx);
    if (yaw === null) yaw = heading;
    yaw += Math.atan2(Math.sin(heading - yaw), Math.cos(heading - yaw)) * (1 - Math.exp(-dt / 0.25));
    const fx = Math.cos(yaw), fz = -Math.sin(yaw), { x, z } = car.object.position;
    camera.position.set(x - 6.5 * fx, 3.0, z - 6.5 * fz);
    camera.lookAt(x + 9 * fx, 0, z + 9 * fz);
    renderer.render(scene, camera);
  }

  return {
    render,
    reset() { yaw = null; },
    lowerResolution() { if (ratio > 1) { ratio = Math.max(1, ratio - 0.25); width = 0; } },
    drawCalls: () => renderer.info.render.calls
  };
}
