// Play-test event log. Stays on this phone: no server, no identifiers.
export const events = [];
const seen = new Set();
// Most events are counted once a visit. These happen once per car or per press, so each one is kept.
const EVERY = new Set(['change_made', 'solved', 'played_again', 'next_car', 'rival_up']);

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
}

export function checkReturn() {
  try {
    const today = Math.floor(Date.now() / 86400000), before = localStorage.getItem('oc_day');
    if (before !== null && Number(before) < today) log('returned');
    localStorage.setItem('oc_day', String(today));
  } catch (err) {}
}
