/**
 * Build the downloadable plugin packages and their pins.
 *
 *   node scripts/build.ts [--core <path>] [--only <id>] [--write-core] [--prune]
 *
 * --core        the Xueness checkout to build against (default: ../xueness). Its
 *               webapp toolchain builds the interfaces, and its descriptors are
 *               checked against the manifests here.
 * --only        comma-separated or repeated plugin id(s) to rebuild; preserves
 *               existing pins.json entries for all other plugins so local builds
 *               succeed even without other plugins' upstream vendor binaries. With --sign, the
 *               index keeps what it lists of all other plugins, no more and no less: releasing
 *               one plugin never publishes another one's waiting package.
 * --write-core  copy the new pins into the checkout's kernel
 *               (ts/packages/kernel/src/optional-packages.json), which is what
 *               makes a core build trust these exact packages.
 * --prune       delete package files in packages/ that the new pins do not name.
 *               Leave them by default: a released core pins its own versions.
 * --sign        write plugin-index-2.json: every package in packages/ (each released version, with the oldest host
 *               it runs on: plugins/<id>/release.json `minHost`, else 0.0.0; versions named in its `unlisted`
 *               stay in packages/ and are offered to nobody), signed with the Ed25519 release key
 *               (env XUENESS_MARKET_SIGNING_KEY, else ~/.xueness-release/marketplace-ed25519.pem), and
 *               plugin-index.json, the same index limited to the plugins hosts 0.2.4 and 0.2.5 know. Hosts trust
 *               what their index lists, so plugins update without a new application. The key never enters a repo.
 *
 * --bin-dir     where the upstream programs named in a plugin's backend/upstream.json
 *               are read from (default: ../vendor-src/<name>-release-v<version>).
 *               Nothing is downloaded here; each program must match its pinned SHA-256.
 *
 * For each plugin a package is `{id, version, files[]}` as gzipped JSON:
 *   backend/package.json, backend/manifest.json, backend/src/**, the manifest's
 *   backendAssets and dataFiles, and frontend/optional-<id>.js (+ .css).
 * A plugin with backend/upstream.json wraps an unmodified upstream program: it is
 * packaged once per platform listed there, each package adding
 * backend/assets/upstream.json and the platform's program as backend/assets/<name>
 * (`.exe` on Windows), pinned as `<id>@<platform>-<arch>`.
 * The pin is the SHA-256 and size of the uncompressed JSON, not of the gzip
 * stream, which differs between zlib builds for identical input.
 */
import { createHash, createPrivateKey, createPublicKey, sign } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { gunzipSync, gzipSync } from "node:zlib";

const REPO = resolve(import.meta.dirname, "..");
const URL_BASE = "https://raw.githubusercontent.com/xuediner-source/xueness-marketplace/main/packages/";
/**
 * Hosts 0.2.4 and 0.2.5 read plugin-index.json and refuse the whole index when it names a plugin they do not know,
 * so that file only ever lists these plugins. Never add to this list: later plugins go to plugin-index-2.json only.
 */
const LEGACY_INDEX_IDS: readonly string[] = ["model_monitor", "tavern", "magpie"];
/** Globals the workbench sets before it loads a plugin (webapp/src/plugins/extensions/optionalFrontend.ts in core). */
const HOST_GLOBALS = { react: "__xnHostReact", "react/jsx-runtime": "__xnHostJsx", "@xueness/host": "__xnHost" } as const;

const args = process.argv.slice(2);
const flag = (name: string): boolean => args.includes(name);
const option = (name: string): string | undefined => { const at = args.indexOf(name); return at >= 0 ? args[at + 1] : undefined; };
function options(name: string): string[] {
  const out: string[] = [];
  for (let i = 0; i < args.length; i += 1) if (args[i] === name && args[i + 1] !== undefined) out.push(args[i + 1]!);
  return out;
}
const core = resolve(REPO, option("--core") ?? "../xueness");
if (!existsSync(join(core, "ts/packages/kernel/src/optional-packages.ts"))) throw new Error(`Not a Xueness checkout: ${core} (pass --core <path>)`);

const sha = (bytes: Buffer): string => createHash("sha256").update(bytes).digest("hex");
const readJson = (path: string): Record<string, unknown> => JSON.parse(readFileSync(path, "utf8"));
function walk(directory: string, prefix: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name, "en")).flatMap((entry) => {
    const relative = `${prefix}/${entry.name}`, path = join(directory, entry.name);
    if (lstatSync(path).isSymbolicLink()) throw new Error(`Refusing a link: ${relative}`);
    return entry.isDirectory() ? walk(path, relative) : [relative];
  });
}

// The core's allowlist decides which plugins may load code at all, and in which order they are pinned.
const ids = (/OPTIONAL_IDS = \[([^\]]+)\]/.exec(readFileSync(join(core, "ts/packages/kernel/src/optional-packages.ts"), "utf8"))?.[1] ?? "")
  .split(",").map((item) => item.trim().replace(/["']/g, "")).filter(Boolean);
const here = readdirSync(join(REPO, "plugins")).filter((name) => existsSync(join(REPO, "plugins", name, "backend/manifest.json"))).sort();
if (!ids.length || !isDeepStrictEqual([...ids].sort(), here)) throw new Error(`Plugins here (${here.join(", ")}) differ from the core allowlist (${ids.join(", ")})`);

const webapp = createRequire(join(core, "webapp/package.json"));
const vite = await import(pathToFileURL(webapp.resolve("vite")).href) as typeof import("vite");
const lucide = join(core, "webapp/node_modules/lucide-react", readJson(join(core, "webapp/node_modules/lucide-react/package.json")).module as string);

/** One IIFE per plugin that reads React, its JSX runtime and the host API from the workbench's globals. */
async function buildFrontend(id: string): Promise<{ name: string; bytes: Buffer }[]> {
  const source = join(REPO, "plugins", id, "frontend"), out = mkdtempSync(join(tmpdir(), `xn-market-${id}-`));
  try {
    await vite.build({
      configFile: false, logLevel: "warn", root: source,
      resolve: { alias: [{ find: /^lucide-react$/, replacement: lucide }] },
      esbuild: { jsx: "automatic", legalComments: "none" },
      define: { "process.env.NODE_ENV": JSON.stringify("production") },
      build: {
        outDir: out, emptyOutDir: true, minify: true, target: "es2022", cssCodeSplit: false, reportCompressedSize: false, copyPublicDir: false,
        lib: { entry: join(source, "entry.ts"), formats: ["iife"], name: `__xn_optional_${id}`, fileName: () => `optional-${id}.js`, cssFileName: `optional-${id}` },
        rollupOptions: {
          external: Object.keys(HOST_GLOBALS), output: { globals: HOST_GLOBALS },
          // lucide-react marks its modules "use client"; that directive means nothing in a browser bundle.
          onwarn(warning, warn) { if (warning.code !== "MODULE_LEVEL_DIRECTIVE") warn(warning); },
        },
      },
    });
    const built = readdirSync(out).sort();
    if (!built.includes(`optional-${id}.js`)) throw new Error(`Vite did not produce optional-${id}.js (got ${built.join(", ")})`);
    const unexpected = built.filter((name) => name !== `optional-${id}.js` && name !== `optional-${id}.css`);
    if (unexpected.length) throw new Error(`Unexpected interface files for ${id}: ${unexpected.join(", ")}`);
    return built.map((name) => ({ name, bytes: readFileSync(join(out, name)) }));
  } finally { rmSync(out, { recursive: true, force: true }); }
}

type PackageFile = { path: string; bytes: Buffer; executable: boolean };
/** Platforms an upstream program may be packaged for, in pin order. */
const PLATFORMS = ["win32-x64", "win32-arm64", "linux-x64", "linux-arm64", "darwin-x64", "darwin-arm64"];

/**
 * One variant without extra files for an ordinary plugin; for a plugin wrapping an
 * upstream program, one variant per listed platform with that program and the
 * provenance file. The program bytes are checked, never altered.
 */
function upstreamVariants(id: string, backend: string): { platform: string | null; files: PackageFile[] }[] {
  const path = join(backend, "upstream.json");
  if (!existsSync(path)) return [{ platform: null, files: [] }];
  const upstream = readJson(path) as { name?: unknown; version?: unknown; binaries?: Record<string, { file?: unknown; sha256?: unknown }> };
  const name = String(upstream.name ?? ""), version = String(upstream.version ?? "");
  if (!/^[a-z][a-z0-9-]*$/.test(name) || !/^[0-9][0-9A-Za-z.+-]*$/.test(version) || !upstream.binaries) throw new Error(`${id}/upstream.json needs name, version and binaries`);
  const bins = resolve(REPO, option("--bin-dir") ?? `../vendor-src/${name}-release-v${version}`);
  const provenance: PackageFile = { path: "backend/assets/upstream.json", bytes: readFileSync(path), executable: false };
  const platforms = Object.keys(upstream.binaries);
  const unknown = platforms.filter((platform) => !PLATFORMS.includes(platform));
  if (unknown.length) throw new Error(`${id}/upstream.json: unknown platforms ${unknown.join(", ")}`);
  return PLATFORMS.filter((platform) => platforms.includes(platform)).map((platform) => {
    const entry = upstream.binaries![platform]!, file = String(entry.file ?? "");
    if (!/^[A-Za-z0-9._-]+$/.test(file) || !/^[0-9a-f]{64}$/.test(String(entry.sha256 ?? ""))) throw new Error(`${id}/upstream.json: invalid entry for ${platform}`);
    const bytes = readFileSync(join(bins, file));
    if (sha(bytes) !== entry.sha256) throw new Error(`${id}: ${file} does not match its pinned SHA-256`);
    const windows = platform.startsWith("win32-");
    return { platform, files: [provenance, { path: `backend/assets/${name}${windows ? ".exe" : ""}`, bytes, executable: !windows }] };
  });
}

const onlyRaw = options("--only").flatMap((item) => item.split(",")).map((item) => item.trim()).filter(Boolean);
const only = onlyRaw.length ? new Set(onlyRaw) : null;
if (only) {
  const unknown = [...only].filter((id) => !ids.includes(id));
  if (unknown.length) throw new Error(`Unknown --only plugin(s): ${unknown.join(", ")} (expected subset of ${ids.join(", ")})`);
}

const packages = join(REPO, "packages"); mkdirSync(packages, { recursive: true });
const existingPins = only && existsSync(join(REPO, "pins.json")) ? readJson(join(REPO, "pins.json")) : {};
const pins: Record<string, unknown> = {};
for (const id of ids) {
  if (only && !only.has(id)) {
    const kept = Object.entries(existingPins).filter(([key]) => key === id || key.startsWith(`${id}@`));
    if (!kept.length) throw new Error(`Cannot preserve ${id} with --only: pins.json has no existing entry for ${id}`);
    for (const [key, value] of kept) pins[key] = value;
    continue;
  }
  const backend = join(REPO, "plugins", id, "backend");
  const manifest = readJson(join(backend, "manifest.json"));
  // Core keeps each plugin's descriptor (catalog, routes, features). It must be the manifest that ships.
  for (const file of ["manifest.json", "package.json"]) {
    const descriptor = join(core, "ts/plugins", id, file);
    if (!existsSync(descriptor) || !isDeepStrictEqual(readJson(descriptor), readJson(join(backend, file)))) throw new Error(`${id}/${file} differs from the core descriptor ts/plugins/${id}/${file}`);
  }
  const packageId = manifest.installPackage;
  if (typeof packageId !== "string" || !packageId || manifest.id !== id || typeof manifest.version !== "string") throw new Error(`${id}: manifest needs id, version and installPackage`);
  const paths = [...new Set(["package.json", "manifest.json", ...walk(join(backend, "src"), "src"),
    ...(manifest.backendAssets as string[] | undefined ?? []), ...(manifest.dataFiles as string[] | undefined ?? [])])].sort();
  const common: PackageFile[] = paths.map((path) => {
    if (path.includes("..") || path.includes("auths") || path.includes("\\") || lstatSync(join(backend, path)).isSymbolicLink()) throw new Error(`Unsafe source path ${id}/${path}`);
    const stat = lstatSync(join(backend, path));
    return { path: `backend/${path}`, bytes: readFileSync(join(backend, path)), executable: (stat.mode & 0o111) !== 0 && /\.(?:sh|mjs)$/.test(path) };
  });
  common.push(...(await buildFrontend(id)).map((file) => ({ path: `frontend/${file.name}`, bytes: file.bytes, executable: false })));
  for (const variant of upstreamVariants(id, backend)) {
    const files = [...common, ...variant.files].sort((a, b) => a.path.localeCompare(b.path, "en"));
    const plain = Buffer.from(JSON.stringify({ id, version: manifest.version, files: files.map((file) => ({ path: file.path, content: file.bytes.toString("base64") })) }));
    const digest = sha(plain), filename = `${packageId}-${manifest.version}-${variant.platform ? `${variant.platform}-` : ""}${digest.slice(0, 16)}.json.gz`;
    writeFileSync(join(packages, filename), gzipSync(plain, { level: 9 }));
    pins[variant.platform ? `${id}@${variant.platform}` : id] = { id, packageId, version: manifest.version, sha256: digest, bytes: plain.length, url: URL_BASE + filename,
      files: files.map((file) => ({ path: file.path, bytes: file.bytes.length, sha256: sha(file.bytes), executable: file.executable })) };
    process.stdout.write(`${variant.platform ? `${id}@${variant.platform}` : id}: ${filename} (${files.length} files, ${plain.length} bytes)\n`);
  }
}

const encoded = JSON.stringify(pins, null, 2) + "\n";
writeFileSync(join(REPO, "pins.json"), encoded);
if (flag("--prune")) {
  const keep = new Set(Object.values(pins).map((pin) => (pin as { url: string }).url.slice(URL_BASE.length)));
  // Pruning only ever looks at package files; upstream programs are never stored in packages/ on their own.
  for (const name of readdirSync(packages)) if (name.endsWith(".json.gz") && !keep.has(name)) { rmSync(join(packages, name)); process.stdout.write(`pruned ${name}\n`); }
}
if (flag("--sign")) await writeSignedIndex(pins as Record<string, IndexEntry>);
if (flag("--write-core")) {
  writeFileSync(join(core, "ts/packages/kernel/src/optional-packages.json"), encoded);
  // Keep an existing generated backend consistent with the source pins.
  for (const path of ["ts/dist/packages/kernel/src/optional-packages.json", "ts/dist/node_modules/@xueness/kernel/src/optional-packages.json"]) {
    if (existsSync(join(core, path))) writeFileSync(join(core, path), encoded);
  }
  process.stdout.write(`Pins written to ${join(core, "ts/packages/kernel/src/optional-packages.json")}\n`);
}

type IndexEntry = { key?: string; id: string; packageId: string; version: string; minHost?: string; sha256: string; bytes: number; url: string; files: { path: string; bytes: number; sha256: string; executable: boolean }[] };

/**
 * plugin-index-2.json: every package in packages/, signed; plugin-index.json: the same, limited to LEGACY_INDEX_IDS.
 * Both carry the same sequence. Entries already in a previous index are kept as they were (a released package never
 * changes, and old hosts' installs are verified against them); a package not listed yet is read once. Both results
 * are checked with the core's own verifier before they are written.
 */
async function writeSignedIndex(current: Record<string, IndexEntry>): Promise<void> {
  const keyPath = process.env.XUENESS_MARKET_SIGNING_KEY || join(homedir(), ".xueness-release", "marketplace-ed25519.pem");
  if (!existsSync(keyPath)) throw new Error(`Signing key not found: ${keyPath} (set XUENESS_MARKET_SIGNING_KEY)`);
  const privateKey = createPrivateKey(readFileSync(keyPath));
  const keyId = sha(createPublicKey(privateKey).export({ type: "spki", format: "der" })).slice(0, 16);
  const indexPath = join(REPO, "plugin-index-2.json"), legacyPath = join(REPO, "plugin-index.json");
  const previous = [indexPath, legacyPath].filter((path) => existsSync(path))
    .map((path) => JSON.parse(JSON.parse(readFileSync(path, "utf8")).payload) as { sequence: number; artifacts: IndexEntry[] });
  const sequence = Math.max(0, ...previous.map((index) => index.sequence)) + 1;
  const known = new Map(previous.flatMap((index) => index.artifacts).map((entry) => [entry.url, entry]));
  const fresh = new Map(Object.entries(current).map(([key, pin]) => [pin.url, { ...pin, key }]));
  const minHost = (id: string): string => {
    const path = join(REPO, "plugins", id, "release.json");
    const value = existsSync(path) ? String(readJson(path).minHost ?? "") : "";
    return /^\d+\.\d+\.\d+$/.test(value) ? value : "0.0.0";
  };
  const unlisted = (id: string, version: string): boolean => {
    const path = join(REPO, "plugins", id, "release.json"), rows = existsSync(path) ? readJson(path).unlisted : null;
    return Array.isArray(rows) && rows.includes(version);
  };
  const artifacts: IndexEntry[] = [];
  const releasing = [...only ?? []].map((id) => `${String(readJson(join(REPO, "plugins", id, "backend/manifest.json")).installPackage)}-`);
  for (const name of readdirSync(packages).filter((item) => item.endsWith(".json.gz")).sort()) {
    const url = URL_BASE + name, kept = known.get(url);
    if (kept) { artifacts.push(kept); continue; }
    if (only && !releasing.some((prefix) => name.startsWith(prefix))) { process.stdout.write(`not listed, not named in --only: ${name}\n`); continue; }
    const pin = fresh.get(url);
    if (pin) { artifacts.push({ ...pin, minHost: minHost(pin.id) }); continue; }
    // A released package this index has not listed yet: read it once.
    const plain = gunzipSync(readFileSync(join(packages, name)));
    const value = JSON.parse(plain.toString("utf8")) as { id: string; version: string; files: { path: string; content: string }[] };
    if (unlisted(value.id, value.version)) { process.stdout.write(`left out ${name}\n`); continue; }
    const platform = /-((?:win32|linux|darwin)-(?:x64|arm64))-[0-9a-f]{16}\.json\.gz$/.exec(name)?.[1] ?? null;
    const packageId = String(readJson(join(REPO, "plugins", value.id, "backend/manifest.json")).installPackage);
    artifacts.push({ key: platform ? `${value.id}@${platform}` : value.id, id: value.id, packageId, version: value.version, minHost: "0.0.0", sha256: sha(plain), bytes: plain.length, url,
      files: value.files.map((file) => {
        const bytes = Buffer.from(file.content, "base64");
        // Only an upstream program is executable, and only off Windows.
        const executable = platform !== null && !platform.startsWith("win32-") && file.path.startsWith("backend/assets/") && file.path !== "backend/assets/upstream.json";
        return { path: file.path, bytes: bytes.length, sha256: sha(bytes), executable };
      }) });
    process.stdout.write(`indexed ${name}\n`);
  }
  artifacts.sort((a, b) => String(a.key).localeCompare(String(b.key), "en") || a.version.localeCompare(b.version, "en", { numeric: true }));
  const issuedAt = new Date().toISOString();
  const envelope = (listed: IndexEntry[]): string => {
    const payload = JSON.stringify({ schema: 1, sequence, issuedAt, artifacts: listed });
    return JSON.stringify({ schema: 1, keyId, payload, signature: sign(null, Buffer.from(payload, "utf8"), privateKey).toString("base64") }) + "\n";
  };
  const legacy = artifacts.filter((entry) => LEGACY_INDEX_IDS.includes(entry.id));
  const full = envelope(artifacts), old = envelope(legacy);
  // The core must accept exactly these files, every entry of them: its verifier, its keys, its plugin allowlist.
  // An old host's allowlist is LEGACY_INDEX_IDS, and it refuses what it does not know, which the filter rules out.
  const { parseOptionalIndex } = await import(pathToFileURL(join(core, "ts/packages/kernel/src/optional-index.ts")).href) as { parseOptionalIndex(text: string, ids: readonly string[]): { sequence: number; artifacts: unknown[] } | null };
  for (const [name, text, allowed, count] of [["plugin-index-2.json", full, ids, artifacts.length], ["plugin-index.json", old, LEGACY_INDEX_IDS, legacy.length]] as const) {
    const checked = parseOptionalIndex(text, allowed);
    if (!checked || checked.artifacts.length !== count) throw new Error(`The core at ${core} does not accept every entry of ${name} (key ${keyId} not trusted there, or an entry is malformed)`);
  }
  writeFileSync(indexPath, full);
  writeFileSync(legacyPath, old);
  process.stdout.write(`plugin-index-2.json: sequence ${sequence}, ${artifacts.length} packages; plugin-index.json: ${legacy.length} packages (${LEGACY_INDEX_IDS.join(", ")}); key ${keyId}\n`);
}