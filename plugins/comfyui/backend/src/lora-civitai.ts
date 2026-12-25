/** LoRAs on Civitai. Its nsfw=false lets adult ones through, so every entry is checked here again. */
import { badKey, baseName, changed, dicts, fileOf, flagsOf, gone, line, num, plain, sha, Site, str, strengthIn, strings, type Lent } from "./lora-page.ts";
import type { LoraCard, LoraSort, LoraSource } from "./lora-types.ts";
import { isDict, type Dict } from "./types.ts";
import { publicAddress } from "./web.ts";

const API = "https://civitai.com/api/v1/models";
const SORT: Record<LoraSort, string> = { downloads: "Most Downloaded", likes: "Highest Rated", newest: "Newest" };
/** Most of a page is for adults, so ask for many and look further when little is left. */
const PAGE = 100, ENOUGH = 8, PAGES = 3;
/** The rating is a bit mask: 1 and 2 are for everyone, all above is not. A missing one counts as unrated. */
const forAll = (level: unknown): boolean => typeof level === "number" && level > 0 && (level & ~3) === 0;

const weights = (version: Dict): Dict | undefined => {
  const files = dicts(version.files).filter((file) => file.type === "Model" && /\.safetensors$/iu.test(str(file.name)));
  return files.find((file) => file.primary === true) ?? files[0];
};
function downloadUrl(file: Dict, version: Dict): string {
  const plainUrl = `https://civitai.com/api/download/models/${num(version.id)}`;
  try {
    const url = new URL(str(file.downloadUrl));
    return url.origin === "https://civitai.com" && url.pathname === `/api/download/models/${num(version.id)}` ? url.href : plainUrl;
  } catch { return plainUrl; }
}
function cover(version: Dict): string | null {
  for (const image of dicts(version.images)) {
    if (image.nsfwLevel !== 1 || image.type !== "image" || image.minor === true || image.poi === true) continue;
    const url = publicAddress(str(image.url).replace("/original=true/", "/width=450/"));
    if (url) return url;
  }
  return null;
}
function scanOf(file: Dict | undefined): LoraCard["scan"] {
  const said = [str(file?.pickleScanResult), str(file?.virusScanResult)];
  return said.includes("Danger") ? "danger" : said.every((word) => word === "Success") ? "clean" : "unknown";
}
/** "Image" is the right to sell pictures made with it, which is what a studio does. */
function licence(model: Dict): LoraCard["licence"] {
  if (model.allowCommercialUse === undefined || model.allowCommercialUse === null) return { name: "Civitai", commercial: "unknown" };
  return { name: "Civitai", commercial: strings(model.allowCommercialUse).some((right) => /\b(?:Image|Sell)\b/u.test(right)) ? "yes" : "no" };
}

function toCard(model: Dict, version: Dict, lent: Lent): LoraCard {
  const file = weights(version), name = line(str(model.name)) || "LoRA", base = str(version.baseModel);
  const triggers = strings(version.trainedWords).map((word) => line(word, 300)).filter(Boolean).slice(0, 20), tags = strings(model.tags).map((tag) => line(tag, 60)).filter(Boolean).slice(0, 30);
  const about = [plain(str(model.description), 4000), plain(str(version.description), 4000)].filter(Boolean).join("\n");
  const said = flagsOf([name, str(version.name), ...triggers, ...tags]), stats = isDict(model.stats) ? model.stats : {}, creator = isDict(model.creator) ? model.creator : {};
  return {
    key: `civitai:${num(model.id)}@${num(version.id)}`, source: "civitai", name, author: line(str(creator.username), 80),
    page: `https://civitai.com/models/${num(model.id)}?modelVersionId=${num(version.id)}`,
    summary: plain(about), base, bases: base ? [base] : [], families: lent.familiesOf(base), triggers, tags,
    downloads: num(stats.downloadCount), likes: num(stats.thumbsUpCount), updatedAt: str(version.publishedAt) || str(version.createdAt),
    licence: licence(model), coverUrl: cover(version), files: [],
    file: file ? fileOf(baseName(str(file.name)), downloadUrl(file, version), Math.round(num(file.sizeKB) * 1024), sha(isDict(file.hashes) ? file.hashes.SHA256 : "")) : null,
    flags: { adult: said.adult || model.nsfw === true || !forAll(model.nsfwLevel) || !forAll(version.nsfwLevel), person: said.person || model.poi === true, minor: said.minor || model.minor === true },
    scan: scanOf(file), account: false, strength: strengthIn(about),
  };
}

export function civitai(fetcher: typeof fetch, lent: Lent): LoraSource {
  const site = new Site("Civitai", fetcher, lent.headers);
  return {
    id: "civitai",
    async search({ bases, text, sort, cursor }, signal) {
      const cards: LoraCard[] = [];
      let next: string | null = cursor, hidden = 0;
      if (!bases.length) return { cards, next: null, hidden };
      for (let page = 0; page < PAGES && next !== null && cards.length < ENOUGH; page++) {
        const query = new URLSearchParams({ limit: String(PAGE), types: "LORA", nsfw: "false", sort: SORT[sort] });
        for (const base of bases) query.append("baseModels", base);
        if (text.trim()) query.set("query", text.trim());
        if (next) query.set("cursor", next);
        const { body: answer } = await site.json(`${API}?${query}`, signal);
        if (!isDict(answer) || !Array.isArray(answer.items)) throw changed(site.name);
        const models = dicts(answer.items);
        // Without its ratings there is no telling which ones are for adults, and none may be shown.
        if (models.length && !models.some((model) => typeof model.nsfwLevel === "number")) throw changed(site.name);
        for (const model of models) {
          const fitting = dicts(model.modelVersions).filter((version) => bases.includes(str(version.baseModel)) && weights(version));
          if (!fitting.length) continue;
          const card = fitting.map((version) => toCard(model, version, lent)).find(({ flags }) => !flags.adult);
          if (card) cards.push(card); else hidden++;
        }
        const token = isDict(answer.metadata) ? answer.metadata.nextCursor : null;
        const after: string | null = typeof token === "string" || typeof token === "number" ? String(token) : null;
        next = after === next ? null : after;
      }
      return { cards: [...new Map(cards.map((card) => [card.key, card])).values()], next, hidden };
    },
    async card(key, signal) {
      const [, id, versionId] = /^civitai:(\d{1,12})@(\d{1,12})$/u.exec(key) ?? [];
      if (!id) throw badKey();
      const { body } = await site.json(`${API}/${id}`, signal);
      if (!isDict(body) || !Array.isArray(body.modelVersions)) throw changed(site.name);
      const version = dicts(body.modelVersions).find((row) => num(row.id) === Number(versionId));
      if (!version) throw gone(site.name);
      const card = toCard(body, version, lent);
      return { ...card, account: card.file ? await site.account(card.file.url, signal) : false };
    },
  };
}