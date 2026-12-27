/**
 * A bot's face: a drop of liquid with two eyes. Each bot's drop is held in one mode of vibration, r = R(1 + a cos nθ); while
 * the bot works, the drop really vibrates in that mode, at Rayleigh's frequency ω² ∝ n(n-1)(n+2), and keeps its area.
 */
export interface Mode { zh: string; en: string; n: number; /** How far it is bent at rest, and to which side the first lobe points. */ a: number; turn: number }
export const MODES: readonly Mode[] = [
  { zh: "圆", en: "Round", n: 2, a: 0, turn: 0 }, { zh: "两瓣", en: "Two lobes", n: 2, a: 0.16, turn: 0 }, { zh: "三瓣", en: "Three lobes", n: 3, a: 0.17, turn: -Math.PI / 2 },
  { zh: "四瓣", en: "Four lobes", n: 4, a: 0.2, turn: Math.PI / 4 }, { zh: "五瓣", en: "Five lobes", n: 5, a: 0.15, turn: -Math.PI / 2 },
];
/** Spectral lines, as the eye sees them: hydrogen, neon, sodium, mercury, hydrogen, mercury, potassium. */
export const LINES: readonly { zh: string; en: string; nm: number; color: string }[] = [
  { zh: "氢 656 nm", en: "Hydrogen, 656 nm", nm: 656, color: "#ff6a5c" }, { zh: "氖 603 nm", en: "Neon, 603 nm", nm: 603, color: "#ff9a45" }, { zh: "钠 589 nm", en: "Sodium, 589 nm", nm: 589, color: "#ffc93c" },
  { zh: "汞 546 nm", en: "Mercury, 546 nm", nm: 546, color: "#5fcf6a" }, { zh: "氢 486 nm", en: "Hydrogen, 486 nm", nm: 486, color: "#22c1b4" }, { zh: "汞 436 nm", en: "Mercury, 436 nm", nm: 436, color: "#6d8dff" }, { zh: "钾 404 nm", en: "Potassium, 404 nm", nm: 404, color: "#b083ff" },
];
/** Rayleigh's frequency of a mode, in turns per second; the slowest one swings once in 1.3 s. */
export const pace = (n: number): number => 0.77 * Math.sqrt(n * (n - 1) * (n + 2) / 8);
/** How far the drop is bent `t` seconds after it began to vibrate. A round drop swings between lying and standing. */
export const bend = (mode: Mode, t: number): number => (mode.a || 0.09) * Math.cos(2 * Math.PI * pace(mode.n) * t - (mode.a ? 0 : Math.PI / 2));
/** The radius towards θ, for a drop whose area is that of a circle of radius 1. */
export const radius = (mode: Mode, a: number, theta: number): number => (1 + a * Math.cos(mode.n * (theta - mode.turn))) / Math.sqrt(1 + a * a / 2);
/** The two eyes, in radii of the drop: middle, half width, half height. */
export const EYES = { x: 0.27, y: -0.04, w: 0.105, h: 0.27 } as const;

/** The outline in a square of 100. */
export function outline(mode: Mode, a: number, size = 41): string {
  const points: string[] = [];
  for (let at = 0; at < 90; at += 1) { const theta = at / 90 * 2 * Math.PI, r = radius(mode, a, theta) * size; points.push(`${(50 + r * Math.cos(theta)).toFixed(2)} ${(50 + r * Math.sin(theta)).toFixed(2)}`); }
  return `M${points.join("L")}Z`;
}
