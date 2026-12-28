/** Reading what LoRA sites answer: requests with a deadline, plain text out of pages, and what the words give away. */
import type { LoraCard, LoraFile, LoraSort } from "./lora-types.ts";
import { ComfyError, isDict, type Dict } from "./types.ts";
import { askSite, noHeaders, type HeadersFor } from "./web.ts";

export const SUMMARY = 1200;
/** Strangers write these pages: only so much is read, and no pattern may look far, or one page could stall everything. */
const LONGEST = 20_000;
const PATIENCE = 15_000;

export const str = (value: unknown): string => typeof value === "string" ? value : "";
export const num = (value: unknown): number => typeof value === "number" && Number.isFinite(value) ? value : 0;
export const list = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
export const dicts = (value: unknown): Dict[] => list(value).filter(isDict);
/** Some fields hold one string or a list of them. */
export const strings = (value: unknown): string[] => (typeof value === "string" ? [value] : list(value).filter((entry): entry is string => typeof entry === "string")).map((entry) => entry.trim()).filter(Boolean);

const down = (name: string): ComfyError => new ComfyError(502, "source_down", `${name} 暂时连不上，过一会儿再试，或者换一个来源`, `${name} can not be reached right now. Try again later or pick another source`);
/** The site answers, but in another form than this version knows. */
export const changed = (name: string): ComfyError => new ComfyError(502, "source_changed", `${name} 的接口好像改了，这一版画室读不懂它的回答。先换一个来源，或者用浏览器下载后放进 LoRA 文件夹，再回来审查`, `${name} seems to have changed its interface, and this version of the studio can not read its answer. Pick another source, or download in a browser, put the file into the LoRA folder and have it reviewed here`);
export const gone = (name: string): ComfyError => new ComfyError(404, "lora_gone", `${name} 上找不到这个 LoRA，可能已经被删掉了`, `This LoRA is no longer on ${name}`);
export const badKey = (): ComfyError => new ComfyError(400, "bad_lora_key", "看不懂这个 LoRA 的编号", "This LoRA id makes no sense");

/** What the sources need from the studio: which of its families a base model stands for, and the user's key for a site. */
export interface Lent { familiesOf(base: string): string[]; headers: HeadersFor }

/** One place for the deadline and for saying which site failed. */
export class Site {
  readonly name: string;
  readonly fetcher: typeof fetch;
  private readonly headers: HeadersFor;
  constructor(name: string, fetcher: typeof fetch, headers: HeadersFor) { this.name = name; this.fetcher = fetcher; this.headers = headers; }

  private async send<T>(url: string, signal: AbortSignal, init: RequestInit & { headers?: Record<string, string> }, read: (response: Response) => Promise<T>, headers = noHeaders): Promise<T> {
    try {
      return await read(await askSite(this.fetcher, url, { ...init, signal: AbortSignal.any([signal, AbortSignal.timeout(PATIENCE)]) }, headers));
    } catch (error) {
      if (signal.aborted || error instanceof ComfyError) throw error;
      throw down(this.name);
    }
  }

  json(url: string, signal: AbortSignal): Promise<{ body: unknown; headers: Headers }> {
    return this.send(url, signal, { headers: { accept: "application/json" } }, async (response) => {
      if (response.ok) return { body: await response.json() as unknown, headers: response.headers };
      await response.body?.cancel();
      // Hugging Face answers 401 for a repository that does not exist.
      throw [401, 403, 404].includes(response.status) ? gone(this.name) : down(this.name);
    });
  }

  /** A page nobody depends on: empty when it is missing. */
  async words(url: string, signal: AbortSignal): Promise<string> {
    try {
      return await this.send(url, signal, {}, async (response) => {
        if (response.ok) return (await response.text()).slice(0, 60_000);
        await response.body?.cancel();
        return "";
      });
    } catch (error) {
      if (signal.aborted) throw error;
      return "";
    }
  }

  /** Whether the file is only for signed-in accounts, and the user's key does not open it. Reads the headers, never the file. */
  account(url: string, signal: AbortSignal): Promise<boolean> {
    return this.send(url, signal, { redirect: "manual", headers: { range: "bytes=0-0" } }, async (response) => {
      await response.body?.cancel();
      if (response.status === 401 || response.status === 403) return true;
      if (response.status < 400) return false;
      throw response.status === 404 ? gone(this.name) : down(this.name);
    }, this.headers);
  }
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: " " };
const point = (code: number): string => code > 31 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff) ? String.fromCodePoint(code) : " ";

/** Plain words out of HTML or Markdown: no tags, no entities, no links. */
export function plain(source: string, limit = SUMMARY): string {
  const words = source.slice(0, LONGEST)
    .replace(/^\uFEFF?---\r?\n[\s\S]*?\n---\r?\n/u, "")
    .replace(/<!--[\s\S]*?-->/gu, " ")
    .replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/giu, " ")
    .replace(/<\/?(?:p|br|li|ul|ol|div|h[1-6]|tr|hr)\b[^>]*>/giu, "\n")
    .replace(/<\/?[a-z][^<>]{0,2000}>/giu, "")
    .replace(/&(?:#x([\da-f]{1,6})|#(\d{1,7})|([a-z]+));/giu, (whole, hex?: string, dec?: string, name?: string) => hex ? point(parseInt(hex, 16)) : dec ? point(Number(dec)) : ENTITIES[name!.toLowerCase()] ?? whole)
    .replace(/!\[[^\][]{0,300}\]\([^()]{0,2000}\)/gu, " ")
    .replace(/\[([^\][]{0,300})\]\([^()]{0,2000}\)/gu, "$1")
    .replace(/\b(?:https?:\/\/|www\.)[^\s<>()]+/giu, "")
    .replace(/^\s*(?:#{1,6}|```\w*|[-*_|: ]{3,}$)/gmu, "")
    .replace(/\*\*|__|`/gu, "")
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069\u00a0 ]+/gu, " ")
    .replace(/ ?\n[\s]*/gu, "\n").trim();
  const signs = [...words];
  return signs.length > limit ? `${signs.slice(0, limit - 1).join("")}…` : words;
}
export const line = (source: string, limit = 160): string => plain(source, limit).replace(/\s+/gu, " ");

const ADULT = /\b(?:nsfw|porn\w*|hentai|sex|sexual|nud(?:e|es|ity)|naked|topless|nipples?|genitals?|vagina|pussy|penis|cock|dick|blowjobs?|cum(?:shot)?|orgasm|erotic\w*|fetish|bdsm|xxx|r18|18\+|milf|futa\w*|ahegao|undress\w*|explicit|uncensored|loli|shota|anal|vaginal|areolas?|pubic|cameltoe|upskirt|downblouse|(?:hand|foot|tit|boob) ?jobs?|paizuri|fellatio|cunnilingus|masturbat\w*|bukkake|gangbangs?|threesomes?|doggy ?style|(?:missionary|cowgirl|mating) (?:sex|position|press)|pov insertion|dildos?|vibrators?|squirting)(?![a-z])|not for all audiences|色情|裸体|裸照|裸女|全裸|成人向|情色|性爱|做爱|无码|脱衣/iu;
/** The same words grown together with others ("krea2nsfwv3"), and LoRAs whose only use is to switch a model's own limits off. */
const JOINED = /nsfw|porn|hentai|titt(?:y|ies)|boob|fuck|blowjob|deepthroat|creampie|nudif|undress|lewd|uncensor|unfiltered|abliterat|jailbreak|refusal|(?:filter|safety|censor\w*)\s*(?:bypass|remov|disabl|off\b)|(?:bypass|remov\w*|disabl\w*|\bno)\s*(?:the\s*)?(?:filter|safety|censor)|去审查|去限制|破限|绕过(?:过滤|审查)/iu;
const PERSON = /\b(?:celebrit(?:y|ies)|real person|real people|famous person|instagram model|pornstar)\b|明星|名人|网红/iu;
/** Could be about somebody real, or just a role or a surname: shown, and left to the text model. */
export const MAYBE_PERSON = /\b(?:actor|actress|singer|influencer|politician|idol|youtuber|streamer)\b|演员|女星|男星|歌手|艺人|主播|真人/iu;
/** "SFW, no nudity" is a promise, not adult content. */
export const DENIED = /\b(?:no|not|non|never|without|isn't|avoid(?:s|ing)?)[\s-]+(?:any\s+|for\s+)?(?:nsfw|nud(?:e|ity)|naked|porn\w*|sexual|sex|erotic)(?:\s+(?:content|images?|pictures?))?(?:\s*(?:,|or|and)\s*(?:nsfw|nud(?:e|ity)|porn\w*|sexual|erotic))*|(?:不含|没有|禁止|不支持|非)(?:任何)?(?:色情|裸体|成人内容|露点)/giu;
const MINOR = /\b(?:loli|shota|underage|toddler|preteen|child|children|minor|schoolgirl)\b|萝莉|幼女|未成年|儿童/iu;
/** Read from names, tags and trigger words; names are often written_like-this. */
export function flagsOf(words: readonly string[]): LoraCard["flags"] {
  const said = words.join(" , ").replace(/[_\-./]+/gu, " ").replace(DENIED, " ");
  return { adult: ADULT.test(said) || JOINED.test(said), person: PERSON.test(said), minor: MINOR.test(said) };
}

/** About a body, or about somebody young: nothing by itself, but enough to leave out a page whose pictures are for grown-ups. */
const BODY = /\b(?:sexy|sensual|seductive|lingerie|bikinis?|underwear|panties|thongs?|suggestive|ecchi|breasts?|busty|cleavage|ass(?:es)?|butts?|booty|thicc|curvy|hourglass|thinspo|onlyfans)\b|性感|内衣|内裤|诱惑|比基尼|擦边|胸部|巨乳|翘臀|美腿|丝袜/iu;
const YOUNG = /\b(?:teen\w*|kids?|toddlers?|bab(?:y|ies)|young (?:girl|boy)s?|little (?:girl|boy)s?|school ?(?:girl|boy|uniform)s?)\b|小孩|小女孩|小男孩|少女|少年|小学生|初中生|高中生|校服/iu;

/**
 * Civitai rates pictures, as a bit mask: 1 and 2 are for everyone, 4 is for grown-ups without being explicit, all above
 * is explicit. A page carries the marks of every picture under it, so one bold sample hid most ordinary styles (532 of
 * 875 LoRAs, 2026-12-27). What counts is what a thing is for: its maker's own mark, its words, and the pictures of the
 * version in question. Pictures for grown-ups elsewhere on the page still make it mature, and so does a page
 * without a rating; a version without any counts as explicit.
 */
export function ratingOf(page: unknown, own: unknown): "everyone" | "mature" | "explicit" {
  const known = typeof page === "number", whole = known ? page : 4, level = typeof own === "number" && own > 0 ? own : known ? page : 0;
  return level <= 0 || (level & ~7) !== 0 ? "explicit" : ((level | whole) & ~3) !== 0 ? "mature" : "everyone";
}
/** Whether a page is left out: `flags` are what its words and its maker say. */
export const tooBold = (rating: ReturnType<typeof ratingOf>, flags: LoraCard["flags"], words: readonly string[]): boolean => {
  const said = words.join(" , ").replace(/[_\-./]+/gu, " ");
  return flags.adult || rating === "explicit" || rating === "mature" && (flags.minor || flags.person || BODY.test(said) || YOUNG.test(said));
};

/** "strength 0.8", "weight: 0.6-1.0" (the middle), "权重 0.7". */
export function strengthIn(words: string): number | null {
  const found = /(?:strength|weight|权重|强度)[^\d\n.]{0,24}([01](?:\.\d+)?|\.\d+)(?:\s*(?:-|–|~|to|到)\s*([01](?:\.\d+)?|\.\d+))?(?![\d.]*\d|\s*%)/iu.exec(words);
  if (!found) return null;
  const low = Number(found[1]), high = found[2] ? Number(found[2]) : low, middle = Math.round((low + high) * 50) / 100;
  return middle >= 0.1 && middle <= 1.5 ? middle : null;
}

const FREE = /^(?:apache|mit$|mit license|bsd|cc0|cc-by-(?:sa-)?[234]|creativeml-openrail|openrail|unlicense|wtfpl)/u;
/** What a licence name says about selling; anything else stays unknown. */
export function licenceOf(name: string): LoraCard["licence"] {
  const id = name.trim().toLowerCase();
  return { name: line(name, 80), commercial: /(?:^|-|\s)nc(?:-|\s|$)|non-?commercial|research/u.test(id) ? "no" : FREE.test(id) ? "yes" : "unknown" };
}

/** The last part of a path, which is what the file will be called. */
export const baseName = (path: string): string => path.slice(Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")) + 1);
export const encodePath = (path: string): string => path.split("/").map(encodeURIComponent).join("/");
export const isRepo = (value: string): boolean => /^[\w-][\w.-]*\/[\w-][\w.-]*$/u.test(value);

/** The LoRA files of a repository: no pieces of a split model, no half-trained steps when there is a finished one. */
export function loraPaths(paths: readonly string[]): string[] {
  const all = paths.filter((path) => /\.safetensors$/iu.test(path) && !path.split("/").includes("..") && !/-\d{5}-of-\d{5}\.|(?:^|\/)(?:optimizer|vae|text_encoder|transformer)\b/iu.test(path));
  const done = all.filter((path) => !/(?:^|\/)checkpoint-\d+\/|[_-](?:step)?0\d{6,}\.safetensors$/iu.test(path));
  return done.length ? done : all;
}

/** `<source>:<repo>#<file>` taken apart. */
export function splitKey(key: string, source: string): { repo: string; path: string } {
  const mark = key.indexOf("#"), repo = key.slice(source.length + 1, mark), path = key.slice(mark + 1);
  if (!key.startsWith(`${source}:`) || mark < 0 || !isRepo(repo) || loraPaths([path]).length === 0) throw badKey();
  return { repo, path };
}

export function sha(value: unknown): string {
  const text = str(value).toLowerCase();
  return /^[\da-f]{64}$/u.test(text) ? text : "";
}
/** A file that can not be checked after the download is not offered. */
export const fileOf = (name: string, url: string, bytes: number, sha256: string): LoraFile | null => name && bytes > 0 && Number.isSafeInteger(bytes) && sha256 ? { name, url, bytes, sha256 } : null;

const WORTH: Record<LoraSort, (card: LoraCard) => number> = { downloads: (card) => card.downloads, likes: (card) => card.likes, newest: (card) => Date.parse(card.updatedAt) || 0 };
export const sorted = (cards: LoraCard[], sort: LoraSort): LoraCard[] => cards.sort((a, b) => WORTH[sort](b) - WORTH[sort](a));