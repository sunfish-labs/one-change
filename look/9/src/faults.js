// The dailies. A fault is the good car plus `setup`. A part is one change the player can make on top of it.
// Each attempt is the broken car plus ONE part: changes do not stack.
// `mesh` and `anim` tell the renderer which part of the 3D car to highlight and how it moves when tapped:
//   mesh: rack | frontSprings | rearSprings | springs | dampers | frontBar | rearBar | body | frontWheels
//   anim: up | thick | thin | toeIn
// Numbers here are tuned in the model's tests (test/faults.test.js). Text is shown to players as written.
// `action` is the big line on a label, in plain words; `label` is the part's name, shown small under it and used in later text.
// `share` is the symptom as a friend reads it in a copied result: what is wrong, never which part fixes it.
// `shownBy` is how far down the road (m) a car that is not fixed must get before its drive may end: past the stretch where this fault shows.
// Every wrong part must visibly fail (the car is lost in at least 5 of 20 wobbly drives), or "Not fixed" would be unfair.
// A change that half-works in real life (stiffer front springs for bump steer, a stiffer front bar for a stiff rear bar) is not offered.
// The checkable source for each fault is kept with the gate report, not shipped.

export const FAULTS = [
  {
    id: 'rack',
    question: 'It darted over the bumps. What would you change?',
    share: 'This car darts sideways over every bump.',
    setup: { frontToe: 'rackLow' },
    clipStart: 2.4, shownBy: 430,
    parts: [
      { id: 'rack', label: 'Steering rack', action: 'Raise the steering rods', mesh: 'rack', anim: 'up', right: true,
        change: { frontToe: 'rackCorrect' },
        after: 'Straight over the bumps. The wheels stopped steering themselves.' },
      { id: 'frontSprings', label: 'Front springs', action: 'Soften the front', mesh: 'frontSprings', anim: 'thin', right: false,
        change: { kF: 16000 },
        after: 'Worse. Softer springs let the wheels move farther, and every bit of movement steers them.' },
      { id: 'toe', label: 'Front wheels', action: 'Point the wheels inward', mesh: 'frontWheels', anim: 'toeIn', right: false,
        change: { staticToeF: 1.2 },
        after: 'Still darts, because every bump still steers the wheels. And now the tires scrub sideways all the time, so it is slower.' }
    ],
    why: ['The steering rack sat too low, so its tie rods swung on a different arc from the suspension arms.',
      'Every time a wheel moved up or down, the tie rod steered it. Raising the rack lines the arcs up.'],
    exaggerated: 'Shown about five times stronger than a badly set up real car, so you can see it on a phone.'
  },
  {
    id: 'rebound',
    question: 'It sank lower on every ripple, then slid wide. What would you change?',
    share: 'This car sinks lower on every ripple, then slides wide.',
    setup: { rebF: 26000, rebR: 26000 },
    clipStart: 5.2, shownBy: 300,
    parts: [
      { id: 'dampers', label: 'Dampers', action: 'Let the wheels push back down faster', mesh: 'dampers', anim: 'thin', right: true,
        change: { rebF: 3200, rebR: 3400 },
        after: 'It rides the ripples at full height and the tires stay on the road.' },
      { id: 'springs', label: 'Springs', action: 'Make the springs stiffer', mesh: 'springs', anim: 'thick', right: false,
        change: { kF: 52000, kR: 56000 },
        after: 'It sinks less, but now it chatters across the ripples and still slides.' },
      { id: 'height', label: 'Ride height', action: 'Raise the car', mesh: 'body', anim: 'up', right: false,
        change: { gap: 0.070, cgRise: 0.020 },
        after: 'More room to sink into, so it bottoms later. But it still sinks, and it still slides.' }
    ],
    why: ['The dampers let each wheel move up fast but back down slowly.',
      'Over a row of ripples the wheels never got back down in time, so the car ratcheted itself onto its bump stops.'],
    exaggerated: 'Shown with about eight times normal rebound damping, more than a real mistake would usually be.'
  },
  {
    id: 'rearbar',
    question: 'The back snapped around in the bend. What would you change?',
    share: 'The back of this car snaps around in the bend.',
    setup: { arbR: 60000 },
    clipStart: 6.0, shownBy: 300,
    parts: [
      { id: 'rearBar', label: 'Rear anti-roll bar', action: 'Loosen the link between the rear wheels', mesh: 'rearBar', anim: 'thin', right: true,
        change: { arbR: 8000 },
        after: 'The back stays planted. Both rear tires share the work again.' },
      { id: 'frontBar', label: 'Front anti-roll bar', action: 'Loosen the link between the front wheels', mesh: 'frontBar', anim: 'thin', right: false,
        change: { arbF: 8000 },
        after: 'Worse. A softer front grips harder in the bend, so the rear lets go even sooner.' },
      { id: 'rearSprings', label: 'Rear springs', action: 'Make the rear springs stiffer', mesh: 'rearSprings', anim: 'thick', right: false,
        change: { kR: 62000 },
        after: 'No better. The rear still carries too much of the cornering load, and it still lets go.' }
    ],
    why: ['In a bend, weight moves to the outside tires. A stiff bar makes its end of the car take more of that.',
      'A tire grips less per kilo the harder it is loaded, so the overloaded outside rear ran out of grip first.'],
    exaggerated: 'Shown with a rear bar about seven times stiffer than the good one.'
  }
];

// The rival ghost: the healthy car, a robot driver and a racing line (racingLine in sim.js): out wide, in to the
// inside of each bend, out again. It earns nothing: beating it is driving, not tuning.
// It starts RIVAL_LEAD ticks (2 s) up the road so it is in view ahead, and is down on power to hold its pace: about
// 25.0 s on the player's clock. The owner's first fixed-car runs by thumb were 25.30, 22.56 and 24.94 s.
// It never brakes or lifts: on this road the healthy car takes every bend flat out. A road with a tighter bend
// needs a rival that brakes.
// Three rivals, each met by beating the one before. Every car starts at the first, so first fixed runs compare.
// On the player's clock: about 25.0, 23.8 and 22.7 s. The owner's best runs by thumb are 22.48 to 22.65 s.
export const RIVALS = [{ power: 30200 }, { power: 35500 }, { power: 41500 }];
export const RIVAL_LEAD = 480;

// A car that is not fixed does not need the whole lap: its drive ends once the fault has had its stretch of road
// (shownBy) and the 8 s the clip shows from clipStart. A car that keeps leaving the road is not made to finish either.
// A fixed car always runs to the flag: the stars and the rival time need the lap. s in metres, t in seconds.
// clipEnd (m) is how far the first drive had got when the clip's 8 s were up: a wrong part that is slower than the
// broken car drives on to there, or its half of the clip would stand still at the end.
export function driveEnds(fault, fixed, s, t, clipEnd = 0) {
  const clip = fault.clipStart + 8.2;
  return !fixed && ((s >= Math.max(fault.shownBy, clipEnd) && t >= clip) || t >= clip + 5);
}

export function setupFor(fault, partId) {
  const part = partId ? fault.parts.find(p => p.id === partId) : null;
  return Object.assign({}, fault.setup, part ? part.change : null);
}

// Same fault for everyone, new at midnight UTC. `?d=2` picks one by number for testing.
export function faultIndex(nowMs, override) {
  const n = override ? parseInt(override, 10) - 1 : Math.floor(nowMs / 86400000);
  return ((n % FAULTS.length) + FAULTS.length) % FAULTS.length;
}
