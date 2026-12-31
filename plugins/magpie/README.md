# Magpie 模型网关 · `magpie`

Xueness 的可下载官方插件。它不改写 magpie：包里是 [yetone/magpie](https://github.com/yetone/magpie)（MIT，Copyright (c) 2026 yetone）发布页 [yetone/magpie-releases](https://github.com/yetone/magpie-releases) 的**原版命令行程序**（`magpie-cli-<os>-<arch>`，按平台各一个包），外加一层 Xueness 适配：

- 后端（`backend/src`）在用户启用插件后按需启动 `magpie serve --web=127.0.0.1:<网页端口>`，数据放在 Xueness 状态目录的 `magpie/` 下（`XDG_CONFIG_HOME`/`XDG_CACHE_HOME` 指向这里），固定自己的网关端口与网页密钥，关闭遥测（`DO_NOT_TRACK=1`、`MAGPIE_NO_STATS=1`）；禁用或卸载插件时通过 `POST /api/window/quit` 正常退出，超时再结束进程。
- **跟随官方更新（1.3 起）**：包里那份程序的摘要是固定的，永不改动。插件每天检查一次官方稳定版（magpie 自己的 `stable` 通道，每周一版，紧急修复即时），用 magpie 自带的 `magpie update` 在副本上更新，由它核对 ed25519 签名、SHA-256 与 GitHub 构建证明并先试启动；新版放在 `<状态目录>/magpie/bin/<版本>/`，下次启动 magpie 时换上，启动不了就标记并退回上一版。可在面板关闭。
- **本机已经装了 magpie（1.3 起）**：没有选过、也没用过自带的那份时，如果本机的 magpie 正在运行，插件直接使用它的网关（端口取自它的 `settings.json`，只读），不另开一份；它的启动、关闭、更新和配置都不归 Xueness 管。面板里随时可以改选。两份同时运行且都开着「账号发现」时会提示：两边会各自读取同一批订阅登录、各算各的额度。
- 请求以 `magpie-xueness` 为密钥，magpie 的用量页会把它们记在 `xueness` 名下。
- magpie 的模型与路由组经它的 OpenAI 兼容网关进入 Xueness 的会话模型选择，并在「模型设置」里以只读的「Magpie 模型网关」分组列出（可设为当前运行所用模型，或跳到本插件管理）。
- 界面（`frontend/`）只做适配，不另做一套管理界面。顶部把网关画成一只棱镜：请求从左边进来，按供应商分成几条线，标着模型数和今天的请求；用量只在 magpie 已经运行时读取，不会为了显示数字去启动它。启动、停止、网关地址与最近输出也在这里。下面三个视图：
  - magpie 正在处理的请求是棱镜里的光子：白光进去，按供应商变成那条线的颜色，等回答时停在线的尽头，答完再回来（对应 magpie 自己页面上飞去飞回的喜鹊）。每一颗都是 `GET /flights` 给出的真实请求，面板不在眼前时不去问；
  - 「在 Xueness 中使用」列出模型与路由组，点一条线只看那一家，可设为会话所用模型；
  - 「Magpie 控制台」把 magpie 原版网页控制台内嵌进来（供应商、密钥、登录账号、路由组、额度与用量都在那里管理，也可在系统浏览器中打开）；
  - 「程序与更新」选择用哪一份 magpie，开关「跟随官方稳定版」与「账号发现」，也可以立即检查更新。

The original magpie CLI binary is bundled unmodified (one package per platform); the version and the SHA-256 of every binary are pinned in `backend/upstream.json`. `scripts/build.ts` reads the binaries from a local folder (`--bin-dir`), checks them against those digests and never downloads anything.

## Xueness 接口约定 · Route contract

All routes live under `/api/magpie` in the Xueness server, are only served while the plugin is enabled and installed (otherwise `403 {error, plugin: "magpie"}`), and answer JSON. The adapter talks to magpie from the backend only: magpie's page key and port never reach the browser, except through `GET /console`, which the panel asks for only while magpie is running and the user has its console view or the open-in-browser button in front of them (the embedded console is an iframe on that address). The provider, account, routing-group and usage routes below stay part of the contract for scripts and tests; the 1.1 panel leaves that management to magpie's own console. Field values that magpie does not report are `null`, never invented.

Routes marked *(starts)* start magpie on demand when it is stopped; the others never start it.

### Process

| Method & path | Body | Answer |
|---|---|---|
| `GET /status` | – | `Status` |
| `POST /start` | – | `Status` (waits until ready, at most 60 s) |
| `POST /stop` | – | `Status` |
| `POST /restart` | – | `Status` |
| `POST /settings` | `{accountDiscovery?: boolean, source?: "own" \| "system", autoUpdate?: boolean, update?: "check" \| "install"}` | `Status` (saved as magpie's own Settings › Privacy › Subscription accounts; a running magpie applies it without a restart) |
| `GET /console` *(starts)* | – | `{url}`: magpie's own web console, `http://127.0.0.1:<webPort>/?k=<key>` |

```ts
type Status = {
  state: "stopped" | "starting" | "running" | "stopping" | "failed";
  version: string | null;          // reported by the running magpie
  bundledVersion: string;          // from upstream.json, e.g. "0.1.4685"
  gatewayUrl: string;              // "http://127.0.0.1:<port>/v1" (also while stopped)
  pid: number | null;
  startedAt: string | null;        // ISO time
  accountDiscovery: boolean;       // magpie's own setting (`magpie accounts discovery`); false also refuses subscription sign-ins
  error: string | null;            // last start/stop failure, user-readable
  log: string[];                   // last ≤ 40 lines of magpie's stdout/stderr, secrets not included
  source: "own" | "system";        // the plugin's copy, or the magpie installed on this computer
  system: { running: boolean; installed: boolean; version: string | null };
  update: { available: string | null; checkedAt: string | null; updating: boolean; auto: boolean; error: string | null; programVersion: string };
};
```

### Overview

`GET /overview` *(starts)* → `{status: Status, counts: {providers, keys, accounts, models, groups}, quotas: Quota[], usage: UsageTotals | null}` — one call for the dashboard tab.

### Providers and API keys

| Method & path | Body | Answer |
|---|---|---|
| `GET /providers` *(starts)* | – | `{providers: Provider[]}` |
| `GET /presets` *(starts)* | – | `{presets: Preset[]}` (API-key presets magpie knows) |
| `POST /providers` *(starts)* | `{preset?: string, name?: string, baseUrl?: string, protocol?: "openai" \| "anthropic" \| "gemini", apiKey?: string}` | `{provider: Provider}` |
| `POST /providers/:id/:action` *(starts)* | `{}` | `{ok: true, provider: Provider \| null, message?: string}`; `action` ∈ `enable`, `disable`, `delete`, `test`, `refresh-models` |
| `POST /providers/:id/keys` *(starts)* | `{apiKey: string, label?: string}` | `{provider: Provider}` |
| `DELETE /providers/:id/keys/:keyId` *(starts)* | – | `{provider: Provider}` |

```ts
type Provider = {
  id: string; name: string;
  kind: "key" | "subscription" | "local" | "plugin";
  enabled: boolean;
  baseUrl: string | null; protocol: string | null;
  keys: { id: string; label: string; masked: string; enabled: boolean }[];   // never the secret
  models: number | null;                                                       // count magpie lists
  balance: string | null;                                                      // e.g. "$12.30", when magpie reports it
};
type Flight = { id: string; agent: string | null; model: string | null; provider: string | null; phase: string | null; ms: number };   // provider is null until magpie has chosen one
type Preset = { id: string; name: string; protocol: string | null; baseUrl: string | null; needsKey: boolean };
```

### Sign-in accounts and quotas

| Method & path | Body | Answer |
|---|---|---|
| `GET /accounts` *(starts)* | – | `{accounts: Account[], discovery: boolean}` |
| `POST /accounts/:id/:action` *(starts)* | `{}` | `{accounts: Account[]}`; `action` ∈ `enable`, `disable`, `forget`, `switch` |
| `GET /signin/agents` *(starts)* | – | `{agents: {id: string, name: string}[]}` (subscriptions magpie can sign in to directly) |
| `POST /signin` *(starts)* | `{agent: string}` | `SignIn` |
| `GET /signin/:id` *(starts)* | – | `SignIn` |
| `POST /signin/:id/cancel` *(starts)* | – | `SignIn` |
| `POST /signin/:id/callback` *(starts)* | `{url: string}` | `SignIn` (finish by pasting the address the browser ended on) |
| `GET /quotas` *(starts)* | – | `{quotas: Quota[]}` |

```ts
type Account = {
  id: string; agent: string; provider: string;
  label: string;                  // display name / masked e-mail, as magpie shows it
  plan: string | null; enabled: boolean; active: boolean;
  windows: QuotaWindow[];
};
type QuotaWindow = { name: string; usedPercent: number | null; resetsAt: string | null };
type Quota = { provider: string; account: string; plan: string | null; windows: QuotaWindow[] };
type SignIn = {
  id: string; agent: string;
  state: "installing" | "waiting" | "done" | "failed" | "canceled";
  url: string | null; code: string | null;          // open url; show code for device flows
  pasteCallback: boolean;                           // the UI should offer "paste the final address"
  error: string | null;
};
```

### Routing groups

| Method & path | Body | Answer |
|---|---|---|
| `GET /groups` *(starts)* | – | `{groups: Group[]}` |
| `POST /groups` *(starts)* | `{name: string, mode: GroupMode, members: string[]}` | `{group: Group}` |
| `POST /groups/:id` *(starts)* | `{name?, mode?, members?, enabled?}` | `{group: Group}` |
| `DELETE /groups/:id` *(starts)* | – | `{ok: true}` |

```ts
type GroupMode = "smart" | "order" | "rotate" | "usage" | "pace";
type Group = { id: string; name: string; mode: GroupMode; enabled: boolean; members: { model: string; account: string | null }[] };
```

### Models and usage

| Method & path | Answer |
|---|---|
| `GET /models` *(starts)* | `{models: Model[]}` — also refreshes the list the composer shows |
| `GET /usage?period=today\|week\|month` *(starts)* | `UsageReport` |
| `GET /flights` | `{supported: boolean, flights: Flight[]}`: the requests magpie is working on, from its own `/v1/magpie/concurrency`. Never starts it, asks no provider. `supported` is false for a magpie that cannot say it |

```ts
type Model = { id: string; name: string; provider: string | null; group: boolean; contextWindow: number | null;
  profileId: string };   // the composer id ("magpie.<slug>.<hash8>"), what "use in conversation" selects
type UsageTotals = { requests: number; inputTokens: number; outputTokens: number; cost: number | null; currency: string | null };
type UsageReport = { period: string; totals: UsageTotals; byModel: (UsageTotals & { model: string })[]; byAccount: (UsageTotals & { account: string })[] };
```

Errors: `400 {error}` for a bad body, `404 {error}` for an unknown id, `502 {error, detail?}` when magpie refuses or answers unexpectedly, `503 {error}` when magpie cannot start. `error` is a short user-readable sentence (Chinese is fine; the UI passes it through `t()`).

## Composer models

The adapter keeps the last `/v1/models` answer in `<state>/magpie/models.json` and publishes each entry as an account-backed profile: `id: Model.profileId` (Xueness profile ids allow only `[A-Za-z0-9._-]{1,64}`, so it is `magpie.` + a slug of magpie's id + `.` + the first 8 hex of its SHA-256), `model: <magpie's real id>`, `source: "subscription"`, `subscriptionId: "magpie"`, base URL the gateway, standard runtime only. Choosing one starts magpie on first use. Routing groups are listed first.

## 许可 · License

magpie: MIT, Copyright (c) 2026 yetone — `backend/assets/LICENSE-magpie.txt` ships in every package. This adapter: Apache-2.0, like the rest of this repository.
