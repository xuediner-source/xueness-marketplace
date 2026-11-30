/**
 * The card JSON inside a PNG character card. Cards carry base64 of UTF-8 JSON in a text chunk named `ccv3`
 * (V3) or `chara` (V1/V2), as `tEXt`, compressed `zTXt` or international `iTXt`. A valid `ccv3` wins; a
 * damaged one falls back to `chara`. Read entirely in the browser; nothing here is executed.
 */
const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
const MAX_INFLATED_BYTES = 2 * 1024 * 1024;

const latin1 = (bytes: Uint8Array): string => {
  let text = '';
  for (let offset = 0; offset < bytes.length; offset += 0x8000) text += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  return text;
};

/** zlib data, as `zTXt` and compressed `iTXt` hold it, bounded so a small file cannot expand without limit. */
async function inflate(bytes: Uint8Array): Promise<Uint8Array> {
  const reader = new Blob([Uint8Array.from(bytes)]).stream().pipeThrough(new DecompressionStream('deflate')).getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > MAX_INFLATED_BYTES) { await reader.cancel(); throw new Error('card text is too large'); }
    chunks.push(value);
  }
  const out = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { out.set(chunk, offset); offset += chunk.length; }
  return out;
}

/** The JSON text when `encoded` is base64 of a UTF-8 JSON object. */
function cardJson(encoded: string): string | null {
  try {
    const json = new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(atob(encoded.replace(/\s+/g, '')), char => char.charCodeAt(0)));
    const value: unknown = JSON.parse(json.replace(/^﻿/, ''));
    return value && typeof value === 'object' && !Array.isArray(value) ? json : null;
  } catch { return null; }
}

type CardText = { keyword: 'ccv3' | 'chara'; encoded: string };

async function textChunk(type: string, data: Uint8Array): Promise<CardText | null> {
  const split = data.indexOf(0);
  if (split <= 0) return null;
  const keyword = latin1(data.subarray(0, split));
  if (keyword !== 'ccv3' && keyword !== 'chara') return null;
  const payload = data.subarray(split + 1);
  if (type === 'tEXt') return { keyword, encoded: latin1(payload) };
  if (type === 'zTXt') return payload[0] === 0 ? { keyword, encoded: latin1(await inflate(payload.subarray(1))) } : null;
  // iTXt: compression flag, method, language tag \0, translated keyword \0, text.
  if (payload.length < 2 || payload[0]! > 1 || payload[1] !== 0) return null;
  const languageEnd = payload.indexOf(0, 2), translatedEnd = languageEnd < 0 ? -1 : payload.indexOf(0, languageEnd + 1);
  if (translatedEnd < 0) return null;
  const text = payload.subarray(translatedEnd + 1);
  return { keyword, encoded: new TextDecoder('utf-8', { fatal: true }).decode(payload[0] === 1 ? await inflate(text) : text) };
}

export async function cardJsonFromPng(bytes: Uint8Array): Promise<string | null> {
  if (bytes.length < 8 || SIGNATURE.some((byte, index) => bytes[index] !== byte)) return null;
  const found: Promise<CardText | null>[] = [];
  for (let offset = 8; offset + 12 <= bytes.length;) {
    const length = ((bytes[offset]! << 24) | (bytes[offset + 1]! << 16) | (bytes[offset + 2]! << 8) | bytes[offset + 3]!) >>> 0;
    const type = latin1(bytes.subarray(offset + 4, offset + 8)), end = offset + 12 + length;
    if (type === 'IEND' || end > bytes.length) break;
    if (type === 'tEXt' || type === 'zTXt' || type === 'iTXt') found.push(textChunk(type, bytes.subarray(offset + 8, offset + 8 + length)).catch(() => null));
    offset = end;
  }
  const chunks = (await Promise.all(found)).filter((item): item is CardText => item !== null);
  for (const keyword of ['ccv3', 'chara'] as const) {
    for (const chunk of chunks) if (chunk.keyword === keyword) { const json = cardJson(chunk.encoded); if (json) return json; }
  }
  return null;
}
