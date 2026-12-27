/** The face as a PNG with a clear ground, for pages that only take a picture (the phone's). */
import { crc32, deflateSync } from "node:zlib";
import { EYES, LINES, MODES, radius } from "./drop.ts";
import type { Look } from "./types.ts";

const SIZE = 96, FINE = 4, INK = [17, 19, 24];
const chunk = (type: string, data: Buffer): Buffer => { const body = Buffer.concat([Buffer.from(type, "latin1"), data]), out = Buffer.alloc(body.length + 8); out.writeUInt32BE(data.length, 0); body.copy(out, 4); out.writeUInt32BE(crc32(body) >>> 0, body.length + 4); return out; };
/** Inside one of the eyes: a bar with round ends. */
const eye = (x: number, y: number): boolean => { const dx = Math.abs(Math.abs(x) - EYES.x), dy = Math.max(0, Math.abs(y - EYES.y) - (EYES.h - EYES.w)); return dx * dx + dy * dy < EYES.w * EYES.w; };

export function portrait(look: Look): Buffer {
  const mode = MODES[look.field] ?? MODES[0]!, color = (LINES[look.line] ?? LINES[0]!).color, tint = [1, 3, 5].map((at) => Number.parseInt(color.slice(at, at + 2), 16)), raw = Buffer.alloc((SIZE * 4 + 1) * SIZE);
  for (let y = 0; y < SIZE; y += 1) for (let x = 0; x < SIZE; x += 1) {
    let body = 0, eyes = 0;
    for (let j = 0; j < FINE; j += 1) for (let i = 0; i < FINE; i += 1) {
      const u = ((x + (i + 0.5) / FINE) / SIZE - 0.5) / 0.41, v = ((y + (j + 0.5) / FINE) / SIZE - 0.5) / 0.41;
      if (Math.hypot(u, v) < radius(mode, mode.a, Math.atan2(v, u))) { body += 1; if (eye(u, v)) eyes += 1; }
    }
    const at = y * (SIZE * 4 + 1) + 1 + x * 4;
    for (let c = 0; c < 3; c += 1) raw[at + c] = body ? Math.round((tint[c]! * (body - eyes) + INK[c]! * eyes) / body) : tint[c]!;
    raw[at + 3] = Math.round(body / FINE ** 2 * 255);
  }
  const head = Buffer.alloc(13); head.writeUInt32BE(SIZE, 0); head.writeUInt32BE(SIZE, 4); head[8] = 8; head[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
