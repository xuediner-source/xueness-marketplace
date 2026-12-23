/**
 * A portrait for a character without a picture: the electron cloud of an atomic orbital, chosen and turned by the
 * name, so the same name always has the same cloud. Points are drawn where the wave function is dense.
 */
import { useEffect, useMemo, useState } from 'react';
import { seedOf, sequence } from '../../_shared/frontend/physics';

/** The colour of a name, 0 to 359. */
export const hueOf = (name: string): number => { let hash = 0; for (const char of name) hash = (hash * 31 + char.codePointAt(0)!) >>> 0; return hash % 360; };

/** |ψ|² in the plane through the nucleus, in units of the Bohr radius, scaled to at most about 1. */
const ORBITALS: readonly { reach: number; peak: number; density(x: number, z: number, r: number): number }[] = [
  { reach: 6.4, peak: 0.55, density: (_x, z, r) => z * z * Math.exp(-r) },
  { reach: 15, peak: 90, density: (_x, z, r) => (3 * z * z - r * r) ** 2 * Math.exp(-r * 0.667) / 12 },
  { reach: 13, peak: 90, density: (x, z, r) => (x * z) ** 2 * Math.exp(-r * 0.667) / 2.2 },
  { reach: 16, peak: 11, density: (_x, z, r) => (z * (6 - r)) ** 2 * Math.exp(-r * 0.667) / 3 },
  { reach: 20, peak: 5200, density: (_x, z, r) => (z * (5 * z * z - 3 * r * r)) ** 2 * Math.exp(-r * 0.5) / 60 },
  { reach: 20, peak: 5200, density: (x, z, r) => (x * (x * x - 3 * z * z)) ** 2 * Math.exp(-r * 0.5) / 16 },
];
const WIDTH = 120, HEIGHT = 160;

/** An SVG path of single points: `count` samples of the name's orbital inside a 120 × 160 frame. */
export function cloudOf(name: string, count = 560): string {
  const next = sequence(seedOf(name)), orbital = ORBITALS[Math.floor(next() * ORBITALS.length)]!, turn = next() * Math.PI, cos = Math.cos(turn), sin = Math.sin(turn);
  const scale = WIDTH / 2 / orbital.reach, points: string[] = [];
  let highest = orbital.peak * 0.12;
  for (let tries = 0; points.length < count && tries < count * 90; tries += 1) {
    const x = (next() * 2 - 1) * orbital.reach, z = (next() * 2 - 1) * orbital.reach * (HEIGHT / WIDTH), r = Math.hypot(x, z), density = orbital.density(x, z, r);
    // The scale of each orbital is only roughly known, so the highest value met so far decides what counts as dense.
    if (density > highest) highest = density;
    if (next() * highest > density) continue;
    points.push(`M${(WIDTH / 2 + (x * cos - z * sin) * scale).toFixed(1)} ${(HEIGHT / 2 + (x * sin + z * cos) * scale).toFixed(1)}h.01`);
  }
  return points.join('');
}

export function OrbitalPortrait({ name, letter }: { name: string; letter: string }) {
  const cloud = useMemo(() => cloudOf(name), [name]);
  return <svg className="xn-tavern-orbital" viewBox={`0 0 ${WIDTH} ${HEIGHT}`} preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false">
    <path d={cloud} />
    <text x={WIDTH / 2} y={HEIGHT / 2} dy=".34em" textAnchor="middle">{letter}</text>
  </svg>;
}

/** The strongest hue in a picture, read at 16 × 16; the name's own hue while there is no picture or it is grey. */
export function usePortraitHue(src: string | null | undefined, name: string): number {
  const [hue, setHue] = useState<number | null>(null);
  useEffect(() => {
    setHue(null);
    if (!src) return;
    let alive = true;
    const image = new Image();
    image.onload = () => {
      if (!alive) return;
      try {
        const canvas = document.createElement('canvas'), size = 16;
        canvas.width = canvas.height = size;
        const context = canvas.getContext('2d', { willReadFrequently: true });
        if (!context) return;
        context.drawImage(image, 0, 0, size, size);
        const { data } = context.getImageData(0, 0, size, size);
        let east = 0, north = 0, weight = 0;
        for (let index = 0; index < data.length; index += 4) {
          const r = data[index]! / 255, g = data[index + 1]! / 255, b = data[index + 2]! / 255, most = Math.max(r, g, b), spread = most - Math.min(r, g, b);
          if (spread < 0.08) continue;
          const angle = (most === r ? ((g - b) / spread) % 6 : most === g ? (b - r) / spread + 2 : (r - g) / spread + 4) * Math.PI / 3;
          east += Math.cos(angle) * spread; north += Math.sin(angle) * spread; weight += spread;
        }
        if (weight > 1.5 && Math.hypot(east, north) > weight * 0.12) setHue(Math.round((Math.atan2(north, east) * 180 / Math.PI + 360) % 360));
      } catch { /* A picture that cannot be read keeps the name's hue. */ }
    };
    image.src = src;
    return () => { alive = false; };
  }, [src]);
  return hue ?? hueOf(name);
}
