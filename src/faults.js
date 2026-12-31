// The dailies. A fault is the good car plus `setup`. A part is one change the player can make on top of it.
// Each attempt is the broken car plus ONE part: changes do not stack.
// `mesh` and `anim` tell the renderer which part of the 3D car to highlight and how it moves when tapped:
//   mesh: rack | frontSprings | rearSprings | springs | dampers | frontBar | rearBar | body | frontWheels
//   anim: up | thick | thin | toeIn
// Numbers here are tuned in the model's tests (test/faults.test.js). Text is shown to players as written.
// The checkable source for each fault is kept with the gate report, not shipped.

export const FAULTS = [
  {
    id: 'rack',
    question: 'It darted over the bumps. What would you change?',
    setup: { frontToe: 'rackLow' },
    clipStart: 1.6,
    parts: [
      { id: 'rack', label: 'Steering rack', action: 'Raise it', mesh: 'rack', anim: 'up', right: true,
        change: { frontToe: 'rackCorrect' },
        after: 'Straight over the bumps. The wheels stopped steering themselves.' },
      { id: 'frontSprings', label: 'Front springs', action: 'Stiffer', mesh: 'frontSprings', anim: 'thick', right: false,
        change: { kF: 62000 },
        after: 'Less dart, because the wheels move less. But now the front skips over bumps and runs wide.' },
      { id: 'toe', label: 'Front wheels', action: 'Point them in', mesh: 'frontWheels', anim: 'toeIn', right: false,
        change: { staticToeF: 1.2 },
        after: 'Still darts, because every bump still steers the wheels. And now the tires scrub sideways all the time, so it is slower.' }
    ],
    why: ['The steering rack sat too low, so its tie rods swung on a different arc from the suspension arms.',
      'Every time a wheel moved up or down, the tie rod steered it. Raising the rack lines the arcs up.'],
    exaggerated: 'Shown about four times stronger than a badly set up real car, so you can see it on a phone.'
  },
  {
    id: 'rebound',
    question: 'It sank lower on every ripple, then slid wide. What would you change?',
    setup: { rebF: 26000, rebR: 26000 },
    clipStart: 3.2,
    parts: [
      { id: 'dampers', label: 'Dampers', action: 'Let them spring back faster', mesh: 'dampers', anim: 'thin', right: true,
        change: { rebF: 3200, rebR: 3400 },
        after: 'It rides the ripples at full height and the tires stay on the road.' },
      { id: 'springs', label: 'Springs', action: 'Stiffer', mesh: 'springs', anim: 'thick', right: false,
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
    question: 'The back snapped round in the bend. What would you change?',
    setup: { arbR: 60000 },
    clipStart: 3.6,
    parts: [
      { id: 'rearBar', label: 'Rear anti-roll bar', action: 'Softer', mesh: 'rearBar', anim: 'thin', right: true,
        change: { arbR: 8000 },
        after: 'The back stays planted. Both rear tires share the work again.' },
      { id: 'frontBar', label: 'Front anti-roll bar', action: 'Stiffer', mesh: 'frontBar', anim: 'thick', right: false,
        change: { arbF: 80000 },
        after: 'No more snap: the front is now as stiff as the rear, so the balance is back. But the whole car is rigid in roll and skips across the planks.' },
      { id: 'rearSprings', label: 'Rear springs', action: 'Stiffer', mesh: 'rearSprings', anim: 'thick', right: false,
        change: { kR: 62000 },
        after: 'No better. The rear still carries too much of the cornering load, and it still lets go.' }
    ],
    why: ['In a bend, weight moves to the outside tires. A stiff bar makes its end of the car take more of that.',
      'A tire grips less per kilo the harder it is loaded, so the overloaded outside rear ran out of grip first.'],
    exaggerated: 'Shown with a rear bar about seven times stiffer than the good one.'
  }
];

export function setupFor(fault, partId) {
  const part = partId ? fault.parts.find(p => p.id === partId) : null;
  return Object.assign({}, fault.setup, part ? part.change : null);
}

// Same fault for everyone, new at midnight UTC. `?d=2` picks one by number for testing.
export function faultIndex(nowMs, override) {
  const n = override ? parseInt(override, 10) - 1 : Math.floor(nowMs / 86400000);
  return ((n % FAULTS.length) + FAULTS.length) % FAULTS.length;
}
