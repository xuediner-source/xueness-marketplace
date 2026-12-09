/**
 * Google Colab model presets (the ranked picks of model-picks.ts) and safe loopback-only Python launchers.
 *
 * Security invariants:
 * - Every remote server binds strictly to `127.0.0.1:<remotePort>`.
 * - All parameters are validated and serialized via JSON literals (zero shell/IPython interpolation).
 * - Never embeds `HF_TOKEN` or `--api-key` into `colab exec` code or `--env`
 *   (preventing google-colab-cli `execution.py:349` JSONL history leakage).
 */
import { COLAB_PICKS } from "./model-picks.ts";
import {
  MAX_DEPLOY_CONTEXT, MIN_DEPLOY_CONTEXT, validateEngine, validateModelId, validatePort,
  type ColabEngine, type ColabGpu, type ColabModelPick, type ColabPreset,
} from "./types.ts";

export const REMOTE_HF_TOKEN_PATH = "/tmp/.xn_hf_token";

/**
 * The prebuilt llama.cpp server, pinned by release tag and SHA-256. ggml-org publishes no Linux CUDA
 * build (its CPU build would silently leave the GPU idle); PrismML's fork of llama.cpp (upstream b12335
 * plus the ternary kernels Bonsai needs) does. Its CUDA 12.8 build runs on Colab's driver with the
 * CUDA 12 runtime libraries Colab ships for PyTorch, installed from pip when missing.
 */
export const LLAMA_BUILD = {
  repo: "PrismML-Eng/llama.cpp",
  tag: "prism-b12335-2a9effa",
  cuda: {
    name: "llama-prism-b12335-2a9effa-bin-linux-cuda-12.8-x64.tar.gz",
    sha256: "112a934ac4e381aabce56d2a3e1dbec1c98cf9ce6f1b1a24a7fb1297af29cfe8",
    libs: ["libcudart.so.12", "libcublas.so.12", "libcublasLt.so.12"],
    pip: ["nvidia-cuda-runtime-cu12", "nvidia-cublas-cu12"],
  },
  cpu: {
    name: "llama-prism-b12335-2a9effa-bin-ubuntu-x64.tar.gz",
    sha256: "69f290439cd48e3cc567f96cc23d3c780a51f7bc3b4288db515cb8a6a9f7ef40",
    libs: [],
    pip: [],
  },
} as const;

/**
 * The Strata Terminal, pinned to one release: its installer is checked against the SHA-256 GitHub
 * records for it, then installs the Terminal and verifies the release's signed feed; `strata launch`
 * fetches the engine and the model from that same feed. Strata is MIT-licensed (Niko1221/Strata).
 */
export const STRATA_BUILD = {
  version: "0.2.29",
  feed: "https://github.com/Niko1221/Strata/releases/download/v0.2.29",
  installer: "install.sh",
  installerSha256: "d67f9fb21904dad2f19909452e67b79ba7f0fc93454b9447c3a02b91fc0002e4",
  family: "qwen4-35b-a3b",
  builds: ["compact", "balanced", "ultra"],
} as const;

const gb = (bytes: number): string => `${(bytes / 1e9).toFixed(1)} GB`;
const kTokens = (n: number): string => `${Math.round(n / 1024)}K`;

/** A ranked pick as a deploy preset; its flags come from the generated table, never from user input. */
function presetOf(p: ColabModelPick): ColabPreset {
  const where = p.placement === "resident" ? "全部在显卡" : `${p.spillGiB} GiB 专家放内存`;
  const whereEn = p.placement === "resident" ? "all on the card" : `${p.spillGiB} GiB of experts in RAM`;
  return {
    id: p.id, title: p.title, titleEn: p.titleEn,
    subtitle: `${kTokens(p.contextWindow)} 上下文 · ${where} · 下载 ${gb(p.downloadBytes)}`,
    subtitleEn: `${kTokens(p.contextWindow)} context · ${whereEn} · ${gb(p.downloadBytes)} download`,
    engine: p.engine, model: p.model, gpu: p.gpu, highMem: p.highMem, remotePort: p.remotePort, contextWindow: p.contextWindow,
    badge: p.rank === 1 ? "推荐" : `第 ${p.rank}`, badgeEn: p.rank === 1 ? "Recommended" : `#${p.rank}`,
    ...(p.serverArgs.length ? { serverArgs: p.serverArgs } : {}),
    pick: p,
  };
}

export const PRESETS: readonly ColabPreset[] = COLAB_PICKS.map(presetOf);

/** Preset ids Colab 2.0 published that still name the same deployment. The retired Qwen2.5 ones are gone. */
const LEGACY_PRESET_IDS: Readonly<Record<string, string>> = { "llama-bonsai25-27b-t4": "t4-llama-bonsai25-27b-ptq1-0" };

export function findPreset(id: string): ColabPreset | null {
  const current = Object.hasOwn(LEGACY_PRESET_IDS, id) ? LEGACY_PRESET_IDS[id]! : id;
  return PRESETS.find((item) => item.id === current) ?? null;
}

export interface LauncherParams {
  engine: ColabEngine;
  model: string;
  remotePort: number;
  contextWindow: number;
  gpu?: ColabGpu | null;
  hasRemoteHfTokenFile?: boolean;
  /** A curated preset's extra server flags (llama and strata); never taken from user input. */
  serverArgs?: readonly string[];
}

/**
 * Shared Python helper embedded at the top of each launcher script:
 * - Reads an optional ephemeral `0600` HF token file staged over SSH (never inline in exec code),
 *   then immediately deletes it after loading into child env.
 * - Probes local `127.0.0.1:<port>` HTTP readiness cleanly.
 */
function commonPythonPrelude(params: {
  model: string;
  remotePort: number;
  contextWindow: number;
  gpu: string | null;
  useTokenFile: boolean;
  serverArgs: readonly string[];
}): string {
  const cfg = JSON.stringify({
    model: params.model,
    port: params.remotePort,
    ctx: params.contextWindow,
    gpu: params.gpu ?? "",
    tokenFile: params.useTokenFile ? REMOTE_HF_TOKEN_PATH : "",
    serverArgs: params.serverArgs,
  });
  return [
    "import json, os, shutil, subprocess, sys, time, urllib.request",
    `CFG = json.loads(${JSON.stringify(cfg)})`,
    "PORT = int(CFG['port'])",
    "MODEL = str(CFG['model'])",
    "CTX = int(CFG['ctx'])",
    "GPU = str(CFG['gpu']).upper()",
    "TOKEN_FILE = str(CFG['tokenFile'])",
    "SERVER_ARGS = [str(item) for item in CFG['serverArgs']]",
    "",
    "def load_env():",
    "    env = os.environ.copy()",
    "    if TOKEN_FILE and os.path.isfile(TOKEN_FILE):",
    "        try:",
    "            with open(TOKEN_FILE, 'r', encoding='utf-8') as fh:",
    "                tok = fh.read().strip()",
    "            if tok:",
    "                env['HF_TOKEN'] = tok",
    "                env['HUGGING_FACE_HUB_TOKEN'] = tok",
    "        finally:",
    "            try: os.unlink(TOKEN_FILE)",
    "            except OSError: pass",
    "    return env",
    "",
    "def probe_http(path, timeout=3.0):",
    "    url = f'http://127.0.0.1:{PORT}{path}'",
    "    try:",
    "        with urllib.request.urlopen(url, timeout=timeout) as resp:",
    "            return resp.status == 200",
    "    except Exception:",
    "        return False",
    "",
    "def tail_log(path, lines=30):",
    "    if not os.path.isfile(path): return ''",
    "    try:",
    "        with open(path, 'r', encoding='utf-8', errors='replace') as fh:",
    "            return ''.join(fh.readlines()[-lines:])",
    "    except Exception:",
    "        return ''",
    "",
  ].join("\n");
}

function buildOllamaScript(prelude: string): string {
  return [
    prelude,
    "LOG = '/content/xueness-ollama.log'",
    "env = load_env()",
    "env['OLLAMA_HOST'] = f'127.0.0.1:{PORT}'",
    "env['OLLAMA_KEEP_ALIVE'] = '30m'",
    "env['OLLAMA_CONTEXT_LENGTH'] = str(CTX)",
    "if not shutil.which('ollama'):",
    "    print('Installing Ollama...', flush=True)",
    "    subprocess.run(['sh', '-c', 'curl -fsSL https://ollama.com/install.sh | sh'], check=True, env=env)",
    "if not probe_http('/api/tags'):",
    "    with open(LOG, 'ab') as logf:",
    "        subprocess.Popen(['ollama', 'serve'], env=env, stdin=subprocess.DEVNULL, stdout=logf, stderr=logf, start_new_session=True)",
    "    deadline = time.time() + 60",
    "    while time.time() < deadline:",
    "        if probe_http('/api/tags'): break",
    "        time.sleep(1.0)",
    "    if not probe_http('/api/tags'):",
    "        raise SystemExit('Ollama failed to start on 127.0.0.1:' + str(PORT) + '\\n' + tail_log(LOG))",
    "print(f'Pulling Ollama model {MODEL}...', flush=True)",
    "subprocess.run(['ollama', 'pull', MODEL], check=True, env=env)",
    "if not probe_http('/v1/models'):",
    "    raise SystemExit('Ollama /v1/models check failed\\n' + tail_log(LOG))",
    "print('XUENESS_COLAB_READY', flush=True)",
    "",
  ].join("\n");
}

function buildVllmScript(prelude: string): string {
  return [
    prelude,
    "LOG = '/content/xueness-vllm.log'",
    "env = load_env()",
    "try:",
    "    import vllm  # noqa: F401",
    "except Exception:",
    "    print('Installing vLLM...', flush=True)",
    "    installer = ['uv', 'pip', 'install', '--system', 'vllm'] if shutil.which('uv') else [sys.executable, '-m', 'pip', 'install', '-q', 'vllm']",
    "    subprocess.run(installer, check=True, env=env)",
    "if not probe_http('/v1/models'):",
    "    cmd = [sys.executable, '-m', 'vllm.entrypoints.openai.api_server', '--host', '127.0.0.1', '--port', str(PORT), '--model', MODEL, '--max-model-len', str(min(CTX, 32768))]",
    "    if GPU == 'T4':",
    "        cmd.extend(['--dtype', 'half', '--enforce-eager'])",
    "    with open(LOG, 'wb') as logf:",
    "        proc = subprocess.Popen(cmd, env=env, stdin=subprocess.DEVNULL, stdout=logf, stderr=logf, start_new_session=True)",
    "    deadline = time.time() + 420",
    "    while time.time() < deadline:",
    "        if proc.poll() is not None:",
    "            raise SystemExit('vLLM exited early (' + str(proc.returncode) + ')\\n' + tail_log(LOG))",
    "        if probe_http('/v1/models'): break",
    "        time.sleep(2.0)",
    "    if not probe_http('/v1/models'):",
    "        raise SystemExit('vLLM readiness timeout\\n' + tail_log(LOG))",
    "print('XUENESS_COLAB_READY', flush=True)",
    "",
  ].join("\n");
}

function buildLlamaScript(prelude: string): string {
  return [
    prelude,
    "import glob, hashlib, site, tarfile",
    `BUILD = json.loads(${JSON.stringify(JSON.stringify(LLAMA_BUILD))})`,
    "LOG = '/content/xueness-llama.log'",
    "env = load_env()",
    "has_cuda = shutil.which('nvidia-smi') is not None",
    "variant = 'cuda' if has_cuda else 'cpu'",
    "asset = BUILD[variant]",
    "bin_dir = os.path.join('/content/xueness-llama-bin', BUILD['tag'], variant)",
    "def find_llama():",
    "    for hit in glob.glob(bin_dir + '/**/llama-server', recursive=True):",
    "        if os.path.isfile(hit): return hit",
    "    return None",
    "binary = find_llama()",
    "if not binary:",
    "    print('Downloading llama-server ' + BUILD['tag'] + ' (' + variant + ')...', flush=True)",
    "    os.makedirs(bin_dir, exist_ok=True)",
    "    archive = os.path.join(bin_dir, 'llama.tar.gz')",
    "    url = 'https://github.com/' + BUILD['repo'] + '/releases/download/' + BUILD['tag'] + '/' + asset['name']",
    "    digest = hashlib.sha256()",
    "    with urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': 'xueness-colab'}), timeout=60) as resp, open(archive, 'wb') as out:",
    "        while True:",
    "            chunk = resp.read(1 << 20)",
    "            if not chunk: break",
    "            digest.update(chunk)",
    "            out.write(chunk)",
    "    if digest.hexdigest() != asset['sha256']:",
    "        os.unlink(archive)",
    "        raise SystemExit('llama-server download does not match its pinned SHA-256: ' + asset['name'])",
    "    with tarfile.open(archive, 'r:gz') as tf: tf.extractall(bin_dir, filter='data')",
    "    os.unlink(archive)",
    "    binary = find_llama()",
    "    if not binary:",
    "        raise SystemExit('llama-server binary not found after extraction')",
    "os.chmod(binary, 0o755)",
    "bin_parent = os.path.dirname(binary)",
    "def cuda_lib_dirs():",
    "    bases = [b for b in [*site.getsitepackages(), site.getusersitepackages(), *sys.path] if b and os.path.isdir(os.path.join(b, 'nvidia'))]",
    "    found = {}",
    "    for base in bases:",
    "        for lib in asset['libs']:",
    "            for hit in glob.glob(os.path.join(base, 'nvidia', '*', 'lib', lib)):",
    "                found.setdefault(lib, os.path.dirname(hit))",
    "    return found",
    "lib_dirs = []",
    "if asset['libs']:",
    "    found = cuda_lib_dirs()",
    "    if len(found) < len(asset['libs']):",
    "        print('Installing CUDA runtime libraries...', flush=True)",
    "        subprocess.run([sys.executable, '-m', 'pip', 'install', '-q', *asset['pip']], check=True, env=env)",
    "        found = cuda_lib_dirs()",
    "    missing = [lib for lib in asset['libs'] if lib not in found]",
    "    if missing:",
    "        raise SystemExit('CUDA runtime libraries not found: ' + ', '.join(missing))",
    "    lib_dirs = list(dict.fromkeys(found.values()))",
    "env['LD_LIBRARY_PATH'] = ':'.join([bin_parent, *lib_dirs, *([env['LD_LIBRARY_PATH']] if env.get('LD_LIBRARY_PATH') else [])])",
    "unresolved = set()",
    "for target in [binary, *glob.glob(os.path.join(bin_parent, 'libggml-cuda.so'))]:",
    "    listing = subprocess.run(['ldd', target], env=env, capture_output=True, text=True).stdout",
    "    unresolved.update(line.strip() for line in listing.splitlines() if 'not found' in line)",
    "if unresolved:",
    "    raise SystemExit('llama-server is missing shared libraries:\\n' + '\\n'.join(sorted(unresolved)))",
    // A model is a runtime path, a Hugging Face `owner/repo/file.gguf`, a path under /content, or a `-hf` spec.
    "parts = MODEL.split('/')",
    "if '..' in parts or '' in parts[1:]:",
    "    raise SystemExit('Invalid model path: ' + MODEL)",
    "if MODEL.startswith('/'):",
    "    model_flag = ['-m', MODEL]",
    "elif MODEL.endswith('.gguf') and len(parts) >= 3:",
    "    os.environ['HF_HUB_DISABLE_PROGRESS_BARS'] = '1'",
    "    try:",
    "        from huggingface_hub import hf_hub_download",
    "    except ImportError:",
    "        subprocess.run([sys.executable, '-m', 'pip', 'install', '-q', 'huggingface_hub'], check=True, env=env)",
    "        from huggingface_hub import hf_hub_download",
    "    print('Downloading ' + MODEL + ' from Hugging Face...', flush=True)",
    "    model_flag = ['-m', hf_hub_download('/'.join(parts[:2]), '/'.join(parts[2:]), local_dir='/content/models', token=env.get('HF_TOKEN') or None)]",
    "elif MODEL.endswith('.gguf'):",
    "    model_flag = ['-m', os.path.join('/content', MODEL)]",
    "else:",
    "    model_flag = ['-hf', MODEL]",
    // The served model name: the GGUF file's stem, else the `-hf` spec (without it the server reports a cache path).
    "alias = os.path.basename(MODEL)[:-5] if MODEL.endswith('.gguf') else MODEL",
    "if not probe_http('/health'):",
    "    cmd = [binary, '--host', '127.0.0.1', '--port', str(PORT), *model_flag, '--alias', alias, '-ngl', '99', '-c', str(CTX), '-np', '1', '--jinja', *SERVER_ARGS]",
    "    with open(LOG, 'wb') as logf:",
    "        proc = subprocess.Popen(cmd, env=env, stdin=subprocess.DEVNULL, stdout=logf, stderr=logf, start_new_session=True)",
    "    deadline = time.time() + 600",
    "    while time.time() < deadline:",
    "        if proc.poll() is not None:",
    "            raise SystemExit('llama-server exited early (' + str(proc.returncode) + ')\\n' + tail_log(LOG))",
    "        if probe_http('/health'): break",
    "        time.sleep(2.0)",
    "    if not probe_http('/health'):",
    "        raise SystemExit('llama-server readiness timeout\\n' + tail_log(LOG))",
    "if has_cuda:",
    "    used = subprocess.run(['nvidia-smi', '--query-gpu=memory.used,memory.total', '--format=csv,noheader'], capture_output=True, text=True).stdout.strip()",
    "    print('GPU memory in use: ' + used, flush=True)",
    "print('XUENESS_COLAB_READY', flush=True)",
    "",
  ].join("\n");
}

function buildStrataScript(prelude: string): string {
  return [
    prelude,
    "import hashlib",
    `STRATA = json.loads(${JSON.stringify(JSON.stringify(STRATA_BUILD))})`,
    "LOG = '/content/xueness-strata.log'",
    "env = load_env()",
    "env['STRATA_FEED'] = STRATA['feed']",
    "prefix = STRATA['family'] + '-'",
    "build = MODEL[len(prefix):] if MODEL.startswith(prefix) else ''",
    "if build not in STRATA['builds']:",
    "    raise SystemExit('Unknown Strata build: ' + MODEL)",
    "local_bin = os.path.expanduser('~/.local/bin/strata')",
    "def find_strata():",
    "    return local_bin if os.path.isfile(local_bin) else shutil.which('strata')",
    "binary = find_strata()",
    "if not binary:",
    "    print('Installing Strata ' + STRATA['version'] + '...', flush=True)",
    "    url = STRATA['feed'] + '/' + STRATA['installer']",
    "    with urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': 'xueness-colab'}), timeout=60) as resp:",
    "        data = resp.read()",
    "    if hashlib.sha256(data).hexdigest() != STRATA['installerSha256']:",
    "        raise SystemExit('The Strata installer does not match its pinned SHA-256')",
    "    installer = '/content/xueness-strata-install.sh'",
    "    with open(installer, 'wb') as fh: fh.write(data)",
    "    with open(LOG, 'ab') as logf:",
    "        done = subprocess.run(['sh', installer], env=env, stdin=subprocess.DEVNULL, stdout=logf, stderr=logf)",
    "    if done.returncode != 0:",
    "        raise SystemExit('Strata install failed (' + str(done.returncode) + ')\\n' + tail_log(LOG))",
    "    binary = find_strata()",
    "    if not binary:",
    "        raise SystemExit('strata not found after install\\n' + tail_log(LOG))",
    // `--access local` keeps the server on 127.0.0.1 (no key needed there); `--no-tui` returns once it serves.
    "if not probe_http('/health'):",
    "    print('Starting Strata; the first run downloads the engine and the ' + build + ' build...', flush=True)",
    "    cmd = [binary, 'launch', '--family', STRATA['family'], '--model', build, '--context', str(CTX), '--port', str(PORT), '--access', 'local', '--yes', '--no-tui', *SERVER_ARGS]",
    "    with open(LOG, 'ab') as logf:",
    "        proc = subprocess.Popen(cmd, env=env, stdin=subprocess.DEVNULL, stdout=logf, stderr=logf, start_new_session=True)",
    "        try:",
    "            code = proc.wait(timeout=3300)",
    "        except subprocess.TimeoutExpired:",
    "            raise SystemExit('strata launch did not finish in time\\n' + tail_log(LOG))",
    "    if code != 0:",
    "        raise SystemExit('strata launch failed (' + str(code) + ')\\n' + tail_log(LOG))",
    "    deadline = time.time() + 300",
    "    while time.time() < deadline and not probe_http('/health'):",
    "        time.sleep(2.0)",
    "    if not probe_http('/health'):",
    "        raise SystemExit('Strata readiness timeout\\n' + tail_log(LOG))",
    "if not probe_http('/v1/models'):",
    "    raise SystemExit('Strata /v1/models check failed\\n' + tail_log(LOG))",
    "if shutil.which('nvidia-smi'):",
    "    used = subprocess.run(['nvidia-smi', '--query-gpu=memory.used,memory.total', '--format=csv,noheader'], capture_output=True, text=True).stdout.strip()",
    "    print('GPU memory in use: ' + used, flush=True)",
    "print('XUENESS_COLAB_READY', flush=True)",
    "",
  ].join("\n");
}

export function buildLauncherScript(params: LauncherParams): string {
  const engine = validateEngine(params.engine);
  const model = validateModelId(params.model);
  const remotePort = validatePort(params.remotePort, "remotePort");
  const contextWindow = Math.max(MIN_DEPLOY_CONTEXT, Math.min(MAX_DEPLOY_CONTEXT, Math.trunc(params.contextWindow || 32768)));
  const prelude = commonPythonPrelude({
    model,
    remotePort,
    contextWindow,
    gpu: params.gpu ?? null,
    useTokenFile: params.hasRemoteHfTokenFile === true,
    serverArgs: engine === "llama" || engine === "strata" ? params.serverArgs ?? [] : [],
  });
  if (engine === "vllm") return buildVllmScript(prelude);
  if (engine === "llama") return buildLlamaScript(prelude);
  if (engine === "strata") return buildStrataScript(prelude);
  return buildOllamaScript(prelude);
}
