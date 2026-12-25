/** LoRAs on Hugging Face. A repository can hold several files: the list shows it once, and the file is chosen on its page. */
import { baseName, changed, dicts, encodePath, fileOf, flagsOf, gone, isRepo, licenceOf, line, loraPaths, num, plain, sha, Site, sorted, splitKey, str, strengthIn, strings, type Lent } from "./lora-page.ts";
import type { LoraCard, LoraSort, LoraSource } from "./lora-types.ts";
import { isDict, type Dict } from "./types.ts";

const API = "https://huggingface.co/api/models";
const SORT: Record<LoraSort, string> = { downloads: "downloads", likes: "likes", newest: "lastModified" };
const MOST_FILES = 200;
const fileName = (path: string): string => line(baseName(path).replace(/\.safetensors$/iu, ""), 100);

/** `base_model:adapter:x` is what the site worked out; the page's own word comes second. */
function basesIn(model: Dict, data: Dict): string[] {
  const tagged = strings(model.tags).flatMap((tag) => /^base_model:(?:adapter:)?([^:]+\/[^:]+)$/u.exec(tag)?.[1] ?? []);
  return [...new Set([...tagged, ...strings(data.base_model)])];
}

function toCard(model: Dict, path: string, paths: readonly string[], lent: Lent): LoraCard {
  const repo = str(model.id), data = isDict(model.cardData) ? model.cardData : {}, bases = basesIn(model, data);
  const families = [...new Set(bases.flatMap(lent.familiesOf))];
  const triggers = strings(data.instance_prompt).map((word) => line(word, 300)).filter((word) => /[\p{L}\p{N}]/u.test(word) && !/^(?:null|none)$/iu.test(word));
  const tags = strings(model.tags).filter((tag) => !/^(?:base_model|region|license|template|arxiv|dataset):/u.test(tag)).map((tag) => line(tag, 60)).slice(0, 30);
  const examples = dicts(data.widget).map((row) => str(row.text));
  const said = flagsOf([repo, path, ...triggers, ...tags]), files = paths.length > 1 ? paths.filter((row) => !flagsOf([row]).adult).slice(0, MOST_FILES).map((row) => ({ key: `huggingface:${repo}#${row}`, name: fileName(row) })) : [], title = line(repo.slice(repo.indexOf("/") + 1));
  return {
    key: `huggingface:${repo}#${path}`, source: "huggingface", name: title,
    author: line(str(model.author) || repo.slice(0, repo.indexOf("/")), 80), page: `https://huggingface.co/${repo}`, summary: plain(str(data.description)),
    base: line(bases.find((base) => lent.familiesOf(base).length) ?? bases[0] ?? "", 120), bases, families, triggers, tags,
    downloads: num(model.downloads), likes: num(model.likes), updatedAt: str(model.lastModified) || str(model.createdAt),
    licence: licenceOf(str(data.license_name) || str(data.license)),
    // Nobody rates the pictures here, so none is shown.
    coverUrl: null, file: null, files,
    flags: { ...said, adult: said.adult || flagsOf(examples).adult }, scan: "unknown", account: Boolean(model.gated), strength: null,
  };
}
const safe = (cards: LoraCard[]): LoraCard[] => cards.filter(({ flags }) => !flags.adult);
const nextOf = (headers: Headers): string | null => {
  const link = /<([^>]+)>;\s*rel="next"/u.exec(headers.get("link") ?? "")?.[1];
  return link ? new URL(link, API).searchParams.get("cursor") : null;
};
/** One cursor for each base model; null is a finished one. */
function cursors(value: string, count: number): (string | null)[] {
  try {
    const all: unknown = JSON.parse(value);
    if (Array.isArray(all) && all.length === count) return all.map((entry) => typeof entry === "string" ? entry : null);
  } catch { /* The first page has none. */ }
  return Array<string>(count).fill("");
}

export function huggingface(fetcher: typeof fetch, lent: Lent): LoraSource {
  const site = new Site("Hugging Face", fetcher, lent.headers);
  return {
    id: "huggingface",
    async search({ bases, text, sort, cursor }, signal) {
      const at = cursors(cursor, bases.length), seen = new Map<string, Dict>();
      // The site takes one base model at a time.
      const next = await Promise.all(bases.map(async (base, index) => {
        const from = at[index];
        if (typeof from !== "string") return null;
        const query = new URLSearchParams({ filter: `base_model:adapter:${base}`, sort: SORT[sort], direction: "-1", limit: "20", full: "true", cardData: "true" });
        if (text.trim()) query.set("search", text.trim());
        if (from) query.set("cursor", from);
        const { body, headers } = await site.json(`${API}?${query}`, signal);
        if (!Array.isArray(body)) throw changed(site.name);
        for (const model of dicts(body)) if (isRepo(str(model.id))) seen.set(str(model.id), model);
        return nextOf(headers);
      }));
      const cards: LoraCard[] = [];
      let hidden = 0;
      for (const model of seen.values()) {
        // The first file that is for everyone stands for the page; one adult file among others does not hide the rest.
        const paths = loraPaths(dicts(model.siblings).map((row) => str(row.rfilename))), [first] = safe(paths.slice(0, MOST_FILES).map((path) => toCard(model, path, paths, lent)));
        if (first) cards.push(first); else if (paths.length) hidden += 1;
      }
      return { cards: sorted(cards, sort), next: next.some((entry) => entry !== null) ? JSON.stringify(next) : null, hidden };
    },
    async card(key, signal) {
      const { repo, path } = splitKey(key, "huggingface");
      const [{ body: model }, { body: tree }, readme] = await Promise.all([
        site.json(`${API}/${repo}`, signal), site.json(`${API}/${repo}/tree/main?recursive=true`, signal), site.words(`https://huggingface.co/${repo}/raw/main/README.md`, signal),
      ]);
      if (!isDict(model) || !Array.isArray(tree)) throw changed(site.name);
      const row = dicts(tree).find((entry) => entry.path === path);
      if (!row) throw gone(site.name);
      const url = `https://huggingface.co/${repo}/resolve/main/${encodePath(path)}`, about = plain(readme, 6000);
      const paths = loraPaths(dicts(tree).map((entry) => str(entry.path))), card = toCard({ ...model, id: repo }, path, paths, lent);
      return {
        ...card, name: paths.length > 1 ? `${card.name} · ${fileName(path)}` : card.name, summary: plain(about) || card.summary, strength: strengthIn(about),
        file: fileOf(baseName(path), url, num(row.size), sha(isDict(row.lfs) ? row.lfs.oid : "")),
        account: card.account || await site.account(url, signal),
      };
    },
  };
}