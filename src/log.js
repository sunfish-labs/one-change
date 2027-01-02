// Play-test event log, kept on this phone and sent as one anonymous row per visit (VISITS_ENDPOINT).
// Sent: the events and their times, car, link kind, picks, stars, frame rate, ?s= tag, build, app and OS family,
// and a random id made on each page load and never stored. It names nobody.
import { VISITS_ENDPOINT } from './config.js';

export const events = [];
export const id = Array.from({ length: 10 }, () => Math.floor(Math.random() * 36).toString(36)).join('');
export const visit = { car: '', link: '', picks: '', stars: '', fps: '', src: '', build: '' };   // main.js fills these in
export const isLocal = () => typeof location !== 'undefined' && ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
const seen = new Set();
// Most events are counted once a visit. These happen once per car or per press, so each one is kept.
const EVERY = new Set(['change_made', 'solved', 'played_again', 'next_car', 'rival_up', 'rival_lost']);

export function log(name, detail) {
  const key = name === 'shared' ? name + detail : name;
  if (!EVERY.has(name)) {
    if (seen.has(key)) return;
    seen.add(key);
  }
  const e = { name, t: Math.round(performance.now()) };
  if (detail !== undefined) e.detail = detail;
  events.push(e);
  try { localStorage.setItem('oc_log', JSON.stringify(events)); } catch (err) {}  // in-app browsers may block storage
  if (typeof window !== 'undefined') pending ||= setTimeout(send, 2000);   // a burst of events sends once
}

// The only details that are sent; the rest stay on the phone.
const NAMED = new Set(['shared', 'offer_clicked', 'next_car']);   // how it was shared, which offer, which car came next
const clean = v => String(v).toLowerCase().replace(/[^a-z0-9_]/g, '');

export function visitFields(events, visit, id, ua) {
  let list = '';
  for (const e of events) {
    const detail = NAMED.has(e.name) && e.detail !== undefined ? clean(e.detail) : '';
    const item = `${clean(e.name)}${detail && '_' + detail}:${(e.t / 1000).toFixed(1)}`;
    const next = list ? `${list},${item}` : item;
    if (next.length > 600) break;
    list = next;
  }
  const fields = {
    'form-name': 'one-change-visit',
    visit: id,
    ...visit,
    app: /Instagram/.test(ua) ? 'instagram' : /TikTok|musical_ly|BytedanceWebview/i.test(ua) ? 'tiktok' : 'other',
    os: /iPhone|iPad|iPod/.test(ua) ? 'ios' : /Android/.test(ua) ? 'android' : 'other',
    events: list
  };
  return Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== ''));
}

let pending = 0;
// Each send carries everything so far; the server keeps the latest per visit id.
function send() {
  clearTimeout(pending);
  pending = 0;
  if (!VISITS_ENDPOINT || typeof navigator === 'undefined' || typeof fetch === 'undefined' || isLocal()) return;
  // fetch, not sendBeacon: ad blockers stop beacons (seen in Chrome). keepalive lets it finish as the page closes
  try { fetch(VISITS_ENDPOINT, { method: 'POST', keepalive: true, body: new URLSearchParams(visitFields(events, visit, id, navigator.userAgent)) }).catch(() => {}); } catch (err) {}
}
if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') send(); });
if (typeof window !== 'undefined') window.addEventListener('pagehide', send);

export function checkReturn() {
  try {
    const today = Math.floor(Date.now() / 86400000), before = localStorage.getItem('oc_day');
    if (before !== null && Number(before) < today) log('returned');
    localStorage.setItem('oc_day', String(today));
  } catch (err) {}
}
