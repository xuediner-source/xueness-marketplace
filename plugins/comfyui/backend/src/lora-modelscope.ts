/** LoRAs on ModelScope. Its search does not tell the base model, so each hit is looked up before it is offered. */
import { baseName, changed, dicts, encodePath, fileOf, flagsOf, gone, isRepo, licenceOf, line, loraPaths, num, plain, sha, Site, sorted, splitKey, str, strengthIn, strings, type Lent } from "./lora-page.ts";
import type { LoraCard, LoraSource } from "./lora-types.ts";
import { ComfyError, isDict, type Dict } from "./types.ts";

const HOST = "https://www.modelscope.cn";
const PAGE = 16, MOST_FILES = 200;
const fileName = (path: string): string => line(baseName(path).replace(/\.safetensors$/iu, ""), 100);

const time = (seconds: unknown): string => num(seconds) > 0 ? new Date(num(seconds) * 1000).toISOString() : "";

function toCard(repo: string, model: Dict, files: Dict[], row: Dict, lent: Lent): LoraCard {
  const path = str(row.Path), bases = strings(model.BaseModel), readme = plain(str(model.ReadMeContent), 6000);
  const triggers = strings(model.TriggerWords).map((word) => line(word, 300)).filter(Boolean).slice(0, 20), tags = strings(model.Tags).map((tag) => line(tag, 60)).filter(Boolean).slice(0, 30);
  const title = line(str(model.ChineseName) || str(model.Name) || repo.slice(repo.indexOf("/") + 1));
  return {
    key: `modelscope:${repo}#${path}`, source: "modelscope", name: title, files: files.length > 1 ? files.map((entry) => str(entry.Path)).filter((entry) => !flagsOf([entry]).adult).slice(0, MOST_FILES).map((entry) => ({ key: `modelscope:${repo}#${entry}`, name: fileName(entry) })) : [],
    author: line(str(model.NickName) || repo.slice(0, repo.indexOf("/")), 80), page: `${HOST}/models/${repo}`, summary: plain(str(model.Description)) || plain(readme),
    base: line(bases.find((base) => lent.familiesOf(base).length) ?? bases[0] ?? "", 120), bases, families: [...new Set(bases.flatMap(lent.familiesOf))], triggers, tags,
    downloads: num(model.Downloads), likes: num(model.Stars), updatedAt: time(model.LastUpdatedTime), licence: licenceOf(str(model.LicenseName) || str(model.License)),
    // Nobody rates the pictures here, so none is shown.
    coverUrl: null, file: fileOf(baseName(path), `${HOST}/models/${repo}/resolve/master/${encodePath(path)}`, num(row.Size), sha(row.Sha256)),
    flags: flagsOf([repo, title, path, ...triggers, ...tags]), scan: "unknown", account: false, strength: strengthIn(readme),
  };
}

export function modelscope(fetcher: typeof fetch, lent: Lent): LoraSource {
  const site = new Site("ModelScope", fetcher, lent.headers);
  const data = async (url: string, signal: AbortSignal): Promise<Dict> => {
    const { body } = await site.json(url, signal);
    if (!isDict(body) || !isDict(body.Data)) throw gone(site.name);
    return body.Data;
  };
  const model = (repo: string, signal: AbortSignal): Promise<Dict> => data(`${HOST}/api/v1/models/${repo}`, signal);
  const files = async (repo: string, signal: AbortSignal): Promise<Dict[]> => {
    const rows = dicts((await data(`${HOST}/api/v1/models/${repo}/repo/files?Recursive=true`, signal)).Files), paths = new Set(loraPaths(rows.map((row) => str(row.Path))));
    return rows.filter((row) => paths.has(str(row.Path)));
  };
  return {
    id: "modelscope",
    async search({ bases, text, sort, cursor }, signal) {
      const page = /^\d{1,4}$/u.test(cursor) ? Number(cursor) : 1;
      if (!bases.length) return { cards: [], next: null, hidden: 0 };
      const words = `${baseName(bases[0]!).replace(/-(?:Turbo|dev|base-1\.0)$/iu, "").replaceAll("-", " ")} lora ${text.trim()}`.trim();
      const query = new URLSearchParams({ search: words, page_size: String(PAGE), page_number: String(page) });
      const { body } = await site.json(`${HOST}/openapi/v1/models?${query}`, signal);
      if (!isDict(body) || !isDict(body.data) || !Array.isArray(body.data.models)) throw changed(site.name);
      const hits = dicts(body.data.models), wanted = new Set(bases.map((base) => base.toLowerCase()));
      // One repository that can not be read must not empty the whole page.
      const found = await Promise.all(hits.map((hit) => str(hit.id)).filter(isRepo).map(async (repo) => {
        try {
          const about = await model(repo, signal);
          if (!strings(about.BaseModel).some((base) => wanted.has(base.toLowerCase()))) return [];
          const rows = await files(repo, signal), all = rows.slice(0, MOST_FILES).map((row) => toCard(repo, about, rows, row, lent));
          // One entry for one page: the first file that is for everyone.
          return [all.find(({ flags }) => !flags.adult) ?? all[0] ?? []].flat();
        } catch (error) {
          if (signal.aborted || !(error instanceof ComfyError)) throw error;
          return [];
        }
      }));
      const all = found.flat(), cards = all.filter(({ flags }) => !flags.adult);
      return { cards: sorted(cards, sort), next: hits.length === PAGE ? String(page + 1) : null, hidden: all.length - cards.length };
    },
    async card(key, signal) {
      const { repo, path } = splitKey(key, "modelscope");
      const [about, rows] = await Promise.all([model(repo, signal), files(repo, signal)]);
      const row = rows.find((entry) => entry.Path === path);
      if (!row) throw gone(site.name);
      const card = toCard(repo, about, rows, row, lent);
      return { ...card, name: rows.length > 1 ? `${card.name} · ${fileName(path)}` : card.name, account: card.file ? await site.account(card.file.url, signal) : false };
    },
  };
}