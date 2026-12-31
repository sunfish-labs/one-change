// Play-test event log. Stays on this phone: no server, no identifiers.
export const events = [];
const seen = new Set();

export function log(name, detail) {
  const key = name === 'shared' ? name + detail : name;
  if (name !== 'change_made') {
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
