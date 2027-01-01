// ONE CHANGE vehicle model: the smallest one that makes the Gate 1 faults feel right.
//
// DETERMINISM RULE: only + - * / and Math.sqrt on doubles, plus abs/min/max/floor/round.
// Those give the same bits in every JS engine. No sin, cos, atan, exp, pow, ** and no Math.random.
// A run is fully described by its setup and one (steer, brake) pair per tick.
//
// Frames: body x forward, y left, z up. Yaw rate r > 0 turns left. Heading is a unit vector (hx, hy).
// Left out on purpose (see DESIGN.md): unsprung mass, tire vertical flex, combined slip beyond a
// crude brake factor, tire lag, roll-centre height, driveline, differential, aero downforce.

export const HZ = 240;
export const DT = 1 / HZ;
const G = 9.81;
const DEG = 0.017453292519943295;

export const CAR = {
  m: 600, Iz: 600, Ix: 110, Iy: 450,          // kg, kg m^2
  a: 1.35, b: 1.25, track: 1.5, h: 0.30,      // m: CG to front axle, to rear axle, track, CG height
  mu0: 1.5, loadSens: 0.22,                   // grip at static load, and how fast it falls as load rises
  c0: 34, camberK: 0.9,                       // cornering and camber stiffness per unit load, per rad
  power: 62000, driveMax: 4200,               // W, N
  drag: 0.85, roll: 120,                      // N per (m/s)^2, N
  kStop: 300000,                              // bump stop, N/m
  v0: 20, lockA: 0.03, lockB: 2                                      // m/s: the link opens on a car already rolling
};

// The well set up car. A fault is this plus overrides; a part change is more overrides on top.
export const GOOD = {
  power: CAR.power,          // W. Only the rival ghost changes this: the healthy car at a pace a thumb can catch
  frontToe: 'rackCorrect',   // which front toe curve in curves.json
  staticToeF: 0,             // deg, toe-in positive
  kF: 28000, kR: 30000,      // wheel rates, N/m
  bumpF: 2000, rebF: 3200,   // dampers, N s/m
  bumpR: 2100, rebR: 3400,
  arbF: 22000, arbR: 8000,   // anti-roll bars as wheel rate, N/m per m of left-right difference
  gap: 0.050,                // m of bump travel before the bump stop (ride height)
  cgRise: 0                  // m added to CG height (raising the car)
};

// ---------- road ----------
const DS = 0.5;
export const ROAD_HALF = 4.5;
// [distance m, curvature 1/m], joined by straight lines in curvature (gentle spiral entries). Left is positive.
export const KNOTS = [
  [0, 0], [136, 0], [158, 1 / 100], [248, 1 / 100], [270, 0],
  [326, 0], [348, -1 / 110], [438, -1 / 110], [460, 0],
  [506, 0], [524, 1 / 130], [574, 1 / 130], [592, -1 / 130], [642, -1 / 130], [660, 0],
  [776, 0]
];
// Raised planks, each 1.5 m wide (the car's track) with 1.5 m gaps, so one side of the car is always on a
// plank and the other is not. Each row is shifted one plank sideways from the last.
export const PLANKS = { rows: [66, 88, 110, 366, 391, 416], len: 9, ramp: 3, width: 1.5, height: 0.06 };
// Full-width washboard running into the first bend.
export const RIPPLES = { s0: 132, s1: 180, wave: 6, height: 0.05 };
export const FINISH = 766;

function curvatureAt(s) {
  for (let i = 1; i < KNOTS.length; i++) {
    if (s <= KNOTS[i][0]) {
      const a = KNOTS[i - 1], b = KNOTS[i];
      return a[1] + (b[1] - a[1]) * (s - a[0]) / (b[0] - a[0]);
    }
  }
  return 0;
}

export function buildRoad() {
  const n = Math.floor(KNOTS[KNOTS.length - 1][0] / DS) + 1;
  const X = new Float64Array(n), Y = new Float64Array(n), TX = new Float64Array(n), TY = new Float64Array(n);
  let x = 0, y = 0, tx = 1, ty = 0;
  for (let i = 0; i < n; i++) {
    X[i] = x; Y[i] = y; TX[i] = tx; TY[i] = ty;
    const dpsi = curvatureAt((i + 0.5) * DS) * DS;
    const nx = tx - ty * dpsi, ny = ty + tx * dpsi, inv = 1 / Math.sqrt(nx * nx + ny * ny);
    x += (tx + nx * inv) * 0.5 * DS; y += (ty + ny * inv) * 0.5 * DS;
    tx = nx * inv; ty = ny * inv;
  }
  return { n, X, Y, TX, TY, ds: DS, half: ROAD_HALF, finish: FINISH, planks: PLANKS, ripples: RIPPLES, knots: KNOTS, height: roadHeight };
}

// Nearest centreline sample to (px, py), searched from a remembered index. Returns the index.
function track(road, i, px, py) {
  const { n, X, Y, TX, TY } = road;
  while (i < n - 2 && (px - X[i + 1]) * TX[i + 1] + (py - Y[i + 1]) * TY[i + 1] > 0) i++;
  while (i > 0 && (px - X[i]) * TX[i] + (py - Y[i]) * TY[i] < 0) i--;
  return i;
}

function smooth(u) { return u <= 0 ? 0 : u >= 1 ? 1 : u * u * (3 - 2 * u); }

// Road surface height at distance s along and d left of the centreline.
export function roadHeight(s, d) {
  const r = RIPPLES;
  if (s >= r.s0 && s < r.s1) {
    const q = (s - r.s0) / r.wave, u = q - Math.floor(q), w = u * (1 - u);
    return r.height * 16 * w * w;
  }
  const p = PLANKS;
  for (let n = 0; n < p.rows.length; n++) {
    const along = s - p.rows[n];
    if (along <= 0 || along >= p.len) continue;
    const colF = d / p.width, col = Math.floor(colF);
    if ((((col + n) % 2) + 2) % 2 !== 0) return 0;
    const f = colF - col;
    return p.height * smooth(along / p.ramp) * smooth((p.len - along) / p.ramp) * smooth(f / 0.15) * smooth((1 - f) / 0.15);
  }
  return 0;
}

// The rival's line: the path across the road's width that bends the least, which is what a racing line is.
// Out wide before a bend, in to the inside at its middle, out wide again all fall out of that one rule.
// Returns points in the road's own indexing, so driverSteer(line, run) aims at the line in place of the centre.
// Plus, times and divide only, so every browser builds the same line.
export function racingLine(road, lim = 3) {
  const K = 20, m = Math.floor((road.n - 1) / K) + 1, d = new Float64Array(m);   // one free point every 10 m
  const cx = i => road.X[i * K], cy = i => road.Y[i * K], nx = i => -road.TY[i * K], ny = i => road.TX[i * K];
  const px = i => cx(i) + d[i] * nx(i), py = i => cy(i) + d[i] * ny(i);
  // Move one point at a time to where the bend through it and its neighbours is least. The ends stay on the centre.
  for (let sweep = 0; sweep < 4000; sweep++) for (let i = 2; i < m - 2; i++) {
    const ax = px(i - 2) - 2 * px(i - 1) + cx(i), ay = py(i - 2) - 2 * py(i - 1) + cy(i);
    const bx = px(i - 1) - 2 * cx(i) + px(i + 1), by = py(i - 1) - 2 * cy(i) + py(i + 1);
    const ex = cx(i) - 2 * px(i + 1) + px(i + 2), ey = cy(i) - 2 * py(i + 1) + py(i + 2);
    const v = (2 * (bx * nx(i) + by * ny(i)) - (ax * nx(i) + ay * ny(i)) - (ex * nx(i) + ey * ny(i))) / 6;
    d[i] = v > lim ? lim : v < -lim ? -lim : v;
  }
  const X = new Float64Array(road.n), Y = new Float64Array(road.n), D = new Float64Array(road.n);
  for (let j = 0; j < road.n; j++) {
    const i = Math.floor(j / K), f = j / K - i, off = i + 1 < m ? d[i] + (d[i + 1] - d[i]) * f : 0;
    D[j] = off; X[j] = road.X[j] - off * road.TY[j]; Y[j] = road.Y[j] + off * road.TX[j];
  }
  return { n: road.n, X, Y, d: D };
}

// ---------- curves ----------
function lookup(xs, ys, x) {
  const n = xs.length;
  if (x <= xs[0]) return ys[0];
  if (x >= xs[n - 1]) return ys[n - 1];
  let i = 1;
  while (xs[i] < x) i++;
  return ys[i - 1] + (ys[i] - ys[i - 1]) * (x - xs[i - 1]) / (xs[i] - xs[i - 1]);
}

// ---------- a run ----------
// Wheel order: 0 front left, 1 front right, 2 rear left, 3 rear right.
export function createRun(road, curves, setup) {
  const P = Object.assign({}, GOOD, setup);
  const L = CAR.a + CAR.b, ht = CAR.track / 2, h = CAR.h + P.cgRise;
  const wx = [CAR.a, CAR.a, -CAR.b, -CAR.b], wy = [ht, -ht, ht, -ht];
  const fzF = CAR.m * G * CAR.b / L / 2, fzR = CAR.m * G * CAR.a / L / 2;
  const fz0 = [fzF, fzF, fzR, fzR];
  const k = [P.kF, P.kF, P.kR, P.kR];
  const cb = [P.bumpF, P.bumpF, P.bumpR, P.bumpR], cr = [P.rebF, P.rebF, P.rebR, P.rebR];
  const arb = [P.arbF, P.arbF, P.arbR, P.arbR];
  const toeF = curves.front.toe_deg[P.frontToe], toeR = curves.rear.toe_deg, T = curves.travel_mm;

  const run = {
    tick: 0, finished: false, finishTick: 0,
    X: 0, Y: 0, hx: 1, hy: 0, vx: CAR.v0, vy: 0, r: 0,
    z: 0, vz: 0, roll: 0, vroll: 0, pitch: 0, vpitch: 0,     // roll > 0: right side down. pitch > 0: nose down
    steer: 0, s: 0, d: 0, ax: 0, ay: 0,
    c: [0, 0, 0, 0],          // suspension compression from static, m (bump positive)
    fz: [fzF, fzF, fzR, fzR], // tire load, N
    angle: [0, 0, 0, 0],      // road-wheel angle incl. steering and toe, rad, left positive
    off: [false, false, false, false],
    air: [false, false, false, false],
    stops: 0,                 // ticks any wheel spent on its bump stop
    lost: 0, resets: 0,       // ticks spent off the road or facing backwards; times the car was put back
    idx: [0, 0, 0, 0, 0],
    step
  };

  function step(steerIn, brake) {
    if (run.finished) return;
    const st = run;
    // Steering: full thumb travel is about 3.5 times the lock a bend needs at this speed, so a thumb is not twitchy. 55 ms lag.
    const sp = st.vx > 8 ? st.vx : 8;
    let lock = CAR.lockA + CAR.lockB / sp; if (lock > 0.35) lock = 0.35;
    st.steer += (steerIn / 127 * lock - st.steer) * 0.075;

    let sumFz = 0, mRoll = 0, mPitch = 0, fxb = 0, fyb = 0, mz = 0, onStop = false;
    const cPrev0 = st.c[0], cPrev1 = st.c[1], cPrev2 = st.c[2], cPrev3 = st.c[3];
    for (let i = 0; i < 4; i++) {
      // where is this wheel on the road
      const px = st.X + st.hx * wx[i] - st.hy * wy[i], py = st.Y + st.hy * wx[i] + st.hx * wy[i];
      const j = st.idx[i] = track(road, st.idx[i], px, py);
      const ex = px - road.X[j], ey = py - road.Y[j];
      const ws = j * DS + ex * road.TX[j] + ey * road.TY[j], wd = road.TX[j] * ey - road.TY[j] * ex;
      const off = st.off[i] = wd > road.half || wd < -road.half;

      // suspension: a massless wheel that can leave the road
      const cPrev = i === 0 ? cPrev0 : i === 1 ? cPrev1 : i === 2 ? cPrev2 : cPrev3;
      const cOther = i === 0 ? cPrev1 : i === 1 ? cPrev0 : i === 2 ? cPrev3 : cPrev2;
      const corner = st.z - wx[i] * st.pitch + wy[i] * st.roll;
      const cContact = road.height(ws, wd) - corner;
      const springPrev = fz0[i] + k[i] * cPrev + arb[i] * (cPrev - cOther) + (cPrev > P.gap ? CAR.kStop * (cPrev - P.gap) : 0);
      // free extension: the spring pushes the wheel down only as fast as the rebound damper lets it
      const cFree = springPrev > 0 ? cPrev - springPrev / cr[i] * DT : cPrev;
      const c = cContact > cFree ? cContact : cFree;
      st.air[i] = cFree > cContact;
      const cd = (c - cPrev) * HZ;
      let f = fz0[i] + k[i] * c + arb[i] * (c - cOther) + (c > P.gap ? CAR.kStop * (c - P.gap) : 0) + (cd > 0 ? cb[i] : cr[i]) * cd;
      if (f < 0) f = 0;
      if (c > P.gap) onStop = true;
      st.c[i] = c; st.fz[i] = f;
      sumFz += f; mRoll += f * wy[i]; mPitch -= f * wx[i];

      // tire
      const front = i < 2, left = wy[i] > 0;
      const mm = c * 1000;
      const toe = (lookup(T, front ? toeF : toeR, mm) + (front ? P.staticToeF : 0)) * DEG;
      const delta = (front ? st.steer : 0) + (left ? -toe : toe);
      st.angle[i] = delta;
      let vxi = st.vx - wy[i] * st.r; if (vxi < 4) vxi = 4;
      const alpha = delta - (st.vy + wx[i] * st.r) / vxi;
      const camber = lookup(T, front ? curves.front.camber_deg : curves.rear.camber_deg, mm) * DEG;
      let mu = CAR.mu0 * (1 - CAR.loadSens * (f / fz0[i] - 1));
      if (mu < 0.6 * CAR.mu0) mu = 0.6 * CAR.mu0; else if (mu > 1.25 * CAR.mu0) mu = 1.25 * CAR.mu0;
      if (off) mu *= 0.55;
      const kk = (CAR.c0 * alpha + (left ? camber : -camber) * CAR.camberK) / mu;
      let fy = mu * f * kk / Math.sqrt(1 + kk * kk);
      let fx = 0;
      if (brake) { fx = -0.8 * mu * f; fy *= 0.6; }
      else if (!front) {
        let drive = P.power / (st.vx > 8 ? st.vx : 8); if (drive > CAR.driveMax) drive = CAR.driveMax;
        fx = drive / 2; if (fx > 0.9 * mu * f) fx = 0.9 * mu * f;
      }
      if (off && st.vx > 1) fx -= 0.25 * f;
      // wheel frame to body frame, small angles: this is where a scrubbing tire slows the car
      const bx = fx - fy * delta, by = fy * (1 - delta * delta / 2) + fx * delta;
      fxb += bx; fyb += by; mz += wx[i] * by - wy[i] * bx;
    }
    if (onStop) st.stops++;

    fxb -= CAR.drag * st.vx * st.vx + (st.vx > 1 ? CAR.roll : 0);
    const ax = st.ax = fxb / CAR.m, ay = st.ay = fyb / CAR.m;

    st.vx += (ax + st.vy * st.r) * DT;
    st.vy += (ay - st.vx * st.r) * DT;
    st.r += mz / CAR.Iz * DT;
    const dpsi = st.r * DT, nx = st.hx - st.hy * dpsi, ny = st.hy + st.hx * dpsi, inv = 1 / Math.sqrt(nx * nx + ny * ny);
    st.hx = nx * inv; st.hy = ny * inv;
    st.X += (st.vx * st.hx - st.vy * st.hy) * DT;
    st.Y += (st.vx * st.hy + st.vy * st.hx) * DT;

    st.vz += (sumFz / CAR.m - G) * DT; st.z += st.vz * DT;
    st.vroll += (mRoll + CAR.m * ay * h) / CAR.Ix * DT; st.roll += st.vroll * DT;
    st.vpitch += (mPitch - CAR.m * ax * h) / CAR.Iy * DT; st.pitch += st.vpitch * DT;

    const j = st.idx[4] = track(road, st.idx[4], st.X, st.Y);
    const ex = st.X - road.X[j], ey = st.Y - road.Y[j];
    st.s = j * DS + ex * road.TX[j] + ey * road.TY[j];
    st.d = road.TX[j] * ey - road.TY[j] * ex;
    // Lost for 1.2 s (all four wheels off the road, or facing backwards): put the car back on the centreline, slow.
    // The clock keeps running, so a spin costs time but never ends the run in a field.
    const wrongWay = st.hx * road.TX[j] + st.hy * road.TY[j] < 0;
    st.lost = (st.off[0] && st.off[1] && st.off[2] && st.off[3]) || wrongWay ? st.lost + 1 : 0;
    if (st.lost > 288) {
      st.X = road.X[j]; st.Y = road.Y[j]; st.hx = road.TX[j]; st.hy = road.TY[j];
      st.vx = 14; st.vy = 0; st.r = 0; st.z = 0; st.vz = 0; st.roll = 0; st.vroll = 0; st.pitch = 0; st.vpitch = 0; st.steer = 0;
      for (let i = 0; i < 4; i++) { st.c[i] = 0; st.idx[i] = j; }
      st.s = j * DS; st.d = 0; st.lost = 0; st.resets++;
    }
    st.tick++;
    if (st.s >= road.finish || st.tick >= 45 * HZ) { st.finished = true; st.finishTick = st.tick; }
  }
  return run;
}

// A simple driver for tests and the determinism check: aims at a point on the centreline ahead.
export function driverSteer(road, run) {
  let j = run.idx[4] + Math.floor((10 + 0.35 * run.vx) / DS); if (j > road.n - 1) j = road.n - 1;
  const dx = road.X[j] - run.X, dy = road.Y[j] - run.Y;
  const lx = dx * run.hx + dy * run.hy, ly = dy * run.hx - dx * run.hy;
  const want = (CAR.a + CAR.b) * 2 * ly / (lx * lx + ly * ly) * 1.6;
  const sp = run.vx > 8 ? run.vx : 8;
  let lock = CAR.lockA + CAR.lockB / sp; if (lock > 0.35) lock = 0.35;
  let v = Math.round(want / lock * 127);
  return v > 127 ? 127 : v < -127 ? -127 : v;
}

// FNV-1a over the bits of the state: the same number in every browser, or the model is not deterministic.
export function stateHash(run) {
  const f = new Float64Array([run.X, run.Y, run.hx, run.hy, run.vx, run.vy, run.r, run.z, run.roll, run.pitch, run.c[0], run.c[1], run.c[2], run.c[3], run.finishTick]);
  const b = new Uint8Array(f.buffer);
  let hsh = 0x811c9dc5;
  for (let i = 0; i < b.length; i++) { hsh ^= b[i]; hsh = Math.imul(hsh, 0x01000193) >>> 0; }
  return ('0000000' + hsh.toString(16)).slice(-8);
}
