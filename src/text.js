// Pure helpers: player-facing strings, the outbound link, label layout. No DOM, so node can test them.
import { HZ } from './sim.js';

const gap = (firstTicks, ticks) => {
  const d = (firstTicks - ticks) / HZ;
  return { s: Math.abs(d).toFixed(2), word: d > 0 ? 'faster' : 'slower' };
};
export function diffText(firstTicks, ticks) {
  const { s, word } = gap(firstTicks, ticks);
  return s === '0.00' ? 'Same time' : `${s} s ${word}`;
}
// The result screen's headline and the line under it. prevBest is the quickest earlier run of the fixed car, or null.
export function verdict({ right, changes, firstTicks, ticks, prevBest }) {
  const lower = d => d === 'Same time' ? 'same time as' : d + ' than';
  if (!right) return { head: 'Not fixed', meta: `${lower(diffText(firstTicks, ticks))} your first run · Change ${changes} of 3` };
  if (prevBest == null) return { head: 'Fixed', meta: `${lower(diffText(firstTicks, ticks))} your first run · Change ${changes} of 3` };
  return { head: ticks < prevBest ? 'New best' : 'No faster', meta: `${(ticks / HZ).toFixed(2)} s · ${lower(diffText(prevBest, ticks))} your best` };
}
export function resultLine(n, changes, firstTicks, ticks) {
  const d = diffText(firstTicks, ticks);
  return `ONE CHANGE #${n} 🔧 ${changes} of 3 · ${d === 'Same time' ? 'same time as' : d + ' than'} broken`;
}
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
