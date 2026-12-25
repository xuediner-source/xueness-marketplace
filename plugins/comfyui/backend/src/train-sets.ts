/**
 * Collections of pictures to train on, each in a folder of its own. `pictures/` holds 0001.jpg beside 0001.txt, plain
 * ASCII names and UTF-8 words with the trigger in them: every trainer there is can read it as it stands.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { captionLine, MOST, newTrigger } from "./train-plan.ts";
import { isPurpose, type TrainPicture, type TrainRun, type TrainSet } from "./train-types.ts";
import { ComfyError, isDict, type Dict } from "./types.ts";
import { sniff } from "./work.ts";

const ID = /^[\da-f]{8}$/u, NUMBER = /^\d{4}$/u, MAX_BYTES = 40 * 1024 * 1024;
export const line = (value: unknown, most: number): string => typeof value === "string" ? value.replace(/[\p{Cc}\p{Cf}]+/gu, " ").trim().slice(0, most) : "";
const amount = (value: unknown, most: number): number => { const number = Math.round(Number(value)); return Number.isFinite(number) && number > 0 ? Math.min(most, number) : 0; };
/** Commas part the words of a caption, so a trigger has none. */
export const cleanTrigger = (value: unknown): string => line(value, 80).replace(/[,，]+/gu, " ").replace(/\s+/gu, " ").trim();

function readPicture(value: unknown): TrainPicture | null {
  if (!isDict(value) || typeof value.id !== "string" || !NUMBER.test(value.id) || !["jpg", "png", "webp"].includes(String(value.type))) return null;
  return {
    id: value.id, name: line(value.name, 200), type: value.type as TrainPicture["type"], width: amount(value.width, 1e5) || 1, height: amount(value.height, 1e5) || 1, caption: line(value.caption, 2000), by: value.by === "model" || value.by === "user" ? value.by : "none",
    hash: typeof value.hash === "string" && /^[\da-f]{16}$/iu.test(value.hash) ? value.hash : "", sharp: typeof value.sharp === "number" && Number.isFinite(value.sharp) ? value.sharp : null, marked: value.marked === true, refused: value.refused === true,
  };
}
function readSet(value: unknown): TrainSet | null {
  if (!isDict(value) || typeof value.id !== "string" || !ID.test(value.id) || !isPurpose(value.purpose)) return null;
  const run = isDict(value.run) && Array.isArray(value.run.saves) && typeof value.run.state === "string" ? value.run as unknown as TrainRun : null, consent = isDict(value.consent) && typeof value.consent.at === "number" ? { at: value.consent.at, version: String(value.consent.version) } : null;
  return {
    id: value.id, name: line(value.name, 60), purpose: value.purpose, target: line(value.target, 160), checkpoint: line(value.checkpoint, 300), trigger: cleanTrigger(value.trigger), steps: amount(value.steps, 20_000) || null, consent, run,
    pictures: Array.isArray(value.pictures) ? value.pictures.flatMap((row) => readPicture(row) ?? []) : [], createdAt: Number(value.createdAt) || 0, updatedAt: Number(value.updatedAt) || 0, count: amount(value.count, 1e6), next: amount(value.next, 1e5) || 1,
  };
}

export class TrainSets {
  private readonly root: string;
  private sets: Map<string, TrainSet> | null = null;
  constructor(root: string) { this.root = join(root, "training"); }

  private all(): Map<string, TrainSet> {
    if (!this.sets) {
      this.sets = new Map();
      const names = existsSync(this.root) ? readdirSync(this.root).filter((name) => ID.test(name)) : [];
      for (const name of names) {
        let set: TrainSet | null = null;
        try { set = readSet(JSON.parse(readFileSync(join(this.root, name, "set.json"), "utf8"))); } catch { /* the pictures stay where they are */ }
        if (set?.id === name) this.sets.set(name, { ...set, pictures: set.pictures.filter((row) => existsSync(this.fileOf(name, row))) });
      }
    }
    return this.sets;
  }
  /** The latest first. */
  list(): TrainSet[] { return [...this.all().values()].sort((a, b) => b.updatedAt - a.updatedAt); }
  need(id: string): TrainSet {
    const set = this.all().get(id);
    if (!set) throw new ComfyError(404, "unknown_set", "找不到这份素材", "This collection could not be found");
    return set;
  }
  folder(id: string): string { return join(this.root, id, "pictures"); }
  private fileOf(id: string, picture: Pick<TrainPicture, "id" | "type">): string { return join(this.folder(id), `${picture.id}.${picture.type}`); }

  /** Written beside the old one and put in its place, so a broken write never costs the collection. */
  save(set: TrainSet, touched = true): TrainSet {
    if (touched) set.updatedAt = Date.now();
    this.all().set(set.id, set);
    mkdirSync(this.folder(set.id), { recursive: true, mode: 0o700 });
    const path = join(this.root, set.id, "set.json"), temp = `${path}.${process.pid}.tmp`;
    writeFileSync(temp, JSON.stringify(set), { encoding: "utf8", mode: 0o600 });
    renameSync(temp, path);
    return set;
  }
  private word(set: TrainSet, picture: TrainPicture): void { writeFileSync(join(this.folder(set.id), `${picture.id}.txt`), captionLine(set.trigger, picture.caption), "utf8"); }

  create(input: Dict): TrainSet {
    const purpose = isPurpose(input.purpose) ? input.purpose : "subject", now = Date.now();
    return this.save({ id: randomUUID().slice(0, 8), name: line(input.name, 60), purpose, target: line(input.target, 160), checkpoint: line(input.checkpoint, 300), trigger: cleanTrigger(input.trigger) || newTrigger(), steps: null, pictures: [], consent: null, createdAt: now, updatedAt: now, count: 0, next: 1, run: null });
  }
  change(id: string, input: Dict, consentVersion: string): TrainSet {
    const set = this.need(id), before = set.trigger;
    if ("name" in input) set.name = line(input.name, 60);
    if (isPurpose(input.purpose)) set.purpose = input.purpose;
    if ("target" in input && line(input.target, 160) !== set.target) { set.target = line(input.target, 160); set.checkpoint = ""; }
    if ("checkpoint" in input) set.checkpoint = line(input.checkpoint, 300);
    if ("trigger" in input) set.trigger = cleanTrigger(input.trigger);
    if ("steps" in input) { const steps = amount(input.steps, 20_000); if (input.steps !== null && steps < 50) throw new ComfyError(400, "bad_steps", "步数要在 50 到 20000 之间", "The steps must be between 50 and 20000"); set.steps = input.steps === null ? null : steps; }
    if (typeof input.consent === "boolean") set.consent = input.consent ? { at: Date.now(), version: consentVersion } : null;
    if (set.trigger !== before) for (const picture of set.pictures) this.word(set, picture);
    return this.save(set);
  }
  remove(id: string): void { this.need(id); this.all().delete(id); rmSync(join(this.root, id), { recursive: true, force: true }); }

  /** The kind is read from the file itself. */
  add(id: string, bytes: Buffer, facts: Dict): TrainPicture {
    const set = this.need(id), kind = sniff(bytes);
    if (!kind || kind.video) throw new ComfyError(415, "bad_file", "只能放 PNG、JPG 和 WebP 图片", "Only PNG, JPG and WebP pictures can be added");
    if (bytes.length > MAX_BYTES) throw new ComfyError(413, "too_large", "图片太大，单张不要超过 40 MB", "The picture is too large; 40 MB at most");
    if (set.pictures.length >= MOST) throw new ComfyError(409, "too_many", `一份素材最多 ${MOST} 张图`, `A collection holds at most ${MOST} pictures`);
    const number = Math.max(set.next, ...set.pictures.map((row) => Number(row.id) + 1)), picture = readPicture({ ...facts, id: String(number).padStart(4, "0"), type: kind.extension, by: line(facts.caption, 2000) ? "user" : "none", marked: false, refused: false });
    if (!picture) throw new ComfyError(409, "too_many", "这份素材加过太多图片了，请新建一份", "Too many pictures were added to this collection; start a new one");
    mkdirSync(this.folder(id), { recursive: true, mode: 0o700 });
    writeFileSync(this.fileOf(id, picture), bytes, { mode: 0o600 });
    set.pictures.push(picture); set.next = number + 1;
    this.word(set, picture);
    this.save(set);
    return picture;
  }
  picture(id: string, picture: string): TrainPicture {
    const row = this.need(id).pictures.find((item) => item.id === picture);
    if (!row) throw new ComfyError(404, "unknown_picture", "这张图已经不在了", "This picture is no longer there");
    return row;
  }
  read(id: string, picture: TrainPicture): Buffer { try { return readFileSync(this.fileOf(id, picture)); } catch { throw new ComfyError(404, "unknown_picture", "这张图已经不在了", "This picture is no longer there"); } }
  describe(id: string, picture: string, now: Partial<Pick<TrainPicture, "caption" | "by" | "marked" | "refused">>): TrainPicture {
    const set = this.need(id), row = this.picture(id, picture);
    Object.assign(row, now, "caption" in now ? { caption: line(now.caption, 2000) } : {});
    this.word(set, row);
    this.save(set);
    return row;
  }
  drop(id: string, picture: string): void {
    const set = this.need(id), row = this.picture(id, picture);
    set.pictures = set.pictures.filter((item) => item !== row);
    for (const type of [row.type, "txt"]) rmSync(join(this.folder(id), `${row.id}.${type}`), { force: true });
    this.save(set);
  }
  /** Every picture with its words, as a trainer gets them. */
  *files(set: TrainSet): Generator<{ name: string; bytes: Buffer; type: string }> {
    for (const picture of set.pictures) {
      const bytes = this.read(set.id, picture);
      yield { name: `${picture.id}.${picture.type}`, bytes, type: sniff(bytes)?.mime ?? "application/octet-stream" };
      yield { name: `${picture.id}.txt`, bytes: Buffer.from(captionLine(set.trigger, picture.caption), "utf8"), type: "text/plain" };
    }
  }
}
