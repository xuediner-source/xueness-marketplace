/**
 * The LoRA market: finding one, having a text model review it, and installing it. The rules live here and not in the
 * page: a pass installs, a rejection never does, and a signature only counts where nobody could judge the file.
 */
import { randomUUID } from "node:crypto";
import { copyFileSync, existsSync, linkSync, mkdirSync, readdirSync, renameSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { digest, joinInside, type Download } from "./downloads.ts";
import { familiesOfBase } from "./lora-bases.ts";
import { localLora, remoteLora, type LoraRead } from "./lora-file.ts";
import { flat, LoraNotes, mtimeOf, sizeOf, type Noted } from "./lora-notes.ts";
import { flagsOf } from "./lora-page.ts";
import { AGREEMENT, checkCard, judge, MODEL_ONLY, readSignature, type Claim } from "./lora-review.ts";
import { createSources } from "./lora-sources.ts";
import { LoraTargets } from "./lora-targets.ts";
import { BASE, isSource, SOURCES, type Agreement, type Base, type LoraCard, type LoraPage, type LoraRecord, type LoraReview, type LoraSort, type LoraSource, type Measured, type SiteNews, type SourceId, type Target } from "./lora-types.ts";
import type { Studio } from "./studio.ts";
import { readTextModel, type TextModel } from "./store.ts";
import { ComfyError, text, type Dict } from "./types.ts";
import { publicAddress } from "./web.ts";

const KEEP_CARDS = 400, KEEP_REVIEWS = 100, PATIENCE_MS = 25_000, COVER_BYTES = 6 * 1024 * 1024, HASH_MS = 600_000;
/** Reading the user's own files to see what they are for may hold up the page only this long; the rest follows on the next look. */
const SORTING_MS = 1500;
const OURS = "xueness", LENT = "xueness/trial/", RESERVED = /^(?:con|prn|aux|nul|com\d|lpt\d)$/iu, SORTS: readonly LoraSort[] = ["downloads", "likes", "newest"];

/** What a review was about, as it was then. `file` is set for one that is already in the folder. */
interface Reviewed { review: LoraReview; card: LoraCard; target: Target; claim: Claim; measured: Measured | null; families: string[]; file: string | null }

const string = (value: unknown, most = 300): string => typeof value === "string" ? value.trim().slice(0, most) : "";
const remember = <T>(map: Map<string, T>, key: string, value: T, most: number): void => { map.delete(key); map.set(key, value); while (map.size > most) map.delete(map.keys().next().value!); };

const unreadable = (path: string): ComfyError => new ComfyError(404, "file_gone", "读不到练好的文件：可能被移走了，或者 ai-toolkit 装在 Docker、WSL 里。那样的话在它的页面里下载，再放进 LoRA 文件夹", "The trained file can not be read: it may have been moved, or ai-toolkit runs in Docker or WSL. Then download it on its page and put it into the LoRA folder", { path });
/** A name that is safe on every system and still says what it is. */
export function cleanName(card: LoraCard): string {
  const tidy = (value: string): string => value.normalize("NFKD").replace(/[^A-Za-z0-9_-]+/gu, "-").replace(/-{2,}/gu, "-").replace(/^[-_]+|[-_]+$/gu, "").slice(0, 60);
  const file = tidy((card.file?.name ?? "").replace(/^.*[\\/]/u, "").replace(/\.\w+$/u, ""));
  const vague = file.length < 3 || /^(?:pytorch_lora_weights|adapter_model|lora|model|diffusion_pytorch_model)$/iu.test(file);
  const name = (vague ? tidy(card.name) : file) || tidy(card.key) || "lora";
  return RESERVED.test(name) ? `lora-${name}` : name;
}

export class LoraMarket {
  private readonly studio: Studio;
  private readonly fetcher: typeof fetch;
  private readonly sources: Record<SourceId, LoraSource>;
  private readonly notes: LoraNotes;
  readonly targets: LoraTargets;
  private readonly cards = new Map<string, LoraCard>();
  private readonly reviews = new Map<string, Reviewed>();
  private readonly pending = new Map<string, { noted: Noted; key: string }>();
  /** What the user's own files turned out to be for, by path and time. */
  private readonly sorted = new Map<string, string[]>();
  /** The last lists of base models, for cards that name one. */
  private readonly live = new Map<SourceId, readonly Base[] | null>();

  constructor(studio: Studio, fetcher: typeof fetch, sources?: Record<SourceId, LoraSource>) {
    this.studio = studio; this.fetcher = fetcher; this.notes = new LoraNotes(studio.store); this.targets = new LoraTargets(studio, fetcher);
    this.sources = sources ?? createSources(fetcher, (source) => ({ familiesOf: (base) => familiesOfBase(source, base, this.live.get(source) ?? null), headers: studio.accounts.headers }));
  }
  recordOf(file: string): LoraRecord | null { return this.notes.recordOf(file); }
  agreement(): Agreement { return AGREEMENT; }

  // -- looking around ----------------------------------------------------------------------------------------
  models(again: boolean): Promise<{ targets: Target[]; news: Record<SourceId, SiteNews> }> { return this.targets.list(again); }
  /** Whatever goes wrong at a community site is said in the user's words, never in the site's. */
  private async reach<T>(source: SourceId, work: (signal: AbortSignal) => Promise<T>): Promise<T> {
    this.live.set(source, (await this.studio.community.bases(source))?.value ?? null);
    try { return await work(AbortSignal.timeout(PATIENCE_MS)); }
    catch (error) {
      if (error instanceof ComfyError) throw error;
      throw new ComfyError(502, "source_unreachable", "连不上这个 LoRA 网站，稍后再试，或换一个来源", "This LoRA site cannot be reached. Try again later or pick another source", { source });
    }
  }
  async market(query: Dict): Promise<LoraPage & { target: string; source: SourceId }> {
    const target = await this.targets.find(query.target), source = query.source || target.sources[0], bases = isSource(source) ? await this.targets.names(target, source) : [];
    if (!isSource(source) || !bases.length) throw new ComfyError(400, "bad_source", "这个来源没有这个模型的 LoRA，换一个来源试试", "This source has no LoRAs for this model; try another source");
    const sort = SORTS.find((row) => row === query.sort) ?? "downloads";
    const page = await this.reach(source, (signal) => this.sources[source].search({ bases, text: string(query.q, 200), sort, cursor: string(query.cursor, 2000) }, signal));
    const cards = page.cards.filter((card) => !card.flags.adult);
    for (const card of cards) remember(this.cards, card.key, card, KEEP_CARDS);
    return { cards, next: page.next, hidden: page.hidden + page.cards.length - cards.length, target: target.id, source };
  }
  private async card(key: string): Promise<LoraCard> {
    const source = SOURCES.find((id) => key.startsWith(`${id}:`));
    if (!source) throw new ComfyError(400, "unknown_lora", "没有这个 LoRA", "There is no such LoRA");
    const card = await this.reach(source, (signal) => this.sources[source].card(key, signal));
    remember(this.cards, key, card, KEEP_CARDS);
    return card;
  }
  /** One LoRA in full: its own words, its files, and whether it can be had without an account. */
  async details(key: string): Promise<{ card: LoraCard }> {
    const card = await this.card(key);
    if (card.flags.adult) throw new ComfyError(403, "not_shown", "这个是成人内容，这里不显示", "This one is for adults and is not shown here");
    return { card };
  }
  async cover(key: string): Promise<{ bytes: Buffer; type: string }> {
    const none = (): ComfyError => new ComfyError(404, "no_cover", "没有封面", "There is no cover"), card = this.cards.get(key) ?? await this.card(key), signal = AbortSignal.timeout(PATIENCE_MS);
    if (!card.coverUrl || card.flags.adult) throw none();
    try {
      for (let at = publicAddress(card.coverUrl), hop = 0; at && hop < 4; hop += 1) {
        const response = await this.fetcher(at, { redirect: "manual", signal }), next = response.headers.get("location");
        if (response.status >= 300 && response.status < 400 && next) { await response.body?.cancel(); at = publicAddress(next, at); continue; }
        const type = (response.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
        if (!response.ok || !response.body || !/^image\/(?:png|jpeg|webp|gif|avif)$/u.test(type)) { await response.body?.cancel(); throw none(); }
        const parts: Uint8Array[] = [];
        let size = 0;
        // Leaving the loop ends the request, so a huge answer is never read to its end.
        for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) { size += chunk.byteLength; if (size > COVER_BYTES) throw none(); parts.push(chunk); }
        return { bytes: Buffer.concat(parts), type };
      }
    } catch (error) { if (error instanceof ComfyError) throw error; }
    throw none();
  }

  // -- what is in the folder ---------------------------------------------------------------------------------
  private async listed(): Promise<string[]> { return (await this.studio.library.installed()).lists.get("loras") ?? []; }
  private async roots(): Promise<string[]> { return this.studio.library.rootsFor("loras").catch(() => []); }
  async installed(): Promise<{ loras: LoraRecord[]; place: string | null }> {
    const roots = await this.roots();
    let names = await this.listed();
    // ComfyUI may have read its folder a moment before the file arrived: ours is on the disk, so have it look again.
    if (this.notes.all().some((row) => roots.includes(row.root) && existsSync(join(row.root, row.record.file)) && !names.some((name) => flat(name) === flat(row.record.file)))) { await this.studio.library.installed(true).catch(() => null); names = await this.listed(); }
    this.notes.tidy();
    const until = Date.now() + SORTING_MS, models = await this.targets.modelsHere(), loras: LoraRecord[] = [];
    for (const file of names) {
      if (flat(file).startsWith(LENT)) continue;
      const row = this.notes.known(roots, file) ?? this.bare(file, roots);
      loras.push(row.families.length ? row : { ...row, families: await this.homesOf(this.at(file, roots), models, until) });
    }
    return { place: roots[0] ?? null, loras };
  }
  private at(file: string, roots: readonly string[]): string | null { return roots.map((root) => join(root, file)).find((path) => existsSync(path)) ?? null; }
  /** A file nobody noted anything about says itself which of the models here it is for. `models`: another set of them may give another answer. */
  private async homesOf(path: string | null, models: string, until: number): Promise<string[]> {
    if (!path || !models) return [];
    const key = `${path}|${sizeOf(path)}|${mtimeOf(path)}|${models}`, known = this.sorted.get(key);
    if (known) return known;
    if (Date.now() > until) return [];
    const homes = await localLora(path).then(({ layers }) => this.targets.homes(layers), () => []);
    remember(this.sorted, key, homes, 5000);
    return homes;
  }
  private bare(file: string, roots: readonly string[]): LoraRecord {
    const path = this.at(file, roots);
    return { file, key: null, source: "local", name: flat(file).split("/").at(-1)!.replace(/\.\w+$/u, ""), author: "", page: "", base: "", families: [], triggers: [], strength: 1, licence: { name: "", commercial: "unknown" }, bytes: (path && sizeOf(path)) || 0, sha256: "", installedAt: 0, trust: "unchecked", review: null, signed: null };
  }
  /** Only what the studio itself downloaded: a file the user put there is the user's to delete. */
  async remove(input: unknown): Promise<{ ok: true }> {
    const row = this.notes.find(await this.roots(), string(input));
    if (!row || row.record.source === "local") throw new ComfyError(404, "not_ours", "这个 LoRA 不是从市场装的，请自己到文件夹里删", "This LoRA was not installed from the market; delete it in its folder yourself");
    rmSync(joinInside(row.root, row.record.file), { force: true });
    this.notes.drop(row);
    try { await this.studio.engine.client?.table(true); } catch { /* read again on next use */ }
    this.studio.changed();
    return { ok: true };
  }

  // -- the user's own ------------------------------------------------------------------------------------------
  private async again(): Promise<void> { try { await this.studio.engine.client?.table(true); } catch { /* read again on next use */ } }
  /** Waits until ComfyUI lists these files: it may take a moment to notice what was put into its folders. */
  async appear(files: readonly string[]): Promise<void> {
    for (let look = 0; look < 6; look += 1) {
      await this.again();
      const names = (await this.listed()).map(flat);
      if (files.every((file) => names.includes(flat(file)))) return;
      await new Promise((done) => { setTimeout(done, 400); });
    }
  }
  /**
   * One the user trained. It is read like any other file and measured against the model, but nobody has to review what
   * was made here from the user's own pictures. `listed`: it lies in one of ComfyUI's folders already.
   */
  async adopt({ path, listed, name, file, base, family, triggers }: { path: string; listed: string | null; name: string; file: string; base: string; family: string | null; triggers: string[] }): Promise<LoraRecord> {
    const roots = await this.roots(), there = listed ? this.at(listed, roots) : null, from = there ?? path;
    if (!from || !existsSync(from)) throw unreadable(from);
    const read = await localLora(from).catch(() => null);
    if (!read || read.facts.kind === "other") throw new ComfyError(422, "not_a_lora", "这个文件不是 LoRA，或者没写完整", "This file is no LoRA, or was not written to its end");
    let root = roots.find((row) => there?.startsWith(row)) ?? "", at = listed ?? "";
    if (!there) {
      root = await this.studio.library.folderFor("loras");
      const base = file.replace(/[^\w-]+/gu, "_");
      for (let number = 1; !at || existsSync(join(root, at)); number += 1) at = join(OURS, `${base}${number > 1 ? `-${number}` : ""}.safetensors`);
      const target = joinInside(root, at);
      mkdirSync(dirname(target), { recursive: true });
      try { copyFileSync(from, `${target}.part`); renameSync(`${target}.part`, target); } catch { rmSync(`${target}.part`, { force: true }); throw new ComfyError(507, "not_copied", "复制不进 LoRA 文件夹，看看磁盘还有没有空间", "It could not be copied into the LoRA folder; see whether the disk is full"); }
    }
    const target = family ? await this.targets.find(family).catch(() => null) : null, measured = target ? await this.targets.measure(read.layers, target) : null, homes = await this.targets.homes(read.layers);
    const record: LoraRecord = {
      file: at, key: null, source: "own", name, author: "", page: "", base, families: [...new Set([...(family && measured?.fit !== "other" ? [family] : []), ...homes])], triggers, strength: 1, licence: { name: "", commercial: "unknown" },
      bytes: read.facts.bytes, sha256: await digest(join(root, at), AbortSignal.timeout(HASH_MS)), installedAt: Date.now(), trust: "own", review: null, signed: null,
    };
    this.notes.keep({ root, record });
    await this.appear([at]);
    this.studio.changed();
    return record;
  }
  /** Lets ComfyUI use a file for some test pictures. It takes no room where a link will do, and never shows on the rack. */
  async lend(path: string, listed: string | null, name: string): Promise<string> {
    if (listed && this.at(listed, await this.roots())) return listed;
    const root = await this.studio.library.folderFor("loras"), file = join(OURS, ...`${name}.safetensors`.split("/")), target = joinInside(root, file);
    if (!path || !existsSync(path)) throw unreadable(path);
    mkdirSync(dirname(target), { recursive: true });
    if (!existsSync(target)) { try { linkSync(path, target); } catch { copyFileSync(path, target); } }
    return file;
  }
  async giveBack(prefix: string): Promise<void> {
    const start = prefix.replace(/^.*\//u, "");
    for (const root of await this.roots()) { const folder = join(root, ...LENT.split("/").filter(Boolean)); if (existsSync(folder)) for (const name of readdirSync(folder)) if (name.startsWith(start) && name.endsWith(".safetensors")) rmSync(join(folder, name), { force: true }); }
    await this.again();
  }

  // -- the review --------------------------------------------------------------------------------------------
  /** Undefined means the one the studio uses; null means the user picked none. */
  private reviewer(value: unknown): TextModel | null {
    if (value === null) return null;
    if (value === undefined) return this.studio.textModel();
    const model = readTextModel(value);
    if (!model) throw new ComfyError(400, "bad_text_model", "选的文本模型不对，请重新选", "The chosen text model is not valid; choose again");
    return model;
  }
  private locked(card: LoraCard): ComfyError {
    const site = card.source === "civitai" || card.source === "huggingface" ? card.source : null, refused = site !== null && this.studio.accounts.has(site);
    return refused ? new ComfyError(409, "needs_account", "你的 Key 打不开这个文件：可能要先在它的网页上同意条款，或者它是付费的", "Your key does not open this file: its page may ask you to accept terms first, or it may be a paid one", { page: card.page, site })
      : new ComfyError(409, "needs_account", site ? "这个文件要登录才能下载。填上你自己的 API Key 就能直接装，也可以用浏览器下载后放进 LoRA 文件夹" : "这个文件要先在它的网页上登录，请用浏览器下载后放进 LoRA 文件夹", site ? "This file is only for signed-in accounts. Add your own API key to install it here, or download it in a browser and put it in the LoRA folder" : "This file needs an account on its site. Download it in a browser and put it in the LoRA folder", { page: card.page, ...(site ? { site } : {}) });
  }
  private async subject(input: Dict): Promise<{ card: LoraCard; read: LoraRead | null; file: string | null }> {
    const file = string(input.file), key = string(input.key);
    if (!file) {
      if (!key) throw new ComfyError(400, "bad_request", "没有说要审查哪个 LoRA", "Which LoRA to review is missing");
      const card = await this.card(key), source = card.file;
      if (card.account) throw this.locked(card);
      // A bad file is a finding; a site that does not answer is only a reason to try again.
      const read = source ? await this.reach(card.source, (signal) => remoteLora(source, this.fetcher, signal, this.studio.accounts.headers)).catch((error: unknown) => { if (error instanceof ComfyError && error.status === 422) return null; throw error; }) : null;
      return { card, read, file: null };
    }
    const listed = (await this.listed()).find((name) => flat(name) === flat(file)), roots = await this.roots(), path = listed ? this.at(listed, roots) : null;
    if (!listed || !path) throw new ComfyError(404, "unknown_lora", "文件夹里没有这个 LoRA", "This LoRA is not in the folder");
    const row = this.notes.known(roots, listed) ?? this.bare(listed, roots), read = await localLora(path).catch(() => null), meta = read?.facts.meta, sha256 = await digest(path, AbortSignal.timeout(HASH_MS));
    const card: LoraCard = {
      key: row.key ?? `local:${flat(listed)}`, source: row.source === "local" || row.source === "own" ? "huggingface" : row.source, name: row.name, author: row.author || (meta?.author ?? ""), page: row.page, summary: "", base: row.base, bases: row.base ? [row.base] : [],
      families: row.families, triggers: row.triggers.length ? row.triggers : meta?.triggers ?? [], tags: meta?.tags ?? [], downloads: 0, likes: 0, updatedAt: "", licence: row.licence, coverUrl: null, files: [],
      file: { name: flat(listed).split("/").at(-1)!, url: "", bytes: sizeOf(path) ?? 0, sha256 }, flags: flagsOf([row.name, listed, ...(meta?.tags ?? []), ...(meta?.triggers ?? []), meta?.title ?? ""]), scan: "unknown", account: false, strength: row.strength,
    };
    return { card, read, file: listed };
  }

  async review(input: Dict): Promise<{ review: LoraReview }> {
    const target = await this.targets.find(input.target), model = this.reviewer(input.textModel), language = input.language === "en" ? "en" : "zh";
    const { card, read, file } = await this.subject(input), facts = read?.facts ?? null, claim = await this.targets.claim(card, target), measured = read && facts?.kind !== "other" ? await this.targets.measure(read.layers, target) : null;
    const findings = checkCard(card, facts, claim, measured), ids = [card.file?.sha256 ?? "", card.key].filter(Boolean), stopped = findings.some((row) => row.level === "stop");
    const review: LoraReview = { id: randomUUID(), key: card.key, target: target.id, sha256: card.file?.sha256 ?? "", at: Date.now(), outcome: "none", cause: null, model: null, findings, summary: "", reasons: [], signable: false, facts };
    if (stopped) {
      review.outcome = "reject";
      // A file that could not be read just now is no mark against it for later.
      if (findings.some((row) => row.level === "stop" && row.code !== "unreadable")) this.notes.reject(ids, target.id);
    }
    else if (!model) review.cause = { code: "no_text_model", text: text("没有选文本模型，所以没人审查过它", "No text model was chosen, so nobody reviewed it") };
    else {
      if (this.notes.hasRefused(ids, model)) throw new ComfyError(409, "same_text_model", "这个文本模型看过它，没让它通过。换一个文本模型再审", "This text model has read it and turned it down. Ask another one", { refusedBy: this.notes.refusedBy(ids) });
      // The site answered slowly, perhaps; the plugin may have been turned off meanwhile.
      this.studio.requireEnabled();
      const known = this.studio.textModels().find((row) => row.providerId === model.providerId && (model.model === null || row.model === model.model));
      review.model = known ? known.name || known.model : model.model ?? model.providerId;
      const verdict = await judge({ card, facts, target: target.name, findings, measured, language }, (messages, most, about) => this.studio.ask(messages, most, model, about));
      review.outcome = verdict.outcome;
      if (verdict.outcome === "none") review.cause = verdict.cause; else { review.summary = verdict.summary; review.reasons = verdict.reasons; }
      if (review.outcome === "reject") this.notes.reject(ids, null, model);
      if (review.outcome === "pass") this.notes.forgive(ids, target.id);
    }
    review.signable = review.outcome === "none" && !this.notes.standing(ids, target.id) && !findings.some((row) => row.code === MODEL_ONLY);
    // What its page says counts as long as the file does not say otherwise; one for a model of the community is measured.
    const own = target.id.startsWith(BASE) ? [] : [target.id], good = measured !== null && (measured.fit === "fits" || measured.fit === "likely");
    const families = claim === "yes" && own.length ? [...new Set([...own, ...card.families])] : own.length && good ? own : read ? [...new Set([...await this.targets.homes(read.layers), ...(good && measured.kind ? [measured.kind] : [])])] : [];
    remember(this.reviews, review.id, { review, card, target, claim, measured, families, file }, KEEP_REVIEWS);
    if (file) await this.settle(file, this.reviews.get(review.id)!);
    return { review };
  }
  /** A file that is there already has nothing left to install: the verdict goes straight into its record. */
  private async settle(file: string, row: Reviewed): Promise<void> {
    const roots = await this.roots(), root = roots.find((path) => existsSync(join(path, file))), old = this.notes.known(roots, file);
    if (root && row.review.outcome === "pass") this.notes.keep({ root, record: this.record(file, row, null, old) });
    else if (root && row.review.outcome === "reject" && old) this.notes.keep({ root, record: { ...old, trust: "unchecked", review: null, signed: null } });
    this.studio.changed();
  }
  private record(file: string, { card, review, target, families }: Reviewed, signed: { name: string; version: string } | null, old: LoraRecord | null = null): LoraRecord {
    const local = card.key.startsWith("local:");
    return {
      file, key: local ? null : card.key, source: local ? old?.source === "own" ? "own" : "local" : card.source, name: card.name, author: card.author, page: card.page, base: card.base || (target.id.startsWith(BASE) ? target.name : ""), families, triggers: card.triggers, strength: card.strength ?? 1,
      licence: card.licence, bytes: card.file?.bytes || (review.facts?.bytes ?? 0), sha256: review.sha256, installedAt: old?.installedAt || Date.now(), trust: signed ? "signed" : "reviewed",
      review: signed ? null : { model: review.model ?? "", at: review.at, summary: review.summary }, signed: signed ? { name: signed.name, at: Date.now(), version: signed.version } : null,
    };
  }

  // -- installing --------------------------------------------------------------------------------------------
  async install(input: Dict): Promise<{ started: number; file: string }> {
    const row = this.reviews.get(string(input.review, 80));
    if (!row) throw new ComfyError(409, "review_first", "先审查这个 LoRA，再安装", "Have this LoRA reviewed before installing it");
    const { review, card } = row, ids = [review.sha256, card.key].filter(Boolean);
    // Looked at again here: another review may have turned it down since.
    const turnedDown = review.outcome === "reject" || review.findings.some((item) => item.level === "stop") || this.notes.standing(ids, review.target);
    if (turnedDown) throw new ComfyError(403, "lora_rejected", "这个 LoRA 没有通过审查，不能安装。可以换一个文本模型再审一次", "This LoRA did not pass the review and cannot be installed. You can have another text model review it");
    if (review.outcome !== "pass" && !review.signable) throw new ComfyError(403, "review_first", "先审查这个 LoRA，再安装", "Have this LoRA reviewed before installing it");
    const signed = review.outcome === "pass" ? null : readSignature(input.agreement);
    if (row.file) return this.vouch(row, row.file, signed);
    if (card.account) throw this.locked(card);
    const source = card.file, root = await this.studio.library.folderFor("loras");
    if (!source || !/\.safetensors$/iu.test(source.name)) throw new ComfyError(422, "no_file", "这个 LoRA 没有可以安装的 safetensors 文件", "This LoRA has no safetensors file that can be installed");
    if (!review.facts && !source.sha256) throw new ComfyError(422, "not_checkable", "读不到这个文件的内容，也没有校验值，没法确认下载的就是它", "The file could not be read and has no checksum, so there is no way to tell that the right one arrives");
    const there = this.notes.all().find((item) => item.root === root && item.record.key === card.key && (!source.sha256 || item.record.sha256 === source.sha256) && sizeOf(join(root, item.record.file)) === item.record.bytes && item.record.trust !== "unchecked");
    if (there) return { started: 0, file: there.record.file };
    const file = this.place(root, card), target = joinInside(root, file), record = this.record(file, row, signed);
    const started = this.studio.library.downloads.add([{ name: file.slice(OURS.length + 1), url: source.url, bytes: source.bytes || (review.facts?.bytes ?? 0), sha256: source.sha256, folder: "loras", target, check: (path) => this.check(path, row, record) }]).length;
    // Already on its way: that download keeps the record it began with.
    if (started) this.pending.set(target, { noted: { root, record }, key: card.key });
    return { started, file };
  }
  /** One that lies in the folder already is only noted, if it is still the file that was reviewed. */
  private async vouch(row: Reviewed, file: string, signed: { name: string; version: string } | null): Promise<{ started: number; file: string }> {
    const roots = await this.roots(), root = roots.find((path) => existsSync(join(path, file)));
    if (!root || await digest(joinInside(root, file), AbortSignal.timeout(HASH_MS)).catch(() => "") !== row.review.sha256) throw new ComfyError(409, "lora_changed", "文件夹里的文件和审查时的不是同一个，请再审一次", "The file in the folder is not the one that was reviewed; review it again");
    this.notes.keep({ root, record: this.record(file, row, signed, this.notes.known(roots, file)) });
    this.studio.changed();
    return { started: 0, file };
  }
  /** A broken download of the same LoRA keeps its name, so it goes on where it stopped. */
  private place(root: string, card: LoraCard): string {
    const base = cleanName(card);
    for (let number = 1; ; number += 1) {
      const file = join(OURS, `${base}${number > 1 ? `-${number}` : ""}.safetensors`), target = join(root, file), waiting = this.pending.get(target);
      if (existsSync(target)) continue;
      if (waiting ? waiting.key === card.key : !existsSync(`${target}.part`)) return file;
    }
  }
  /** Before the file gets its real name: it has to be the one that was reviewed, read again from the disk. */
  private async check(path: string, { review, card, target, claim, measured }: Reviewed, record: LoraRecord): Promise<void> {
    const refuse = (): ComfyError => new ComfyError(422, "lora_changed", "下载到的文件和审查过的不是同一个，已经删掉", "The file that arrived is not the one that was reviewed, so it was removed");
    let read: LoraRead;
    try { read = await localLora(path); } catch { throw refuse(); }
    const { facts } = read;
    if (review.facts && (facts.digest !== review.facts.digest || facts.bytes !== review.facts.bytes)) throw refuse();
    // The same header has the same layers, so what was measured then still holds.
    if (checkCard(card, facts, claim, review.facts ? measured : await this.targets.measure(read.layers, target)).some((item) => item.level === "stop")) throw new ComfyError(422, "lora_rejected", "下载到的文件没有通过检查，已经删掉", "The file that arrived did not pass the checks, so it was removed");
    record.bytes = facts.bytes;
    record.sha256 ||= await digest(path, AbortSignal.timeout(HASH_MS));
    // A rejection may have come in while it was downloading; a pass had cleared all older ones.
    if (this.notes.standing([record.sha256, card.key], review.target)) throw new ComfyError(403, "lora_rejected", "这个 LoRA 没有通过审查，已经删掉", "This LoRA did not pass the review, so it was removed");
  }
  /** The library says a file has its real name now. */
  arrived(item: Download): void {
    const waiting = this.pending.get(item.target);
    if (!waiting) return;
    this.pending.delete(item.target);
    this.notes.keep(waiting.noted);
  }
}
