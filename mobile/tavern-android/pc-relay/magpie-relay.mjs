/**
 * Xueness Tavern mobile relay: lets the Android Tavern client on the same LAN or tailnet use the Magpie
 * gateway running on this PC. Zero third-party dependencies (node:http, node:crypto).
 *
 * Security model (hardened 2026-12-03 after review):
 * - Listens on all interfaces so the phone can reach it, but only accepts connections from loopback, private
 *   LAN ranges (10/8, 172.16/12, 192.168/16, IPv6 ULA and link-local) and Tailscale (100.64/10). Anything else
 *   is refused before any route runs. Keep the Windows firewall rule on the Private profile only.
 * - Every route except a minimal `/health` needs the access key (Bearer or X-Relay-Key, compared in constant
 *   time). Ten wrong keys from one address within ten minutes lock that address out for ten minutes.
 * - Only `GET /v1/models` and `POST /v1/chat/completions` are forwarded to Magpie, with a small header
 *   allowlist and an 8 MB request cap. Paths with `..`, `%2e`, `//` or backslashes are refused.
 * - `/pair` (the pairing page with the key) answers only loopback requests whose Host header is this relay's own
 *   loopback address and that carry no proxy headers, so DNS rebinding and local reverse proxies cannot read it.
 * - CORS is limited to the Capacitor app's origins. Traffic is plain HTTP: use it on a trusted LAN or over
 *   Tailscale (which encrypts), not on public Wi-Fi.
 */
import { randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import http from "node:http";
import { isIP } from "node:net";
import os from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const CONFIG_PATH = join(HERE, "relay-config.json");
const XUENESS_DATA_ROOT = process.env.XUENESS_DESKTOP_DATA || process.env.XUENESS_DATA_DIR || join(os.homedir(), ".xueness");
const DEFAULT_TAVERN_DIR = join(XUENESS_DATA_ROOT, "state", "tavern");
const STANDALONE_GATEWAY_FILE = join(os.homedir(), ".config", "magpie", "gateway.json");
const EMBEDDED_RUNTIME_FILE = join(XUENESS_DATA_ROOT, "state", "magpie", "runtime.json");

const VERSION = "1.1.0";
const MAX_BODY_BYTES = 8 * 1024 * 1024;
const MAX_SEED_FILE_BYTES = 2 * 1024 * 1024;
const MAX_SEED_TOTAL_BYTES = 32 * 1024 * 1024;
const AUTH_WINDOW_MS = 10 * 60_000, AUTH_MAX_FAILURES = 10, AUTH_LOCK_MS = 10 * 60_000;
/** The Capacitor WebView's origins (androidScheme "http" gives http://localhost). */
const APP_ORIGINS = new Set(["http://localhost", "https://localhost", "capacitor://localhost"]);
/** The only Magpie endpoints the app uses. */
const FORWARDED = new Set(["GET /v1/models", "POST /v1/chat/completions"]);
/** Request headers passed on to Magpie; everything else (cookies, origin, forwarding headers) is dropped. */
const FORWARD_HEADERS = new Set(["content-type", "accept"]);

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--port" && argv[i + 1]) out.port = Number(argv[++i]);
    else if (a === "--host" && argv[i + 1]) out.host = argv[++i];
    else if (a === "--key" && argv[i + 1]) out.key = argv[++i];
    else if (a === "--rotate-key") out.rotateKey = true;
  }
  return out;
}

/** 128 random bits, grouped for reading aloud. */
function generateAccessKey() {
  const hex = randomBytes(16).toString("hex");
  return `xn-${hex.slice(0, 8)}-${hex.slice(8, 16)}-${hex.slice(16, 24)}-${hex.slice(24)}`;
}

function loadOrInitConfig(cli) {
  let cfg = null;
  if (existsSync(CONFIG_PATH)) {
    try { cfg = JSON.parse(readFileSync(CONFIG_PATH, "utf8")); } catch { cfg = null; }
  }
  const rawKey = typeof cfg?.accessKey === "string" ? cfg.accessKey.trim() : "";
  // A placeholder copied from relay-config.example.json, or a key too short to guess-proof, is replaced.
  const savedKey = rawKey.length >= 16 && !/REPLACE_WITH|DELETE_THIS/i.test(rawKey) ? rawKey : "";
  const merged = {
    host: cfg?.host || "0.0.0.0",
    port: Number.isInteger(cfg?.port) && cfg.port > 0 ? cfg.port : 18425,
    accessKey: savedKey && !cli.rotateKey ? savedKey : generateAccessKey(),
    tavernDataDir: typeof cfg?.tavernDataDir === "string" && cfg.tavernDataDir.trim() ? cfg.tavernDataDir : DEFAULT_TAVERN_DIR,
  };
  if (!existsSync(CONFIG_PATH) || !savedKey || cli.rotateKey) {
    mkdirSync(HERE, { recursive: true });
    writeFileSync(CONFIG_PATH, JSON.stringify(merged, null, 2) + "\n", { encoding: "utf8", mode: 0o600 });
  }
  return {
    ...merged,
    ...(cli.host ? { host: cli.host } : {}),
    ...(Number.isInteger(cli.port) && cli.port >= 1 && cli.port <= 65535 ? { port: cli.port } : {}),
    ...(cli.key ? { accessKey: cli.key } : {}),
  };
}

/** An IPv4 address as four numbers, unwrapping IPv4-mapped IPv6 ("::ffff:a.b.c.d"); null otherwise. */
function ipv4Parts(address) {
  const plain = address.startsWith("::ffff:") ? address.slice(7) : address;
  if (isIP(plain) !== 4) return null;
  return plain.split(".").map(Number);
}

function isTailscaleIp(ip) {
  const p = ipv4Parts(ip);
  return !!p && p[0] === 100 && p[1] >= 64 && p[1] <= 127;
}

function isPrivateLanIp(ip) {
  const p = ipv4Parts(ip);
  if (!p) return false;
  return p[0] === 10 || (p[0] === 192 && p[1] === 168) || (p[0] === 172 && p[1] >= 16 && p[1] <= 31);
}

/** Loopback, private LAN, Tailscale, IPv6 unique-local (Tailscale v6 included) or link-local. */
function isAllowedPeer(address) {
  if (!address) return false;
  const p = ipv4Parts(address);
  if (p) return p[0] === 127 || isPrivateLanIp(address) || isTailscaleIp(address);
  const lower = address.toLowerCase();
  if (lower === "::1") return true;
  return isIP(lower) === 6 && (/^f[cd][0-9a-f]{2}:/.test(lower) || /^fe[89ab][0-9a-f]:/.test(lower));
}

function isLoopbackRemote(req) {
  const p = ipv4Parts(req.socket?.remoteAddress || "");
  return p ? p[0] === 127 : req.socket?.remoteAddress === "::1";
}

function getNetworkUrls(port) {
  const ifaces = os.networkInterfaces();
  const lanUrls = [];
  const tailscaleUrls = [];
  for (const [name, addrs] of Object.entries(ifaces)) {
    if (!Array.isArray(addrs)) continue;
    for (const addr of addrs) {
      if (addr.family !== "IPv4" || addr.internal) continue;
      if (addr.address.startsWith("198.18.")) continue; // VPN TUN virtual subnet
      if (isTailscaleIp(addr.address) || /tailscale/i.test(name)) {
        tailscaleUrls.push(`http://${addr.address}:${port}`);
      } else if (isPrivateLanIp(addr.address) && !/virtual|vmware|vbox|hyper-v|wsl|docker/i.test(name)) {
        lanUrls.push(`http://${addr.address}:${port}`);
      }
    }
  }
  return { lanUrls, tailscaleUrls };
}

function readCandidateUpstreams() {
  const candidates = [];
  if (existsSync(STANDALONE_GATEWAY_FILE)) {
    try {
      const g = JSON.parse(readFileSync(STANDALONE_GATEWAY_FILE, "utf8"));
      if (typeof g.addr === "string" && g.addr.includes(":")) {
        const [host, portStr] = g.addr.split(":");
        const port = Number(portStr);
        // Magpie runs on this PC: only loopback upstreams are used, whatever the file says.
        if ((host === "127.0.0.1" || host === "localhost") && Number.isInteger(port) && port > 0 && port < 65536) {
          candidates.push({ host: "127.0.0.1", port, source: "standalone-magpie" });
        }
      }
    } catch { /* ignore */ }
  }
  if (existsSync(EMBEDDED_RUNTIME_FILE)) {
    try {
      const r = JSON.parse(readFileSync(EMBEDDED_RUNTIME_FILE, "utf8"));
      const port = Number(r.gatewayPort);
      if (Number.isInteger(port) && port > 0 && port < 65536 && !candidates.some((c) => c.port === port)) {
        candidates.push({ host: "127.0.0.1", port, source: "xueness-embedded-magpie" });
      }
    } catch { /* ignore */ }
  }
  for (const fallback of [
    { host: "127.0.0.1", port: 3425, source: "default-standalone-port" },
    { host: "127.0.0.1", port: 43425, source: "default-embedded-port" },
  ]) {
    if (!candidates.some((c) => c.port === fallback.port)) candidates.push(fallback);
  }
  return candidates;
}

async function probeMagpie(host, port) {
  try {
    const res = await fetch(`http://${host}:${port}/`, { signal: AbortSignal.timeout(1500) });
    if (!res.ok) return null;
    const data = await res.json().catch(() => null);
    if (data && (data.name === "magpie" || Array.isArray(data.apis))) {
      return { alive: true, host, port, addr: `${host}:${port}`, version: typeof data.version === "string" ? data.version : null };
    }
  } catch { /* offline */ }
  return null;
}

let cachedUpstream = { expiresAt: 0, value: { alive: false, host: "127.0.0.1", port: 3425, addr: null, version: null, source: null } };

async function discoverUpstream(force = false) {
  const now = Date.now();
  if (!force && now < cachedUpstream.expiresAt) return cachedUpstream.value;
  const candidates = readCandidateUpstreams();
  for (const c of candidates) {
    const probed = await probeMagpie(c.host, c.port);
    if (probed) {
      const found = { ...probed, source: c.source };
      cachedUpstream = { expiresAt: now + 2000, value: found };
      return found;
    }
  }
  const miss = { alive: false, host: "127.0.0.1", port: candidates[0]?.port || 3425, addr: null, version: null, source: null };
  cachedUpstream = { expiresAt: now + 2000, value: miss };
  return miss;
}

/** CORS only for the app's own WebView origins; other browser pages get no CORS headers. */
function corsHeaders(req, extra = {}) {
  const origin = typeof req.headers.origin === "string" ? req.headers.origin : "";
  if (!APP_ORIGINS.has(origin)) return { ...extra };
  return {
    "Access-Control-Allow-Origin": origin,
    "Vary": "Origin",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, Content-Type, X-Relay-Key",
    "Access-Control-Max-Age": "600",
    ...extra,
  };
}

function sendJson(req, res, status, payload) {
  const body = Buffer.from(JSON.stringify(payload), "utf8");
  res.writeHead(status, corsHeaders(req, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": String(body.length),
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  }));
  res.end(body);
}

function safeEqual(a, b) {
  const bufA = Buffer.from(String(a), "utf8");
  const bufB = Buffer.from(String(b), "utf8");
  return bufA.length === bufB.length && timingSafeEqual(bufA, bufB);
}

function presentedKey(req) {
  const headerKey = typeof req.headers["x-relay-key"] === "string" ? req.headers["x-relay-key"].trim() : "";
  if (headerKey) return headerKey;
  const auth = typeof req.headers.authorization === "string" ? req.headers.authorization.trim() : "";
  return auth.toLowerCase().startsWith("bearer ") ? auth.slice(7).trim() : "";
}

/** Wrong-key counting per peer address. */
const authFailures = new Map();
function lockedOut(address) {
  const entry = authFailures.get(address);
  return !!entry && entry.lockedUntil > Date.now();
}
function noteAuth(address, ok) {
  if (ok) { authFailures.delete(address); return; }
  const now = Date.now();
  const entry = authFailures.get(address);
  const fresh = !entry || now - entry.firstAt > AUTH_WINDOW_MS;
  const next = fresh ? { firstAt: now, count: 1, lockedUntil: 0 } : { ...entry, count: entry.count + 1 };
  if (next.count >= AUTH_MAX_FAILURES) next.lockedUntil = now + AUTH_LOCK_MS;
  authFailures.set(address, next);
  if (authFailures.size > 1000) for (const [key, value] of authFailures) if (now - value.firstAt > AUTH_WINDOW_MS && value.lockedUntil < now) authFailures.delete(key);
}

/** The pairing page: only for this PC's own browser, addressed by its loopback name, never through a proxy. */
function pairRequestAllowed(req, port) {
  if (!isLoopbackRemote(req)) return false;
  const host = String(req.headers.host || "").toLowerCase();
  if (![`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`].includes(host)) return false;
  return !["x-forwarded-for", "x-forwarded-host", "forwarded", "x-real-ip"].some((name) => req.headers[name] !== undefined);
}

function readJsonDir(dirPath, budget) {
  if (!existsSync(dirPath)) return [];
  const items = [];
  for (const name of readdirSync(dirPath).filter((n) => n.endsWith(".json")).sort()) {
    try {
      const path = join(dirPath, name);
      const size = statSync(path).size;
      if (size > MAX_SEED_FILE_BYTES || budget.used + size > MAX_SEED_TOTAL_BYTES) { budget.skipped += 1; continue; }
      const obj = JSON.parse(readFileSync(path, "utf8"));
      if (obj && typeof obj === "object") { items.push(obj); budget.used += size; }
    } catch { /* skip corrupt */ }
  }
  return items;
}

function buildPairingString(cfg) {
  const { lanUrls, tailscaleUrls } = getNetworkUrls(cfg.port);
  const lan = lanUrls[0] || "";
  const ts = tailscaleUrls[0] || "";
  const params = new URLSearchParams({ ...(lan ? { lan } : {}), ...(ts ? { ts } : {}), key: cfg.accessKey });
  return { lan, ts, pairingString: `xueness-relay://v1?${params.toString()}`, lanUrls, tailscaleUrls };
}

function escapeHtml(str) {
  return String(str).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function renderPairHtml(cfg, upstream) {
  const info = buildPairingString(cfg);
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>Xueness 安卓手机配对信息</title>
<style>
  body { font-family: system-ui, -apple-system, sans-serif; background: #0f1115; color: #f1f5f9; margin: 0; padding: 32px 16px; }
  .card { max-width: 680px; margin: 0 auto; background: #181c24; border: 1px solid #2b313f; border-radius: 14px; padding: 24px; }
  h1 { margin: 0 0 8px; font-size: 20px; }
  .muted { color: #94a3b8; font-size: 13px; margin-bottom: 18px; }
  .row { margin: 14px 0; }
  label { display: block; font-size: 12px; color: #94a3b8; margin-bottom: 6px; }
  code, pre { display: block; background: #0b0d11; border: 1px solid #2b313f; border-radius: 8px; padding: 10px 12px; font-family: ui-monospace, monospace; font-size: 13px; word-break: break-all; color: #e2e8f0; margin: 0; }
  button { margin-top: 8px; padding: 8px 14px; border: 0; border-radius: 8px; background: #3b82f6; color: #fff; font-weight: 600; cursor: pointer; }
  button:hover { background: #2563eb; }
  .ok { color: #4ade80; } .bad { color: #f87171; }
</style>
</head>
<body>
<div class="card">
  <h1>Xueness 酒馆手机端配对面板</h1>
  <p class="muted">本页只在本机浏览器用 127.0.0.1 或 localhost 打开时显示。上游 Magpie 状态：<strong class="${upstream.alive ? "ok" : "bad"}">${upstream.alive ? `在线 (v${escapeHtml(upstream.version || "?")})` : "离线（请先启动 Magpie）"}</strong></p>
  <div class="row"><label>一键配对码（复制到手机 App「设置 → 粘贴配对码」）</label><pre id="pair">${escapeHtml(info.pairingString)}</pre><button onclick="copyEl('pair')">复制一键配对码</button></div>
  <div class="row"><label>局域网地址（LAN Wi-Fi）</label><code>${escapeHtml(info.lan || "未检测到局域网地址")}</code></div>
  <div class="row"><label>Tailscale 地址（外网 4G/5G 远程，流量经 Tailscale 加密）</label><code>${escapeHtml(info.ts || "未检测到活跃的 Tailscale 网卡，开启 Tailscale 后刷新即可")}</code></div>
  <div class="row"><label>访问密钥（Access Key）</label><code id="key">${escapeHtml(cfg.accessKey)}</code><button onclick="copyEl('key')">复制密钥</button></div>
</div>
<script>
async function copyEl(id) {
  const text = document.getElementById(id).innerText;
  await navigator.clipboard.writeText(text);
  alert("已复制");
}
</script>
</body>
</html>`;
}

function proxyToMagpie(req, res, upstream, path) {
  const headers = {};
  for (const [k, v] of Object.entries(req.headers)) {
    if (FORWARD_HEADERS.has(k.toLowerCase()) && v !== undefined) headers[k] = v;
  }
  headers.host = `${upstream.host}:${upstream.port}`;
  headers.authorization = "Bearer magpie";

  const chunks = [];
  let received = 0, tooLarge = false;
  req.on("data", (c) => {
    if (tooLarge) return;
    received += c.length;
    if (received > MAX_BODY_BYTES) {
      tooLarge = true;
      sendJson(req, res, 413, { error: "request_too_large", message: `请求超过 ${MAX_BODY_BYTES / 1024 / 1024} MB` });
      req.destroy();
      return;
    }
    chunks.push(c);
  });
  req.on("error", () => {
    if (!res.headersSent) sendJson(req, res, 400, { error: "bad_request_body" });
  });
  req.on("end", () => {
    if (tooLarge) return;
    const bodyBuf = chunks.length ? Buffer.concat(chunks) : null;
    if (bodyBuf && bodyBuf.length > 0) headers["content-length"] = String(bodyBuf.length);

    const upstreamReq = http.request({ hostname: upstream.host, port: upstream.port, path, method: req.method, headers }, (upstreamRes) => {
      upstreamRes.socket?.setNoDelay?.(true);
      res.socket?.setNoDelay?.(true);
      const outHeaders = corsHeaders(req, { "X-Accel-Buffering": "no", "Cache-Control": "no-cache" });
      for (const [k, v] of Object.entries(upstreamRes.headers)) {
        const lower = k.toLowerCase();
        if (lower.startsWith("access-control-") || lower === "transfer-encoding" || lower === "connection" || lower === "set-cookie") continue;
        if (v !== undefined) outHeaders[k] = v;
      }
      res.writeHead(upstreamRes.statusCode || 502, outHeaders);
      if (typeof res.flushHeaders === "function") res.flushHeaders();
      upstreamRes.on("data", (chunk) => { res.write(chunk); });
      upstreamRes.on("end", () => { res.end(); });
      upstreamRes.on("error", (err) => {
        if (!res.writableEnded) res.end();
        console.error("[relay] upstream stream error:", err.message);
      });
    });

    upstreamReq.on("socket", (sock) => sock.setNoDelay(true));
    upstreamReq.setTimeout(420_000, () => { upstreamReq.destroy(new Error("upstream_timeout")); });
    upstreamReq.on("error", (err) => {
      console.error("[relay] upstream error:", err.message);
      if (!res.headersSent) sendJson(req, res, 502, { error: "magpie_upstream_error", message: "电脑端 Magpie 网关没有正常响应" });
      else if (!res.writableEnded) res.end();
    });

    // Only abort upstream if the downstream response closes before finishing.
    res.on("close", () => { if (!res.writableEnded) upstreamReq.destroy(); });

    if (bodyBuf && bodyBuf.length > 0) upstreamReq.write(bodyBuf);
    upstreamReq.end();
  });
}

/** A raw request target that could escape the intended path once a server normalises it. */
function suspiciousTarget(raw) {
  const target = String(raw || "");
  return /\.\.|%2e|%2f|%5c|\\/i.test(target) || /^\/\//.test(target) || /\/\//.test(target.split("?")[0]);
}

async function main() {
  const cli = parseArgs(process.argv.slice(2));
  const cfg = loadOrInitConfig(cli);

  const server = http.createServer(async (req, res) => {
    const peer = req.socket?.remoteAddress || "";
    if (!isAllowedPeer(peer)) {
      res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8", "Connection": "close" });
      res.end("forbidden");
      req.socket?.destroy();
      return;
    }
    req.socket?.setNoDelay?.(true);
    res.socket?.setNoDelay?.(true);

    if (req.method === "OPTIONS") {
      res.writeHead(204, corsHeaders(req));
      res.end();
      return;
    }
    if (suspiciousTarget(req.url)) {
      sendJson(req, res, 400, { error: "bad_path" });
      return;
    }

    const urlObj = new URL(req.url || "/", "http://127.0.0.1");
    const pathname = urlObj.pathname;
    const key = presentedKey(req);
    const authorized = !!key && !lockedOut(peer) && safeEqual(key, cfg.accessKey);

    if (req.method === "GET" && pathname === "/health") {
      const upstream = await discoverUpstream();
      // Without the key: only enough to tell the app it found the relay. With it: the details.
      if (!authorized) {
        sendJson(req, res, 200, { ok: true, service: "xueness-magpie-relay", version: VERSION, upstream: { alive: upstream.alive, addr: null, version: null } });
        return;
      }
      const { lanUrls, tailscaleUrls } = getNetworkUrls(cfg.port);
      sendJson(req, res, 200, {
        ok: true, service: "xueness-magpie-relay", version: VERSION,
        upstream: { alive: upstream.alive, addr: upstream.addr, version: upstream.version, source: upstream.source },
        listen: { port: cfg.port, lanUrls, tailscaleUrls },
      });
      return;
    }

    if (req.method === "GET" && pathname === "/pair") {
      if (!pairRequestAllowed(req, cfg.port)) {
        sendJson(req, res, 403, { error: "pair_page_local_only" });
        return;
      }
      const upstream = await discoverUpstream(true);
      const html = Buffer.from(renderPairHtml(cfg, upstream), "utf8");
      res.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Content-Length": String(html.length),
        "Cache-Control": "no-store",
        "X-Frame-Options": "DENY",
        "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "no-referrer",
        "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; frame-ancestors 'none'",
      });
      res.end(html);
      return;
    }

    if (pathname.startsWith("/v1/") || pathname.startsWith("/api/")) {
      if (lockedOut(peer)) {
        sendJson(req, res, 429, { error: "too_many_attempts", message: "密钥错误次数过多，请 10 分钟后再试" });
        return;
      }
      if (!authorized) {
        noteAuth(peer, false);
        sendJson(req, res, 401, { error: "unauthorized", message: "Invalid or missing relay key" });
        return;
      }
      noteAuth(peer, true);

      if (req.method === "GET" && pathname === "/api/seed-bundle") {
        const dir = cfg.tavernDataDir || DEFAULT_TAVERN_DIR;
        const budget = { used: 0, skipped: 0 };
        const characters = readJsonDir(join(dir, "characters"), budget);
        const worldbooks = readJsonDir(join(dir, "worldbooks"), budget);
        const presets = readJsonDir(join(dir, "presets"), budget);
        const personas = readJsonDir(join(dir, "personas"), budget);
        sendJson(req, res, 200, {
          ok: true,
          generatedAt: new Date().toISOString(),
          counts: { characters: characters.length, worldbooks: worldbooks.length, presets: presets.length, personas: personas.length, skipped: budget.skipped },
          characters, worldbooks, presets, personas,
        });
        return;
      }

      if (FORWARDED.has(`${req.method} ${pathname}`)) {
        const upstream = await discoverUpstream();
        if (!upstream.alive) {
          sendJson(req, res, 503, { error: "magpie_offline", message: "PC 端 Magpie 网关当前未启动（未检测到 3425 / 43425 端口）" });
          return;
        }
        proxyToMagpie(req, res, upstream, pathname);
        return;
      }
    }

    sendJson(req, res, 404, { error: "not_found" });
  });
  server.headersTimeout = 30_000;
  server.requestTimeout = 0; // streamed replies can run for minutes; the upstream request has its own timeout

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(cfg.port, cfg.host, resolve);
  });

  const upstream = await discoverUpstream(true);
  const info = buildPairingString(cfg);

  console.log("============================================================");
  console.log("  Xueness 安卓手机端 · Magpie 模型中继服务已启动");
  console.log("============================================================");
  console.log(`监听地址     : http://${cfg.host}:${cfg.port}（只接受本机、局域网和 Tailscale 的连接）`);
  console.log(`局域网地址   : ${info.lanUrls.join(" , ") || "未检测到"}`);
  console.log(`Tailscale地址: ${info.tailscaleUrls.join(" , ") || "未检测到（开启 Tailscale 后自动识别 100.x.x.x）"}`);
  console.log(`访问密钥 Key : ${cfg.accessKey}`);
  if (!/^xn-[0-9a-f]{8}(?:-[0-9a-f]{8}){3}$/.test(cfg.accessKey)) {
    console.log("提示         : 当前密钥不是本版自动生成的 128 位密钥。运行时加 --rotate-key 可换成新密钥（手机需重新配对）。");
  }
  console.log(`上游 Magpie  : ${upstream.alive ? `在线 -> http://${upstream.addr} (v${upstream.version || "?"})` : "离线，请确认电脑 Magpie 已运行"}`);
  console.log(`本机配对页面 : http://127.0.0.1:${cfg.port}/pair`);
  console.log(`一键配对串   : ${info.pairingString}`);
  console.log("提示         : 流量是未加密的 HTTP，只在自己的局域网或 Tailscale 上使用，不要在公共 Wi-Fi 上开放。");
  console.log("============================================================");
}

main().catch((err) => {
  console.error("[relay] Fatal error:", err);
  process.exit(1);
});
