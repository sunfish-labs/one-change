// Empty means that choice is not shown at all.
// The site's "one-change" form: stores the address and which car, no IP or country.
export const EMAIL_ENDPOINT = 'https://sunfish-labs.com/';
// The site's "one-change-visit" form: one anonymous row per visit; empty turns it off.
export const VISITS_ENDPOINT = '';   // off until the site accepts the form (its pull request 139): set to EMAIL_ENDPOINT then. Sent early, the counts would use up the email form's limit of 5 a minute.
// Off until recorded sounds are in: the owner turned down the ones made in the browser (src/sound.js).
export const SOUND = false;
export const WORKBENCH_URL = 'https://sunfish-labs.com/contactpatch/workbench';
// Each daily car has its own paint and its own time of day, so today's car does not look like yesterday's.
// Colors only: the light level, the road and everything on it are the same. None is a rival's color (yellow, orange, red).
export const LOOKS = [
  { name: 'blue', paint: 0x2457d6, haze: 0xd3eafb, zenith: 0x3f8fe0, sun: 0xfff0d2, clouds: 0xffffff },   // blue car, clear midday
  { name: 'green', paint: 0x12936a, haze: 0xf6e3c8, zenith: 0x5b8ed4, sun: 0xffd9a6, clouds: 0xffeeda },   // green car, late afternoon
  { name: 'purple', paint: 0x7a3fd0, haze: 0xe2eaee, zenith: 0x7c9fc0, sun: 0xf6f7ff, clouds: 0xeef2f6 }    // purple car, bright high cloud
];
