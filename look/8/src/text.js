// Pure helpers: player-facing strings, the outbound link, label layout. No DOM, so node can test them.
import { HZ } from './sim.js';
import { RIVALS } from './faults.js';

const gap = (firstTicks, ticks) => {
  const d = (firstTicks - ticks) / HZ;
  return { s: Math.abs(d).toFixed(2), word: d > 0 ? 'faster' : 'slower' };
};
export function diffText(firstTicks, ticks) {
  const { s, word } = gap(firstTicks, ticks);
  return s === '0.00' ? 'Same time' : `${s} s ${word}`;
}
// level is 0, 1 or 2: which rival was raced.
export function rivalText(ticks, rivalTicks, level = 0) {
  const name = `rival ${level + 1} of ${RIVALS.length}`;
  if (ticks === rivalTicks) return `Level with ${name}`;
  // a win by one tick must read as a win, because it unlocks the next rival
  const s = Math.max(0.01, Math.abs(rivalTicks - ticks) / HZ).toFixed(2);
  return ticks < rivalTicks ? `Beat ${name} by ${s} s` : `R${name.slice(1)} ahead by ${s} s`;
}
export const starRow = stars => '★★★'.slice(0, stars) + '☆☆☆'.slice(stars);
const PICKS = ['First pick', 'Second pick', 'Third pick'];
// The day's stars are set by the first solve. `stored` comes from storage, so it is a string or null.
export const lockedStars = (stored, changes) => [1, 2, 3].includes(Number(stored)) ? Number(stored) : 4 - changes;
// Days in a row with a solve. `stored` is the oc_streak string from storage, or null.
export function nextStreak(stored, today) {
  let s = null;
  try { s = JSON.parse(stored); } catch (err) {}
  const n = s && Number.isInteger(s.n) && s.n > 0 ? s.n : 0;
  return { day: today, n: n && s.day === today ? n : n && s.day === today - 1 ? n + 1 : 1 };
}
// Time to the midnight UTC that ends carDay, the day of the car on screen, so it never starts over.
export function nextCarText(now, carDay, name) {
  const min = Math.ceil(((carDay + 1) * 86400000 - now) / 60000);
  if (min <= 0) return 'A new car is out';
  const h = Math.floor(min / 60), m = min % 60;
  return (name ? `Next: ${name} car in ` : 'Next car in ') + [h && h + ' h', (m || !h) && m + ' min'].filter(Boolean).join(' ');
}
// The result screen: headline, stars (0 shows none), the line under them and the rival line.
// prevBest is the quickest earlier run of the fixed car, or null. `stars` is what the first solve earned.
export function verdict({ right, changes, ticks, prevBest, rivalTicks, level = 0, stars = 4 - changes }) {
  if (!right) return { head: 'Not fixed', stars: 0, meta: `Change ${changes} of 3`, rival: '' };
  let rival = rivalText(ticks, rivalTicks, level);
  if (rival.startsWith('Beat')) rival += level < RIVALS.length - 1 ? ' · a faster one is next' : ' · that was the fastest';
  if (prevBest == null) return { head: 'Fixed', stars, meta: PICKS[3 - stars], rival };   // the pick word follows the day's locked stars
  const d = diffText(prevBest, ticks);
  // on a repeat run, beating the rival is the news, whether or not it was the player's quickest
  const head = ticks < rivalTicks ? `Rival ${level + 1} beaten` : ticks < prevBest ? 'New best' : 'No faster';
  return { head, stars, meta: `${(ticks / HZ).toFixed(2)} s · ${d === 'Same time' ? 'same time as' : d + ' than'} your best`, rival };
}
// ticks is the run on screen, so the line agrees with the clip beside it. Never names the part.
export function resultLine(n, stars, ticks, rivalTicks, level = 0) {
  const beat = rivalText(ticks, rivalTicks, level);
  return `ONE CHANGE #${n} 🔧 ${starRow(stars)} · ${PICKS[3 - stars].toLowerCase()}${beat.startsWith('Beat') ? ' · b' + beat.slice(1) : ''}`;
}
// What a friend reads: the result, what is wrong with the car, and where to try it. Never the part.
export const shareText = (line, symptom, url) => `${line}\n${symptom} One change fixes it. Can you find it?\n${url}`;
export function workbenchLink(base, faultId) {
  // The shop keeps only utm_campaign on an order, so the game and the fault both go in it.
  const url = new URL(base);
  for (const [k, v] of [['utm_source', 'onechange'], ['utm_medium', 'game'], ['utm_campaign', 'onechange-' + faultId], ['utm_content', faultId]])
    url.searchParams.set(k, v);
  return url.href;
}

// Label boxes near their anchors, on screen, never overlapping. items: {x, y (anchor), w, h}. Returns {left, top}.
export function layoutLabels(items, width, top, bottom, gapPx = 10) {
  const mid = items.reduce((sum, i) => sum + i.y, 0) / items.length;
  const out = items.map(i => ({
    left: Math.max(8, Math.min(width - 8 - i.w, i.x - i.w / 2)),
    top: i.y <= mid ? i.y - 90 - i.h : i.y + 90,
    h: i.h
  }));
  const order = out.slice().sort((a, b) => a.top - b.top);
  let edge = top;
  for (const o of order) { o.top = Math.max(o.top, edge); edge = o.top + o.h + gapPx; }
  edge = bottom;
  for (const o of order.reverse()) { o.top = Math.min(o.top, edge - o.h); edge = o.top - gapPx; }
  return out;
}
