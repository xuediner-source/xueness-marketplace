/**
 * Pictures made ready for training, here in the page: turned upright, without transparency and without what the camera
 * noted in them, no larger than training can use, and measured for near copies and blur.
 */
const LONGEST = 1536, SEEN = 512;
export interface Prepared { blob: Blob; width: number; height: number; hash: string; sharp: number }

function draw(source: CanvasImageSource, width: number, height: number): CanvasRenderingContext2D {
  const canvas = document.createElement("canvas"), pen = canvas.getContext("2d", { willReadFrequently: true })!;
  canvas.width = Math.max(1, Math.round(width)); canvas.height = Math.max(1, Math.round(height));
  pen.fillStyle = "#fff"; pen.fillRect(0, 0, canvas.width, canvas.height); pen.imageSmoothingQuality = "high"; pen.drawImage(source, 0, 0, canvas.width, canvas.height);
  return pen;
}
/** Brightness of every pixel, 0 to 255. */
function greys(pen: CanvasRenderingContext2D): Float32Array {
  const { data } = pen.getImageData(0, 0, pen.canvas.width, pen.canvas.height), out = new Float32Array(data.length / 4);
  for (let at = 0; at < out.length; at += 1) out[at] = 0.299 * data[at * 4]! + 0.587 * data[at * 4 + 1]! + 0.114 * data[at * 4 + 2]!;
  return out;
}
/** For each of 64 spots whether it is darker than its neighbour. Near copies differ in a few of them only. */
export function hashOf(grey: ArrayLike<number>): string {
  let bits = 0n;
  for (let y = 0; y < 8; y += 1) for (let x = 0; x < 8; x += 1) bits = bits << 1n | (grey[y * 9 + x]! < grey[y * 9 + x + 1]! ? 1n : 0n);
  return bits.toString(16).padStart(16, "0");
}
/** How much brightness jumps from pixel to pixel: edges make it high, blur makes it low. */
export function sharpnessOf(grey: ArrayLike<number>, width: number, height: number): number {
  let sum = 0, squares = 0, count = 0;
  for (let y = 1; y < height - 1; y += 1) for (let x = 1; x < width - 1; x += 1) { const at = y * width + x, edge = grey[at - 1]! + grey[at + 1]! + grey[at - width]! + grey[at + width]! - 4 * grey[at]!; sum += edge; squares += edge * edge; count += 1; }
  return count ? Math.round((squares / count - (sum / count) ** 2) * 10) / 10 : 0;
}

export async function prepare(file: Blob): Promise<Prepared> {
  const source = await createImageBitmap(file, { imageOrientation: "from-image" }), { width, height } = source;
  try {
    const scale = Math.min(1, LONGEST / Math.max(width, height)), look = Math.min(1, SEEN / Math.max(width, height)), full = draw(source, width * scale, height * scale), seen = draw(full.canvas, width * look, height * look);
    const blob = await new Promise<Blob | null>((done) => { full.canvas.toBlob(done, "image/jpeg", 0.95); });
    if (!blob) throw new Error("not drawn");
    // A plain area has no spots to tell apart, so it is not measured as a copy of anything.
    const small = greys(draw(seen.canvas, 9, 8)), flat = Math.max(...small) - Math.min(...small) < 4;
    return { blob, width, height, hash: flat ? "" : hashOf(small), sharp: sharpnessOf(greys(seen), seen.canvas.width, seen.canvas.height) };
  } finally { source.close(); }
}

export const isPicture = (file: File): boolean => ["image/png", "image/jpeg", "image/webp"].includes(file.type);
const stem = (name: string): string => name.replace(/\.[^.]*$/u, "");
/** Pictures with the words that came along in a text file of the same name. */
export async function withWords(files: readonly File[]): Promise<{ file: File; caption: string }[]> {
  const words = new Map<string, string>();
  for (const file of files) if (/\.txt$/iu.test(file.name) && file.size < 20_000) words.set(stem(file.name), (await file.text()).replace(/^\uFEFF/u, "").trim());
  return files.filter(isPicture).map((file) => ({ file, caption: words.get(stem(file.name)) ?? "" }));
}
