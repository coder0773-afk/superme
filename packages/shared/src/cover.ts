import { hash } from './util.js';

export const COVER_PALETTES = [
  { name: 'plum', base: '#2D2346', blobs: ['#6A355F', '#8B4FC4', '#C2508A', '#503471'], ink: 'rgba(255,255,255,', dark: true },
  { name: 'dusk', base: '#232552', blobs: ['#4F5BE8', '#7458F0', '#C04BB0', '#F0566B'], ink: 'rgba(255,255,255,', dark: true },
  { name: 'ocean', base: '#123349', blobs: ['#2B6CB0', '#3FA7C9', '#6C8FF0', '#7FD0E0'], ink: 'rgba(255,255,255,', dark: true },
  { name: 'peach', base: '#F7DCCF', blobs: ['#F2A48E', '#E9C3E6', '#B9A2F2', '#FFD9C2'], ink: 'rgba(67,41,94,', dark: false },
  { name: 'sage', base: '#DDE9E1', blobs: ['#9CC7B2', '#CBDFC1', '#86B3A9', '#E9D9EE'], ink: 'rgba(36,74,62,', dark: false },
  { name: 'sand', base: '#EEE4D7', blobs: ['#DDBB8E', '#EBD0C2', '#C3A7DC', '#F6EADD'], ink: 'rgba(90,70,40,', dark: false }
] as const;

/**
 * Deterministic generative cover: the same profile id and seed always draw the same picture,
 * so it costs nothing to store and renders identically on the server, the client and in share images.
 */
export function coverSvg(id: string, seedN = 0, uid = 'cv'): string {
  let seed = hash(id + ':' + seedN) || 1;
  const rnd = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
  const pal = COVER_PALETTES[Math.floor(rnd() * COVER_PALETTES.length)]!;
  const blobs = pal.blobs.map((c) => {
    const x = Math.round(rnd() * 1000), y = Math.round(rnd() * 320), r = Math.round(160 + rnd() * 220);
    return `<circle cx="${x}" cy="${y}" r="${r}" fill="${c}" opacity="${(0.75 + rnd() * 0.25).toFixed(2)}"/>`;
  }).join('');
  const dx = Math.round(640 + rnd() * 260), dy = Math.round(20 + rnd() * 120), N = 4, step = 30;
  const radii = [11, 10, 8.5, 6.5, 4.5];
  let dots = '';
  for (let y = -N; y <= N; y++) for (let x = -N; x <= N; x++) {
    const d = Math.abs(x) + Math.abs(y);
    if (d <= N) dots += `<circle cx="${dx + x * step}" cy="${dy + y * step}" r="${radii[d]}"/>`;
  }
  return `<svg class="cover-svg" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 320" preserveAspectRatio="xMidYMid slice" aria-hidden="true" data-palette="${pal.name}"><defs><filter id="${uid}b" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="70"/></filter><pattern id="${uid}g" width="32" height="32" patternUnits="userSpaceOnUse"><path d="M16 12v8M12 16h8" stroke="${pal.ink}.16)" stroke-width="1.3" stroke-linecap="round"/></pattern><linearGradient id="${uid}f" x1="0" y1="0" x2="0" y2="1"><stop offset=".55" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity="${pal.dark ? '.18' : '.04'}"/></linearGradient></defs><rect width="1000" height="320" fill="${pal.base}"/><g filter="url(#${uid}b)">${blobs}</g><rect width="1000" height="320" fill="url(#${uid}g)"/><g fill="${pal.ink}.20)">${dots}</g><rect width="1000" height="320" fill="url(#${uid}f)"/></svg>`;
}

export function coverPalette(id: string, seedN = 0) {
  let seed = hash(id + ':' + seedN) || 1;
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return COVER_PALETTES[Math.floor((seed / 4294967296) * COVER_PALETTES.length)]!;
}
