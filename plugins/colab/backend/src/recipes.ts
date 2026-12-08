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
  MAX_DEPLOY_CONTEXT, MIN_DEPLOY_CONTEXT, validateEngine, validateModelId, validatePort,
  type ColabEngine, type ColabGpu, type ColabPreset,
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
    remotePort: 8181,
    contextWindow: 16384,
    badge: "轻量 GGUF",
    badgeEn: "Lightweight GGUF",
  },
  {
    // Measured on a Colab T4 (2026-12-07): about 10 GB of 15 GB VRAM at 64K context, ~300 tokens/s
    // prompt processing, ~30 tokens/s generation. The flags follow the model card.
    id: "llama-bonsai25-27b-t4",
    title: "Bonsai 2.5 27B · llama-server",
    titleEn: "Bonsai 2.5 27B · llama-server",
    subtitle: "T4 可运行 · Qwen3.8 27B 三值量化，64K 上下文，默认思考",
    subtitleEn: "Runs on T4 · Ternary Qwen3.8 27B, 64K context, thinks by default",
    engine: "llama",
    model: "prism-ml/Ternary-Bonsai-2.5-27B-GGUF/Ternary-Bonsai-2.5-27B-PTQ1_0.gguf",
    gpu: "T4",
    highMem: false,
    remotePort: 8181,
    contextWindow: 65536,
    badge: "27B · 三值",
    badgeEn: "27B · Ternary",
    serverArgs: ["-fa", "on", "--chat-template-kwargs", "{\"reasoning_effort\":\"medium\"}", "--temp", "1.0", "--top-p", "0.95", "--top-k", "20", "--min-p", "0"],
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
  /** A curated preset's extra server flags (llama only); never taken from user input. */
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
    serverArgs: engine === "llama" ? params.serverArgs ?? [] : [],
  });
  if (engine === "vllm") return buildVllmScript(prelude);
  if (engine === "llama") return buildLlamaScript(prelude);
  return buildOllamaScript(prelude);
}
