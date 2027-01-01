// The before/after clip: re-simulates two recorded runs and draws them on a 2D canvas.
// The encoder path is the one proven on real phones in gate0/index.html.
import { createRun, HZ, CAR, PLANKS, RIPPLES } from './sim.js';

const W = 720, H = 1280, FPS = 30, FRAMES = 240;

// ---------- pure: states and lookup ----------
const F = 14;   // per tick: s d hx hy angle[4] z roll c[4]
export function replay(road, curves, setup, rec) {
  const run = createRun(road, curves, setup), data = new Float32Array(rec.n * F);
  let n = 0;
  while (n < rec.n && !run.finished) {
    run.step(rec.steer[n], rec.brake[n] === 1);
    data.set([run.s, run.d, run.hx, run.hy, ...run.angle, run.z, run.roll, ...run.c], n * F);
    n++;
  }
  const s = new Float32Array(n);
  for (let i = 0; i < n; i++) s[i] = data[i * F];
  return { n, s, data, run };
}

// For each distance, the first tick at or past it, searching forward only (s repeats after a put-back).
export function ticksAt(s, distances) {
  let i = 0;
  return distances.map(dist => {
    while (i < s.length - 1 && s[i] < dist) i++;
    return i;
  });
}

// The road stretch both halves show: from where the broken run was at `clipStart`, at its average speed.
export function clipDistances(s, clipStart) {
  const from = Math.min(s.length - 1, Math.round(clipStart * HZ)), to = Math.min(s.length - 1, from + 8 * HZ);
  const speed = Math.max(5, to > from ? (s[to] - s[from]) / ((to - from) / HZ) : 0);
  return Array.from({ length: FRAMES }, (_, f) => s[from] + speed * f / FPS);
}

// (s along, d left) to screen, in a frame pointing up the road at distance `at`.
export function topView(road, at, cx, cy, k) {
  const point = (s, d) => {
    const i = Math.max(0, Math.min(road.n - 1, Math.floor(s / road.ds))), t = s - i * road.ds;
    return [road.X[i] + road.TX[i] * t - road.TY[i] * d, road.Y[i] + road.TY[i] * t + road.TX[i] * d, i];
  };
  const [ox, oy, j] = point(at, 0), tx = road.TX[j], ty = road.TY[j];
  const xy = (s, d) => {
    const [x, y] = point(s, d), ex = x - ox, ey = y - oy;
    return [cx - (ey * tx - ex * ty) * k, cy - (ex * tx + ey * ty) * k];
  };
  return { xy, tx, ty };
}

// ---------- drawing ----------
function poly(ctx, pts, color) {
  ctx.beginPath();
  pts.forEach((p, i) => i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]));
  ctx.closePath(); ctx.fillStyle = color; ctx.fill();
}
function box(ctx, x, y, w, h, color) { ctx.fillStyle = color; ctx.fillRect(x - w / 2, y - h / 2, w, h); }

// A road-following quad strip between s0..s1 and d0..d1.
function strip(ctx, view, s0, s1, d0, d1, color) {
  const n = Math.max(1, Math.ceil((s1 - s0) / 1.5)), a = [], b = [];
  for (let i = 0; i <= n; i++) {
    const s = s0 + (s1 - s0) * i / n;
    a.push(view.xy(s, d0)); b.push(view.xy(s, d1));
  }
  poly(ctx, a.concat(b.reverse()), color);
}

function drawTop(ctx, road, v, at, cx) {
  const k = 38, cy = 620, s = v(0), d = v(1), H2 = road.half;
  // keep a car that has run wide inside its half: past 3 m the road slides instead
  const view = topView(road, at, cx + (d - Math.max(-3, Math.min(3, d))) * k, cy, k);
  const lo = at - 9, hi = at + 18;
  strip(ctx, view, lo, hi, -H2, H2, '#41464e');
  for (let p = Math.floor(lo / 2) * 2; p < hi; p += 2) {   // kerbs where the road bends, as in the 3D view
    const i = Math.max(0, Math.min(road.n - 9, Math.floor(p / road.ds)));
    if (Math.abs(road.TX[i] * road.TY[i + 8] - road.TY[i] * road.TX[i + 8]) > 1e-3)
      for (const side of [-1, 1]) strip(ctx, view, p, p + 2, side * (H2 - 0.95), side * (H2 - 0.3), (p / 2) % 2 ? '#f2f2ee' : '#e2382f');
  }
  strip(ctx, view, lo, hi, H2 - 0.22, H2 - 0.08, '#eee');
  strip(ctx, view, lo, hi, -H2 + 0.08, -H2 + 0.22, '#eee');
  for (let p = Math.floor(lo / 9) * 9; p < hi; p += 9) strip(ctx, view, p, p + 3, -0.06, 0.06, '#eee');
  for (let p = RIPPLES.s0 + RIPPLES.wave / 2; p < RIPPLES.s1; p += RIPPLES.wave)
    if (p > lo && p < hi) strip(ctx, view, p - 0.6, p + 0.6, -H2, H2, '#aeb4bc');
  PLANKS.rows.forEach((s0, n) => {
    if (s0 > hi || s0 + PLANKS.len < lo) return;
    for (let col = Math.floor(-H2 / PLANKS.width); col * PLANKS.width < H2; col++)
      if ((col + n) % 2 === 0) strip(ctx, view, s0, s0 + PLANKS.len, col * PLANKS.width, (col + 1) * PLANKS.width, '#e2c48a');
  });

  const [x, y] = view.xy(s, d), a = CAR.a * k, b = CAR.b * k, ht = CAR.track / 2 * k;
  const psi = Math.atan2(view.tx * v(3) - view.ty * v(2), view.tx * v(2) + view.ty * v(3));
  ctx.save();
  ctx.translate(x, y); ctx.rotate(-psi);                    // car frame: up is forward, left is left
  // The same car as the 3D view, from above. In this frame x is to the right and forward is up (-y).
  const shape = (pts, color) => poly(ctx, pts.map(([l, f]) => [l * k, -f * k]).concat(pts.map(([l, f]) => [-l * k, -f * k]).reverse()), color);
  box(ctx, 0, -0.05 * k, 1.0 * k, 2.5 * k, '#16181c');                                   // floor
  for (const side of [-1, 1]) box(ctx, side * 0.40 * k, 0.2 * k, 0.3 * k, 1.5 * k, '#2457d6');   // sidepods
  box(ctx, 0, -(CAR.a + 0.78) * k, 1.46 * k, 0.3 * k, '#2457d6');                        // front wing
  box(ctx, 0, (CAR.b + 0.52) * k, 1.0 * k, 0.36 * k, '#2457d6');                         // rear wing
  for (const side of [-1, 1]) {
    box(ctx, side * 0.74 * k, -(CAR.a + 0.74) * k, 0.05 * k, 0.36 * k, '#f4f5f7');
    box(ctx, side * 0.5 * k, (CAR.b + 0.56) * k, 0.05 * k, 0.5 * k, '#f4f5f7');
  }
  shape([[0.134, 1.78], [0.17, 1.35], [0.23, 0.9], [0.27, 0.45], [0.28, -0.1], [0.26, -0.42], [0.2, -0.9], [0.16, -1.25], [0.11, -1.62]], '#2457d6');
  shape([[0.06, 2.27], [0.10, 2.05], [0.134, 1.78]], '#f4f5f7');                         // nose cone
  shape([[0.13, 0.42], [0.17, 0.1], [0.17, -0.36]], '#16181c');                          // cockpit
  ctx.fillStyle = '#f4f5f7'; ctx.beginPath(); ctx.arc(0, 0.13 * k, 0.125 * k, 0, 7); ctx.fill();   // helmet
  [[-ht, -a], [ht, -a], [-ht, b], [ht, b]].forEach(([wx, wy], i) => {
    ctx.save();
    ctx.translate(wx, wy); ctx.rotate(-v(4 + i));
    box(ctx, 0, 0, (i < 2 ? 0.28 : 0.34) * k + 3, 0.6 * k + 3, '#fff');   // rim so a black tire shows on a dark road
    box(ctx, 0, 0, (i < 2 ? 0.28 : 0.34) * k, 0.6 * k, '#000');
    ctx.restore();
  });
  ctx.restore();
}

// Seen from behind, vertical motion 4x. Front wheels are drawn smaller, behind the rears.
function drawRear(ctx, v, cx) {
  const k = 150, ground = 1080, R = 0.3 * k, up = 4 * k, z = v(8), roll = v(9);
  ctx.fillStyle = '#777'; ctx.fillRect(cx - 170, ground, 340, 3);
  for (const i of [0, 1, 2, 3]) {
    const front = i < 2, side = i % 2 ? 1 : -1, ht = CAR.track / 2;
    const y = ground - R - (z - side * ht * roll + v(10 + i)) * up - (front ? 26 : 0);
    box(ctx, cx + side * ht * k * (front ? 0.78 : 1), y, (front ? 0.26 : 0.34) * k, R * (front ? 1.6 : 2), front ? '#555' : '#000');
  }
  const ride = ground - R - 22;
  ctx.save();
  ctx.translate(cx, ride - z * up);
  ctx.rotate(Math.atan(4 * roll));
  box(ctx, 0, 0, 0.62 * k, 0.32 * k, '#2457d6');
  box(ctx, 0, -0.26 * k, 0.34 * k, 0.2 * k, '#1b46b3');
  box(ctx, 0, -0.5 * k, 1.0 * k, 0.05 * k, '#2457d6');                                   // rear wing and its endplates
  for (const side of [-1, 1]) box(ctx, side * 0.5 * k, -0.36 * k, 0.04 * k, 0.4 * k, '#f4f5f7');
  ctx.restore();
  ctx.strokeStyle = '#ff8a00'; ctx.lineWidth = 3; ctx.setLineDash([12, 10]);
  ctx.beginPath(); ctx.moveTo(cx - 170, ride); ctx.lineTo(cx + 170, ride); ctx.stroke();
  ctx.setLineDash([]);
}

export function drawFrame(ctx, clip, f) {
  ctx.fillStyle = '#58a84a'; ctx.fillRect(0, 0, W, H);   // grass
  clip.halves.forEach((half, side) => {
    const base = half.ticks[f] * F, v = i => half.data[base + i], cx = 180 + 360 * side;
    ctx.save();
    ctx.beginPath(); ctx.rect(360 * side, 0, 360, 1150); ctx.clip();
    drawTop(ctx, clip.road, v, clip.distances[f], cx);
    ctx.fillStyle = '#1d2530'; ctx.fillRect(360 * side, 870, 360, 280);
    drawRear(ctx, v, cx);
    ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    ctx.font = 'bold 60px sans-serif'; ctx.fillText(side ? 'AFTER' : 'BEFORE', cx, 40);
    ctx.restore();
  });
  ctx.fillStyle = '#fff'; ctx.fillRect(357, 0, 6, 1150);
  ctx.fillStyle = '#101824'; ctx.fillRect(0, 1150, W, 130);
  ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.font = 'bold 68px sans-serif'; ctx.fillText(clip.text, 360, 1198);
  ctx.save();
  ctx.globalAlpha = 0.4; ctx.textAlign = 'right'; ctx.font = 'bold 28px sans-serif';
  ctx.fillText('ONE CHANGE', 704, 1256);
  ctx.restore();
}

export function buildClip({ road, curves, fault, first, attempt, text }) {
  const before = replay(road, curves, first.setup, first.rec), after = replay(road, curves, attempt.setup, attempt.rec);
  const distances = clipDistances(before.s, fault.clipStart);
  return { road, distances, text, halves: [before, after].map(r => ({ data: r.data, ticks: ticksAt(r.s, distances) })) };
}

// ---------- encoding ----------
const sleep = ms => new Promise(r => setTimeout(r, ms));
let muxerLoad = null;
function loadMuxer() {
  if (!muxerLoad) muxerLoad = new Promise((resolve, reject) => {
    const tag = document.createElement('script');
    tag.src = 'vendor/mp4-muxer.min.js';
    tag.onload = resolve;
    tag.onerror = () => { muxerLoad = null; tag.remove(); reject(new Error('muxer did not load')); };
    document.head.appendChild(tag);
  });
  return muxerLoad;
}

async function supportedConfigs(job) {
  const out = [];
  for (const [width, height] of [[720, 1280], [540, 960]])
    for (const codec of ['avc1.42001f', 'avc1.420028', 'avc1.4d0028', 'avc1.640028'])
      for (const hardwareAcceleration of ['no-preference', 'prefer-software']) {
        if (job.cancel) throw new Error('cancelled');
        const cfg = { codec, width, height, bitrate: 4000000, framerate: FPS, hardwareAcceleration, avc: { format: 'avc' } };
        try { if ((await VideoEncoder.isConfigSupported(cfg)).supported) out.push(cfg); } catch (e) {}
      }
  if (!out.length) throw new Error('no H.264 config supported');
  return out;
}

async function encodeWith(cfg, job, draw) {
  let canvas = null, ctx = null;
  try { canvas = new OffscreenCanvas(cfg.width, cfg.height); ctx = canvas.getContext('2d'); } catch (e) {}
  if (!ctx) {
    canvas = document.createElement('canvas'); canvas.width = cfg.width; canvas.height = cfg.height;
    ctx = canvas.getContext('2d');
  }
  ctx.setTransform(cfg.width / W, 0, 0, cfg.height / H, 0, 0);
  const muxer = new window.Mp4Muxer.Muxer({
    target: new window.Mp4Muxer.ArrayBufferTarget(),
    video: { codec: 'avc', width: cfg.width, height: cfg.height, frameRate: FPS },
    fastStart: 'in-memory'
  });
  let failed = null;
  const encoder = new VideoEncoder({
    output: (chunk, meta) => { try { muxer.addVideoChunk(chunk, meta); } catch (e) { failed = e; } },
    error: e => { failed = e; }
  });
  try {
    encoder.configure(cfg);
    let viaBitmap = false;
    for (let i = 0; i < FRAMES; i++) {
      if (failed) throw failed;
      if (job.cancel) throw new Error('cancelled');
      draw(ctx, i);
      const at = { timestamp: Math.round(i * 1e6 / FPS), duration: Math.round(1e6 / FPS) };
      let frame = null;
      if (!viaBitmap) {
        try { frame = new VideoFrame(canvas, at); } catch (e) { viaBitmap = true; }
      }
      if (!frame) {
        const bmp = await createImageBitmap(canvas);
        frame = new VideoFrame(bmp, at);
        bmp.close();
      }
      try { encoder.encode(frame, { keyFrame: i % 30 === 0 }); }
      finally { frame.close(); }
      while (encoder.encodeQueueSize > 2 && !failed && !job.cancel) await sleep(4);
      if (i % 8 === 7) await sleep(0);
    }
    await encoder.flush();
    if (failed) throw failed;
    muxer.finalize();
    return new Blob([muxer.target.buffer], { type: 'video/mp4' });
  } finally {
    if (encoder.state !== 'closed') encoder.close();
  }
}

function withTimeout(promise, ms, onTimeout) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => { onTimeout(); reject(new Error('timed out')); }, ms);
    promise.then(v => { clearTimeout(t); resolve(v); }, e => { clearTimeout(t); reject(e); });
  });
}

async function webCodecs(job, draw) {
  if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') throw new Error('no WebCodecs');
  await loadMuxer();
  // isConfigSupported can say yes and the encode still fail (seen on Android), so try each in turn.
  let err = null;
  for (const cfg of await supportedConfigs(job)) {
    try { return await encodeWith(cfg, job, draw); }
    catch (e) { err = e; if (job.cancel) break; }
  }
  throw err;
}

// Fallback: record the visible preview canvas in real time.
async function record(job, canvas, restart, candidates) {
  if (typeof MediaRecorder === 'undefined' || !canvas.captureStream) throw new Error('no MediaRecorder');
  const mime = candidates.find(m => MediaRecorder.isTypeSupported(m));
  if (!mime) throw new Error('no mime type');
  const stream = canvas.captureStream(FPS);
  try {
    const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 4000000 }), parts = [];
    const done = new Promise((resolve, reject) => {
      rec.ondataavailable = e => { if (e.data && e.data.size) parts.push(e.data); };
      rec.onerror = e => reject(e.error || new Error('recorder error'));
      rec.onstop = resolve;
    });
    restart();
    rec.start();
    const t0 = performance.now();
    const stopper = setInterval(() => {                 // stop at 8 s, or as soon as the panel is left
      if ((job.cancel || performance.now() - t0 >= FRAMES * 1000 / FPS) && rec.state !== 'inactive') rec.stop();
    }, 100);
    try { await withTimeout(done, FRAMES * 1000 / FPS + 8000, () => {}); }
    finally { clearInterval(stopper); if (rec.state !== 'inactive') rec.stop(); }
    return new Blob(parts, { type: mime.split(';')[0] });
  } finally {
    stream.getTracks().forEach(t => t.stop());
  }
}

async function encode(job, clip, canvas, restart) {
  const draw = (ctx, f) => drawFrame(ctx, clip, f);
  const tries = [
    () => {                                  // its own cancel flag: a timeout must not cancel the fallbacks
      let late = false;
      const sub = { get cancel() { return late || job.cancel; } };
      return withTimeout(webCodecs(sub, draw), 30000, () => { late = true; });
    },
    () => record(job, canvas, restart, ['video/mp4;codecs=avc1.42E01F', 'video/mp4;codecs=avc1', 'video/mp4']),
    () => record(job, canvas, restart, ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'])
  ];
  for (const attempt of tries) {
    if (job.cancel) break;
    try {
      const blob = await attempt();
      if (blob.size) return blob;
    } catch (e) { console.warn('clip', e); }
  }
  return null;
}

// Fills `el` with the looping replay, then the save buttons once a file exists. Returns a cancel function.
export function mountClip(el, args, { filename, copyText, onShared, actions }) {
  const job = { cancel: false };
  let url = null, start = performance.now(), shown = -1;
  const make = (tag, text, parent = el) => { const n = document.createElement(tag); n.textContent = text; parent.appendChild(n); return n; };
  const canvas = make('canvas', ''), row = actions, status = make('span', 'Making your clip…', row);
  canvas.width = W; canvas.height = H;

  // after the panel has painted
  setTimeout(async () => {
    if (job.cancel) return;
    const clip = buildClip(args), ctx = canvas.getContext('2d');
    (function play() {
      if (job.cancel) return;
      const f = Math.floor(Math.max(0, performance.now() - start) * FPS / 1000) % FRAMES;
      if (f !== shown) { drawFrame(ctx, clip, f); shown = f; }
      requestAnimationFrame(play);
    })();
    const blob = await encode(job, clip, canvas, () => { start = performance.now(); shown = -1; drawFrame(ctx, clip, 0); });
    if (job.cancel) return;
    status.remove();
    if (!blob) return;                       // the looping replay is the fallback
    const name = filename + (blob.type === 'video/mp4' ? '.mp4' : '.webm');
    url = URL.createObjectURL(blob);
    let file = null;
    try { file = new File([blob], name, { type: blob.type }); } catch (e) {}
    if (file && navigator.canShare && navigator.canShare({ files: [file] })) {
      const share = make('button', 'Share video', row);
      share.onclick = () => { navigator.share({ files: [file] }).then(() => onShared('share'), () => {}); };
    }
    const save = make('a', 'Save video', row);
    save.href = url; save.download = name;
    // Measured in Gate 0: a download link does nothing inside Instagram on iPhone, so do not show a dead control there.
    if (/Instagram/.test(navigator.userAgent) && /iPhone|iPad/.test(navigator.userAgent)) save.hidden = true;
    save.onclick = () => onShared('save');
    if (!copyText) return;
    const copy = make('button', 'Copy result', row);
    copy.className = 'quiet';
    copy.onclick = () => {
      onShared('copy');
      const byHand = () => { copy.remove(); const t = make('span', copyText, row); t.className = 'select'; };
      try { navigator.clipboard.writeText(copyText).then(() => { copy.textContent = 'Copied'; }, byHand); }
      catch (e) { byHand(); }
    };
  }, 50);

  return () => { job.cancel = true; if (url) URL.revokeObjectURL(url); };
}
