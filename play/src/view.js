// Everything three.js. Reads sim state, never writes it.
// Mapping: three x = sim X, three y = up, three z = -sim Y (so the car's left is -z).
// Every shape and texture is made here at load: nothing is downloaded, and the car is an original design.
import * as THREE from '../vendor/three.module.min.js';
import { CAR, PLANKS, RIPPLES } from './sim.js';
import { grinding, slipping as slips } from './sound.js';   // one rule for the picture and the sound
import { LOOKS } from './config.js';

const R = 0.30;                 // wheel radius, m
const ARM = 0.57;               // suspension arm length, tub to wheel, m
const HAZE = LOOKS[0].haze;   // sky at the horizon; the fog is the horizon colour. setLook changes both with the day's car.
const SUN = [-4, 10, 6];

// Road coordinates (s along, d left of centre, h up) to world. Extrapolates past both ends.
export function toWorld(road, s, d, h) {
  const i = Math.max(0, Math.min(road.n - 1, Math.floor(s / road.ds))), t = s - i * road.ds;
  const tx = road.TX[i], ty = road.TY[i];
  return [road.X[i] + tx * t - ty * d, h, -(road.Y[i] + ty * t + tx * d)];
}

// ---------- building blocks ----------
// A texture drawn at load. Node (the tests) has no canvas, so there it is null and materials go plain.
function drawn(size, draw, repeat) {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  draw(c.getContext('2d'), size);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}
let soft, slab;   // a white dot fading to clear: smoke, dust and tree shadows. And a feathered slab: the car's shadow.
const softSlab = () => slab || (slab = drawn(64, (ctx, n) => {
  ctx.shadowColor = '#fff'; ctx.shadowBlur = 9; ctx.fillStyle = '#fff';
  ctx.fillRect(14, 16, n - 28, n - 32);
}));
const softDot = () => soft || (soft = drawn(64, (ctx, n) => {
  const g = ctx.createRadialGradient(n / 2, n / 2, 0, n / 2, n / 2, n / 2);
  g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.45, 'rgba(255,255,255,0.75)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g; ctx.fillRect(0, 0, n, n);
}));
// Speckle in two tones over a base colour.
const speckle = (base, light, dark, dots) => (ctx, n) => {
  let seed = 11; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  ctx.fillStyle = base; ctx.fillRect(0, 0, n, n);
  for (let i = 0; i < dots; i++) { ctx.fillStyle = rnd() < 0.5 ? light : dark; ctx.fillRect(rnd() * n, rnd() * n, 1 + rnd() * 2, 1 + rnd() * 2); }
};

// One geometry from many, each painted one colour, so a whole object is one draw call.
// A part may carry paint(x, y, z, up): a colour for one triangle from its middle and how far it faces up, or nothing.
function merged(parts) {
  const pos = [], nor = [], col = [], uv = [], c = new THREE.Color();
  for (const [geo, color, paint] of parts) {
    const g = geo.index ? geo.toNonIndexed() : geo, n = g.attributes.position.count, u = g.attributes.uv;
    const P = g.attributes.position.array, N = g.attributes.normal.array;
    for (let i = 0; i < n * 3; i++) { pos.push(P[i]); nor.push(N[i]); }
    for (let i = 0; i < n; i++) {
      const t = (i - i % 3) * 3;   // this triangle's first corner
      c.set(paint && paint((P[t] + P[t + 3] + P[t + 6]) / 3, (P[t + 1] + P[t + 4] + P[t + 7]) / 3, (P[t + 2] + P[t + 5] + P[t + 8]) / 3, N[t + 1] + N[t + 4] + N[t + 7]) || color);
      col.push(c.r, c.g, c.b); uv.push(u ? u.getX(i) : 0, u ? u.getY(i) : 0);
    }
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  out.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  out.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  return out;
}
const bx = (sx, sy, sz, x, y, z) => new THREE.BoxGeometry(sx, sy, sz).translate(x, y, z);
// Several merged geometries as one, each already moved to its place: one draw call for all of them.
function join(geos) {
  const out = new THREE.BufferGeometry();
  for (const [name, size] of [['position', 3], ['normal', 3], ['color', 3], ['uv', 2]])
    out.setAttribute(name, new THREE.Float32BufferAttribute(geos.flatMap(g => Array.from(g.attributes[name].array)), size));
  return out;
}

// A smooth closed body through cross-sections [x, half-width, bottom, top], front to back, centred on z0.
function loft(sections, z0 = 0, n = 12) {
  const pos = [], idx = [], m = sections.length;
  for (const [x, hw, y0, y1] of sections) for (let k = 0; k < n; k++) {
    const t = (k + 0.5) / n * 2 * Math.PI, cz = Math.cos(t), sy = Math.sin(t);   // squarer than an ellipse
    pos.push(x, (y0 + y1) / 2 + (y1 - y0) / 2 * Math.sign(sy) * Math.abs(sy) ** 0.6, z0 + hw * Math.sign(cz) * Math.abs(cz) ** 0.6);
  }
  for (let i = 0; i < m - 1; i++) for (let k = 0; k < n; k++) {
    const a = i * n + k, b = i * n + (k + 1) % n;
    idx.push(a, b, a + n, b, b + n, a + n);
  }
  for (const [i, front] of [[0, true], [m - 1, false]]) {
    const c = pos.length / 3, [x, , y0, y1] = sections[i];
    pos.push(x, (y0 + y1) / 2, z0);
    for (let k = 0; k < n; k++) { const a = i * n + k, b = i * n + (k + 1) % n; idx.push(c, front ? b : a, front ? a : b); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

// ---------- world ----------
// One mesh from any number of grids in road coordinates: every s in `ss` crossed with every d in `ds`
// (`ds` may be a function of s). Each grid has its own colour. Flat layers are painted in `order`
// without depth writes, so they cannot z-fight.
function ribbons(road, grids, material, order) {
  const pos = [], col = [], uv = [], idx = [], c = new THREE.Color();
  for (const { ss, ds, h, color = 0xffffff } of grids) {
    const base = pos.length / 3;
    let w = 0;
    c.set(color);
    for (const s of ss) {
      const row = typeof ds === 'function' ? ds(s) : ds;
      w = row.length;
      for (const d of row) { pos.push(...toWorld(road, s, d, h ? h(s, d) : 0)); col.push(c.r, c.g, c.b); uv.push(d / 2, s / 2); }
    }
    for (let i = 0; i < ss.length - 1; i++) for (let j = 0; j < w - 1; j++) {
      const a = base + i * w + j;
      idx.push(a, a + 1, a + w, a + 1, a + w + 1, a + w);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  const mesh = new THREE.Mesh(g, material);
  if (order !== undefined) { material.depthWrite = false; mesh.renderOrder = order; }
  return mesh;
}
const lit = (more = {}) => new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide, ...more });

function span(a, b, step) {
  const n = Math.max(1, Math.ceil((b - a) / step));
  return Array.from({ length: n + 1 }, (_, i) => a + (b - a) * i / n);
}

// Where the road bends: [{ s0, s1, side }], side being the outside of the bend as a sign of d.
function bendsOf(road, end) {
  const out = [];
  let cur = null;
  for (let s = 0; s < end; s += 2) {
    const i = Math.min(road.n - 9, Math.floor(s / road.ds));
    const cross = road.TX[i] * road.TY[i + 8] - road.TY[i] * road.TX[i + 8];
    const side = Math.abs(cross) > 1e-3 ? -Math.sign(cross) : 0;
    if (cur && side === cur.side) cur.s1 = s + 2;
    else { cur = side ? { s0: s, s1: s + 2, side } : null; if (cur) out.push(cur); }
  }
  return out;
}

export function buildWorld(road, line) {
  const world = new THREE.Group();
  const add = (name, mesh) => { mesh.name = name; world.add(mesh); return mesh; };
  const end = road.finish + 70, H = road.half, m = new THREE.Matrix4(), tint = new THREE.Color(), v3 = new THREE.Vector3();
  let seed = 7; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const bends = bendsOf(road, end);
  // Gravel on the outside of each bend and well past its exit. Paint only: the model treats all off-road alike.
  // A lost car slides up to 26 m off the edge before it is put back (20 wobbly drivers in every broken and
  // wrong-part car), so from the first bend on nothing solid stands within CLEAR of the road.
  const CLEAR = 28, SAFE_UNTIL = 170;
  const trapWidth = (bend, s) => { const t = Math.max(0, Math.min(1, Math.min(s - bend.s0 + 5, bend.s1 + 70 - s) / 25)); return (CLEAR - 1) * t * t * (3 - 2 * t); };
  const trapAt = (s, side) => { let w = 0; for (const b of bends) if (b.side === side) w = Math.max(w, trapWidth(b, s)); return w; };

  // how far a point is from the road, for hills and forest
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  const samples = [];
  for (let i = 0; i < road.n; i += 40) {
    samples.push([road.X[i], -road.Y[i]]);
    x0 = Math.min(x0, road.X[i]); x1 = Math.max(x1, road.X[i]); z0 = Math.min(z0, -road.Y[i]); z1 = Math.max(z1, -road.Y[i]);
  }
  const fromRoad = (x, z) => { let best = Infinity; for (const [px, pz] of samples) best = Math.min(best, (x - px) ** 2 + (z - pz) ** 2); return Math.sqrt(best); };
  const ramp = (v, a, b) => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
  const hillAt = (x, z) => {
    const d = fromRoad(x, z);
    return ramp(d, 110, 330) * (17 + 9 * Math.sin(x * 0.011 + 1.3) * Math.cos(z * 0.013) + 6 * Math.sin(x * 0.031 + z * 0.027)) + ramp(d, 420, 760) * (55 + 30 * Math.sin(x * 0.006) * Math.sin(z * 0.007 + 2));
  };

  // ---- flat layers, painted bottom to top ----
  const grass = drawn(64, (ctx, n) => {
    speckle('#58a84a', '#63b254', '#4f9c42', 260)(ctx, n);
    ctx.fillStyle = 'rgba(255,255,255,0.06)'; ctx.fillRect(0, 0, n / 2, n);   // mown stripes
  }, true);
  if (grass) grass.repeat.set(600, 600);   // 8 m a tile: 4 m mown stripes
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(4800, 4800),
    new THREE.MeshLambertMaterial({ color: grass ? 0xffffff : 0x58a84a, map: grass, depthWrite: false }));
  ground.rotation.x = -Math.PI / 2;
  ground.position.set((x0 + x1) / 2, 0, (z0 + z1) / 2);
  ground.renderOrder = -6;
  add('ground', ground);

  // A concrete edge and a close-mown verge along both sides, then the gravel laid over them.
  const length = span(-40, end, 2), verge = [];
  for (const side of [-1, 1]) verge.push({ ss: length, ds: [side * (H + 0.35), side * (H + 5)], color: 0x6cba5a }, { ss: length, ds: [side * H, side * (H + 0.35)], color: 0xa4a9b0 });
  const gravel = bends.map(b => ({ ss: span(b.s0 - 5, b.s1 + 70, 3), ds: s => [b.side * (H + 0.35), b.side * (H + 0.35 + trapWidth(b, s))], color: 0xd8c79c }));
  const grain = drawn(64, speckle('#ffffff', '#f4f4f4', '#d2d2d2', 700), true);   // 2 m a tile over the verge and the gravel
  add('gravel', ribbons(road, [...verge, ...gravel], lit({ map: grain }), -5));

  const asphalt = drawn(128, speckle('#41464e', '#4a5059', '#393d44', 1500), true);
  add('road', ribbons(road, [{ ss: length, ds: [-H, H], color: asphalt ? 0xffffff : 0x41464e }], lit({ map: asphalt }), -4));

  const paint = [], WHITE = 0xf2f2ee, RED = 0xe2382f;
  for (const d of [H - 0.15, -H + 0.15]) paint.push({ ss: length, ds: [d - 0.07, d + 0.07], color: WHITE });
  for (let s = -36; s < end - 3; s += 9) paint.push({ ss: span(s, s + 3, 1), ds: [-0.06, 0.06], color: WHITE });
  for (let n = 0; n < 6; n++) {   // grid slots on the start straight
    const s = 6 + n * 8, d = n % 2 ? -1.9 : 1.9;
    paint.push({ ss: [s, s + 0.18], ds: [d - 1.1, d + 1.1], color: WHITE });
    for (const e of [-1.1, 1.02]) paint.push({ ss: [s - 1.6, s], ds: [d + e, d + e + 0.08], color: WHITE });
  }
  // Red and white kerbs along both edges of every bend. Paint only: the model has no kerb to hit.
  for (const b of bends) for (let s = b.s0; s < b.s1; s += 2) for (const side of [-1, 1])
    paint.push({ ss: [s, s + 2], ds: [side * (H - 0.95), side * (H - 0.3)], color: (s / 2) % 2 ? WHITE : RED });
  paint.push({ ss: [road.finish, road.finish + 1], ds: [-H, H], color: WHITE });
  for (let r = 0; r < 2; r++) for (let c = 0; c < 18; c++) if ((r + c) % 2)   // black squares over the white line
    paint.push({ ss: [road.finish + r * 0.5, road.finish + r * 0.5 + 0.5], ds: [-H + c * 0.5, -H + c * 0.5 + 0.5], color: 0x111111 });
  add('paint', ribbons(road, paint, lit(), -3));

  // Rubber laid down on the racing line: darker where the rival drives.
  // Two widths laid over each other, so it is darkest in the middle.
  if (line) add('rubber', ribbons(road, [1.3, 0.65].map(half => ({ ss: span(0, road.finish, 3), ds: s => { const c = line.d[Math.min(road.n - 1, Math.round(s / road.ds))]; return [c - half, c + half]; } })),
    new THREE.MeshBasicMaterial({ color: 0x08090b, transparent: true, opacity: 0.1 }), -2));

  // Planks and ripples take their shape from the sim's own height function.
  const onRoad = (s, d) => road.height(s, d) + 0.004;
  const planks = [], w = PLANKS.width;
  PLANKS.rows.forEach((s0, n) => {
    for (let col = Math.floor(-H / w); col * w < H; col++) {
      if ((col + n) % 2 !== 0) continue;
      planks.push({ ss: span(s0, s0 + PLANKS.len, 0.5), ds: [0, 0.075, 0.15, 0.5, 0.85, 0.925, 1].map(f => (col + f) * w), h: onRoad, color: (col + n) % 4 ? 0xe2c48a : 0xd6b577 });
    }
  });
  add('planks', ribbons(road, planks, lit()));   // timber

  const ripples = [];
  for (let s = RIPPLES.s0 + RIPPLES.wave / 2; s < RIPPLES.s1; s += RIPPLES.wave)
    for (const [from, to, color] of [[-0.6, -0.3, 0x7d838b], [-0.3, 0.3, 0xc4c8cd], [0.3, 0.6, 0x7d838b]])   // a pale crest between darker slopes, so it reads as raised
      ripples.push({ ss: span(s + from, s + to, 0.15), ds: [-H, H], h: s2 => road.height(s2, 0) + 0.004, color });
  add('ripples', ribbons(road, ripples, lit()));

  // ---- trackside ----
  // A low red and white barrier behind each gravel trap, and behind it a grass bank for the people watching.
  const wallPos = [], wallCol = [], BANK = [2.6, 9, 3.2], watching = [];   // bank: starts this far behind the gravel, this deep, this high
  const banked = (s, side) => bends.some(b => b.side === side && s > b.s0 + 14 && s < b.s1 + 51);
  for (const b of bends) {
    let last = null;
    for (const s of span(b.s0 + 20, b.s1 + 45, 2)) {   // only where the trap is at full width
      const far = H + trapWidth(b, s), p = toWorld(road, s, b.side * (far + 1.1), 0);
      const foot = toWorld(road, s, b.side * (far + BANK[0]), 0), top = toWorld(road, s, b.side * (far + BANK[0] + BANK[1]), BANK[2]);
      if (last) {
        tint.set(Math.floor(s / 4) % 2 ? 0xf2f2ee : 0xe2382f);
        wallPos.push(last.p[0], 0, last.p[2], p[0], 0, p[2], last.p[0], 0.85, last.p[2], p[0], 0, p[2], p[0], 0.85, p[2], last.p[0], 0.85, last.p[2]);
        for (let i = 0; i < 6; i++) wallCol.push(tint.r, tint.g, tint.b);
        tint.set(Math.floor(s / 4) % 2 ? 0x55a348 : 0x4d9a41);
        wallPos.push(...last.foot, ...foot, ...last.top, ...foot, ...top, ...last.top);
        for (let i = 0; i < 6; i++) wallCol.push(tint.r, tint.g, tint.b);
      }
      last = { p, foot, top };
    }
    // people on the middle of the bank, in rows up the slope
    const mid = (b.s0 + b.s1) / 2 + 30;
    for (let s = mid - 34; s < mid + 34; s += 0.95) for (let row = 0; row < 5; row++) if (rnd() < 0.62) {
      const t = 0.18 + row * 0.17, i = Math.min(road.n - 1, Math.floor(s / road.ds));
      watching.push([toWorld(road, s + rnd() * 0.4, b.side * (H + trapWidth(b, s) + BANK[0] + BANK[1] * t), BANK[2] * t + 0.42), Math.atan2(road.TY[i], road.TX[i])]);
    }
  }
  const wallGeo = new THREE.BufferGeometry();
  wallGeo.setAttribute('position', new THREE.Float32BufferAttribute(wallPos, 3));
  wallGeo.setAttribute('color', new THREE.Float32BufferAttribute(wallCol, 3));
  wallGeo.computeVertexNormals();
  add('barrier', new THREE.Mesh(wallGeo, lit()));
  const crowdColors = [0xe2382f, 0xf2f2ee, 0x2b62e3, 0xf2c12e, 0x3a3f47, 0x4fae5a];
  const crowd = new THREE.InstancedMesh(new THREE.BoxGeometry(0.42, 0.84, 0.5), new THREE.MeshLambertMaterial(), watching.length);   // larger than life, to read from the road
  watching.forEach(([p, turn], i) => {
    crowd.setMatrixAt(i, m.makeRotationY(turn).setPosition(p[0], p[1], p[2]));
    crowd.setColorAt(i, tint.set(crowdColors[Math.floor(rnd() * crowdColors.length)]));
  });
  add('crowd', crowd);

  // Arrow boards on the outside of each bend, facing the car as it arrives. A right-hand bend shows the
  // back of the same board, which mirrors the arrows.
  const arrows = drawn(128, (ctx, n) => {
    ctx.fillStyle = '#f4f4f0'; ctx.fillRect(0, 0, n, n);
    ctx.fillStyle = '#e2382f';
    for (let i = 0; i < 3; i++) {
      const x = n * (0.08 + i * 0.31);
      ctx.beginPath();
      ctx.moveTo(x + n * 0.2, n * 0.1); ctx.lineTo(x + n * 0.1, n * 0.1); ctx.lineTo(x, n * 0.5); ctx.lineTo(x + n * 0.1, n * 0.9);
      ctx.lineTo(x + n * 0.2, n * 0.9); ctx.lineTo(x + n * 0.1, n * 0.5); ctx.closePath(); ctx.fill();
    }
  });
  const boardAt = [];
  for (const b of bends) if (b.s1 - b.s0 > 60) for (const s of [b.s0 + 30, b.s0 + 52, b.s0 + 74]) {
    const i = Math.min(road.n - 1, Math.floor((b.s0 + 8) / road.ds));
    boardAt.push([toWorld(road, s, b.side * (H + 2.6 + trapWidth(b, s)), 2.1), Math.atan2(-road.TX[i], road.TY[i]) + (b.side > 0 ? Math.PI : 0)]);
  }
  const boards = new THREE.InstancedMesh(new THREE.PlaneGeometry(6.4, 2.2),   // big: they stand behind the gravel
    new THREE.MeshBasicMaterial({ color: arrows ? 0xffffff : 0xe2382f, map: arrows, side: THREE.DoubleSide }), boardAt.length);
  boardAt.forEach(([p, turn], i) => boards.setMatrixAt(i, m.makeRotationY(turn).setPosition(p[0], p[1], p[2])));
  add('boards', boards);

  // Grandstands at the start and the finish, set well back. The crowd is part of the same mesh.
  const stand = (s, side, len) => {
    const parts = [];
    for (let k = 0; k < 5; k++) {
      parts.push([bx(len, 0.5 * (k + 1), 1.0, 0, 0.25 * (k + 1), k), 0xb9bec6]);
      for (let x = -len / 2 + 0.4; x < len / 2 - 0.2; x += 0.62) if (rnd() < 0.8)
        parts.push([bx(0.34, 0.5, 0.26, x, 0.5 * (k + 1) + 0.25, k + 0.1), crowdColors[Math.floor(rnd() * crowdColors.length)]]);
    }
    parts.push([bx(len, 3.4, 0.15, 0, 1.7, 4.6), 0x8b919b], [bx(len + 1, 0.14, 6.4, 0, 4.9, 1.9), 0xd8362f]);
    for (const x of [-len / 2, 0, len / 2]) parts.push([bx(0.16, 4.9, 0.16, x, 2.45, -0.9), 0x3a3f47]);
    for (let x = -len / 2 + 2, k = 0; x < len / 2; x += 6.5, k++)   // flags along the roof
      parts.push([bx(0.07, 1.9, 0.07, x, 5.9, 4.6), 0x3a3f47], [bx(1.1, 0.6, 0.04, x + 0.58, 6.5, 4.6), crowdColors[k % 4]]);
    return beside(parts, s, side);
  };
  // Put a merged shape at a place on the road: its x runs along the road and its z away from it, `off` metres from the centre.
  // Everything built this way ends up in one mesh.
  const trackside = [];
  const placed = (parts, s, off, flip) => {
    const i = Math.min(road.n - 1, Math.floor(s / road.ds)), p = toWorld(road, s, off, 0);
    const geo = merged(parts).rotateY(Math.atan2(road.TY[i], road.TX[i]) + (flip ? Math.PI : 0)).translate(p[0], 0, p[2]);
    trackside.push(geo);
    return geo;
  };
  const beside = (parts, s, side) => placed(parts, s, side * (H + 10), side > 0);
  const stands = [[92, -1, 36], [road.finish + 34, 1, 30]];   // far enough ahead to be in a phone's narrow view from the first frame
  stands.forEach(([s, side, len]) => stand(s, side, len));

  // Pit lane along the start straight: a wall, a lane, and a row of garages with people on the roof.
  const PITS = [36, 1, 66], pitParts = [
    [bx(PITS[2], 0.02, 3.6, 0, 0.012, -1.9), 0x4a4f57], [bx(PITS[2], 0.9, 0.3, 0, 0.45, -4), 0xd9dcdf], [bx(PITS[2], 0.1, 0.34, 0, 0.95, -4), 0xe2382f],
    [bx(PITS[2], 3.6, 6, 0, 1.8, 3), 0xe6e8ea], [bx(PITS[2], 0.55, 0.12, 0, 3.25, -0.05), 0x2457d6], [bx(PITS[2] + 1, 0.16, 7.6, 0, 3.68, 2.5), 0x8b919b],
    [bx(PITS[2], 0.5, 0.08, 0, 4.0, -1.2), 0x3a3f47]];
  for (let x = -PITS[2] / 2 + 3.3; x < PITS[2] / 2; x += 6.6) pitParts.push([bx(4.8, 2.6, 0.1, x, 1.3, -0.04), 0x23272d]);   // garage doors
  for (let x = -PITS[2] / 2 + 0.5; x < PITS[2] / 2; x += 0.8) if (rnd() < 0.6)
    pitParts.push([bx(0.34, 0.56, 0.26, x, 4.04, -0.7 + rnd() * 0.5), crowdColors[Math.floor(rnd() * crowdColors.length)]]);
  beside(pitParts, PITS[0], PITS[1]);

  // Green lights over the grid: the car is already rolling.
  const lightParts = [[bx(0.35, 0.5, 2 * H + 1.8, 0, 5.3, 0), 0x16181c]];
  for (const side of [-1, 1]) lightParts.push([bx(0.3, 5.5, 0.3, 0, 2.75, side * (H + 0.6)), 0x3a3f47]);
  for (let c = -2; c <= 2; c++) {
    lightParts.push([bx(0.3, 1.0, 0.6, 0, 4.6, c * 1.25), 0x0e0f12]);
    for (const y of [4.38, 4.82]) lightParts.push([new THREE.SphereGeometry(0.17, 8, 6).translate(-0.12, y, c * 1.25), 0x4dff7c]);
  }
  placed(lightParts, 44, 0);

  // A gantry over the finish line, with a chequered beam.
  const gantryParts = [[bx(0.45, 0.85, 2 * H + 1.8, 0, 5.0, 0), 0x16181c]];
  for (const side of [-1, 1]) gantryParts.push([bx(0.3, 5.4, 0.3, 0, 2.7, side * (H + 0.6)), 0xf2f2ee]);
  for (let r = 0; r < 2; r++) for (let c = 0; c < 21; c++) if ((r + c) % 2)
    gantryParts.push([bx(0.47, 0.42, 0.5, 0, 4.79 + r * 0.42, -H - 0.75 + c * 0.5 + 0.25), 0xf2f2ee]);
  placed(gantryParts, road.finish, 0);
  add('trackside', new THREE.Mesh(join(trackside), lit()));

  // ---- trees, hills, sky ----
  const conifer = merged([
    [new THREE.CylinderGeometry(0.18, 0.26, 1.3, 5).translate(0, 0.65, 0), 0x6d4c30],
    [new THREE.ConeGeometry(1.9, 2.9, 7).translate(0, 2.5, 0), 0x2b7439],
    [new THREE.ConeGeometry(1.45, 2.5, 7).translate(0, 4.0, 0), 0x318241],
    [new THREE.ConeGeometry(0.95, 2.1, 7).translate(0, 5.4, 0), 0x3a8f49]]);
  const leafy = merged([
    [new THREE.CylinderGeometry(0.2, 0.3, 2.2, 5).translate(0, 1.1, 0), 0x6d4c30],
    [new THREE.IcosahedronGeometry(1.9, 1).scale(1, 0.85, 1).translate(0, 3.5, 0), 0x55a043],
    [new THREE.IcosahedronGeometry(1.25, 0).translate(1.0, 2.8, 0.5), 0x478f39]]);
  const spots = [[], []];   // [conifers, leafy]: [x, y, z, size]
  for (let s = -40; s <= end + 70; s += 6) for (const side of [-1, 1]) {
    const trap = trapAt(s + 3, side), inStand = [...stands, PITS].some(([at, sd, len]) => sd === side && Math.abs(s - at) < len / 2 + 6);
    const d = side * (H + (inStand ? 24 : s > SAFE_UNTIL - 12 ? Math.max(CLEAR, trap + (banked(s + 3, side) ? 14 : 3)) : 7) + rnd() * rnd() * 48), p = toWorld(road, s + rnd() * 6, d, 0);
    spots[rnd() < 0.62 ? 0 : 1].push([p[0], 0, p[2], 0.75 + rnd() * 0.85]);
  }
  for (let i = 0; i < 520; i++) {   // forest on the hills
    const x = x0 - 520 + rnd() * (x1 - x0 + 1040), z = z0 - 520 + rnd() * (z1 - z0 + 1040), d = fromRoad(x, z);
    if (d > 125 && d < 560) spots[0].push([x, hillAt(x, z) - 0.4, z, 1.5 + rnd() * 1.6]);
  }
  const foliage = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
  [conifer, leafy].forEach((geo, kind) => {
    const trees = new THREE.InstancedMesh(geo, foliage, spots[kind].length);
    spots[kind].forEach(([x, y, z, size], i) => {
      trees.setMatrixAt(i, m.makeRotationY(rnd() * 6.3).scale(v3.set(size, size * (0.85 + rnd() * 0.3), size)).setPosition(x, y, z));
      trees.setColorAt(i, tint.setScalar(0.78 + rnd() * 0.3));
    });
    add(kind ? 'leafy' : 'conifers', trees);
  });
  // Every trackside tree stands on a soft shadow, thrown away from the sun.
  const near = [...spots[0], ...spots[1]].filter(p => p[1] === 0);
  const shade = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0x0c1a10, map: softDot(), transparent: true, opacity: 0.42, depthWrite: false }), near.length);
  near.forEach(([x, , z, size], i) => shade.setMatrixAt(i, m.makeScale(6.5 * size, 1, 5.2 * size).setPosition(x - SUN[0] * 0.22 * size, 0.03, z - SUN[2] * 0.22 * size)));
  add('shade', shade);

  // Hills rise well away from the road, then mountains behind them.
  const step = 55, nx = Math.ceil((x1 - x0 + 1900) / step), nz = Math.ceil((z1 - z0 + 1900) / step), hp = [], hc = [];
  const low = new THREE.Color(0x4c9845), high = new THREE.Color(0x7fa08a);
  const corner = (i, j) => { const x = x0 - 950 + i * step, z = z0 - 950 + j * step; return [x, hillAt(x, z), z]; };
  for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) {
    const q = [corner(i, j), corner(i + 1, j), corner(i, j + 1), corner(i + 1, j + 1)];
    if (q.every(p => p[1] === 0)) continue;
    for (const k of [0, 2, 1, 1, 2, 3]) { hp.push(...q[k]); tint.lerpColors(low, high, Math.min(1, q[k][1] / 70)); hc.push(tint.r, tint.g, tint.b); }
  }
  const hillGeo = new THREE.BufferGeometry();
  hillGeo.setAttribute('position', new THREE.Float32BufferAttribute(hp, 3));
  hillGeo.setAttribute('color', new THREE.Float32BufferAttribute(hc, 3));
  hillGeo.computeVertexNormals();
  add('hills', new THREE.Mesh(hillGeo, new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true })));

  const puffsOfCloud = [];
  for (let i = 0; i < 13; i++) {
    const turn = rnd() * 6.3, far = 650 + rnd() * 750, cx = (x0 + x1) / 2 + Math.cos(turn) * far, cz = (z0 + z1) / 2 + Math.sin(turn) * far, cy = 210 + rnd() * 120;
    for (let k = 0; k < 4; k++) puffsOfCloud.push([cx + (k - 1.5) * 52 + rnd() * 16, cy + (k === 1 || k === 2 ? 12 : 0), cz + rnd() * 30, (k === 1 || k === 2 ? 52 : 34) + rnd() * 18]);
  }
  // white on top, a blue-grey shade underneath
  const cloudGeo = new THREE.IcosahedronGeometry(1, 2), cp = cloudGeo.attributes.position, cloudCol = [], under = new THREE.Color(0xb4c6de), over = new THREE.Color(0xffffff);
  for (let i = 0; i < cp.count; i++) { tint.lerpColors(under, over, ramp(cp.getY(i), -0.75, 0.35)); cloudCol.push(tint.r, tint.g, tint.b); }
  cloudGeo.setAttribute('color', new THREE.Float32BufferAttribute(cloudCol, 3));
  const clouds = new THREE.InstancedMesh(cloudGeo, new THREE.MeshBasicMaterial({ vertexColors: true, fog: false }), puffsOfCloud.length);
  puffsOfCloud.forEach(([x, y, z, size], i) => clouds.setMatrixAt(i, m.makeScale(size * 1.4, size * 0.5, size).setPosition(x, y, z)));
  add('clouds', clouds);

  // Hot-air balloons far off: striped, each its own colour.
  const balloon = merged([
    [new THREE.SphereGeometry(1, 12, 8).scale(1, 1.18, 1), 0xffffff, (x, y, z) => Math.floor((Math.atan2(z, x) + Math.PI) / (Math.PI / 6)) % 2 && 0x9a9a9a],
    [new THREE.CylinderGeometry(0.5, 0.2, 0.55, 12, 1, true).translate(0, -1.3, 0), 0xffffff],
    [bx(0.3, 0.24, 0.3, 0, -1.85, 0), 0x6d4c30]]);
  const afloat = [[250, -230, 70, 0xe2382f], [470, 260, 105, 0xf2c12e], [680, -300, 88, 0x2b62e3], [120, 380, 125, 0xf2f2ee], [820, 200, 95, 0xff8f2e]];
  const balloons = new THREE.InstancedMesh(balloon, new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }), afloat.length);
  afloat.forEach(([s, d, y, color], i) => {
    const p = toWorld(road, s, d, y);
    balloons.setMatrixAt(i, m.makeScale(10, 10, 10).setPosition(p[0], y, p[2]));
    balloons.setColorAt(i, tint.set(color));
  });
  add('balloons', balloons);

  // Wind turbines on the hills, all facing the same wind, turning slowly.
  const WIND = 0.6, HUB = 46, mills = [[40, 300], [310, 330], [430, -330], [610, -300], [760, 330]].map(([s, d], i) => {
    const p = toWorld(road, s, d, 0);
    return { x: p[0], y: hillAt(p[0], p[2]) - 1, z: p[2], turn: i * 0.7 };
  });
  const towers = new THREE.InstancedMesh(merged([
    [new THREE.CylinderGeometry(0.8, 1.5, HUB, 8).translate(0, HUB / 2, 0), 0xe9edf0], [bx(2.2, 2.2, 5.2, 0, HUB, 0.6), 0xdfe4e8]]),
    new THREE.MeshLambertMaterial({ vertexColors: true }), mills.length);
  const blades = new THREE.InstancedMesh(merged([0, 1, 2].map(k => [bx(1.5, 21, 0.3, 0, 10.5, 0).rotateZ(k * 2 * Math.PI / 3), 0xf4f6f8])),
    new THREE.MeshLambertMaterial({ vertexColors: true }), mills.length);
  const face = new THREE.Matrix4().makeRotationY(WIND), roll = new THREE.Matrix4();
  mills.forEach((t, i) => towers.setMatrixAt(i, m.copy(face).setPosition(t.x, t.y, t.z)));
  add('towers', towers); add('blades', blades);
  world.userData.tick = dt => {
    mills.forEach((t, i) => {
      t.turn += dt * 1.1;
      blades.setMatrixAt(i, m.copy(face).multiply(roll.makeRotationZ(t.turn)).setPosition(t.x + Math.sin(WIND) * 3.4, t.y + HUB, t.z + Math.cos(WIND) * 3.4));
    });
    blades.instanceMatrix.needsUpdate = true;
  };
  world.userData.tick(0);
  return world;
}

// The sky: a dome that moves with the camera, pale at the horizon and blue overhead.
function makeSky() {
  const geo = new THREE.SphereGeometry(2400, 20, 10), p = geo.attributes.position, c = new THREE.Color();
  const col = new THREE.Float32BufferAttribute(p.count * 3, 3), haze = new THREE.Color(), zenith = new THREE.Color();
  geo.setAttribute('color', col);
  const paint = look => {
    haze.set(look.haze); zenith.set(look.zenith);
    for (let i = 0; i < p.count; i++) { c.lerpColors(haze, zenith, Math.max(0, p.getY(i) / 2400) ** 0.55); col.setXYZ(i, c.r, c.g, c.b); }
    col.needsUpdate = true;
  };
  paint(LOOKS[0]);
  const sky = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false, depthWrite: false }));
  sky.renderOrder = -10;
  sky.frustumCulled = false;
  sky.userData.paint = paint;
  return sky;
}

// ---------- car ----------
// The body as one list of painted shapes: x forward, y up, z right. An original single-seater.
function bodyParts() {
  const { a, b } = CAR, BLUE = LOOKS[0].paint, WHITE = 0xf4f5f7, DARK = 0x16181c, METAL = 0x767c86;
  const parts = [
    [loft([[2.27, 0.06, 0.21, 0.28], [2.05, 0.10, 0.19, 0.32], [1.78, 0.132, 0.17, 0.355]]), WHITE],              // nose cone
    [loft([[1.78, 0.134, 0.17, 0.36], [a, 0.17, 0.15, 0.40], [0.9, 0.23, 0.13, 0.45], [0.45, 0.27, 0.12, 0.52],
      [-0.1, 0.28, 0.12, 0.56], [-0.42, 0.26, 0.12, 0.61], [-0.58, 0.21, 0.12, 0.78], [-0.9, 0.20, 0.13, 0.62],
      [-b, 0.16, 0.15, 0.44], [-1.62, 0.11, 0.19, 0.37]]), BLUE, (x, y, z, up) => Math.abs(z) < 0.05 && up > 2 && WHITE],   // tub, airbox, engine cover, with a white stripe down the top
    [loft([[0.42, 0.13, 0.50, 0.54], [0.1, 0.17, 0.50, 0.578], [-0.36, 0.17, 0.50, 0.61]]), DARK],                  // cockpit
    [new THREE.SphereGeometry(0.125, 12, 8).translate(-0.13, 0.70, 0), WHITE],                                      // helmet
    [bx(0.1, 0.055, 0.2, -0.03, 0.71, 0), DARK],                                                                    // visor
    [bx(0.03, 0.1, 0.18, -0.475, 0.70, 0), DARK],                                                                   // airbox intake
    [bx(0.30, 0.028, 1.46, a + 0.78, 0.13, 0), BLUE], [bx(0.16, 0.022, 1.46, a + 0.64, 0.185, 0), WHITE],           // front wing and flap
    [bx(0.34, 0.03, 1.0, -b - 0.52, 0.84, 0), BLUE], [bx(0.14, 0.022, 1.0, -b - 0.69, 0.90, 0), WHITE],             // rear wing and flap
    [bx(0.2, 0.02, 0.045, -0.13, 0.822, 0), 0xe2382f],                                                              // helmet stripe
    [new THREE.CylinderGeometry(0.03, 0.03, 0.16, 8).rotateZ(Math.PI / 2).translate(-1.66, 0.25, 0.09), METAL],     // exhausts
    [new THREE.CylinderGeometry(0.03, 0.03, 0.16, 8).rotateZ(Math.PI / 2).translate(-1.66, 0.25, -0.09), METAL]
  ];
  for (const side of [-1, 1]) {
    parts.push(
      [loft([[0.55, 0.10, 0.14, 0.36], [0.3, 0.15, 0.12, 0.42], [-0.5, 0.15, 0.12, 0.40], [-0.95, 0.08, 0.14, 0.30]], side * 0.40, 10), BLUE],   // sidepod
      [bx(0.03, 0.15, 0.17, 0.555, 0.25, side * 0.40), DARK],                                                       // its intake
      [bx(0.36, 0.17, 0.025, a + 0.74, 0.20, side * 0.74), WHITE],                                                  // front wing endplate
      [bx(0.05, 0.08, 0.03, a + 0.78, 0.17, side * 0.07), DARK],
      [bx(0.50, 0.46, 0.025, -b - 0.56, 0.69, side * 0.5), WHITE],                                                  // rear wing endplate
      [bx(0.05, 0.42, 0.04, -b - 0.46, 0.62, side * 0.12), DARK],
      [bx(0.05, 0.06, 0.10, 0.32, 0.61, side * 0.34), BLUE], [bx(0.02, 0.02, 0.1, 0.32, 0.59, side * 0.27), DARK],  // mirror
      [bx(0.03, 0.08, 0.03, a - 0.24, 0.45, side * 0.1), METAL], [bx(0.03, 0.08, 0.03, -b - 0.2, 0.45, side * 0.08), METAL]);   // bar mounts
    for (const x of [a, -b]) parts.push([bx(0.24, 0.03, 0.30, x - 0.07, 0.555, side * 0.29), METAL]);                 // spring and damper mounts
  }
  return parts;
}
function wheelParts(width) {
  const w = width / 2, rw = width * 0.82, parts = [
    [new THREE.LatheGeometry([[0.185, -w], [0.272, -w], [R, -w + 0.045], [R, w - 0.045], [0.272, w], [0.185, w]].map(([r, y]) => new THREE.Vector2(r, y)), 22).rotateX(Math.PI / 2), 0x17181b],
    [new THREE.CylinderGeometry(0.19, 0.19, rw, 18).rotateX(Math.PI / 2), 0xd3d7dc],
    [new THREE.CylinderGeometry(0.065, 0.065, rw + 0.03, 8).rotateX(Math.PI / 2), 0x2a2d33],
    [bx(0.07, 0.014, width * 0.9, 0, R - 0.003, 0), 0x3c4047],    // one mark on the tread: the spin shows from behind
    [new THREE.RingGeometry(0.226, 0.246, 24).translate(0, 0, w + 0.002), 0xe8e8e2],                       // a white line on each sidewall
    [new THREE.RingGeometry(0.226, 0.246, 24).rotateY(Math.PI).translate(0, 0, -w - 0.002), 0xe8e8e2]];
  for (let k = 0; k < 5; k++) parts.push([bx(0.045, 0.12, rw + 0.012, 0, 0.12, 0).rotateZ(k * 2 * Math.PI / 5), 0x2a2d33]);
  return parts;
}
const cache = {};
const shape = (name, parts) => cache[name] || (cache[name] = merged(parts()));
const bodyGeo = () => shape('body', bodyParts), wheelGeo = front => shape(front ? 'front' : 'rear', () => wheelParts(front ? 0.28 : 0.34));

// Position, heading and attitude from a run.
function place(object, attitude, run) {
  object.position.set(run.X, 0, -run.Y);
  object.rotation.y = Math.atan2(run.hy, run.hx);
  attitude.position.y = run.z;
  attitude.rotation.set(run.roll, 0, -run.pitch);
}

export function makeCar() {
  const painted = new THREE.MeshPhongMaterial({ vertexColors: true, shininess: 70, specular: 0x3a3a3a });
  const solid = new THREE.MeshLambertMaterial({ vertexColors: true });
  const accent = new THREE.MeshLambertMaterial({ color: 0xff8a00, emissive: 0x552d00 });
  const STEEL = 0xc9ced6, METAL = 0x767c86, ROD = 0xe3e6ea;
  const group = (name, parent) => { const g = new THREE.Group(); g.name = name; parent.add(g); return g; };
  const mesh = (parent, geo, material, x, y, z, name = '') => {
    const o = new THREE.Mesh(geo, material);
    o.position.set(x, y, z); o.name = name; parent.add(o); return o;
  };
  const along = (r, len) => new THREE.CylinderGeometry(r, r, len, 8).rotateX(Math.PI / 2);   // a rod across the car

  const object = new THREE.Group();            // position and heading
  const attitude = group('attitude', object);  // heave, roll, pitch: body and wheels hang off this
  const body = group('body', attitude);
  const { a, b } = CAR, ht = CAR.track / 2;
  const shell = mesh(body, bodyGeo(), painted, 0, 0, 0);
  shell.userData.plain = true;   // "ride height" lights up the floor, not the whole car
  // The painted panels, found once by the first car's color, so another day's paint can be written over them.
  const shade = shell.geometry.attributes.color, tint = new THREE.Color(LOOKS[0].paint), panels = [];
  for (let i = 0; i < shade.count; i++) if (Math.abs(shade.getX(i) - tint.r) + Math.abs(shade.getY(i) - tint.g) + Math.abs(shade.getZ(i) - tint.b) < 0.004) panels.push(i);
  function setPaint(hex) { tint.set(hex); for (const i of panels) shade.setXYZ(i, tint.r, tint.g, tint.b); shade.needsUpdate = true; }
  mesh(body, shape('floor', () => [[bx(2.5, 0.03, 1.04, 0.05, 0.105, 0), 0x16181c]]), solid, 0, 0, 0);
  // The rear light brightens while the brake is held.
  const brakeLight = mesh(body, new THREE.BoxGeometry(0.03, 0.08, 0.15), new THREE.MeshBasicMaterial({ color: 0x8c1a14 }), -1.635, 0.34, 0, 'brakeLight');
  brakeLight.userData.plain = true;
  // The car's number: on top of the rear wing, where the chase camera reads it, and on both wing endplates.
  const digit = drawn(64, (ctx, n) => {
    ctx.fillStyle = '#f4f5f7'; ctx.beginPath(); ctx.arc(n / 2, n / 2, n / 2 - 2, 0, 7); ctx.fill();
    ctx.fillStyle = '#16181c'; ctx.font = `900 ${n * 0.74}px sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('7', n / 2, n * 0.54);
  });
  if (digit) mesh(body, shape('number', () => [
    [new THREE.PlaneGeometry(0.25, 0.25).rotateX(-Math.PI / 2).rotateY(-Math.PI / 2).translate(-b - 0.475, 0.858, 0), 0xffffff],
    [new THREE.PlaneGeometry(0.3, 0.3).translate(-b - 0.56, 0.69, 0.515), 0xffffff],
    [new THREE.PlaneGeometry(0.3, 0.3).rotateY(Math.PI).translate(-b - 0.56, 0.69, -0.515), 0xffffff]]),
    new THREE.MeshLambertMaterial({ map: digit, alphaTest: 0.5 }), 0, 0, 0, 'number').userData.plain = true;
  const shadow = mesh(object, new THREE.PlaneGeometry((a + b + 1.0) * 64 / 36, 1.9 * 64 / 32).rotateX(-Math.PI / 2),   // stays flat, just above plank height
    new THREE.MeshBasicMaterial({ color: 0x000000, map: softSlab(), transparent: true, opacity: 0.5, depthWrite: false }), 0, 0.08, 0, 'shadow');

  // The parts a player can change. Each is its own mesh, longest across the car, so it can light up, move and fatten.
  mesh(attitude, shape('rack', () => [[along(0.034, 1.1), ROD], [along(0.055, 0.34), METAL]]), solid, a + 0.16, 0.36, 0, 'rack');
  const bar = () => [[along(0.036, 0.9), ROD], [bx(0.04, 0.1, 0.04, 0, -0.05, 0.44), METAL], [bx(0.04, 0.1, 0.04, 0, -0.05, -0.44), METAL]];
  mesh(attitude, shape('bar', bar), solid, a - 0.24, 0.50, 0, 'frontBar');
  mesh(attitude, shape('bar', bar), solid, -b - 0.2, 0.50, 0, 'rearBar');

  const springs = group('springs', attitude);
  const frontSprings = group('frontSprings', springs), rearSprings = group('rearSprings', springs);
  const dampers = group('dampers', attitude), frontWheels = group('frontWheels', attitude);
  // a coil: rings down a spring that hangs from its top
  const springGeo = shape('spring', () => [0, 1, 2, 3, 4].map(k => [new THREE.TorusGeometry(0.058, 0.017, 5, 12).rotateX(Math.PI / 2).translate(0, -0.03 - k * 0.045, 0), STEEL]));
  const damperGeo = shape('damper', () => [[new THREE.CylinderGeometry(0.036, 0.036, 0.14, 8).translate(0, -0.07, 0), 0x2e3238], [new THREE.CylinderGeometry(0.02, 0.02, 0.24, 6).translate(0, -0.12, 0), ROD]]);
  // two wishbones, each a V from the tub to the wheel
  const armGeo = side => shape('arm' + side, () => {
    const legs = [], long = Math.hypot(0.2, ARM);
    for (const y of [-0.075, 0.075]) for (const dx of [-0.2, 0.2])
      legs.push([new THREE.BoxGeometry(0.03, 0.022, long).rotateY(Math.atan2(-dx, side * ARM)).translate(dx / 2, y, side * ARM / 2), 0x5c626b]);
    return legs;
  });

  const wheels = [0, 1, 2, 3].map(i => {
    const front = i < 2, side = i % 2 ? 1 : -1;  // z sign: left is -z
    const x = front ? a : -b;
    const steer = group('wheel' + i, front ? frontWheels : attitude);
    steer.position.set(x, R, side * ht);
    const spin = mesh(steer, wheelGeo(front), solid, 0, 0, 0);
    const arm = mesh(attitude, armGeo(side), solid, x, R, side * (ht - ARM), 'arm' + i);   // pivots at the tub
    const spring = mesh(front ? frontSprings : rearSprings, springGeo, solid, x, 0.54, side * 0.40);
    const damper = mesh(dampers, damperGeo, solid, x - 0.14, 0.54, side * 0.40);
    return { side, steer, spin, arm, spring, damper };
  });

  let toeIn = 0;            // demonstration only, on the parked car
  function update(run, braking) {
    place(object, attitude, run);
    brakeLight.material.color.setHex(braking ? 0xff4a38 : 0x8c1a14);
    // the shadow falls away from the sun whichever way the car points
    const ox = -SUN[0] * 0.05, oz = -SUN[2] * 0.05, cos = Math.cos(object.rotation.y), sin = Math.sin(object.rotation.y);
    shadow.position.set((a - b) / 2 + 0.1 + ox * cos - oz * sin, 0.08, ox * sin + oz * cos);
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
      for (const o of meshes(name)) if (!o.userData.plain) o.material = accent;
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
      rearBar: [-b - 0.2, 0.50, 0.30], body: [0.1, 0.12, 0.52], frontWheels: [a, 0.58, CAR.track / 2]
    }[name];
    object.updateMatrixWorld(true);
    return attitude.localToWorld(new THREE.Vector3(x, y, side * z));
  }
  // The parts that can be tapped glow and fade: k runs 0..1.
  const GLOW = new THREE.Color(0x552d00), WARM = new THREE.Color(0xff8a00), HOT = new THREE.Color(0xffd7a0);
  function pulse(k) { accent.emissive.copy(GLOW).multiplyScalar(1 + 2.5 * k); accent.color.copy(WARM).lerp(HOT, 0.45 * k); }
  // Which of these named parts a ray lands on. Only what is in front counts: a ray that meets the bodywork
  // first lands on no part, even with a part behind it.
  function hit(ray, names) {
    object.updateMatrixWorld(true);
    const first = ray.intersectObject(attitude, true)[0];
    if (!first || first.object.userData.plain) return null;
    for (let o = first.object; o && o !== object; o = o.parent) if (names.includes(o.name)) return o.name;
    return null;
  }
  return { object, update, highlight, restore, animate, anchor, pulse, hit, setPaint };
}

// A see-through car in one colour: the car you just drove, and the rival. Body and four wheels only,
// to stay well under the phone's draw-call limit. It writes depth, so its far side does not show through.
export function makeGhost(color, opacity) {
  const material = new THREE.MeshLambertMaterial({ color, transparent: true, opacity });
  const object = new THREE.Group(), attitude = new THREE.Group();
  object.add(attitude);
  attitude.add(new THREE.Mesh(bodyGeo(), material));
  const wheels = [0, 1, 2, 3].map(i => {
    const o = new THREE.Mesh(wheelGeo(i < 2), material);
    o.position.set(i < 2 ? CAR.a : -CAR.b, R, (i % 2 ? 1 : -1) * CAR.track / 2);
    attitude.add(o);
    return o;
  });
  function update(run) {
    place(object, attitude, run);
    wheels.forEach((w, i) => { w.position.y = R + run.c[i]; w.rotation.y = run.angle[i]; });
  }
  return { object, update, setColor: hex => material.color.setHex(hex), setOpacity: o => { material.opacity = o; } };
}

// Raised three-quarter view from the front left, backed off until the car nearly fills the width.
export function questionPose(camera, run) {
  const yaw = Math.atan2(run.hy, run.hx), turn = yaw + 0.66, rise = 0.66;
  const centre = new THREE.Vector3(run.X + 0.16 * run.hx, 0.35, -(run.Y + 0.16 * run.hy));
  const out = new THREE.Vector3(Math.cos(turn) * Math.cos(rise), Math.sin(rise), -Math.sin(turn) * Math.cos(rise));
  const corners = [];
  for (const f of [-2.06, 2.3]) for (const l of [-0.93, 0.93]) for (const y of [0, 0.92])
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
export function createView(canvas, road, line) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  let ratio = Math.min(window.devicePixelRatio || 1, 2), width = 0, height = 0, yaw = null;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(HAZE);
  scene.fog = new THREE.Fog(HAZE, 140, 1000);   // the far ground fades into the horizon
  const sun = new THREE.DirectionalLight(0xfff0d2, 1.9);
  sun.position.set(...SUN);
  const car = makeCar();
  const ghostCar = makeGhost(0x9bd4ff, 0.38);
  const RIVAL_COLORS = [0xffd24a, 0xff8f2e, 0xff4a3d];   // yellow, orange, red: each rival is quicker than the last
  const rivalCar = makeGhost(RIVAL_COLORS[0], 0.9);   // nearly solid, so it is not taken for the see-through ghost
  const sky = makeSky();

  // Tire smoke on the road, dust off it: soft puffs that face the camera. One mesh for all of them.
  const PUFFS = 64, puffs = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1),
    new THREE.MeshBasicMaterial({ map: softDot(), transparent: true, opacity: 0.5, depthWrite: false }), PUFFS);
  puffs.frustumCulled = false;
  const puff = Array.from({ length: PUFFS }, () => ({ age: 9, x: 0, z: 0 })), pm = new THREE.Matrix4(), pv = new THREE.Vector3(), ps = new THREE.Vector3(), pw = new THREE.Vector3();
  const SMOKE = new THREE.Color(0xffffff), DUST = new THREE.Color(0xc9b386);
  for (let i = 0; i < PUFFS; i++) puffs.setColorAt(i, SMOKE);
  // Black lines where a sliding tire has been, and brown tracks where a wheel has run off the road.
  const SKIDS = 900, skidPos = new Float32Array(SKIDS * 18), skidCol = new Float32Array(SKIDS * 18), skidGeo = new THREE.BufferGeometry();
  skidGeo.setAttribute('position', new THREE.BufferAttribute(skidPos, 3).setUsage(THREE.DynamicDrawUsage));
  skidGeo.setAttribute('color', new THREE.BufferAttribute(skidCol, 3).setUsage(THREE.DynamicDrawUsage));
  const skids = new THREE.Mesh(skidGeo, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.42, depthWrite: false, side: THREE.DoubleSide }));
  const RUBBER = new THREE.Color(0x08090b), EARTH = new THREE.Color(0x4a3a20);
  skids.frustumCulled = false;
  const lastAt = [null, null, null, null];
  // Sparks from under the floor while the car rides its bump stops. run.stops is the sim's own count of ticks
  // spent there, so a ride height or damper change moves this with the physics. One landing does not light it:
  // with 20 wobbly drivers the pile-up peaks at 9 ticks on every fixed car, 13 on car 1's wrong parts, 33 to 52
  // on the sinking car and its two wrong parts. GRIND (sound.js) sits between.
  const SPARKS = 72, sparks = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1),
    new THREE.MeshBasicMaterial({ color: 0xffb84a, map: softDot(), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }), SPARKS);
  sparks.frustumCulled = false;
  const spark = Array.from({ length: SPARKS }, () => ({ age: 9, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, cx: 0, cz: 0 }));
  let nextPuff = 0, sincePuff = 0, nextSkid = 0, nextSpark = 0;
  const stopMem = { stops: 0, grind: 0 };
  let scraping = false, shake = 0, shakeT = 0, baseFov = 62;
  function fly(run, dt) {
    scraping = !!run && grinding(stopMem, run, dt);
    if (scraping) for (let k = 0; k < 4; k++) {
      const p = spark[nextSpark], f = -1.1 + Math.random() * 1.5, l = (Math.random() - 0.5) * 0.9, keep = 0.55 + Math.random() * 0.3, out = (Math.random() - 0.5) * 6;
      nextSpark = (nextSpark + 1) % SPARKS; p.age = 0; p.y = 0.06;
      p.x = run.X + f * run.hx - l * run.hy; p.z = -(run.Y + f * run.hy + l * run.hx);
      p.cx = run.vx * run.hx; p.cz = -run.vx * run.hy;   // the car's own speed, to draw the streak as seen from the car
      p.vx = keep * run.vx * run.hx - out * run.hy; p.vz = -(keep * run.vx * run.hy + out * run.hx); p.vy = 1 + Math.random() * 2.6;
    }
    spark.forEach((p, i) => {
      p.age += dt;
      if (p.age >= 0.45) { sparks.setMatrixAt(i, pm.makeScale(0, 0, 0)); return; }
      p.vy -= 9.8 * dt; p.x += p.vx * dt; p.z += p.vz * dt; p.y = Math.max(0.04, p.y + p.vy * dt);
      // a thin streak along its flight, always 1/30 s long, so it looks the same at any frame rate
      pv.set(p.vx - p.cx, p.vy, p.vz - p.cz);
      const len = Math.min(0.6, Math.max(0.14, pv.length() / 30)), wide = 0.05 + 0.07 * (1 - p.age / 0.45);
      pv.normalize(); ps.set(camera.position.x - p.x, camera.position.y - p.y, camera.position.z - p.z).cross(pv).normalize(); pw.crossVectors(pv, ps);
      sparks.setMatrixAt(i, pm.makeBasis(pv.multiplyScalar(len), ps.multiplyScalar(wide), pw).setPosition(p.x, p.y, p.z));
    });
    sparks.instanceMatrix.needsUpdate = true;
  }
  function trail(run, dt) {
    fly(run, dt);
    sincePuff += dt;
    const anyOff = run && (run.off[0] || run.off[1] || run.off[2] || run.off[3]);
    const sliding = run && (slips(run) || (run.vx > 3 && anyOff));
    // the picture shakes while the floor scrapes or a wheel is off the road, from the same two rules as the sparks and the dust
    shake = Math.max(shake * Math.exp(-dt / 0.12), run && run.vx > 3 && (scraping || anyOff) ? 1 : 0);
    if (sliding && sincePuff > 0.03) {
      sincePuff = 0;
      for (const side of [-1, 1]) {
        const p = puff[nextPuff];
        puffs.setColorAt(nextPuff, anyOff ? DUST : SMOKE);
        nextPuff = (nextPuff + 1) % PUFFS; p.age = 0;
        p.x = run.X - CAR.b * run.hx - side * CAR.track / 2 * run.hy; p.z = -(run.Y - CAR.b * run.hy + side * CAR.track / 2 * run.hx);
      }
      puffs.instanceColor.needsUpdate = true;
    }
    puff.forEach((p, i) => {
      p.age += dt;
      const size = p.age < 0.9 ? Math.min(0.5 + 2.6 * p.age, 7 * (0.9 - p.age)) : 0;   // swells, then thins away
      puffs.setMatrixAt(i, pm.compose(pv.set(p.x, 0.25 + 1.1 * p.age, p.z), camera.quaternion, ps.set(size, size, 1)));
    });
    puffs.instanceMatrix.needsUpdate = true;
    const slipping = run && slips(run);
    for (let i = 0; i < 4; i++) {
      const off = run && run.off[i] ? 1 : 0;
      if (!run || run.vx <= 3 || !(off || slipping)) { lastAt[i] = null; continue; }
      const f = i < 2 ? CAR.a : -CAR.b, l = (i % 2 ? -1 : 1) * CAR.track / 2;
      const x = run.X + f * run.hx - l * run.hy, z = -(run.Y + f * run.hy + l * run.hx), was = lastAt[i];
      if (!was || was[2] !== off) { lastAt[i] = [x, z, off]; continue; }   // a new line where the wheel leaves or rejoins the road
      const dx = x - was[0], dz = z - was[1], len = Math.hypot(dx, dz);
      if (len < 0.8) continue;
      if (len < 5) {   // longer than that is a put-back, not a slide
        const ox = -dz / len * 0.13, oz = dx / len * 0.13;
        skidPos.set([was[0] - ox, 0.012, was[1] - oz, was[0] + ox, 0.012, was[1] + oz, x - ox, 0.012, z - oz,
          was[0] + ox, 0.012, was[1] + oz, x + ox, 0.012, z + oz, x - ox, 0.012, z - oz], nextSkid * 18);
        const c = off ? EARTH : RUBBER;
        for (let k = 0; k < 6; k++) skidCol.set([c.r, c.g, c.b], nextSkid * 18 + k * 3);
        nextSkid = (nextSkid + 1) % SKIDS;
        skidGeo.attributes.position.needsUpdate = skidGeo.attributes.color.needsUpdate = true;
      }
      lastAt[i] = [x, z, off];
    }
  }

  const world = buildWorld(road, line), ray = new THREE.Raycaster();
  const still = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  scene.add(new THREE.HemisphereLight(0xeaf4ff, 0x6f8f5f, 1.55), sun, sky, world, car.object, ghostCar.object, rivalCar.object, skids, puffs, sparks);
  const camera = new THREE.PerspectiveCamera(62, 1, 0.3, 2600);
  const look = new THREE.Vector3();
  let asking = null;          // the question view: { parked, from, fromLook, t }

  function render(run, dt, ghost, rival, braking) {
    world.userData.tick(dt);
    // Checked every frame: in-app toolbars resize the page without a reliable event.
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (w && h && (w !== width || h !== height)) {
      width = w; height = h;
      renderer.setPixelRatio(ratio);
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.fov = baseFov = h >= w ? 62 : 50;
      camera.updateProjectionMatrix();
    }
    // The ghost starts exactly where the car does, so it fades in as the two come apart.
    const apart = ghost ? Math.hypot(ghost.X - run.X, ghost.Y - run.Y) : 0;
    ghostCar.object.visible = apart > 0.4;
    if (ghost) {
      // A ghost that drops back comes between the camera and the car: it thins out fast there, and is gone
      // before it fills the screen. Level with the car or ahead of it, it shows in full.
      const close = Math.max(0, Math.min(1, (Math.hypot(ghost.X - camera.position.x, -ghost.Y - camera.position.z) - 2.5) / 4));
      ghostCar.update(ghost);
      ghostCar.setOpacity(0.42 * Math.min(1, (apart - 0.4) / 1.0) * close * close);
    }
    rivalCar.object.visible = !!rival;
    if (rival) rivalCar.update(rival);
    if (asking) {
      car.update(asking.parked);
      // the parts that can be tapped glow and fade until one is picked
      asking.time += dt;
      car.pulse(asking.picked ? 0 : still ? 0.4 : 0.5 - 0.5 * Math.cos(asking.time * 5));
      asking.t = Math.min(1, asking.t + dt / 0.6);
      const e = asking.t * asking.t * (3 - 2 * asking.t), to = questionPose(camera, asking.parked);
      camera.fov = asking.t < 1 ? camera.fov + (baseFov - camera.fov) * (1 - Math.exp(-dt / 0.12)) : baseFov;   // back from the speed view
      camera.updateProjectionMatrix();
      camera.position.lerpVectors(asking.from, to.pos, e);
      look.lerpVectors(asking.fromLook, to.look, e);
      camera.lookAt(look);
    } else {
      car.update(run, braking);
      // follow where the car is going, not where it points, so a dart or a spin shows as the car turning in the frame
      const wx = run.hx * run.vx - run.hy * run.vy, wy = run.hy * run.vx + run.hx * run.vy;
      const heading = wx * wx + wy * wy > 9 ? Math.atan2(wy, wx) : Math.atan2(run.hy, run.hx);
      if (yaw === null) yaw = heading;
      yaw += Math.atan2(Math.sin(heading - yaw), Math.cos(heading - yaw)) * (1 - Math.exp(-dt / 0.25));
      const fx = Math.cos(yaw), fz = -Math.sin(yaw), { x, z } = car.object.position;
      camera.position.set(x - 6.5 * fx, 3.0, z - 6.5 * fz);
      look.set(x + 9 * fx, 0, z + 9 * fz);
      if (!still) {
        // Speed you can see: the view widens as the car gets faster (20 m/s at the start, about 37 at the flag).
        camera.fov += (baseFov + 8 * Math.max(0, Math.min(1, (run.vx - 18) / 20)) - camera.fov) * (1 - Math.exp(-dt / 0.4));
        camera.updateProjectionMatrix();
        shakeT += dt;
        camera.position.y += 0.05 * shake * Math.sin(shakeT * 71);
        look.y += 0.06 * shake * Math.sin(shakeT * 53 + 1);
      }
      camera.lookAt(look);
    }
    sky.position.copy(camera.position);
    trail(asking ? null : run, dt);   // after the camera, which the puffs face
    renderer.render(scene, camera);
  }

  return {
    render,
    // putBack: the car was put back on the road mid-run, so the marks of its slide stay.
    reset(putBack) {
      yaw = null; asking = null; car.restore(); lastAt.fill(null);
      if (!putBack) { skidPos.fill(0); skidGeo.attributes.position.needsUpdate = true; }
    },
    setRivalLevel(n) { rivalCar.setColor(RIVAL_COLORS[n] || RIVAL_COLORS[0]); },
    // The day's car: its paint and its sky (config.js LOOKS). No new meshes, so the draw calls do not move.
    setLook(i) {
      const l = LOOKS[((i % LOOKS.length) + LOOKS.length) % LOOKS.length];
      car.setPaint(l.paint); sky.userData.paint(l);
      scene.background.set(l.haze); scene.fog.color.set(l.haze); sun.color.set(l.sun);
      world.getObjectByName('clouds').material.color.set(l.clouds);
    },
    // Park the finished car flat with straight wheels, light up the candidate parts and move the camera round.
    ask(run, names) {
      const parked = { X: run.X, Y: run.Y, hx: run.hx, hy: run.hy, s: run.s, z: 0, roll: 0, pitch: 0, c: [0, 0, 0, 0], angle: [0, 0, 0, 0] };
      asking = { parked, from: camera.position.clone(), fromLook: look.clone(), t: 0, time: 0, picked: false };
      car.highlight(names);
    },
    animatePart(name, anim, k) { if (asking) asking.picked = true; car.animate(name, anim, k); },
    // Which parts a thumb at (x, y) in CSS pixels is on, on the question screen: to point out their labels and
    // never to choose. Parts sit too close for a thumb to choose between (a spring and its damper are 11 px
    // apart), and a wrong choice costs the player a star. Null until the camera has settled.
    partAt(x, y, names) {
      if (!asking || asking.t < 1 || asking.picked) return null;
      camera.updateMatrixWorld(true);
      const at = (dx, dy) => {
        ray.setFromCamera(new THREE.Vector2((x + dx) / canvas.clientWidth * 2 - 1, 1 - (y + dy) / canvas.clientHeight * 2), camera);
        return car.hit(ray, names);
      };
      const near = new Set();
      for (let k = -1; k < 8; k++) { const r = k < 0 ? 0 : 22, name = at(r * Math.cos(k * Math.PI / 4), r * Math.sin(k * Math.PI / 4)); if (name) near.add(name); }
      // Eight rays can slip past a thin part (a damper is 5 px wide), so every piece of every part is also
      // measured from the tap on the screen.
      const v = new THREE.Vector3();
      for (const name of names) car.object.getObjectByName(name).traverse(o => {
        if (!o.geometry || o.userData.plain) return;
        if (!o.geometry.boundingSphere) o.geometry.computeBoundingSphere();
        v.copy(o.geometry.boundingSphere.center).applyMatrix4(o.matrixWorld).project(camera);
        if (Math.hypot((v.x + 1) / 2 * canvas.clientWidth - x, (1 - v.y) / 2 * canvas.clientHeight - y) < 30) near.add(name);
      });
      return [...near];
    },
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
