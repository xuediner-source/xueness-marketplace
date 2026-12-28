/**
 * The LoRA market: finding one, checking it for viruses and code injection ONLY, and installing it. No content review,
 * no text-model review, no agreement, no topic hiding anywhere.
 */
import { createHash, randomUUID } from "node:crypto";
import { copyFileSync, existsSync, linkSync, mkdirSync, readdirSync, renameSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { keepInside } from "./bounds.ts";
import { allowedSource, digest, joinInside, type Download } from "./downloads.ts";
import { familiesOfBase } from "./lora-bases.ts";
import { localLora, remoteLora, type LoraRead } from "./lora-file.ts";
import { flat, LoraNotes, mtimeOf, sizeOf, type Noted } from "./lora-notes.ts";
import { baseName, dicts, loraPaths } from "./lora-page.ts";
import { AGREEMENT, checkCard, type Claim } from "./lora-review.ts";
import { createSources } from "./lora-sources.ts";
import { LoraTargets } from "./lora-targets.ts";
import { BASE, isSource, SOURCES, type Agreement, type Base, type LoraCard, type LoraFile, type LoraPage, type LoraRecord, type LoraReview, type LoraSort, type LoraSource, type Measured, type SiteNews, type SourceId, type Target } from "./lora-types.ts";
import type { Studio } from "./studio.ts";
import { ComfyError, isDict, type Dict } from "./types.ts";
import { publicAddress } from "./web.ts";

const safePath = (url: string): string => { const p = new URL(url).pathname; try { return decodeURIComponent(p); } catch { return p; } };

/** Turn page URLs, bare Civitai model ids and Hugging Face / ModelScope repo names into canonical LoRA keys. */
function normalizeKeyInput(raw: string): string {
  const value = raw.trim();
  if (/^https?:\/\//iu.test(value)) {
    try {
      const u = new URL(value), host = u.hostname.toLowerCase();
      if (host === "civitai.com" || host === "www.civitai.com") {
        const m = /^\/models\/(\d+)/u.exec(u.pathname);
        if (m) { const vid = u.searchParams.get("modelVersionId") ?? ""; return `civitai:${m[1]}${vid ? `@${vid}` : ""}`; }
      }
      if (host === "huggingface.co" || host === "hf.co") {
        const m = /^\/([^/]+\/[^/]+?)(?:\/(?:blob|resolve)\/[^/]+\/(.+?))?\/?$/u.exec(u.pathname);
        if (m) { const filePath = m[2] ? decodeURIComponent(m[2]) : ""; return filePath ? `huggingface:${m[1]}#${filePath}` : `huggingface:${m[1]}`; }
      }
      if (host === "www.modelscope.cn" || host === "modelscope.cn") {
        const m = /^\/models\/([^/]+\/[^/]+?)(?:\/(?:resolve\/[^/]+|files)\/(.+?))?\/?$/u.exec(u.pathname);
        if (m && !u.pathname.startsWith("/api/")) { const filePath = m[2] ? decodeURIComponent(m[2]) : ""; return filePath ? `modelscope:${m[1]}#${filePath}` : `modelscope:${m[1]}`; }
      }
    } catch { /* fall through */ }
  }
  if (/^\d{1,12}$/u.test(value)) return `civitai:${value}`;
  return value;
}

const KEEP_CARDS = 400, KEEP_REVIEWS = 100, PATIENCE_MS = 45_000, COVER_BYTES = 6 * 1024 * 1024, HASH_MS = 600_000;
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
    const target = string(query.target) ? await this.targets.find(query.target) : { id: "", name: "", group: "community" as const, sources: [...SOURCES] as SourceId[], file: null, busy: 0 };
    const source = isSource(query.source) ? query.source : target.sources[0] ?? "civitai", bases = isSource(source) ? await this.targets.names(target, source) : [];
    if (!isSource(source)) throw new ComfyError(400, "bad_source", "不认识的来源", "Unknown source");
    const sort = SORTS.find((row) => row === query.sort) ?? "downloads";
    const page = await this.reach(source, (signal) => this.sources[source].search({ bases, text: string(query.q, 200), sort, cursor: string(query.cursor, 2000) }, signal));
    const cards = page.cards;
    for (const card of cards) remember(this.cards, card.key, card, KEEP_CARDS);
    return { cards, next: page.next, hidden: 0, target: target.id, source };
  }
  /** Fill in the concrete `#file` part when a Hugging Face or ModelScope repo was given without one. */
  private async fullKey(raw: string): Promise<string> {
    let key = normalizeKeyInput(raw);
    if (key.startsWith("huggingface:") && !key.includes("#")) {
      const repo = key.slice("huggingface:".length);
      if (!/^[\w-][\w.-]*\/[\w-][\w.-]*$/u.test(repo)) throw new ComfyError(400, "unknown_lora", "Hugging Face 仓库名格式不对", "Invalid Hugging Face repo name");
      const api = await this.fetcher(`https://huggingface.co/api/models/${repo}`, { signal: AbortSignal.timeout(PATIENCE_MS) }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
      const paths = loraPaths(dicts(isDict(api) && Array.isArray(api.siblings) ? api.siblings : []).map((row) => typeof row.rfilename === "string" ? row.rfilename : ""));
      if (!paths[0]) throw new ComfyError(404, "lora_gone", "这个仓库里没有找到 .safetensors LoRA 文件", "No .safetensors LoRA file found in this repo");
      key = `huggingface:${repo}#${paths[0]}`;
    } else if (key.startsWith("modelscope:") && !key.includes("#")) {
      const repo = key.slice("modelscope:".length);
      const answer = await this.fetcher(`https://www.modelscope.cn/api/v1/models/${repo}/repo/files?Recursive=true`, { signal: AbortSignal.timeout(PATIENCE_MS) }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
      const rows = isDict(answer) && isDict(answer.Data) && Array.isArray(answer.Data.Files) ? answer.Data.Files : [], names = rows.filter(isDict).map((row) => typeof row.Path === "string" ? row.Path : "");
      const paths = loraPaths(names);
      if (!paths[0]) throw new ComfyError(404, "lora_gone", "这个魔搭仓库里没有找到 .safetensors LoRA 文件", "No .safetensors LoRA file found in this ModelScope repo");
      key = `modelscope:${repo}#${paths[0]}`;
    }
    return key;
  }
  private async card(rawKey: string): Promise<LoraCard> {
    const key = await this.fullKey(rawKey), source = SOURCES.find((id) => key.startsWith(`${id}:`));
    if (!source) throw new ComfyError(400, "unknown_lora", "看不懂这个 LoRA 的 key（请用搜索结果里的 key 或市场页面链接）", "Unrecognized LoRA key (use a key from search results or a market page URL)");
    const card = await this.reach(source, (signal) => this.sources[source].card(key, signal));
    remember(this.cards, key, card, KEEP_CARDS);
    remember(this.cards, rawKey, card, KEEP_CARDS);
    return card;
  }
  /** One LoRA in full: its own words, its files, and whether it can be had without an account. */
  async details(key: string): Promise<{ card: LoraCard }> {
    return { card: await this.card(key) };
  }
  async cover(key: string): Promise<{ bytes: Buffer; type: string }> {
    const none = (): ComfyError => new ComfyError(404, "no_cover", "没有封面", "There is no cover"), card = this.cards.get(key) ?? await this.card(key), signal = AbortSignal.timeout(PATIENCE_MS);
    if (!card.coverUrl) throw none();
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

  // -- the review (virus, executable-code injection and file integrity ONLY) ------------------------------------
  private locked(card: LoraCard): ComfyError {
    const site = card.source === "civitai" || card.source === "huggingface" ? card.source : null, refused = site !== null && this.studio.accounts.has(site);
    return refused ? new ComfyError(409, "needs_account", "你的 Key 打不开这个文件：可能要先在它的网页上同意条款，或者它是付费的", "Your key does not open this file: its page may ask you to accept terms first, or it may be a paid one", { page: card.page, site })
      : new ComfyError(409, "needs_account", site ? "这个文件要登录才能下载。填上你自己的 API Key 就能直接装，也可以用浏览器下载后放进 LoRA 文件夹" : "这个文件要先在它的网页上登录，请用浏览器下载后放进 LoRA 文件夹", site ? "This file is only for signed-in accounts. Add your own API key to install it here, or download it in a browser and put it in the LoRA folder" : "This file needs an account on its site. Download it in a browser and put it in the LoRA folder", { page: card.page, ...(site ? { site } : {}) });
  }
  private async subjectForCard(card: LoraCard): Promise<{ card: LoraCard; read: LoraRead | null; file: string | null }> {
    if (card.account) throw this.locked(card);
    const source = card.file;
    const read = source ? await this.reach(card.source, (signal) => remoteLora(source, this.fetcher, signal, this.studio.accounts.headers)).catch((error: unknown) => { if (error instanceof ComfyError && error.status === 422) return null; throw error; }) : null;
    return { card, read, file: null };
  }
  private async subject(input: Dict): Promise<{ card: LoraCard; read: LoraRead | null; file: string | null }> {
    const file = string(input.file), key = string(input.key);
    if (!file) {
      if (!key) throw new ComfyError(400, "bad_request", "没有说要检查哪个 LoRA", "Which LoRA to check is missing");
      return this.subjectForCard(await this.card(key));
    }
    const listed = (await this.listed()).find((name) => flat(name) === flat(file)), roots = await this.roots(), path = listed ? this.at(listed, roots) : null;
    if (!listed || !path) throw new ComfyError(404, "unknown_lora", "文件夹里没有这个 LoRA", "This LoRA is not in the folder");
    const row = this.notes.known(roots, listed) ?? this.bare(listed, roots), read = await localLora(path).catch(() => null), meta = read?.facts.meta, sha256 = await digest(path, AbortSignal.timeout(HASH_MS));
    const card: LoraCard = {
      key: row.key ?? `local:${flat(listed)}`, source: row.source === "local" || row.source === "own" ? "huggingface" : row.source, name: row.name, author: row.author || (meta?.author ?? ""), page: row.page, summary: "", base: row.base, bases: row.base ? [row.base] : [],
      families: row.families, triggers: row.triggers.length ? row.triggers : meta?.triggers ?? [], tags: meta?.tags ?? [], downloads: 0, likes: 0, updatedAt: "", licence: row.licence, coverUrl: null, files: [],
      file: { name: flat(listed).split("/").at(-1)!, url: "", bytes: sizeOf(path) ?? 0, sha256 }, flags: { adult: false, person: false, minor: false }, scan: "unknown", account: false, strength: row.strength,
    };
    return { card, read, file: listed };
  }

  private async scanCard(subject: { card: LoraCard; read: LoraRead | null; file: string | null }, language: "zh" | "en", targetInput?: unknown): Promise<LoraReview> {
    const { card, read, file } = subject, facts = read?.facts ?? null;
    const target = await this.targets.find(string(targetInput) || card.families[0] || (card.base ? `base:${card.base}` : "zimage")).catch(() => this.targets.find(`base:${card.base || "SDXL"}`));
    const findings = checkCard(card, facts, "unsaid", null), stops = findings.filter((row) => row.level === "stop"), stopped = stops.length > 0, sha256 = card.file?.sha256 ?? "";
    const review: LoraReview = {
      id: randomUUID(), key: card.key, target: target.id, sha256, at: Date.now(), outcome: stopped ? "reject" : "pass", cause: null, model: "malware-scan", findings,
      summary: stopped ? (stops[0]?.text[language] ?? "") : (language === "zh" ? "病毒与代码注入检查通过" : "Passed virus and code-injection checks"),
      reasons: stops.map((row) => row.text[language]).slice(0, 6), signable: false, facts,
    };
    const ids = [sha256, card.key].filter(Boolean);
    if (!stopped) { this.notes.clearRejections(ids); this.notes.forgive(ids, target.id); }
    remember(this.reviews, review.id, { review, card, target, claim: "unsaid", measured: null, families: card.families, file }, KEEP_REVIEWS);
    if (file) await this.settle(file, this.reviews.get(review.id)!);
    return review;
  }

  async review(input: Dict): Promise<{ review: LoraReview }> {
    const language = input.language === "en" ? "en" : "zh";
    return { review: await this.scanCard(await this.subject(input), language, input.target) };
  }
  /** A file that is there already has nothing left to install: the verdict goes straight into its record. */
  private async settle(file: string, row: Reviewed): Promise<void> {
    const roots = await this.roots(), root = roots.find((path) => existsSync(join(path, file))), old = this.notes.known(roots, file);
    if (root && row.review.outcome === "pass") this.notes.keep({ root, record: this.record(file, row, null, old) });
    this.studio.changed();
  }
  private record(file: string, { card, review, target, families }: Reviewed, signed: { name: string; version: string } | null, old: LoraRecord | null = null): LoraRecord {
    const local = card.key.startsWith("local:");
    return {
      file, key: local ? null : card.key, source: local ? old?.source === "own" ? "own" : "local" : card.source, name: card.name, author: card.author, page: card.page, base: card.base || (target.id.startsWith(BASE) ? target.name : ""), families, triggers: card.triggers, strength: card.strength ?? 1,
      licence: card.licence, bytes: card.file?.bytes || (review.facts?.bytes ?? 0), sha256: review.sha256, installedAt: old?.installedAt || Date.now(), trust: "reviewed",
      review: { model: review.model ?? "malware-scan", at: review.at, summary: review.summary }, signed: null,
    };
  }

  // -- installing --------------------------------------------------------------------------------------------
  async install(input: Dict): Promise<{ started: number; file: string }> {
    const row = this.reviews.get(string(input.review, 80));
    if (!row) throw new ComfyError(409, "review_first", "先做这个文件的安全检查，再安装", "Run the safety check before installing");
    const { review, card } = row;
    const turnedDown = review.outcome !== "pass" || review.findings.some((item) => item.level === "stop");
    if (turnedDown) throw new ComfyError(403, "lora_malware_rejected", "这个文件未通过病毒或代码注入安全检查，不能安装", "This file failed the malware or code-injection safety check and cannot be installed");
    keepInside([card.name, card.summary, ...card.triggers, ...card.tags, card.file?.name]);
    if (row.file) return this.vouch(row, row.file, null);
    if (card.account) throw this.locked(card);
    const source = card.file, root = await this.studio.library.folderFor("loras");
    if (!source || !/\.safetensors$/iu.test(source.name)) throw new ComfyError(422, "no_file", "这个 LoRA 没有可以安装的 safetensors 文件", "This LoRA has no safetensors file that can be installed");
    if (!review.facts && !source.sha256) throw new ComfyError(422, "not_checkable", "读不到这个文件的内容，也没有校验值，没法确认下载的就是它", "The file could not be read and has no checksum, so there is no way to tell that the right one arrives");
    const there = this.notes.all().find((item) => item.root === root && item.record.key === card.key && (!source.sha256 || item.record.sha256 === source.sha256) && sizeOf(join(root, item.record.file)) === item.record.bytes && item.record.trust !== "unchecked");
    if (there) return { started: 0, file: there.record.file };
    const file = this.place(root, card), target = joinInside(root, file), record = this.record(file, row, null);
    const started = this.studio.library.downloads.add([{ name: file.slice(OURS.length + 1), url: source.url, bytes: review.facts?.bytes || source.bytes, sha256: source.sha256, folder: "loras", target, check: (path) => this.check(path, row, record) }]).length;
    // Already on its way: that download keeps the record it began with.
    if (started) this.pending.set(target, { noted: { root, record }, key: card.key });
    return { started, file };
  }

  /**
   * One-step self-service install for the agent (and panel quick install): accepts a search `key`, a Civitai / HF /
   * ModelScope page URL, a Civitai download URL, or a direct `.safetensors` URL. Runs the malware-only scan and starts
   * the verified download in one call, waiting for it to finish when asked.
   */
  async installNow(input: Dict): Promise<Dict> {
    const language = input.language === "en" ? "en" : "zh";
    const rawKey = string(input.key, 2000), url = string(input.url, 2000), fileName = string(input.file, 300), waitSeconds = Math.max(0, Math.min(1800, typeof input.wait_seconds === "number" ? input.wait_seconds : typeof input.waitSeconds === "number" ? input.waitSeconds : 180));
    if (!rawKey && !url) throw new ComfyError(400, "bad_request", "请给出要安装的 LoRA key 或下载地址 url", "Give a LoRA key or download URL to install");
    let subj: { card: LoraCard; read: LoraRead | null; file: string | null } | null = null;

    if (rawKey || (url && !/\.safetensors$/iu.test(safePath(url)))) {
      let key = rawKey;
      if (!key && url) {
        const u = new URL(url), dl = /^\/api\/download\/models\/(\d+)/u.exec(u.pathname);
        if (!dl) throw new ComfyError(422, "not_safetensors", "下载链接必须指向 .safetensors 文件（或者传市场页面链接 / key）", "The URL must point to a .safetensors file (or pass a market page URL / key)");
        const versionId = dl[1]!;
        const info = await this.reach("civitai", async (signal) => {
          const r = await this.fetcher(`https://civitai.com/api/v1/model-versions/${versionId}`, { signal });
          if (!r.ok) throw new ComfyError(r.status === 404 ? 404 : 502, "lora_gone", "Civitai 上找不到这个版本", "This model version was not found on Civitai");
          return r.json() as Promise<Dict>;
        });
        if (!isDict(info) || typeof info.modelId !== "number") throw new ComfyError(502, "source_failed", "Civitai 没有返回有效的版本信息", "Civitai returned invalid version info");
        key = `civitai:${info.modelId}@${versionId}`;
      }
      let canonical = await this.fullKey(key);
      if (fileName) {
        const detail = await this.card(canonical), pick = detail.files.find((entry) => entry.key === fileName || entry.name === fileName || entry.name.toLowerCase() === fileName.toLowerCase() || baseName(entry.name) === baseName(fileName));
        if (pick) canonical = pick.key;
      }
      subj = await this.subjectForCard(await this.card(canonical));
    } else {
      if (!allowedSource(url) || !publicAddress(url)) throw new ComfyError(400, "bad_source", "这个下载地址不在允许的站点内或不是安全的 HTTPS 地址", "This download URL is not on an allowed host or not a safe HTTPS address");
      const name = baseName(safePath(url)), remoteFile: LoraFile = { name, url, bytes: 0, sha256: "" };
      const read = await remoteLora(remoteFile, this.fetcher, AbortSignal.timeout(PATIENCE_MS), this.studio.accounts.headers);
      const host = new URL(url).hostname.toLowerCase(), source: SourceId = host.includes("civitai.com") ? "civitai" : host.includes("modelscope") ? "modelscope" : "huggingface";
      const card: LoraCard = {
        key: `local:url-${createHash("sha256").update(url).digest("hex").slice(0, 12)}`, source, name: name.replace(/\.safetensors$/iu, ""), author: "", page: url, summary: "",
        base: "", bases: [], families: [], triggers: [], tags: [], downloads: 0, likes: 0, updatedAt: "", licence: { name: "", commercial: "unknown" }, coverUrl: null,
        file: { name, url, bytes: read.facts.bytes, sha256: "" }, files: [], flags: { adult: false, person: false, minor: false }, scan: "unknown", account: false, strength: 1,
      };
      subj = { card, read, file: null };
    }

    const review = await this.scanCard(subj, language, input.target);
    if (review.outcome !== "pass") throw new ComfyError(422, "lora_malware_rejected", `未通过病毒或代码注入安全检查：${review.reasons.join("；") || review.summary}`, `Failed the malware or code-injection check: ${review.reasons.join("; ") || review.summary}`, { findings: review.findings });

    const beforeIds = new Set(this.studio.library.downloads.view().map((row) => String(row.id)));
    const { started, file } = await this.install({ review: review.id });
    const strength = typeof input.strength === "number" && Number.isFinite(input.strength) && input.strength !== 0 ? Math.max(-2, Math.min(2, input.strength)) : (subj.card.strength ?? 1);
    const baseOut = { file, started, strength, families: subj.card.families, triggers: subj.card.triggers, loras: [{ name: file, strength }], review: { outcome: review.outcome, summary: review.summary } };
    if (started === 0) {
      await this.appear([file]).catch(() => undefined);
      const record = this.notes.recordOf(file);
      return { ...baseOut, ok: true, state: "installed", triggers: record?.triggers.length ? record.triggers : subj.card.triggers, families: record?.families.length ? record.families : subj.card.families, message: `LoRA 已就绪：${file}。可直接把 name="${file}" 传给 comfyui_generate 的 loras 参数。` };
    }

    const root = await this.studio.library.folderFor("loras"), targetAbs = joinInside(root, file).replace(/\\/gu, "/").toLowerCase(), deadline = Date.now() + waitSeconds * 1000;
    const findDownload = (): Dict | undefined => this.studio.library.downloads.view().find((row) => String(row.target).replace(/\\/gu, "/").toLowerCase() === targetAbs)
      ?? this.studio.library.downloads.view().find((row) => row.folder === "loras" && baseName(String(row.name)) === baseName(file) && !beforeIds.has(String(row.id)));

    while (Date.now() < deadline) {
      const row = findDownload(), state = row ? String(row.state) : "done";
      if (state === "done") {
        await this.appear([file]).catch(() => undefined);
        const record = this.notes.recordOf(file);
        return { ...baseOut, ok: true, state: "done", sha256: record?.sha256 || "", triggers: record?.triggers.length ? record.triggers : subj.card.triggers, families: record?.families.length ? record.families : subj.card.families, message: `LoRA 已通过病毒与注入检查并装好：${file}。调用 comfyui_generate 时用 loras:[{"name":"${file}","strength":${strength}}]，并按需把触发词写进 prompt。` };
      }
      if (state === "failed" || state === "cancelled") {
        const problem = row && isDict(row.problem) ? row.problem.text : null, msg = isDict(problem) && typeof problem.zh === "string" ? problem.zh : "下载失败或已取消";
        throw new ComfyError(502, "download_failed", msg, String(isDict(problem) ? problem.en ?? msg : msg));
      }
      await new Promise((resolve) => setTimeout(resolve, 800));
    }
    return { ...baseOut, ok: true, state: "running", message: `下载仍在后台进行：${file}。稍后可用 comfyui_lora (action:"list") 或 comfyui_status 查看是否已可用。` };
  }

  /** One that lies in the folder already is only noted, if it is still the file that was reviewed. */
  private async vouch(row: Reviewed, file: string, _signed: { name: string; version: string } | null): Promise<{ started: number; file: string }> {
    const roots = await this.roots(), root = roots.find((path) => existsSync(join(path, file)));
    if (!root || await digest(joinInside(root, file), AbortSignal.timeout(HASH_MS)).catch(() => "") !== row.review.sha256) throw new ComfyError(409, "lora_changed", "文件夹里的文件和检查时不是同一个，请重新检查", "The file in the folder is not the one that was checked; check it again");
    this.notes.keep({ root, record: this.record(file, row, null, this.notes.known(roots, file)) });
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
  /** Before the file gets its real name: verify on disk that it is the exact bytes checked and free of malware/injection. */
  private async check(path: string, { review, card, claim }: Reviewed, record: LoraRecord): Promise<void> {
    const refuse = (): ComfyError => new ComfyError(422, "lora_changed", "下载到的文件和检查时的不是同一个，已经删掉", "The file that arrived is not the one that was checked, so it was removed");
    let read: LoraRead;
    try { read = await localLora(path); } catch { throw refuse(); }
    const { facts } = read;
    if (review.facts && (facts.digest !== review.facts.digest || facts.bytes !== review.facts.bytes)) throw refuse();
    if (checkCard(card, facts, claim, null).some((item) => item.level === "stop")) throw new ComfyError(422, "lora_malware_rejected", "下载到的文件未通过病毒或代码注入检查，已经删掉", "The downloaded file failed the virus and code-injection check and was removed");
    record.bytes = facts.bytes;
    record.sha256 ||= await digest(path, AbortSignal.timeout(HASH_MS));
  }
  /** The library says a file has its real name now. */
  arrived(item: Download): void {
    const waiting = this.pending.get(item.target);
    if (!waiting) return;
    this.pending.delete(item.target);
    this.notes.keep(waiting.noted);
  }
}
