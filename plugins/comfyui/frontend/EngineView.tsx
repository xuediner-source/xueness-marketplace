/** ComfyUI itself: running or not, which one, the text model, and getting it when there is none. */
import { useState } from "react";
import { Check, Download, Eraser, ExternalLink, FolderSearch, Play, RefreshCw, Search, Square } from "lucide-react";
import { api, type Status, type Vendor } from "./api";
import { gigabytes, useTr } from "./i18n";
import { DownloadRow, machineLine } from "./ModelsView";
import { Advice } from "./Problems";
import { useStudio } from "./studio";
import { Bar, Button, Notice, NumberInput, Switch, useAction, useLoad } from "./ui";

export function engineWords(status: Status, l: (zh: string, en: string) => string): string {
  const { engine } = status;
  return engine.state === "running" ? `ComfyUI ${engine.version ?? ""} · ${engine.own ? l("由 Xueness 启动", "started by Xueness") : l("用的是你已经开着的", "using the one you have open")}`
    : engine.state === "starting" ? l("ComfyUI 正在启动，第一次可能要一两分钟", "ComfyUI is starting; the first time can take a minute or two") : engine.state === "stopping" ? l("正在停止", "Stopping") : status.installation ? l("ComfyUI 已经装好，还没有启动", "ComfyUI is installed but not running") : status.searching ? l("正在找这台电脑上的 ComfyUI…", "Looking for ComfyUI on this computer…") : l("这台电脑还没有 ComfyUI", "This computer has no ComfyUI yet");
}

const VENDORS: readonly { id: Vendor; zh: string; en: string }[] = [{ id: "nvidia", zh: "NVIDIA（RTX、GTX 16 系列及以后）", en: "NVIDIA (RTX, GTX 16 series and later)" }, { id: "nvidia_legacy", zh: "NVIDIA（GTX 10 系列及更早）", en: "NVIDIA (GTX 10 series and older)" }, { id: "amd", zh: "AMD Radeon", en: "AMD Radeon" }, { id: "intel", zh: "Intel Arc", en: "Intel Arc" }];

/** Three ways to a ComfyUI: one that is here, the official app, or the official portable build put in place. */
export function GetEngine() {
  const { l, pick } = useTr(), { status } = useStudio(), act = useAction(), found = useLoad(() => api.installations(), [status.installation?.root ?? ""]), [folder, setFolder] = useState(""), [picked, setVendor] = useState<Vendor | null>(null), vendor = picked ?? status.vendor ?? "nvidia", offer = useLoad(async () => status.canInstall ? (await api.offer(vendor)).offer : null, [vendor, status.canInstall]);
  const download = status.downloads.find((row) => row.folder === "engine"), short = offer.data?.free != null && offer.data.need + 2e9 > offer.data.free;
  return <div className="xn-cu-get">
    <section><h4>{l("已经装过了", "It is already installed")}</h4><p>{l("先在原来的地方打开它，再点「找一找」；或者选它的文件夹，以后由 Xueness 启动。", "Open it the way you usually do and press Look, or choose its folder so that Xueness can start it from now on.")}</p>
      <div className="xn-cu-row"><Button icon={<Search size={14} aria-hidden="true" />} busy={act.busy === "look"} onClick={() => { void act.run("look", async () => { await api.engine("look"); found.reload(); }); }}>{l("找一找", "Look")}</Button></div>
      {found.data && found.data.installations.length > 0 && <ul className="xn-cu-installs">{found.data.installations.map((row) => <li key={row.root}><button type="button" aria-pressed={status.installation?.root === row.root} disabled={act.busy !== null} onClick={() => { void act.run("choose", () => api.choose(row.root)); }}><strong>{row.version ? `ComfyUI ${row.version}` : "ComfyUI"}</strong><code>{row.root}</code><small>{row.startable ? { managed: l("由 Xueness 安装", "Installed by Xueness"), portable: l("便携版", "Portable"), desktop: l("官方桌面版", "Official desktop app"), folder: l("自己装的", "Installed by hand") }[row.kind] : l("没找到它的 Python，要用你平时的方法启动", "Its Python was not found; start it the way you usually do")}</small>{status.installation?.root === row.root && <Check size={14} aria-hidden="true" />}</button></li>)}</ul>}
      <form className="xn-cu-row" onSubmit={(event) => { event.preventDefault(); if (folder.trim()) void act.run("choose", async () => { await api.choose(folder); setFolder(""); found.reload(); }); }}><input value={folder} aria-label={l("ComfyUI 的文件夹", "ComfyUI's folder")} placeholder={l("或者贴上它的文件夹路径", "Or paste the path of its folder")} onChange={(event) => setFolder(event.target.value)} /><Button type="submit" icon={<FolderSearch size={14} aria-hidden="true" />} disabled={!folder.trim()} busy={act.busy === "choose"}>{l("用这个", "Use it")}</Button></form>
    </section>
    <section><h4>{l("还没有：官方桌面版（推荐）", "Not yet: the official desktop app (recommended)")}</h4><p>{l("ComfyUI 官方推荐的安装方式，Windows 和 macOS 都有，会自己更新。装好打开一次，再回来点「找一找」。", "The way ComfyUI itself recommends, for Windows and macOS, and it updates itself. Install it, open it once, then come back and press Look.")}</p><a className="xn-cu-btn xn-cu-btn--main" href={status.official.desktop} target="_blank" rel="noreferrer"><ExternalLink size={14} aria-hidden="true" /><span>{l("打开官方下载页", "Open the official download page")}</span></a></section>
    {status.canInstall ? <section><h4>{l("或者：让 Xueness 装一份便携版", "Or let Xueness set up the portable version")}</h4><p>{l("从 ComfyUI 的 GitHub 下载官方便携版，核对内容，解开放在 Xueness 自己的文件夹里，不改动系统。", "Downloads the official portable build from ComfyUI's GitHub, verifies it and unpacks it into Xueness's own folder. The system is not changed.")}</p>
      {download && download.state !== "done" ? <ul className="xn-cu-downloads"><DownloadRow item={download} /></ul> : status.unpacking.state === "unpacking" ? <div className="xn-cu-wait"><Bar value={1} max={3} label={l("正在解开", "Unpacking")} /><p>{l("正在解开，要几分钟。完成后会自动启动。", "Unpacking takes a few minutes. It starts by itself afterwards.")}</p></div> : <>
        <label className="xn-cu-field">{l("你的显卡", "Your graphics card")}<select value={vendor} onChange={(event) => setVendor(event.target.value as Vendor)}>{VENDORS.map((row) => <option key={row.id} value={row.id}>{l(row.zh, row.en)}{status.vendor === row.id ? l("，按读到的显卡选的", ", from the card that was found") : ""}</option>)}</select></label>
        {offer.error && <Notice tone="error" action={<Button onClick={offer.reload}>{l("重试", "Retry")}</Button>}>{offer.error}</Notice>}
        {offer.data && <dl className="xn-cu-facts"><div><dt>{l("版本", "Version")}</dt><dd>{offer.data.version}</dd></div><div><dt>{l("来源", "Source")}</dt><dd>github.com/Comfy-Org/ComfyUI · GPL-3.0</dd></div><div><dt>{l("大小", "Size")}</dt><dd>{l(`下载 ${gigabytes(offer.data.bytes)}，解开后约 ${gigabytes(offer.data.need - offer.data.bytes)}`, `${gigabytes(offer.data.bytes)} to download, about ${gigabytes(offer.data.need - offer.data.bytes)} unpacked`)}</dd></div><div><dt>{l("位置", "Place")}</dt><dd><code>{offer.data.folder}</code>{offer.data.free !== null && l(`（剩 ${gigabytes(offer.data.free)}）`, ` (${gigabytes(offer.data.free)} free)`)}</dd></div></dl>}
        {short && <Notice tone="warn">{l("磁盘空间不够，先腾一些出来。", "There is not enough disk space; make some room first.")}</Notice>}
        {status.unpacking.problem && <Notice tone="error">{pick(status.unpacking.problem)}</Notice>}
        <Button icon={<Download size={14} aria-hidden="true" />} disabled={!offer.data || short} busy={act.busy === "install"} onClick={() => { void act.run("install", () => api.install(vendor)); }}>{l("下载并安装", "Download and install")}</Button></>}
    </section> : <section><h4>{l("Linux", "Linux")}</h4><p>{l("请照官方的手动安装说明来装，装好后选它的文件夹。", "Follow the official manual installation, then choose its folder.")}</p><a className="xn-cu-btn xn-cu-btn--plain" href={status.official.guide} target="_blank" rel="noreferrer"><ExternalLink size={14} aria-hidden="true" /><span>{l("打开安装说明", "Open the guide")}</span></a></section>}
    {act.error && <Notice tone="error" onClose={act.clear}>{act.error}</Notice>}
  </div>;
}

export function TextModelPicker() {
  const { l } = useTr(), { status, accept, openModels } = useStudio(), act = useAction(), chosen = status.settings.textModel, key = (row: { providerId: string; model: string | null }): string => JSON.stringify([row.providerId, row.model]);
  if (!status.textModels.length) return <Notice action={openModels && <Button onClick={openModels}>{l("去加一个", "Add one")}</Button>}>{l("Xueness 里还没有设置文本模型。没有它也能画，只是提示词要自己写。", "No text model is set up in Xueness. You can draw without one by writing the prompts yourself.")}</Notice>;
  return <label className="xn-cu-field">{l("由谁来想", "Who does the thinking")}<select value={chosen ? key(chosen) : ""} disabled={act.busy !== null} onChange={(event) => { const [providerId, model] = JSON.parse(event.target.value) as [string, string | null]; void act.run("model", async () => accept(await api.settings({ textModel: { providerId, model } }))); }}>{status.textModels.map((row) => <option key={key(row)} value={key(row)}>{row.name}</option>)}</select>{act.error && <small role="alert">{act.error}</small>}</label>;
}

export function EngineView() {
  const { l, pick } = useTr(), { status, accept } = useStudio(), { engine, settings } = status, act = useAction(), [args, setArgs] = useState(settings.extraArgs.join(" ")), [port, setPort] = useState(settings.port), on = engine.state === "running", moving = engine.state === "starting" || engine.state === "stopping";
  const save = (patch: Partial<Status["settings"]>): void => { void act.run("save", async () => accept(await api.settings(patch))); };
  return <div className="xn-cu-engine">
    <section className="xn-cu-engine__state xn-ph-dark" data-state={engine.state}>
      <div><i aria-hidden="true" /><div><strong>{engineWords(status, l)}</strong><span>{on ? [engine.device?.name, engine.device && l(`显存空 ${gigabytes(engine.device.vramFree)} / ${gigabytes(engine.device.vramTotal)}`, `${gigabytes(engine.device.vramFree)} of ${gigabytes(engine.device.vramTotal)} video memory free`), engine.torch && `PyTorch ${engine.torch}`].filter(Boolean).join(" · ") : machineLine(status.machine, l)}</span></div></div>
      <div className="xn-cu-row">
        {!on && !moving && status.installation?.startable && <Button kind="main" icon={<Play size={14} aria-hidden="true" />} busy={act.busy === "start"} onClick={() => { void act.run("start", async () => accept(await api.engine("start"))); }}>{l("启动", "Start")}</Button>}
        {(on && engine.own || engine.state === "starting") && <Button icon={<Square size={12} aria-hidden="true" />} busy={act.busy === "stop"} onClick={() => { void act.run("stop", async () => accept(await api.engine("stop"))); }}>{l("停止", "Stop")}</Button>}
        {on && <><Button icon={<Eraser size={14} aria-hidden="true" />} busy={act.busy === "free"} onClick={() => { void act.run("free", () => api.engine("free")); }}>{l("释放显存", "Free video memory")}</Button><Button icon={<RefreshCw size={14} aria-hidden="true" />} busy={act.busy === "refresh"} onClick={() => { void act.run("refresh", () => api.engine("refresh")); }}>{l("重新读取节点", "Read nodes again")}</Button><a className="xn-cu-btn xn-cu-btn--plain" href={engine.url} target="_blank" rel="noreferrer"><ExternalLink size={14} aria-hidden="true" /><span>{l("打开 ComfyUI 自己的界面", "Open ComfyUI's own interface")}</span></a></>}
      </div>
    </section>
    {act.error && <Notice tone="error" onClose={act.clear}>{act.error}</Notice>}
    {engine.problem && <Notice tone="error"><strong>{pick(engine.problem.text)}</strong><Advice codes={engine.problem.advice} /></Notice>}
    {(engine.state === "starting" || engine.problem) && engine.log.length > 0 && <pre className="xn-cu-log">{engine.log.slice(-14).join("\n")}</pre>}
    <section><h3>{l("文本模型", "Text model")}</h3><TextModelPicker />
      <div className="xn-cu-option"><div><strong>{l("画之前先给我看计划", "Show me the plan before drawing")}</strong><p>{l("关掉的话，计划没有问题就直接开始画。", "When off, drawing starts at once if the plan has no problems.")}</p></div><Switch checked={settings.reviewPlan} label={l("画之前先给我看计划", "Show me the plan before drawing")} onChange={(reviewPlan) => save({ reviewPlan })} /></div></section>
    <section><h3>{on ? l("换一个 ComfyUI", "Another ComfyUI") : l("ComfyUI 从哪里来", "Where ComfyUI comes from")}</h3>{on ? <details><summary>{l("选别的安装，或者安装官方版本", "Choose another installation, or install the official one")}</summary><GetEngine /></details> : <GetEngine />}</section>
    <section><h3>{l("运行方式", "How it runs")}</h3>
      <div className="xn-cu-option"><div><strong>{l("Xueness 关闭时一起关闭", "Close it together with Xueness")}</strong><p>{l("只管 Xueness 启动的那个。就算 Xueness 意外退出，它也会跟着停，不留在后台占显存。", "Only for the one Xueness started. Even if Xueness quits unexpectedly it stops too, and leaves nothing holding video memory.")}</p></div><Switch checked={settings.stopOnExit} label={l("Xueness 关闭时一起关闭", "Close it together with Xueness")} onChange={(stopOnExit) => save({ stopOnExit })} /></div>
      <div className="xn-cu-option"><div><strong>{l("端口", "Port")}</strong><p>{l("被别的程序占用时会自动往后找。只监听这台电脑。", "When taken, the next free one is used. It listens to this computer only.")}</p></div><NumberInput value={port} min={1024} max={65535} label={l("端口", "Port")} onChange={(value) => setPort(Math.round(value))} />{port !== settings.port && <Button onClick={() => save({ port })}>{l("保存", "Save")}</Button>}</div>
      <div className="xn-cu-option xn-cu-option--wide"><div><strong>{l("额外的启动选项", "Extra start options")}</strong><p>{l("一般留空。会让它对外开放或改端口的选项不会生效。下次启动时用上。", "Usually empty. Options that would open it to the network or move its port are ignored. Used at the next start.")}</p></div><input value={args} aria-label={l("额外的启动选项", "Extra start options")} placeholder="--reserve-vram 1" onChange={(event) => setArgs(event.target.value)} />{args.trim() !== settings.extraArgs.join(" ") && <Button onClick={() => save({ extraArgs: args.split(/\s+/u).filter(Boolean) })}>{l("保存", "Save")}</Button>}</div>
    </section>
    {engine.log.length > 0 && !engine.problem && engine.state !== "starting" && <details><summary>{l("ComfyUI 的日志", "ComfyUI's log")}</summary><pre className="xn-cu-log">{engine.log.join("\n")}</pre></details>}
  </div>;
}
