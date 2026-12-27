/** What `open` may be given. Looks at the text only: no name lookup, no request, no search for an app. */
import { isIPv6 } from "node:net";
import { isPrintable, partition, strip, WORD, WS } from "./pytext.ts";
import { TLDS } from "./tlds.ts";

const SCHEME = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;
/** \\server\share and //server/share send this person's Windows credentials to that server; \\?\ and \\.\ are devices. */
const NETWORK_OR_DEVICE = /^[\\/]{2}/;
/** Programs, scripts, installers and shortcuts: `open` shows a folder or starts an app by name, it never runs a file. Windows drops trailing dots and spaces. */
const PROGRAM = /\.(?:exe|bat|cmd|ps1|lnk|msi|msp|com|scr|pif|vbs|vbe|js|jse|wsf|wsh|hta|cpl|msc|reg|url|appref-ms)[. ]*$/i;
const DOMAIN = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i;
const APPS_LIKE_HOSTS = new Set(["zoom.us", "draw.io", "battle.net"]);
/** Real endings that are mostly files: "main.py" read off the screen is a file, not somebody's site. */
const FILE_LIKE = new Set(["am", "bz", "cc", "java", "mk", "ml", "mm", "mov", "pl", "pm", "ps", "py", "rs", "sc", "sh", "so", "tf", "zip"]);
/** With one of these in front, a name with one dot is a file. */
const FILE_APPS = new Set(["finder", "xcode", "visual studio code", "code", "cursor", "windsurf", "zed", "nova", "bbedit", "sublime text", "textedit", "file explorer", "explorer", "files", "nautilus", "dolphin"]);
const LINK_CHARS = 200;
export const REFUSED = "open_scheme_refused: use an HTTP or HTTPS link or a mailto draft";
export const PATH_REFUSED = "open_path_refused: open a folder on this computer, not a program, a network share or a device";
export const INVALID = "open_invalid_url: check the address and encode spaces as %20";

const BAD_CHAR = new RegExp(`[${WS}\\\\"<>]|%(?![0-9a-fA-F]{2})`, "u"), MAIL = new RegExp(`^[^@/:,;?&%]+@[${WORD}.\\-]+$`, "u");

/** %XX sequences read as UTF-8; what is not valid becomes the replacement character. */
function unquote(text: string): string {
  return text.replace(/[\x00-\x7f]+/g, (run) => run.includes("%") ? new TextDecoder().decode(Uint8Array.from(Buffer.from(run.replace(/%([0-9a-fA-F]{2})/g, (_all, hex: string) => String.fromCharCode(parseInt(hex, 16))), "latin1"))) : run);
}

function bracketsOk(netloc: string): boolean {
  if (netloc.includes("[") !== netloc.includes("]")) return false;
  if (!netloc.includes("[")) return true;
  const host = netloc.slice(netloc.lastIndexOf("@") + 1), [before, , bracketed] = partition(host, "["), [name, , port] = partition(bracketed, "]");
  if (before || port && !port.startsWith(":")) return false;
  return /^v/i.test(name) ? /^v[a-fA-F0-9]+\..+$/i.test(name) : isIPv6(name);
}

function hostOk(netloc: string): boolean {
  if (netloc.includes("@") || netloc.includes("%") || netloc.endsWith(":")) return false;
  const [plain, open, bracketed] = partition(netloc, "[");
  const [host, port] = open ? [partition(bracketed, "]")[0], partition(partition(bracketed, "]")[2], ":")[2]] : [partition(plain, ":")[0], partition(plain, ":")[2]];
  if (!host) return false;
  if (!port) return true;
  if (!/^[0-9]{1,4300}$/.test(port)) return false;
  const value = Number(port);
  return value >= 1 && value <= 65535;
}

function urlOk(name: string, scheme: string): boolean {
  let rest = name.slice(scheme.length + 1), netloc = "";
  if (rest.startsWith("//")) {
    const end = rest.slice(2).search(/[/?#]/);
    netloc = end < 0 ? rest.slice(2) : rest.slice(2, 2 + end);
    rest = end < 0 ? "" : rest.slice(2 + end);
    if (!bracketsOk(netloc)) return false;
  }
  const [path, , query] = partition(partition(rest, "#")[0], "?");
  // A character that turns into a delimiter once normalised would move the host.
  if (/[^\x00-\x7f]/.test(netloc) && /[/?#@:]/.test(netloc.replace(/[@:#?]/g, "").normalize("NFKC"))) return false;
  if (scheme.toLowerCase() !== "mailto") return hostOk(netloc);
  // Only the ordinary fields of a draft, never options of the mail program.
  return !name.slice(7).startsWith("//") && !name.includes("#") && MAIL.test(path)
    && (!query || query.split("&").every((field) => field.includes("=") && ["subject", "body"].includes(partition(field, "=")[0].toLowerCase())));
}

/** Why `open` refuses this, or null. A plain name is an app or a folder; whoever carries the line out looks it up. */
export function linkError(value: string): string | null {
  const name = strip(value);
  if (NETWORK_OR_DEVICE.test(name)) return PATH_REFUSED;
  if (name === "~" || name.startsWith("~/") || name.startsWith("~\\")) return PROGRAM.test(name) ? PATH_REFUSED : null;
  if (!SCHEME.test(name)) return null;
  const scheme = partition(name, ":")[0];
  if (!["http", "https", "mailto"].includes(scheme.toLowerCase())) return REFUSED;
  return BAD_CHAR.test(name) || !isPrintable(unquote(name)) || !urlOk(name, scheme) ? INVALID : null;
}

const hostOf = (name: string): string => partition(name.split(/[/#?]/)[0]!, ":")[0];
const dots = (text: string): number => text.split(".").length - 1;
const ending = (domain: string): string => domain.slice(domain.lastIndexOf(".") + 1).toLowerCase();

/** An address said without its scheme becomes an https link only when its ending exists; one with a scheme is kept, also when it is wrong. */
export function instantLink(name: string): string | null {
  const [domain, , port] = partition(name.split(/[/#?]/)[0]!, ":"), low = domain.toLowerCase();
  const local = /^(?:com|org|net|io)\./.test(low) && dots(domain) >= 2 || /\.(?:app|exe|txt|md|pdf|docx|xlsx)$/.test(low) || APPS_LIKE_HOSTS.has(low);
  if (!local && TLDS.has(ending(domain)) && DOMAIN.test(domain) && (!port || /^\p{Nd}+$/u.test(port))) return "https://" + name;
  return SCHEME.test(name) ? name : null;
}

/** The link a planner means by `open "example.com"`. `front`: the app in front. */
export function plannerLink(value: string, front?: string | null): string | null {
  const name = strip(value), link = instantLink(name);
  if (!link || !link.startsWith("https://") || link === name) return null;
  const host = hostOf(name);
  if (dots(host) === 1 && (FILE_LIKE.has(ending(host)) || front && FILE_APPS.has(strip(front).toLowerCase()))) return null;
  return link.length > LINK_CHARS || linkError(link) ? null : link;
}
