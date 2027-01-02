// The HTML over the 3D view: part labels, result panel, offer, session screen.
import { EMAIL_ENDPOINT, WORKBENCH_URL } from './config.js';
import { workbenchLink, layoutLabels, starRow, nextCarText } from './text.js';
import { mountClip } from './clip.js';
import { log } from './log.js';

const $ = id => document.getElementById(id);
const el = (tag, parent, text = '', cls = '') => {
  const n = document.createElement(tag);
  n.textContent = text; n.className = cls;
  parent.appendChild(n);
  return n;
};

// A steering or brake finger can land on a button that has just appeared.
let changedAt = 0;
export function changed() { changedAt = performance.now(); }
$('ui').addEventListener('click', e => {
  if (performance.now() - changedAt < 400) { e.preventDefault(); e.stopPropagation(); }
}, true);

let labels = [], stopClip = null, nextTimer = 0, observer = null, offerClosed = false;

export function clear() {
  clearInterval(nextTimer);
  if (stopClip) { stopClip(); stopClip = null; }
  if (observer) { observer.disconnect(); observer = null; }
  labels = [];
  for (const id of ['labels', 'lines', 'panel']) $(id).textContent = '';
  for (const id of ['q', 'tip', 'result']) $(id).hidden = true;
}

export function message(text, seen = false) { $('q').textContent = text; $('q').hidden = false; $('q').classList.toggle('seen', seen); }   // seen: the small line saying why the drive stopped

// Two short lines over the road at the start of a drive. They fade on their own: nothing to tap, nothing to wait for.
// `hold` keeps them up until tipGo(): the first drive's lines wait for the player's first steer.
export const tipGo = () => $('tip').classList.remove('hold');
export function tip(head, sub, hold = false) {
  const box = $('tip');
  box.classList.toggle('hold', hold);
  box.textContent = head;
  el('span', box, sub);
  box.hidden = false;   // it was hidden by clear(), so showing it starts the fade from the top
}

export function showQuestion(fault, tried, onPick) {
  clear();
  message(fault.question, true);
  labels = fault.parts.map(part => {
    const button = el('button', $('labels'), '', 'label');
    el('b', button, part.action);   // plain words lead; the part's name sits under them
    el('span', button, part.label);
    button.disabled = tried.includes(part.id);
    button.onclick = () => onPick(part);
    const line = $('lines').appendChild(document.createElementNS('http://www.w3.org/2000/svg', 'line'));
    return { part, button, line };
  });
}

// Keyboard: 1, 2 or 3 on the question screen, Enter for the main button on the result screen.
export function pressKey(n) {
  const l = labels.find(l => l.button.firstChild.dataset.key === String(n));
  if (l && !l.button.disabled) l.button.click();
}
export function pressMain() { const b = $('panel').querySelector('.big.main'); if (b) b.click(); }

// A tap on the car or the ground chooses nothing: flash the labels of the parts under the thumb (all of them if none), so the player taps a label.
export function nudge(meshes) {
  for (const l of labels) if (!l.button.disabled && (!meshes.length || meshes.includes(l.part.mesh))) {
    l.button.classList.remove('nudge');
    void l.button.offsetWidth;   // restart the animation
    l.button.classList.add('nudge');
  }
}

export function placeLabels(point) {
  const items = labels.map(l => ({ ...point(l.part.mesh), w: l.button.offsetWidth, h: l.button.offsetHeight }));
  const places = layoutLabels(items, window.innerWidth, $('q').getBoundingClientRect().bottom + 8, window.innerHeight - 16);
  // Number keys pick a part. The numbers run down the screen, not in the order the parts are stored, which would give the answer away.
  const down = places.map((p, i) => i).sort((a, b) => places[a].top - places[b].top);
  labels.forEach((l, i) => {
    l.button.firstChild.dataset.key = down.indexOf(i) + 1;   // on the big line, where the CSS draws it
    const { left, top, h } = places[i], to = items[i];
    l.button.style.transform = `translate(${left}px, ${top}px)`;
    const x = Math.max(left + 12, Math.min(left + to.w - 12, to.x)), y = to.y < top ? top : top + h;
    for (const [k, v] of [['x1', x], ['y1', y], ['x2', to.x], ['y2', to.y]]) l.line.setAttribute(k, v);
  });
}

export function choose(id) {
  for (const l of labels) {
    l.button.disabled = true;
    if (l.part.id !== id) { l.button.classList.add('faded'); l.line.classList.add('faded'); }
    else l.button.classList.add('chosen');
  }
}

// One screen, top to bottom: the verdict, the evidence, the one main button, the quiet offer.
// Players press the main button within seconds, so each kind of result shows only what it needs:
//   the first solve: the clip, one line on why, and the longer reason behind a tap;
//   a wrong part: the clip and what it did;
//   a repeat race: the time and the rival, nothing to read.
// `promote` lifts the link to the site to a full button where a visit tends to end: 'main' once the last rival is beaten,
// 'alt' when the same rival has won twice running.
export function showResult({ fault, part, head, stars, meta, rival, streak, carDay, nextName, clip, filename, copyText, againLabel, repeat, promote, onTry, onAgain, onNext, onSession }) {
  clear();
  const panel = $('panel');
  $('result').hidden = false;
  panel.scrollTop = 0;
  panel.classList.toggle('compact', !!repeat);
  $('corner').onclick = onSession;
  // The verdict leads. A practised second run is seconds faster whatever was changed, so no time gain over the broken car is shown.
  el('h1', panel, head, head === 'Not fixed' ? 'no' : head === 'No faster' ? 'flat' : '');
  if (stars && !repeat) {
    const row = el('p', panel, '', 'stars');
    [...starRow(stars)].forEach((c, i) => { el('span', row, c, c === '☆' ? 'off' : '').style.animationDelay = i * 120 + 'ms'; });
    row.setAttribute('role', 'img');
    row.setAttribute('aria-label', `${stars} of 3 stars`);
  }
  const pills = el('div', panel, '', 'pills');
  if (repeat || !part.right) el('p', pills, meta);   // on the first solve the stars already say which pick it was
  if (rival) el('p', pills, rival);
  if (!repeat) {
    el('p', panel, part.after, 'after');
    const mid = el('div', panel, '', 'mid'), clipBox = el('div', mid, '', 'clip');
    stopClip = mountClip(clipBox, clip, { filename, copyText, actions: el('div', panel, '', 'row'), onShared: how => log('shared', how) });
    if (part.right) {
      el('p', panel, fault.exaggerated, 'small');   // always in view: the fault is drawn stronger than life
      const why = el('details', panel, '', 'why');
      el('summary', why, 'Why that worked');
      for (const line of fault.why) el('p', why, line);
    }
  }
  const site = part.right && promote && !offerClosed && WORKBENCH_URL ? siteLink(fault.id, promote === 'main' ? 'big main' : 'big alt') : null;
  const go = el('div', panel, '', 'go');
  const main = el('button', go, part.right ? againLabel : 'Try another part', onNext || promote === 'main' ? 'big main alt' : 'big main');
  main.onclick = part.right ? onAgain : onTry;
  if (onNext) el('button', go, 'Next car', 'big').onclick = onNext;
  if (site) { const line = el('div', panel, '', 'go'); line.appendChild(site); if (promote === 'main') panel.insertBefore(line, go); }
  if (carDay != null && (promote || !repeat)) {
    const next = el('p', panel, '', 'small next');
    const tick = () => { next.textContent = (streak >= 2 ? `${streak} days in a row · ` : '') + nextCarText(Date.now(), carDay, nextName); };
    tick();
    nextTimer = setInterval(tick, 15000);
  }
  if (part.right) offer(panel, fault.id, !site);
}

function siteLink(faultId, cls = '') {
  const a = document.createElement('a');
  a.textContent = 'Now fix a real suspension';   // the page it opens: real corners that miss their targets, to fix by moving pivots
  a.className = cls;
  a.href = workbenchLink(WORKBENCH_URL, faultId);
  a.target = '_blank'; a.rel = 'noopener';
  a.onclick = () => log('offer_clicked', 'workbench');
  return a;
}

function offer(panel, faultId, withSite = true) {
  if (offerClosed || !(EMAIL_ENDPOINT || WORKBENCH_URL)) return;
  const box = el('div', panel, '', 'offer');
  const close = el('button', box, '×', 'close');
  close.setAttribute('aria-label', 'Dismiss');
  close.onclick = () => { offerClosed = true; box.remove(); };
  if (EMAIL_ENDPOINT) emailChoice(el('div', box, '', 'email'), faultId);
  if (WORKBENCH_URL && withSite) box.appendChild(siteLink(faultId));
  if (window.IntersectionObserver) {
    observer = new IntersectionObserver(entries => {
      if (entries.some(e => e.isIntersecting)) log('offer_seen');
    }, { root: panel, threshold: 0.5 });
    observer.observe(box);
  }
}

function emailChoice(box, faultId) {
  el('button', box, 'Get tomorrow’s car', 'quiet').onclick = () => {
    log('offer_clicked', 'email');
    box.textContent = '';
    box.classList.add('open');
    const form = el('form', box), input = el('input', form);
    input.type = 'email'; input.autocomplete = 'email'; input.inputMode = 'email'; input.required = true;
    input.setAttribute('aria-label', 'Email');
    input.placeholder = 'Email';
    const send = el('button', form, 'Send', 'quiet');
    el('p', box, 'This is the only thing the game ever asks for.', 'small');
    const status = el('p', box, '', 'small');
    status.setAttribute('role', 'status');
    form.onsubmit = async e => {
      e.preventDefault();
      send.disabled = true;
      try {
        // A plain form post: no custom headers, so the browser sends it cross-site without asking the server first.
        const res = await fetch(EMAIL_ENDPOINT, { method: 'POST', body: new URLSearchParams({ 'form-name': 'one-change', email: input.value, utm_source: 'onechange', fault: faultId }) });
        if (!res.ok) throw new Error(res.status);
        log('email_joined');
        box.textContent = 'Done. See you tomorrow.';
      } catch (err) {
        status.textContent = 'That did not send. Try again?';
        send.disabled = false;
      }
    };
    input.focus();
  };
}

export function showSession(text, onClose) {
  $('session').hidden = false;
  $('log').textContent = text;
  $('close').onclick = () => { $('session').hidden = true; onClose(); };
}
