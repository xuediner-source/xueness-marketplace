/** Geodesic's page: the window being worked, what is done in it, the question that needs an answer, and the line to say what is wanted. */
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { ArrowUp, Mic, Settings2, Square, X } from "lucide-react";
import { EmptyState } from "@xueness/host";
import { api, said, useView, type Mode, type Model, type Settings, type Sight, type View, type Win } from "./api";
import { Course } from "./Course";
import { Stage } from "./Stage";
import { askedThing, askWords, problemWords, useTr, type L } from "./words";
import "./geodesic.css";

/** The workbench's microphone channel, drawn by it; absent where there is none. */
export type LiveVoice = (props: { label?: string; disabled?: boolean; onSpeaking?(on: boolean): void; onText(text: string): void; instead?: { label: string; run(): void } }) => ReactNode;
export interface GeodesicPageProps { onOpenModels?: () => void; onOpenPlugins?: () => void; liveVoice?: LiveVoice }
/** The page's window; `window` in here is the one being worked. */
const window_ = globalThis.window;
/** What was being written survives a look at another page. */
let draft = "", chosenMode: Mode = "do";
/** Dictated words stand still this long before they go out. */
const STILL_MS = 1600;

function Asked({ view, l, accept, fail }: { view: View; l: L; accept(view: View): void; fail(error: unknown): void }) {
  const question = view.run!.question!, [sent, setSent] = useState(false), give = (yes: boolean): void => { setSent(true); api.answer(question.id, yes).then(accept, (error) => { setSent(false); fail(error); }); };
  return <div className="xn-geo-asked" role="alertdialog" aria-labelledby="xn-geo-asked" data-why={question.why}>
    <div><strong id="xn-geo-asked">{askWords(question, l)}</strong><p>{askedThing(question, l)}<span>{question.window || question.app}</span></p></div>
    <div><button type="button" className="xn-geo-btn" disabled={sent} onClick={() => give(false)} autoFocus>{l("不要", "No")}</button><button type="button" className="xn-geo-btn xn-geo-btn--yes" disabled={sent} onClick={() => give(true)}>{l("允许这一次", "Allow this once")}</button></div>
  </div>;
}

const keyOf = (model: Pick<Model, "providerId" | "model">): string => JSON.stringify([model.providerId, model.model]);
/** What is done now, and who says so. */
function sightWords({ sight, tested }: View, l: L): string {
  if (!sight) return l("还没试过这个模型。第一次用它时，会先让它在一张小图上指五个色块（多花一个请求），看它指得准不准。", "This model has not been tried yet. The first time, it is asked to point at five coloured squares in a small picture (one more request), to see how well it points.");
  const how = { names: l("只发控件的名字，不发画面", "names of the controls only, no picture"), pixels: l("发画面，坐标按像素写", "the picture, with places in pixels"), grid: l("发画面，坐标按 0–1000 的网格写", "the picture, with places on a 0–1000 grid") }[sight.how];
  const why = { person: l("你选的", "you chose this"), known: l("这类模型就是这样写坐标的", "this family of models writes places that way"), blind: l("这个模型看不了图", "this model takes no pictures"), test: l(`试过：五个色块指中 ${tested?.hits ?? 0} 个`, `tried: it hit ${tested?.hits ?? 0} of five squares`) }[sight.by];
  return l(`现在：${how}。${why}。`, `Now: ${how}. ${why[0]!.toUpperCase()}${why.slice(1)}.`);
}
function Options({ view, l, windows, window, look, choose, save, retry, onOpenModels }: { view: View; l: L; windows: readonly Win[]; window: string; look(): void; choose(window: string): void; save(patch: Partial<Settings> & { sight?: Sight | null }): void; retry(): Promise<void>; onOpenModels?: () => void }) {
  const { settings, model, models, sight } = view, blind = sight?.how === "names", [trying, setTrying] = useState(false);
  const all = view.canSeeAll === true && settings.scope !== "window" && !blind;
  return <div className="xn-geo-options" id="xn-geo-options">
    <label><span>{l("看哪里", "Where it looks")}</span><select value={window || (all ? "screen" : "window")} onFocus={look} onChange={(event) => { const next = event.target.value; if (next === "screen" || next === "window") { choose(""); save({ scope: next }); } else choose(next); }}>
      {view.canSeeAll === true && <option value="screen" disabled={blind}>{l("整个屏幕", "The whole screen")}</option>}<option value="window">{l("只看眼前的窗口", "Only the window in front")}</option>
      {windows.length > 0 && <optgroup label={l("只看这一个窗口", "Only this window")}>{windows.map((row) => <option key={row.id} value={row.id}>{row.title || row.app}</option>)}</optgroup>}</select></label>
    <p>{all && !window ? l("屏幕上看得到的东西都会发给模型，开着的聊天和邮件也在里面。它可以从一个窗口做到另一个窗口。", "Everything that can be seen on the screen goes to the model, open chats and mail included. It can go from one window to another.") : l("只有这个窗口会发给模型，它也只在这里动手；打开别的程序时会跟过去。", "Only this window goes to the model, and it works only there; it follows when another app is opened.")}</p>
    <label><span>{l("用哪个模型", "Model")}</span><select value={model ? keyOf(model) : ""} onChange={(event) => { const [providerId, name] = JSON.parse(event.target.value) as [string, string | null]; save({ model: { providerId, model: name } }); }}>
      {models.map((row) => <option key={keyOf(row)} value={keyOf(row)}>{row.name}{row.image === false ? l("（看不了图）", " (no pictures)") : ""}</option>)}</select></label>
    <label><span>{l("怎么给它看窗口", "How it is shown the window")}</span><select value={sight?.by === "person" ? sight.how : ""} disabled={!model || model.image === false} onChange={(event) => save({ sight: (event.target.value || null) as Sight | null })}>
      <option value="">{l("自动，按模型来", "Automatic, by the model")}</option><option value="names">{l("只发控件的名字", "Names of the controls only")}</option><option value="pixels">{l("发画面，坐标按像素", "The picture, places in pixels")}</option><option value="grid">{l("发画面，坐标按 0–1000 网格", "The picture, places on a 0–1000 grid")}</option></select></label>
    <p>{sightWords(view, l)}{model && model.image !== false && <button type="button" className="xn-geo-link" disabled={trying} onClick={() => { setTrying(true); void retry().finally(() => setTrying(false)); }}>{trying ? l("正在试…", "Trying…") : sight?.by === "test" ? l("再试一次", "Try again") : l("现在就试", "Try it now")}</button>}</p>
    <label><span>{l("每步想多久", "How long it thinks")}</span><select value={settings.thinking ?? "quick"} onChange={(event) => save({ thinking: event.target.value as "quick" | "model" })}>
      <option value="quick">{l("短一点，做得快", "Short, so that it is quick")}</option><option value="model">{l("按模型自己的来", "As the model does by itself")}</option></select></label>
    <p>{l("只对能调思考深浅的模型有用。常常做错时，改成按模型自己的来。", "Only for models that let one choose. If it often gets things wrong, let the model decide.")}</p>
    <label><span>{l("最多做几轮", "At most this many rounds")}</span><input type="number" min={3} max={100} defaultValue={settings.maxTurns} onBlur={(event) => { const value = Number(event.target.value); if (Number.isInteger(value) && value >= 3 && value <= 100) save({ maxTurns: value }); else event.target.value = String(settings.maxTurns); }} /></label>
    <p>{blind ? l("现在只读窗口里控件的名字。画布、游戏和图片里的内容它看不到。", "Only the names of the controls are read now. It cannot see canvases, games or what is in pictures.") : l("窗口的画面和控件的名字会发给这个模型。想用快一点的模型：反应越快，操作越顺。", "The picture of the window and the names of its controls go to this model. A faster model makes the work smoother.")}
      {onOpenModels && <button type="button" className="xn-geo-link" onClick={onOpenModels}>{l("管理模型", "Manage models")}</button>}</p>
  </div>;
}

export function GeodesicPage({ onOpenModels, onOpenPlugins, liveVoice }: GeodesicPageProps) {
  const { l, english } = useTr(), { view, error, accept } = useView(english), [text, setText] = useState(draft), [mode, setMode] = useState<Mode>(chosenMode), [windows, setWindows] = useState<Win[]>([]), [window, setWindow] = useState(""), [options, setOptions] = useState(false), [trouble, setTrouble] = useState<string | null>(null), [sending, setSending] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null), run = view?.run ?? null, busy = !!run && !run.outcome;
  const dictating = useRef(false), sendNow = useRef<() => void>(() => undefined);
  useEffect(() => { draft = text; if (!dictating.current || !text.trim()) return undefined; const timer = setTimeout(() => { if (dictating.current) sendNow.current(); }, STILL_MS); return () => clearTimeout(timer); }, [text]);
  useEffect(() => { chosenMode = mode; }, [mode]);
  useEffect(() => { box.current?.focus(); }, [view === null]);
  // Called from another window: whoever pressed the keys wants to write or speak right away.
  useEffect(() => { const called = (): void => box.current?.focus(); window_.addEventListener("xueness:desktop-command", called); return () => window_.removeEventListener("xueness:desktop-command", called); }, []);
  const fail = (cause: unknown): void => setTrouble(said(cause, english)), look = (): void => { api.windows().then((next) => { setWindows(next.windows); if (!next.windows.some((row) => row.id === window)) setWindow(""); }, () => undefined); };
  // Reading the list of windows also wakes the helper, so that the first request does not wait for it.
  const able = !!view && !view.problem;
  useEffect(() => { if (able) look(); }, [able]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!view) return <div className="xn-geo">{error ? <EmptyState tone="error" title={l("测地线没有回应", "Geodesic does not answer")} hint={error} /> : <p className="xn-geo-hint" role="status">{l("正在打开…", "Opening…")}</p>}</div>;

  const mac = view.platform === "darwin", ready = !view.problem && (view.canAsk && !!view.model || mode === "do");
  const send = (event?: FormEvent): void => {
    event?.preventDefault();
    const request = text.trim();
    if (!request || sending || view.problem) return;
    setSending(true); setTrouble(null);
    api.run(request, mode, window || null).then((next) => { accept(next); setText(""); }, fail).finally(() => setSending(false));
  };
  sendNow.current = send;
  /** Windows writes what it hears into the line; when nothing more comes, it goes out by itself. A key pressed means the person writes. */
  const dictate = (): void => { box.current?.focus(); dictating.current = true; api.dictate().catch((cause: unknown) => { dictating.current = false; fail(cause); }); };
  /** Said aloud: it goes out as it is, also while something is under way. What could not be sent is kept in the line. */
  const spoken = (words: string): void => { setTrouble(null); api.run(words, mode, window || null).then(accept, (cause: unknown) => { setText((old) => [old.trim(), words].filter(Boolean).join(" ")); fail(cause); }); };
  const save = (patch: Partial<Settings> & { sight?: Sight | null }): void => { api.settings(patch).then(accept, fail); };
  const examples: [string, Mode][] = [[l("打开浏览器，找到这家店的联系方式", "Open the browser and find this shop's contact details"), "do"], [l("把这个窗口里的表格按日期排好", "Sort the table in this window by date"), "do"], [l("向下滚动", "Scroll down"), "do"], [l("怎么把这个文档另存为 PDF？", "How do I save this document as a PDF?"), "show"]];
  return <div className="xn-geo">
    <div className="xn-geo-main">
      {view.problem && <div className="xn-geo-notice" role="status"><p>{problemWords(view.problem.code, view.problem.message, l)}</p>{view.problem.code === "os_cua_off" && onOpenPlugins && <button type="button" className="xn-geo-btn" onClick={onOpenPlugins}>{l("去插件管理", "Open the plugin manager")}</button>}</div>}
      {!view.problem && !view.model && <div className="xn-geo-notice" role="status"><p>{l("还没有模型。滚动、按键、打开程序这类话不用模型也行；别的要先加一个。", "There is no model yet. Scrolling, keys and opening apps work without one; anything else needs one.")}</p>{onOpenModels && <button type="button" className="xn-geo-btn" onClick={onOpenModels}>{l("添加模型", "Add a model")}</button>}</div>}
      {error && <p className="xn-geo-hint" role="status">{l("和后台的连接断了，正在重连…", "The connection broke; reconnecting…")}</p>}
      <div className="xn-geo-body" data-run={run ? "" : undefined}>
        <Stage run={run} l={l} />
        {run || view.past.length > 0 ? <Course run={run} past={view.past} l={l} mac={mac} onAgain={(request) => { setText(request); box.current?.focus(); }} /> : null}
      </div>
      {!run && <div className="xn-geo-hello"><h2>{l("要在屏幕上做什么？", "What should be done on your screen?")}</h2>
        <p>{l("说一句话，它就替你点、按、输入，不用先选窗口。付款、发送、删除、登录之前一定先问你，密码由你自己输。", "Say it in a sentence and it clicks, presses and types for you; no window has to be chosen first. It asks before every payment, sending, deletion and sign-in, and you type passwords yourself.")}</p>
        {view.shortcut && !view.canSeeAll && <p>{l(`在别的窗口里按 ${view.shortcut} 就能叫出这里。`, `${view.shortcut} brings this page up from any window.`)}</p>}
        {view.shortcut && view.canSeeAll && <p>{l(`在任何地方都能叫它：按住 ${view.shortcut} 说话，松开就做；点一下，就一直听着，再点一下才停。`, `Call it from anywhere: hold ${view.shortcut} and speak, let go and it is done; press it once and it keeps listening until you press it again.`)}</p>}
        <ul>{examples.map(([example, kind]) => <li key={example}><button type="button" onClick={() => { setText(example); setMode(kind); box.current?.focus(); }}>{example}</button></li>)}</ul></div>}
    </div>
    <div className="xn-geo-foot">
      {run?.question && <Asked key={run.question.id} view={view} l={l} accept={accept} fail={fail} />}
      {options && <Options view={view} l={l} windows={windows} window={window} look={look} choose={setWindow} save={save} retry={() => api.sight().then(accept, fail)} {...(onOpenModels ? { onOpenModels } : {})} />}
      <form className="xn-geo-bar" onSubmit={send} data-busy={busy || undefined}>
        <textarea ref={box} rows={1} value={text} maxLength={4000} disabled={!!view.problem} aria-label={busy ? l("补充一句", "Add a word") : l("要做什么", "What to do")} placeholder={busy ? l("补充一句，它会照着改", "Add a word; it takes it from there") : mode === "show" ? l("问一个操作上的问题", "Ask how something is done") : l("说要做什么", "Say what to do")}
          onChange={(event) => setText(event.target.value)} onKeyDown={(event) => { if (event.nativeEvent.isTrusted && event.key !== "Process" && event.key !== "Unidentified") dictating.current = false; if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) send(event); }} />
        <div className="xn-geo-bar__row">
          <div className="xn-geo-choice" role="radiogroup" aria-label={l("怎么帮", "How to help")}>{([["do", l("替我做", "Do it")], ["show", l("教我", "Teach me")]] as const).map(([id, name]) => <button key={id} type="button" role="radio" aria-checked={mode === id} disabled={busy} onClick={() => setMode(id)}>{name}</button>)}</div>
          {window && <button type="button" className="xn-geo-only" disabled={busy} title={l("不再只看这一个窗口", "No longer only this window")} onClick={() => setWindow("")}><span>{l("只看：", "Only: ")}{(({ title, app }) => title || app)(windows.find((row) => row.id === window) ?? { title: "", app: "" })}</span><X size={13} aria-hidden="true" /></button>}
          <span className="xn-geo-bar__gap" />
          <button type="button" className="xn-geo-icon" aria-expanded={options} aria-controls="xn-geo-options" title={view.model ? l(`模型：${view.model.name}`, `Model: ${view.model.name}`) : l("设置", "Settings")} aria-label={l("设置", "Settings")} onClick={() => setOptions(!options)}><Settings2 size={16} aria-hidden="true" /></button>
          {liveVoice ? !view.problem && liveVoice({ label: l("实时语音：打开以后直接说，不用再点", "Live voice: switch it on and just speak"), disabled: !ready, onText: spoken, ...(view.platform === "win32" ? { instead: { label: l("先用 Windows 听写", "Use Windows dictation"), run: dictate } } : {}), ...(busy ? { onSpeaking: (on: boolean) => { api.listen(on).then(accept, () => undefined); } } : {}) }) : view.platform === "win32" && !view.problem && <button type="button" className="xn-geo-icon" title={l("用 Windows 的语音输入说出来", "Say it with Windows voice typing")} aria-label={l("语音输入", "Voice typing")} onClick={dictate}><Mic size={16} aria-hidden="true" /></button>}
          {busy && <button type="button" className="xn-geo-btn xn-geo-btn--stop" onClick={() => { api.stop().then(accept, fail); }}><Square size={12} fill="currentColor" aria-hidden="true" />{l("停下", "Stop")}</button>}
          <button type="submit" className="xn-geo-send" disabled={!text.trim() || sending || !ready} aria-label={busy ? l("补充", "Add") : l("开始", "Start")}><ArrowUp size={17} aria-hidden="true" /></button>
        </div>
      </form>
      {trouble && <p className="xn-geo-trouble" role="alert">{trouble}</p>}
    </div>
  </div>;
}
