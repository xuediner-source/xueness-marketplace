/** Geodesic's page: the window being worked, what is done in it, the question that needs an answer, and the line to say what is wanted. */
import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowUp, Mic, Settings2, Square } from "lucide-react";
import { EmptyState } from "@xueness/host";
import { api, said, useView, type Mode, type Model, type Settings, type View, type Win } from "./api";
import { Course } from "./Course";
import { Stage } from "./Stage";
import { askedThing, askWords, problemWords, useTr, type L } from "./words";
import "./geodesic.css";

export interface GeodesicPageProps { onOpenModels?: () => void; onOpenPlugins?: () => void }
/** The page's window; `window` in here is the one being worked. */
const window_ = globalThis.window;
/** What was being written survives a look at another page. */
let draft = "", chosenMode: Mode = "do";

function Asked({ view, l, accept, fail }: { view: View; l: L; accept(view: View): void; fail(error: unknown): void }) {
  const question = view.run!.question!, [sent, setSent] = useState(false), give = (yes: boolean): void => { setSent(true); api.answer(question.id, yes).then(accept, (error) => { setSent(false); fail(error); }); };
  return <div className="xn-geo-asked" role="alertdialog" aria-labelledby="xn-geo-asked" data-why={question.why}>
    <div><strong id="xn-geo-asked">{askWords(question, l)}</strong><p>{askedThing(question, l)}<span>{question.window || question.app}</span></p></div>
    <div><button type="button" className="xn-geo-btn" disabled={sent} onClick={() => give(false)} autoFocus>{l("不要", "No")}</button><button type="button" className="xn-geo-btn xn-geo-btn--yes" disabled={sent} onClick={() => give(true)}>{l("允许这一次", "Allow this once")}</button></div>
  </div>;
}

const keyOf = (model: Pick<Model, "providerId" | "model">): string => JSON.stringify([model.providerId, model.model]);
function Options({ view, l, save, onOpenModels }: { view: View; l: L; save(patch: Partial<Settings>): void; onOpenModels?: () => void }) {
  const { settings, model, models } = view, blind = settings.pictures === "off" || settings.pictures === "auto" && model?.image === false;
  return <div className="xn-geo-options" id="xn-geo-options">
    <label><span>{l("用哪个模型", "Model")}</span><select value={model ? keyOf(model) : ""} onChange={(event) => { const [providerId, name] = JSON.parse(event.target.value) as [string, string | null]; save({ model: { providerId, model: name } }); }}>
      {models.map((row) => <option key={keyOf(row)} value={keyOf(row)}>{row.name}{row.image === false ? l("（看不了图）", " (no pictures)") : ""}</option>)}</select></label>
    <label><span>{l("把画面发给模型", "Send the picture")}</span><select value={settings.pictures} onChange={(event) => save({ pictures: event.target.value as Settings["pictures"] })}>
      <option value="auto">{l("模型看得了图就发", "When the model takes pictures")}</option><option value="on">{l("总是发", "Always")}</option><option value="off">{l("不发，只发控件的名字", "Never; names of controls only")}</option></select></label>
    <label><span>{l("最多做几轮", "At most this many rounds")}</span><input type="number" min={3} max={100} defaultValue={settings.maxTurns} onBlur={(event) => { const value = Number(event.target.value); if (Number.isInteger(value) && value >= 3 && value <= 100) save({ maxTurns: value }); else event.target.value = String(settings.maxTurns); }} /></label>
    <p>{blind ? l("现在只读窗口里控件的名字。画布、游戏和图片里的内容它看不到。", "Only the names of the controls are read now. It cannot see canvases, games or what is in pictures.") : l("窗口的画面和控件的名字会发给这个模型。想用快一点的模型：反应越快，操作越顺。", "The picture of the window and the names of its controls go to this model. A faster model makes the work smoother.")}
      {onOpenModels && <button type="button" className="xn-geo-link" onClick={onOpenModels}>{l("管理模型", "Manage models")}</button>}</p>
  </div>;
}

export function GeodesicPage({ onOpenModels, onOpenPlugins }: GeodesicPageProps) {
  const { l, english } = useTr(), { view, error, accept } = useView(english), [text, setText] = useState(draft), [mode, setMode] = useState<Mode>(chosenMode), [windows, setWindows] = useState<Win[]>([]), [window, setWindow] = useState(""), [options, setOptions] = useState(false), [trouble, setTrouble] = useState<string | null>(null), [sending, setSending] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null), run = view?.run ?? null, busy = !!run && !run.outcome;
  useEffect(() => { draft = text; }, [text]);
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
  const save = (patch: Partial<Settings>): void => { api.settings(patch).then(accept, fail); };
  const examples: [string, Mode][] = [[l("在这个网页里找到联系方式，念给我听", "Find the contact details on this page and tell me"), "do"], [l("把这个窗口里的表格按日期排好", "Sort the table in this window by date"), "do"], [l("向下滚动", "Scroll down"), "do"], [l("怎么把这个文档另存为 PDF？", "How do I save this document as a PDF?"), "show"]];
  return <div className="xn-geo">
    <div className="xn-geo-main">
      {view.problem && <div className="xn-geo-notice" role="status"><p>{problemWords(view.problem.code, view.problem.message, l)}</p>{view.problem.code === "os_cua_off" && onOpenPlugins && <button type="button" className="xn-geo-btn" onClick={onOpenPlugins}>{l("去插件管理", "Open the plugin manager")}</button>}</div>}
      {!view.problem && !view.model && <div className="xn-geo-notice" role="status"><p>{l("还没有模型。滚动、按键、打开程序这类话不用模型也行；别的要先加一个。", "There is no model yet. Scrolling, keys and opening apps work without one; anything else needs one.")}</p>{onOpenModels && <button type="button" className="xn-geo-btn" onClick={onOpenModels}>{l("添加模型", "Add a model")}</button>}</div>}
      {error && <p className="xn-geo-hint" role="status">{l("和后台的连接断了，正在重连…", "The connection broke; reconnecting…")}</p>}
      <div className="xn-geo-body" data-run={run ? "" : undefined}>
        <Stage run={run} l={l} />
        {run || view.past.length > 0 ? <Course run={run} past={view.past} l={l} mac={mac} onAgain={(request) => { setText(request); box.current?.focus(); }} /> : null}
      </div>
      {!run && <div className="xn-geo-hello"><h2>{l("要在眼前的窗口里做什么？", "What should be done in the window in front of you?")}</h2>
        <p>{l("说一句话，它就在那个窗口里点、按、输入。付款、发送、删除、登录之前一定先问你，密码由你自己输。", "Say it in a sentence and it clicks, presses and types there. It asks before every payment, sending, deletion and sign-in, and you type passwords yourself.")}{view.shortcut && l(` 在别的窗口里按 ${view.shortcut} 就能叫出这里。`, ` ${view.shortcut} brings this page up from any window.`)}</p>
        <ul>{examples.map(([example, kind]) => <li key={example}><button type="button" onClick={() => { setText(example); setMode(kind); box.current?.focus(); }}>{example}</button></li>)}</ul></div>}
    </div>
    <div className="xn-geo-foot">
      {run?.question && <Asked key={run.question.id} view={view} l={l} accept={accept} fail={fail} />}
      {options && <Options view={view} l={l} save={save} {...(onOpenModels ? { onOpenModels } : {})} />}
      <form className="xn-geo-bar" onSubmit={send} data-busy={busy || undefined}>
        <textarea ref={box} rows={1} value={text} maxLength={4000} disabled={!!view.problem} aria-label={busy ? l("补充一句", "Add a word") : l("要做什么", "What to do")} placeholder={busy ? l("补充一句，它会照着改", "Add a word; it takes it from there") : mode === "show" ? l("问一个操作上的问题", "Ask how something is done") : l("说要做什么", "Say what to do")}
          onChange={(event) => setText(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) send(event); }} />
        <div className="xn-geo-bar__row">
          <div className="xn-geo-choice" role="radiogroup" aria-label={l("怎么帮", "How to help")}>{([["do", l("替我做", "Do it")], ["show", l("教我", "Teach me")]] as const).map(([id, name]) => <button key={id} type="button" role="radio" aria-checked={mode === id} disabled={busy} onClick={() => setMode(id)}>{name}</button>)}</div>
          <select className="xn-geo-window" value={window} disabled={busy || !!view.problem} aria-label={l("在哪个窗口", "In which window")} onFocus={look} onChange={(event) => setWindow(event.target.value)}><option value="">{l("眼前的窗口", "The window in front")}</option>{windows.map((row) => <option key={row.id} value={row.id}>{row.title || row.app}</option>)}</select>
          <span className="xn-geo-bar__gap" />
          <button type="button" className="xn-geo-icon" aria-expanded={options} aria-controls="xn-geo-options" title={view.model ? l(`模型：${view.model.name}`, `Model: ${view.model.name}`) : l("设置", "Settings")} aria-label={l("设置", "Settings")} onClick={() => setOptions(!options)}><Settings2 size={16} aria-hidden="true" /></button>
          {view.platform === "win32" && !view.problem && <button type="button" className="xn-geo-icon" title={l("用 Windows 的语音输入说出来", "Say it with Windows voice typing")} aria-label={l("语音输入", "Voice typing")} onClick={() => { box.current?.focus(); api.dictate().catch(fail); }}><Mic size={16} aria-hidden="true" /></button>}
          {busy && <button type="button" className="xn-geo-btn xn-geo-btn--stop" onClick={() => { api.stop().then(accept, fail); }}><Square size={12} fill="currentColor" aria-hidden="true" />{l("停下", "Stop")}</button>}
          <button type="submit" className="xn-geo-send" disabled={!text.trim() || sending || !ready} aria-label={busy ? l("补充", "Add") : l("开始", "Start")}><ArrowUp size={17} aria-hidden="true" /></button>
        </div>
      </form>
      {trouble && <p className="xn-geo-trouble" role="alert">{trouble}</p>}
    </div>
  </div>;
}
