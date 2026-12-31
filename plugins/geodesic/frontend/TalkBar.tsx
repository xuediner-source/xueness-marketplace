/**
 * The bar above all windows: what is said into it is done on the screen, and no page has to be opened for it. It shows what
 * was heard, the step under way, what came of it, and the question that needs a yes. The app lends the window (`shell`) and
 * the microphone (`ear`).
 */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type FormEvent, type ReactNode } from "react";
import { ArrowUp, Keyboard, Mic, Square, X } from "lucide-react";
import { api, said, useView, type LogRow, type Run, type View } from "./api";
import { askedThing, askWords, endWords, lineWords, phaseWords, problemWords, stuckWords, useTr, type L } from "./words";
import "./talk.css";

export interface TalkShell {
  subscribe(callback: (message: { kind: "listen" | "live" | "release" | "quiet" }) => void): () => void;
  size(width: number, height: number): void;
  listening(on: boolean): void;
  typing(on: boolean): void;
  hide(): void;
  /** Opens Xueness: the page of this plugin, or where the transcription service is entered. */
  page(where?: "voice"): void;
}
export interface TalkNow { state: "off" | "starting" | "listening" | "speaking" | "writing"; heard: string; trouble: { code: "none" | "denied" | "missing" | "service" | "closed"; text: string } | null }
export interface TalkEar {
  /** `patient`: a pause ends no sentence, because the person says when they have finished. */
  start(ear: { onText(text: string): void; onSpeaking(on: boolean): void }, patient: boolean): void;
  patient(on: boolean): void;
  /** What was said so far is the whole sentence. */
  finish(): void;
  stop(): void;
  subscribe(tell: () => void): () => void;
  current(): TalkNow;
  recent(): readonly number[];
}
export interface TalkBarProps { shell: TalkShell; ear: TalkEar }

const STOP = /^(?:停|停下(?:来)?|停止|别动(?:了)?|不要动(?:了)?|取消|算了|住手|没事(?:了)?|stop|cancel|never mind)[。.!！\s]*$/iu;
/** Room for the shadow. */
const MARGIN = 12;
/** Nobody speaks for this long and nothing is done: the microphone goes off. Then the bar goes, later when there is something to read. */
const QUIET_MS = 45_000, LEAVE_MS = 7_000, READ_MS = 24_000, STILL_MS = 1600;

/** Light on its way past a mass: straight while it is quiet, bent as loudly as somebody speaks. */
function Light({ ear, on }: { ear: TalkEar; on: boolean }) {
  useSyncExternalStore(ear.subscribe, () => ear.recent().at(-1) ?? 0, () => 0);
  const values = ear.recent().slice(-28), width = 64, last = Math.max(1, values.length - 1);
  const points = values.map((value, at) => { const x = at / last, ends = Math.sin(Math.PI * x); return `${(x * width).toFixed(1)},${(10 - Math.sin(x * Math.PI * 5) * ends * (on ? value : 0) * 9).toFixed(1)}`; });
  return <svg className="xn-talk__light" viewBox={`0 0 ${width} 20`} width={width} height={20} aria-hidden="true"><polyline points={points.length > 1 ? points.join(" ") : `0,10 ${width},10`} /><circle cx={width / 2} cy="10" r="2.6" /></svg>;
}

const troubleWords = ({ code, text }: NonNullable<TalkNow["trouble"]>, l: L): string => code === "none" ? l("还没有转写服务。可以先打字，或者去设置里填一个", "No transcription service yet. Type instead, or enter one in the settings")
  : code === "denied" ? l("麦克风用不了，请在系统的隐私设置里允许 Xueness 使用麦克风", "The microphone is not allowed; allow it for Xueness in the system's privacy settings")
  : code === "missing" ? l("没有找到麦克风", "There is no microphone") : code === "closed" ? l("麦克风断开了", "The microphone was disconnected") : text || l("转写服务没有回答", "The transcription service did not answer");
/** The step that is being done, or was done last. */
function stepWords(run: Run, l: L, mac: boolean): string {
  const row = [...run.log].reverse().find((one) => one.kind === "line" && (one.state === "running" || one.state === "done"));
  return run.phase === "thinking" && row ? `${lineWords(row, l, mac)}…` : run.phase === "acting" && row ? lineWords(row, l, mac) : phaseWords(run.phase, l);
}
/** What it said, or how it ended. */
function resultOf(run: Run, l: L, mac: boolean): { text: string; tone: "said" | "trouble" } | null {
  const said = [...run.log].reverse().find((row: LogRow) => row.kind === "say" || row.kind === "answer"), problem = [...run.log].reverse().find((row) => row.kind === "problem");
  if (!run.outcome) return said ? { text: said.text, tone: "said" } : null;
  const { ending } = run.outcome;
  if (ending === "stuck") return { text: stuckWords(run.outcome, l, mac) ?? endWords(ending, l), tone: "trouble" };
  if (ending === "failed") return { text: problem?.text || run.outcome.text || endWords(ending, l), tone: "trouble" };
  return { text: said?.text || run.outcome.text || endWords(ending, l), tone: ending === "limit" ? "trouble" : "said" };
}

export function TalkBar({ shell, ear }: TalkBarProps) {
  const { l, english } = useTr(), { view, error, accept } = useView(english), now = useSyncExternalStore(ear.subscribe, ear.current, ear.current);
  const [typing, setTyping] = useState(false), [text, setText] = useState(""), [note, setNote] = useState<string | null>(null), [since, setSince] = useState(0), [touched, setTouched] = useState(0), [answered, setAnswered] = useState(""), [over, setOver] = useState(false);
  const root = useRef<HTMLDivElement>(null), field = useRef<HTMLInputElement>(null), dictating = useRef(false), closing = useRef(false), patient = useRef(true), wants = useRef(false), latest = useRef<View | null>(null);
  latest.current = view;
  const run = view?.run && (!view.run.outcome || view.run.startedAt >= since) ? view.run : null, busy = !!run && !run.outcome, mac = view?.platform === "darwin", on = now.state !== "off";
  const welcome = !!view && !view.problem && !view.settings.welcomed && view.canSeeAll === true, // Every request counts its questions from the beginning, so a number alone may belong to one that was answered before.
    asked = run?.question ? `${run.startedAt}:${run.question.id}` : "", question = run?.question && asked !== answered ? run.question : null;

  const fail = useCallback((cause: unknown): void => setNote(said(cause, english)), [english]);
  const say = useCallback((words: string): void => {
    const request = words.trim();
    if (closing.current) { closing.current = false; ear.stop(); }
    if (!request) return;
    setNote(null); setTouched(Date.now());
    const working = !!latest.current?.run && !latest.current.run.outcome;
    if (!working && STOP.test(request)) { ear.stop(); shell.hide(); return; }
    api.run(request, "do", null).then(accept, fail);
  }, [accept, ear, fail, shell]);
  const speaking = useCallback((begun: boolean): void => {
    setTouched(Date.now());
    if (begun || latest.current?.run && !latest.current.run.outcome) api.listen(begun).then(accept, () => undefined);
    if (begun) { setNote(null); return; }
    if (closing.current) { closing.current = false; ear.stop(); setNote("?"); }
  }, [accept, ear]);
  const begin = useCallback((): void => { closing.current = false; ear.start({ onText: say, onSpeaking: speaking }, patient.current); }, [ear, say, speaking]);
  const type = useCallback((open: boolean): void => { setTyping(open); shell.typing(open); if (open) setTimeout(() => field.current?.focus(), 30); else dictating.current = false; }, [shell]);

  // The first time, what will be seen and where it goes is said before anything is listened to.
  useEffect(() => { if (view && wants.current) { if (view.problem) wants.current = false; else if (!welcome) { wants.current = false; begin(); } } }, [view, welcome, begin]);
  useEffect(() => shell.subscribe(({ kind }) => {
    setTouched(Date.now());
    if (kind === "listen") { patient.current = true; setNote(null); type(false); if (!latest.current?.run || latest.current.run.outcome) setSince(Date.now()); if (latest.current && !latest.current.problem && latest.current.settings.welcomed) begin(); else wants.current = true; }
    if (kind === "live") { patient.current = false; ear.patient(false); }
    if (kind === "release") { if (wants.current) { patient.current = false; return; } if (["off", "starting"].includes(ear.current().state)) { ear.stop(); setNote("?"); return; } closing.current = true; ear.finish(); }
    if (kind === "quiet") { wants.current = false; ear.stop(); }
  }), [shell, ear, begin, type]);
  useEffect(() => { shell.listening(on); }, [on, shell]);
  // Without anything that writes down speech, the line to type into is what helps.
  useEffect(() => { if (now.trouble?.code === "none") type(true); }, [now.trouble, type]);
  useEffect(() => { if (!dictating.current || !text.trim()) return undefined; const timer = setTimeout(() => { if (dictating.current) { type(false); say(text); setText(""); } }, STILL_MS); return () => clearTimeout(timer); }, [text, say, type]);

  const result = run ? resultOf(run, l, mac) : null, talking = now.state === "speaking" || now.state === "writing", waits = busy || typing || welcome || over || talking || !!view?.problem;
  useEffect(() => {
    if (waits) return undefined;
    const timer = setTimeout(() => { ear.stop(); shell.hide(); }, on ? QUIET_MS : result || note ? READ_MS : LEAVE_MS);
    return () => clearTimeout(timer);
  }, [waits, on, touched, result?.text, note, ear, shell]); // eslint-disable-line react-hooks/exhaustive-deps
  // The window is as large as the bar: what it does not need stays free for the windows under it.
  useEffect(() => {
    const node = root.current;
    if (!node) return undefined;
    const tell = (): void => shell.size(Math.ceil(node.offsetWidth) + 2 * MARGIN, Math.ceil(node.offsetHeight) + 2 * MARGIN), watch = new ResizeObserver(tell);
    watch.observe(node); tell();
    return () => watch.disconnect();
  }, [shell]);

  const give = (yes: boolean): void => { if (!question) return; setAnswered(asked); api.answer(question.id, yes).then(accept, (cause) => { setAnswered(""); fail(cause); }); };
  const settle = (scope: "screen" | "window"): void => { api.settings({ welcomed: true, scope }).then(accept, fail); };
  const dictate = (): void => { type(true); dictating.current = true; api.dictate().catch((cause: unknown) => { dictating.current = false; fail(cause); }); };
  const submit = (event: FormEvent): void => { event.preventDefault(); if (!text.trim()) return; type(false); say(text); setText(""); };
  const words = view?.problem ? problemWords(view.problem.code, view.problem.message, l) : error && !view ? l("正在连接…", "Connecting…") : talking ? now.heard || (now.state === "writing" ? l("正在写成字…", "Writing it down…") : l("在听…", "Listening…"))
    : question ? l("等你回答", "Waiting for you") : busy ? stepWords(run!, l, mac) : now.trouble ? troubleWords(now.trouble, l) : now.state === "starting" ? l("正在打开麦克风…", "Opening the microphone…")
    : on ? patient.current ? l("说吧，松开就做", "Speak; let go and it is done") : l("说吧，说完停一下就做", "Speak; a pause and it is done") : note === "?" ? l("没听到，再说一次", "Nothing was heard; say it again") : note ?? l("点麦克风说，或者打字", "Press the microphone and speak, or type");
  const card: ReactNode = welcome ? <div className="xn-talk__card" role="dialog" aria-labelledby="xn-talk-first">
    <strong id="xn-talk-first">{l("它会看整个屏幕", "It looks at the whole screen")}</strong>
    <p>{l(`你一开口，屏幕上看得到的东西都会发给「${view?.model?.name ?? "你选的模型"}」，好决定点哪里，开着的聊天和邮件也在里面。付款、发送、删除、登录之前一定先问你，密码由你自己输。`, `Once you speak, everything that can be seen on the screen goes to “${view?.model?.name ?? "the model you chose"}”, so that it knows where to click, open chats and mail included. It asks before every payment, sending, deletion and sign-in, and you type passwords yourself.`)}</p>
    <div><button type="button" onClick={() => settle("window")}>{l("只看眼前的窗口", "Only the window in front")}</button><button type="button" className="xn-talk__yes" onClick={() => settle("screen")}>{l("知道了，开始", "All right, begin")}</button></div>
  </div> : question ? <div className="xn-talk__card" role="alertdialog" aria-labelledby="xn-talk-asked" data-tone="ask">
    <strong id="xn-talk-asked">{askWords(question, l)}</strong><p>{askedThing(question, l)}{question.window ? ` · ${question.window}` : ""}</p>
    <div><button type="button" onClick={() => give(false)}>{l("不要", "No")}</button><button type="button" className="xn-talk__yes" onClick={() => give(true)}>{l("允许这一次", "Allow this once")}</button></div>
  </div> : result ? <div className="xn-talk__card" data-tone={result.tone} role="status"><p>{result.text}</p></div> : null;

  return <div className="xn-talk" ref={root} data-state={question ? "ask" : talking ? "hear" : busy ? "work" : on ? "listen" : "rest"} onMouseEnter={() => setOver(true)} onMouseLeave={() => { setOver(false); setTouched(Date.now()); }}>
    {card}
    <form className="xn-talk__bar" onSubmit={submit}>
      <button type="button" className="xn-talk__mic" aria-pressed={on} disabled={!!view?.problem || welcome} title={on ? l("停止听", "Stop listening") : l("说话", "Speak")} aria-label={on ? l("停止听", "Stop listening") : l("说话", "Speak")} onClick={() => { setTouched(Date.now()); if (on) ear.stop(); else { type(false); patient.current = false; begin(); } }}><Mic size={17} aria-hidden="true" /></button>
      {typing ? <input ref={field} value={text} maxLength={4000} aria-label={l("要做什么", "What to do")} placeholder={l("写下要做什么，按回车", "Write what to do and press Enter")} onChange={(event) => setText(event.target.value)} onKeyDown={(event) => { if (event.nativeEvent.isTrusted && event.key !== "Process" && event.key !== "Unidentified") dictating.current = false; if (event.key === "Escape") type(false); }} />
        : <>{on && !busy && <Light ear={ear} on={now.state === "speaking"} />}<span className="xn-talk__words" role="status" aria-live="polite" title={words}>{words}</span></>}
      {typing && view?.platform === "win32" && now.trouble?.code === "none" && <button type="button" className="xn-talk__link" onClick={dictate}>{l("用 Windows 听写", "Windows dictation")}</button>}
      {(now.trouble?.code === "none" && !busy || view?.problem) && <button type="button" className="xn-talk__link" onClick={() => shell.page(view?.problem ? undefined : "voice")}>{l("去设置", "Settings")}</button>}
      {typing ? <button type="submit" className="xn-talk__icon" disabled={!text.trim()} title={l("开始", "Start")} aria-label={l("开始", "Start")}><ArrowUp size={16} aria-hidden="true" /></button>
        : <button type="button" className="xn-talk__icon" disabled={!!view?.problem || welcome} title={l("打字", "Type")} aria-label={l("打字", "Type")} onClick={() => { ear.stop(); type(true); }}><Keyboard size={16} aria-hidden="true" /></button>}
      {busy && <button type="button" className="xn-talk__stop" onClick={() => { api.stop().then(accept, fail); }}><Square size={10} fill="currentColor" aria-hidden="true" />{l("停下", "Stop")}</button>}
      <button type="button" className="xn-talk__icon" title={l("收起", "Close")} aria-label={l("收起", "Close")} onClick={() => { ear.stop(); type(false); shell.hide(); }}><X size={16} aria-hidden="true" /></button>
    </form>
  </div>;
}
