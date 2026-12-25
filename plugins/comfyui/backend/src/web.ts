/**
 * Addresses on the open web. Sites move their storage without notice, so a download is held to its checksum and not to
 * a list of storage hosts. What stays out of reach is this computer and its network: a page must not be able to point
 * the studio there.
 */
const AT_HOME = /(?:^|\.)(?:local|localhost|localdomain|internal|intranet|lan|home|corp|private|arpa|test|invalid|example)$/iu;

/** The address in full when it is an ordinary https one, else null. `from`: where a redirect came from. */
export function publicAddress(url: string, from?: string): string | null {
  let at: URL;
  try { at = new URL(url, from); } catch { return null; }
  // A name with a letters-only ending is never an address in numbers; the certificate then has to match the name.
  return at.protocol === "https:" && !at.username && !at.password && at.port === "" && /\.[a-z][a-z\d-]*$/iu.test(at.hostname) && !AT_HOME.test(at.hostname) ? at.href : null;
}
/** What this very address may be told, such as the user's own key for that site; empty for all others. */
export type HeadersFor = (url: string) => Record<string, string>;
export const noHeaders: HeadersFor = () => ({});
/** Asks without the user's key first, and with it only when the site wants to know who is asking. */
export async function askSite(fetcher: typeof fetch, url: string, init: RequestInit & { headers?: Record<string, string> }, headers: HeadersFor): Promise<Response> {
  const first = await fetcher(url, init), own = first.status === 401 || first.status === 403 ? headers(url) : {};
  if (!Object.keys(own).length) return first;
  await first.body?.cancel().catch(() => undefined);
  return fetcher(url, { ...init, headers: { ...init.headers, ...own } });
}
export const hostOf = (url: string): string => { try { return new URL(url).hostname; } catch { return ""; } };
