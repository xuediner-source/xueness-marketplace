/**
 * Curated Google Colab model presets and safe loopback-only Python launchers.
 *
 * Security invariants:
 * - Every remote server binds strictly to `127.0.0.1:<remotePort>`.
 * - All parameters are validated and serialized via JSON literals (zero shell/IPython interpolation).
 * - Never embeds `HF_TOKEN` or `--api-key` into `colab exec` code or `--env`
 *   (preventing google-colab-cli `execution.py:349` JSONL history leakage).
 */
import {
  validateEngine, validateModelId, validatePort,
  type ColabEngine, type ColabGpu, type ColabPreset,
} from "./types.ts";

export const REMOTE_HF_TOKEN_PATH = "/tmp/.xn_hf_token";

export const PRESETS: readonly ColabPreset[] = [
  {
    id: "ollama-qwen25-7b-t4",
    title: "Qwen2.5 7B · Ollama",
    titleEn: "Qwen2.5 7B · Ollama",
    subtitle: "T4 免费友好 · 均衡对话与工具调用，启动快",
    subtitleEn: "Free T4 friendly · Balanced chat & tool calling, fast start",
    engine: "ollama",
    model: "qwen2.5:7b",
    gpu: "T4",
    highMem: false,
    remotePort: 11434,
    contextWindow: 32768,
    badge: "推荐 · 免费 T4 友好",
    badgeEn: "Recommended · Free T4",
  },
  {
    id: "ollama-deepseek-r1-7b-t4",
    title: "DeepSeek-R1 7B · Ollama",
    titleEn: "DeepSeek-R1 7B · Ollama",
    subtitle: "T4 可运行 · 轻量深度推理与逻辑分析",
    subtitleEn: "Runs on T4 · Lightweight reasoning & analysis",
    engine: "ollama",
    model: "deepseek-r1:7b",
    gpu: "T4",
    highMem: false,
    remotePort: 11434,
    contextWindow: 32768,
    badge: "深度推理",
    badgeEn: "Reasoning",
  },
  {
    id: "ollama-qwen25-coder-14b-l4",
    title: "Qwen2.5-Coder 14B · Ollama",
    titleEn: "Qwen2.5-Coder 14B · Ollama",
    subtitle: "L4 24GB · 强代码生成、重构与调试能力",
    subtitleEn: "L4 24GB · Strong coding, refactoring & debugging",
    engine: "ollama",
    model: "qwen2.5-coder:14b",
    gpu: "L4",
    highMem: false,
    remotePort: 11434,
    contextWindow: 32768,
    badge: "代码推荐",
    badgeEn: "Coding Pick",
  },
  {
    id: "vllm-qwen25-32b-a100",
    title: "Qwen2.5 32B Instruct · vLLM",
    titleEn: "Qwen2.5 32B Instruct · vLLM",
    subtitle: "A100 高显存 · 高吞吐旗舰模型与 OpenAI 接口",
    subtitleEn: "A100 high VRAM · High-throughput flagship open model",
    engine: "vllm",
    model: "Qwen/Qwen2.5-32B-Instruct",
    gpu: "A100",
    highMem: true,
    remotePort: 8000,
    contextWindow: 32768,
    badge: "高吞吐",
    badgeEn: "High Throughput",
  },
  {
    id: "llama-qwen25-7b-t4",
    title: "Qwen2.5 7B GGUF · llama-server",
    titleEn: "Qwen2.5 7B GGUF · llama-server",
    subtitle: "T4 显存占用低 · 原生 llama.cpp GGUF 高速推理",
    subtitleEn: "Low T4 VRAM · Native llama.cpp GGUF server",
    engine: "llama",
    model: "Qwen/Qwen2.5-7B-Instruct-GGUF:Q4_K_M",
    gpu: "T4",
    highMem: false,
    remotePort: 8080,
    contextWindow: 16384,
    badge: "轻量 GGUF",
    badgeEn: "Lightweight GGUF",
  },
] as const;

export function findPreset(id: string): ColabPreset | null {
  return PRESETS.find((item) => item.id === id) ?? null;
}

export interface LauncherParams {
  engine: ColabEngine;
  model: string;
  remotePort: number;
  contextWindow: number;
  gpu?: ColabGpu | null;
  hasRemoteHfTokenFile?: boolean;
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
}): string {
  const cfg = JSON.stringify({
    model: params.model,
    port: params.remotePort,
    ctx: params.contextWindow,
    gpu: params.gpu ?? "",
    tokenFile: params.useTokenFile ? REMOTE_HF_TOKEN_PATH : "",
  });
  return [
    "import json, os, shutil, subprocess, sys, time, urllib.request",
    `CFG = json.loads(${JSON.stringify(cfg)})`,
    "PORT = int(CFG['port'])",
    "MODEL = str(CFG['model'])",
    "CTX = int(CFG['ctx'])",
    "GPU = str(CFG['gpu']).upper()",
    "TOKEN_FILE = str(CFG['tokenFile'])",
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
    "import glob, tarfile, zipfile",
    "LOG = '/content/xueness-llama.log'",
    "BIN_DIR = '/content/xueness-llama-bin'",
    "env = load_env()",
    "def find_llama():",
    "    direct = shutil.which('llama-server')",
    "    if direct: return direct",
    "    for hit in glob.glob(BIN_DIR + '/**/llama-server', recursive=True):",
    "        if os.path.isfile(hit) and os.access(hit, os.X_OK): return hit",
    "    return None",
    "binary = find_llama()",
    "if not binary:",
    "    print('Downloading prebuilt llama-server binary...', flush=True)",
    "    os.makedirs(BIN_DIR, exist_ok=True)",
    "    req = urllib.request.Request('https://api.github.com/repos/ggml-org/llama.cpp/releases/latest', headers={'User-Agent': 'xueness-colab'})",
    "    with urllib.request.urlopen(req, timeout=30) as resp:",
    "        rel = json.loads(resp.read().decode('utf-8'))",
    "    assets = rel.get('assets', [])",
    "    has_cuda = shutil.which('nvidia-smi') is not None",
    "    def pick(patterns):",
    "        for pat in patterns:",
    "            for a in assets:",
    "                n = str(a.get('name', '')).lower()",
    "                if all(p in n for p in pat) and (n.endswith('.tar.gz') or n.endswith('.tgz') or n.endswith('.zip')):",
    "                    return a['browser_download_url'], n",
    "        return None, None",
    "    pats = [['ubuntu', 'x64', 'cuda'], ['ubuntu', 'x64']] if has_cuda else [['ubuntu', 'x64']]",
    "    dl_url, dl_name = pick(pats)",
    "    if not dl_url:",
    "        raise SystemExit('No compatible prebuilt llama-server Linux x64 release found')",
    "    archive = os.path.join(BIN_DIR, 'llama-release' + ('.zip' if dl_name.endswith('.zip') else '.tar.gz'))",
    "    urllib.request.urlretrieve(dl_url, archive)",
    "    if archive.endswith('.zip'):",
    "        with zipfile.ZipFile(archive) as zf: zf.extractall(BIN_DIR)",
    "    else:",
    "        with tarfile.open(archive, 'r:*') as tf: tf.extractall(BIN_DIR)",
    "    binary = find_llama()",
    "    if not binary:",
    "        raise SystemExit('llama-server binary not found after extraction')",
    "    os.chmod(binary, 0o755)",
    "if not probe_http('/v1/models'):",
    "    bin_parent = os.path.dirname(binary)",
    "    env['LD_LIBRARY_PATH'] = bin_parent + (':' + env['LD_LIBRARY_PATH'] if env.get('LD_LIBRARY_PATH') else '')",
    "    is_file = MODEL.startswith('/') or MODEL.endswith('.gguf')",
    "    model_flag = ['-m', MODEL] if is_file else ['-hf', MODEL]",
    "    cmd = [binary, '--host', '127.0.0.1', '--port', str(PORT), *model_flag, '-ngl', '99', '-c', str(min(CTX, 32768))]",
    "    with open(LOG, 'wb') as logf:",
    "        proc = subprocess.Popen(cmd, env=env, stdin=subprocess.DEVNULL, stdout=logf, stderr=logf, start_new_session=True)",
    "    deadline = time.time() + 420",
    "    while time.time() < deadline:",
    "        if proc.poll() is not None:",
    "            raise SystemExit('llama-server exited early (' + str(proc.returncode) + ')\\n' + tail_log(LOG))",
    "        if probe_http('/health') or probe_http('/v1/models'): break",
    "        time.sleep(2.0)",
    "    if not (probe_http('/health') or probe_http('/v1/models')):",
    "        raise SystemExit('llama-server readiness timeout\\n' + tail_log(LOG))",
    "print('XUENESS_COLAB_READY', flush=True)",
    "",
  ].join("\n");
}

export function buildLauncherScript(params: LauncherParams): string {
  const engine = validateEngine(params.engine);
  const model = validateModelId(params.model);
  const remotePort = validatePort(params.remotePort, "remotePort");
  const contextWindow = Math.max(2048, Math.min(131072, Math.trunc(params.contextWindow || 32768)));
  const prelude = commonPythonPrelude({
    model,
    remotePort,
    contextWindow,
    gpu: params.gpu ?? null,
    useTokenFile: params.hasRemoteHfTokenFile === true,
  });
  if (engine === "vllm") return buildVllmScript(prelude);
  if (engine === "llama") return buildLlamaScript(prelude);
  return buildOllamaScript(prelude);
}
