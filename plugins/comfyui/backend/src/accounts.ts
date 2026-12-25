/**
 * The user's own keys for sites that give some files only to signed-in accounts. A key is told to its own site alone,
 * and only when the site asks who is there; the storage a download is sent on to never sees it. It stays in this
 * plugin's folder on this computer, and the panel is shown no more than its last letters.
 */
import type { Store } from "./store.ts";
import { ComfyError, isDict, type Dict } from "./types.ts";
import type { HeadersFor } from "./web.ts";

const SITES = {
  civitai: { host: "civitai.com", name: "Civitai", page: "https://civitai.com/user/account", who: "https://civitai.com/api/v1/me" },
  huggingface: { host: "huggingface.co", name: "Hugging Face", page: "https://huggingface.co/settings/tokens", who: "https://huggingface.co/api/whoami-v2" },
} as const;
export type AccountSite = keyof typeof SITES;
const IDS = Object.keys(SITES) as AccountSite[];
const isSite = (value: unknown): value is AccountSite => typeof value === "string" && Object.hasOwn(SITES, value);
const FILE = "accounts.json", isKey = (value: unknown): value is string => typeof value === "string" && /^[\w.~+/=-]{16,300}$/u.test(value);

export interface AccountView { id: AccountSite; name: string; /** Where the user makes a key. */ page: string; /** The end of the key that is kept, or null without one. */ tail: string | null }

export class Accounts {
  private readonly store: Store;
  private readonly fetcher: typeof fetch;
  private keys: Partial<Record<AccountSite, string>> | null = null;
  constructor(store: Store, fetcher: typeof fetch) { this.store = store; this.fetcher = fetcher; }

  private read(): Partial<Record<AccountSite, string>> {
    if (!this.keys) { const raw = this.store.recall(FILE) ?? {}; this.keys = Object.fromEntries(IDS.flatMap((id) => isKey(raw[id]) ? [[id, raw[id]]] : [])); }
    return this.keys!;
  }
  has(site: AccountSite): boolean { return this.read()[site] !== undefined; }
  view(): AccountView[] { return IDS.map((id) => ({ id, name: SITES[id].name, page: SITES[id].page, tail: this.read()[id]?.slice(-4) ?? null })); }

  readonly headers: HeadersFor = (url): Record<string, string> => {
    let at: URL;
    try { at = new URL(url); } catch { return {}; }
    const site = at.protocol === "https:" && at.port === "" ? IDS.find((id) => SITES[id].host === at.hostname) : undefined, key = site && this.read()[site];
    return key ? { authorization: `Bearer ${key}` } : {};
  };

  /** Keeps a key once the site knows it; without an answer it is kept unproven. An empty one is forgotten. */
  async save(input: Dict): Promise<{ accounts: AccountView[]; proven: boolean }> {
    const { site, key } = input;
    if (!isSite(site)) throw new ComfyError(400, "bad_account", "没有这个网站", "There is no such site");
    if (key === null) { this.write(site, undefined); return { accounts: this.view(), proven: false }; }
    const tidy = typeof key === "string" ? key.trim() : key;
    if (!isKey(tidy)) throw new ComfyError(400, "bad_key", "这不像一个 API Key，请重新复制一次", "This does not look like an API key; copy it again");
    const known = await this.known(site, tidy);
    if (known === false) throw new ComfyError(422, "key_refused", `${SITES[site].name} 不认这个 Key，请检查有没有复制完整、是不是已经删掉`, `${SITES[site].name} does not know this key; check that it was copied whole and has not been deleted`);
    this.write(site, tidy);
    return { accounts: this.view(), proven: known === true };
  }
  private write(site: AccountSite, key: string | undefined): void {
    const { [site]: _old, ...rest } = this.read();
    this.keys = key === undefined ? rest : { ...rest, [site]: key };
    this.store.note(FILE, { ...this.keys });
  }
  /** Null when the site gives no clear answer. */
  private async known(site: AccountSite, key: string): Promise<boolean | null> {
    try {
      const response = await this.fetcher(SITES[site].who, { headers: { authorization: `Bearer ${key}` }, redirect: "error", signal: AbortSignal.timeout(15_000) }), body: unknown = await response.json().catch(() => null);
      // 403 is also what a site's own guard answers to programs it does not trust; it says nothing about the key.
      return response.status === 401 ? false : response.ok && isDict(body) ? true : null;
    } catch { return null; }
  }
}
