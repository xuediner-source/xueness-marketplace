/**
 * How a model is shown the window. Some point in the pixels of the picture, some on a grid of 0 to 1000 over it, and some
 * take pictures but miss what they point at; those work better from the names of the controls alone. For models known here it
 * is written down; any other is asked once to point at five squares, and what it answers decides.
 */
import { crc32, deflateSync } from "node:zlib";
import type { Space } from "./lines.ts";
import type { AskOptions, Message } from "./types.ts";

/** `names`: no picture. `pixels`, `grid`: a picture, and how places in it are written. */
export type Sight = "names" | "pixels" | "grid";
export interface Seen { how: Sight; /** Who says so: the person, the test, what is known of the model, or that it takes no pictures. */ by: "person" | "test" | "known" | "blind" }
/** What the test found: how many of the five squares were hit, and when. */
export interface Tested { how: Sight; hits: number; at: number }
/** Room for a model that always thinks first: with 2,000 such a one spent all of it before its first word. */
export const MAX_OUTPUT = 12_000;
export const spaceOf = (how: Sight): Space => how === "grid" ? "norm1000" : "pixels";

/** Families whose own documentation says how they point. Everything else is tested. */
export function known(model: string): Sight | null {
  const low = model.toLowerCase(), name = low.slice(low.lastIndexOf("/") + 1);
  if (/^(?:qwen3-vl|qwen3\.5|holo-?3(?:\.\d+)?)(?:$|[:-])/.test(name) || /(?:^|[/-])gemini/.test(low)) return "grid";
  if (/^(?:claude|gpt|o\d|chatgpt|codex)(?:$|[-.\d])/.test(name)) return "pixels";
  return null;
}

// ── The test ────────────────────────────────────────────────────────────────
const W = 1280, H = 800, SIDE = 44;
/** Not on a line, not in the middle, and nowhere where a place on the grid and the same numbers in pixels could be mistaken for each other. */
export const SQUARES: readonly { name: string; rgb: readonly [number, number, number]; x: number; y: number }[] = [
  { name: "red", rgb: [220, 30, 30], x: 212, y: 634 }, { name: "green", rgb: [20, 150, 60], x: 1066, y: 148 }, { name: "blue", rgb: [30, 80, 220], x: 742, y: 706 }, { name: "yellow", rgb: [240, 200, 20], x: 388, y: 236 }, { name: "black", rgb: [20, 20, 20], x: 1150, y: 520 },
];
const chunk = (type: string, data: Buffer): Buffer => { const body = Buffer.concat([Buffer.from(type, "latin1"), data]), out = Buffer.alloc(body.length + 8); out.writeUInt32BE(data.length, 0); body.copy(out, 4); out.writeUInt32BE(crc32(body) >>> 0, body.length + 4); return out; };
export function testPicture(): Buffer {
  const row = W * 3 + 1, raw = Buffer.alloc(row * H, 248);
  for (let y = 0; y < H; y += 1) raw[y * row] = 0;
  for (const { rgb, x, y } of SQUARES) for (let v = y - SIDE / 2; v < y + SIDE / 2; v += 1) for (let u = x - SIDE / 2; u < x + SIDE / 2; u += 1) rgb.forEach((value, c) => { raw[v * row + 1 + u * 3 + c] = value; });
  const head = Buffer.alloc(13); head.writeUInt32BE(W, 0); head.writeUInt32BE(H, 4); head[8] = 8; head[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
export const TEST_WORDS = `The picture is ${W}x${H} pixels and shows five coloured squares: ${SQUARES.map((row) => row.name).join(", ")}. For each, write one line with its colour and its centre in pixels, origin top-left, like this:
red 10 20
Reply with these five lines only.`;

/** A square is hit when the point lies on it or right beside it. */
const NEAR = SIDE * 0.9;
export function judge(reply: string): { how: Sight; hits: number } {
  let pixels = 0, grid = 0;
  for (const { name, x, y } of SQUARES) {
    const found = new RegExp(`\\b${name}\\b[^\\d\\n-]*(\\d+(?:\\.\\d+)?)[^\\d\\n-]+(\\d+(?:\\.\\d+)?)`, "i").exec(reply);
    if (!found) continue;
    const u = Number(found[1]), v = Number(found[2]);
    if (Math.abs(u - x) <= NEAR && Math.abs(v - y) <= NEAR) pixels += 1;
    if (Math.abs(u * W / 1000 - x) <= NEAR && Math.abs(v * H / 1000 - y) <= NEAR) grid += 1;
  }
  const hits = Math.max(pixels, grid);
  return { how: hits < 4 ? "names" : grid > pixels ? "grid" : "pixels", hits };
}
/** One request. Null when the model did not answer: then nothing is known, and it is asked again another time. */
export async function test(ask: (messages: Message[], options: AskOptions) => Promise<{ text: string }>, signal: AbortSignal): Promise<{ how: Sight; hits: number } | null> {
  try {
    const { text } = await ask([{ role: "user", content: TEST_WORDS, images: [testPicture().toString("base64")] }], { signal, maxOutputTokens: MAX_OUTPUT, onText: () => undefined });
    return text.trim() ? judge(text) : null;
  } catch (error) { if (signal.aborted) throw error; return /image|vision|multimodal|picture|图/i.test(error instanceof Error ? error.message : "") ? { how: "names", hits: 0 } : null; }
}
