/** From a picture back to words: what the file itself remembers, or what a text model that can see makes of it. */
import { useEffect, useRef, useState, type DragEvent } from "react";
import { Check, Copy, ImagePlus, RotateCcw, ScanSearch } from "lucide-react";
import { isNumberSpec, upload, type Params, type Task, type Thought } from "./api";
import { toForm } from "./bench";
import { useEyes } from "./Eyes";
import { useTr, type Text } from "./i18n";
import type { Reversed, Want } from "./loraApi";
import { factsOf, shrink, sizeFor, type PictureFacts } from "./pictureFacts";
import { currentMemory, remember, useMemory, useRecipe, useStudio, type Reversing } from "./studio";
import { ThoughtPanel } from "./ThoughtPanel";
import { thoughtApi, thoughtPicture, useOutcome, useThinking } from "./thoughts";
import { Button, Choice, Dialog, Notice, useAction } from "./ui";
import "./reverse.css";

/** A picture that is already there, such as a finished piece. */
export interface ReverseSource { url: string; name: string }

const PART_WORDS: Readonly<Record<string, Text>> = {
  subject: { zh: "主体", en: "Subject" }, setting: { zh: "场景", en: "Setting" }, composition: { zh: "构图", en: "Composition" }, light: { zh: "光线", en: "Light" }, lens: { zh: "镜头", en: "Lens" },
  medium: { zh: "画法", en: "Medium" }, colours: { zh: "颜色", en: "Colours" }, mood: { zh: "气氛", en: "Mood" }, lettering: { zh: "文字", en: "Lettering" },
};
/** Tasks that draw from a description. The others would take the prompt for an instruction to change something. */
const FROM_WORDS: ReadonlySet<Task> = new Set<Task>(["t2i", "i2i", "t2v"]);
const KINDS = "image/png,image/jpeg,image/webp";
const failure = (zh: string, en: string): Error => Object.assign(new Error(zh), { payload: { error: zh, errorEn: en } });

const BLANK: Reversing = { open: true, url: null, name: "", file: null, small: null, facts: null, want: "whole", hint: "", edited: null, asked: null };
/** Opens the dialog, for a picture or for the last one. What is being read, or was read, is there again. */
export function openReverse(source: ReverseSource | null, last: Thought | null): void {
  remember(({ reversing: kept }) => {
    if (kept && (source ? kept.url === source.url : kept.small || kept.url)) return { reversing: { ...kept, open: true } };
    if (source) return { reversing: { ...BLANK, ...source } };
    // Asked for before the page was loaded again: the service still has the picture.
    return { reversing: last?.picture && last.open ? { ...BLANK, url: thoughtPicture(last.id), name: last.title || "picture", asked: last.id } : BLANK };
  });
}
const patch = (next: Partial<Reversing>): void => remember(({ reversing }) => ({ reversing: reversing && { ...reversing, ...next } }));

/** One for the whole studio. Closing it stops nothing. */
export function ReverseDialog({ state }: { state: Reversing }) {
  const { l, pick, locale } = useTr(), { status, models } = useStudio(), eyes = useEyes(), { recipe, task } = useRecipe(), { request, workflow } = useMemory(), act = useAction(), think = useThinking(status, "reverse"), input = useRef<HTMLInputElement>(null), [over, setOver] = useState(false);
  const { small, facts, file, want, hint, edited, asked, url, name } = state, [reference, setReference] = useState(false), [copied, setCopied] = useState(false), onClose = (): void => patch({ open: false });
  const thought = asked && think.thought?.id === asked ? think.thought : null, found = useOutcome<Reversed>(thought), result = found && { ...found.result, want: (found.ask.want ?? "whole") as Want }, prompt = edited && edited.id === found?.id ? edited.prompt : result?.prompt ?? "", setPrompt = (next: string): void => { if (found) patch({ edited: { id: found.id, prompt: next } }); };
  const looking = think.busy && (!think.thought || think.thought.id === asked || think.thought.state !== "running"), stays = recipe !== null && FROM_WORDS.has(task), target = stays ? recipe : models?.recipes.find((row) => row.id === models.best.t2i) ?? null;
  const family = models?.families.find((row) => row.id === target?.family), takesPicture = stays && !workflow && (target?.pictures?.max ?? 0) > 0 && status.engine.state === "running";

  const accept = async (next: File, signal: AbortSignal): Promise<void> => {
    if (!KINDS.split(",").includes(next.type)) throw failure("只能放 PNG、JPG 或 WebP 图片", "Only PNG, JPG and WebP pictures work here");
    const [seen, known] = await Promise.all([shrink(next).catch(() => { throw failure("这张图片打不开，可能已经损坏", "This picture can not be opened; it may be damaged"); }), factsOf(next)]);
    if (signal.aborted) return;
    patch({ file: next, small: seen, facts: known }); setCopied(false);
  };
  const take = (next: File | undefined): void => { if (!next || looking) return; patch({ ...BLANK, want, hint, name: next.name, file: next }); void act.run("read", (signal) => accept(next, signal)); };
  const latest = useRef(take);
  latest.current = take;
  useEffect(() => {
    // Closed before it was read, or here for the first time.
    if (file && !small) take(file);
    else if (url && !small) void act.run("read", async (signal) => {
      const response = await fetch(url, { signal, credentials: "same-origin" });
      if (!response.ok) throw failure("这张图片读不到了，可能被移动或删除", "This picture can not be read; it may have been moved or deleted");
      const blob = await response.blob();
      await accept(new File([blob], name, { type: blob.type.split(";")[0]! }), signal);
    });
    // While this is open a pasted picture is meant for it, not for the form behind.
    const paste = (event: ClipboardEvent): void => { const next = [...event.clipboardData?.files ?? []].find((item) => item.type.startsWith("image/")); if (next) { event.preventDefault(); event.stopImmediatePropagation(); latest.current(next); } };
    document.addEventListener("paste", paste, true);
    return () => document.removeEventListener("paste", paste, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the picture it was opened with never changes
  }, []);
  const drop = (event: DragEvent): void => { event.preventDefault(); event.stopPropagation(); setOver(false); take([...event.dataTransfer.files].find((item) => item.type.startsWith("image/"))); };

  const start = (): void => {
    if (!small) return;
    setCopied(false); act.clear();
    void think.start("reverse", name, { picture: { mime: small.mime, data: small.data }, want, family: target?.family ?? null, language: locale, ...eyes.choice, ...(hint.trim() ? { hint: hint.trim() } : {}) }).then((id) => { if (id) patch({ asked: id, edited: null }); });
  };
  // A look or a layout alone names no subject, so it joins what is already written instead of replacing it.
  const joins = result !== null && result.want !== "whole" && request.trim() !== "";
  const putIn = (words: string, extra: Partial<Params>, join = false): void => {
    void act.run("use", async (signal) => {
      const images = reference && takesPicture && file ? [(await upload(file, signal)).name] : null;
      if (signal.aborted) return;
      if (thought) void thoughtApi.settle(thought.id).catch(() => undefined);
      // A workflow of the user's own keeps its own shape and settings and only takes the words.
      if (currentMemory().workflow) { remember((now) => ({ view: "create", reversing: null, plan: null, planned: null, request: join ? `${now.request.trim()}\n${words.trim()}` : words.trim() })); return; }
      toForm(); remember((now) => {
        const { images: _images, mask: _mask, video: _video, lastImage: _last, ...plain } = now.params;
        return { view: "create", reversing: null, request: join ? `${now.request.trim()}\n${words.trim()}` : words.trim(), plan: null, params: { ...(stays ? now.params : plain), ...extra, ...(images ? { images, mask: "" } : {}) }, ...(stays ? {} : { task: "t2i" as const, recipe: null }) };
      });
    });
  };
  const negativeOf = (text: string): Partial<Params> => text && target?.params.negative ? { negative: text } : {};
  const takeFacts = (known: PictureFacts): void => {
    const extra: Partial<Params> = { ...negativeOf(known.negative), ...(target && small ? sizeFor(target, known.width ?? small.width, known.height ?? small.height, true) : {}) };
    // Steps, guidance and seed only mean the same with the model they were made with.
    if (target && known.model && target.uses.some((id) => models?.files[id]?.name.replace(/\.\w+$/u, "") === known.model!.replace(/\.(?:safetensors|ckpt|gguf|sft)$/iu, ""))) for (const key of ["steps", "cfg", "seed"] as const) { const spec = target.params[key], value = known[key]; if (value !== undefined && isNumberSpec(spec) && value >= spec.min && value <= spec.max) extra[key] = value; }
    putIn(known.prompt, extra);
  };
  const copy = (text: string): void => { void act.run("copy", async () => { try { await navigator.clipboard.writeText(text); } catch { throw failure("复制不了，请选中文字手动复制", "It could not be copied; select the text and copy it yourself"); } setCopied(true); }); };
  useEffect(() => { if (!copied) return; const timer = setTimeout(() => setCopied(false), 2000); return () => clearTimeout(timer); }, [copied]);

  const factRows = facts ? [facts.width && facts.height ? `${facts.width}×${facts.height}` : "", facts.steps !== undefined ? l(`${facts.steps} 步`, `${facts.steps} steps`) : "", facts.cfg !== undefined ? `CFG ${facts.cfg}` : "", facts.seed !== undefined ? l(`种子 ${facts.seed}`, `seed ${facts.seed}`) : "", facts.model ?? ""].filter(Boolean) : [];
  const writtenFor = family ? stays ? l(`按 ${family.name} 的写法来写`, `Written for ${family.name}`) : l(`按 ${family.name} 的写法来写，用的时候会切到「画图」`, `Written for ${family.name}; using it switches to "Picture"`) : l("按通用写法来写", "Written in a general way");
  return <Dialog wide title={l("从图片反推提示词", "Prompt from a picture")} onClose={onClose} footer={small && <>
    <span>{looking ? l("可以关掉这里去做别的，看完了会在创作页告诉你", "You can close this and do something else; the Create page tells you when it is ready") : joins ? l("会接在你已经写的话后面", "It is added after what you already wrote") : writtenFor}</span>
    {!looking && <Button kind={result ? "plain" : "main"} disabled={!eyes.ready || act.busy !== null} icon={result ? <RotateCcw size={14} aria-hidden="true" /> : <ScanSearch size={14} aria-hidden="true" />} onClick={start}>{result ? l("重新反推", "Read it again") : l("开始反推", "Read the picture")}</Button>}
    {result && !looking && <Button kind="main" busy={act.busy === "use"} disabled={!prompt.trim()} onClick={() => putIn(prompt, { ...negativeOf(result.negative), ...(target ? sizeFor(target, small.width, small.height) : {}) }, joins)}>{l("用这个提示词", "Use this prompt")}</Button>}
  </>}>
    <div className="xn-cu-reverse" data-over={over || undefined} onDragOver={(event) => { event.preventDefault(); setOver(true); }} onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node)) setOver(false); }} onDrop={drop}>
      <div className="xn-cu-reverse__picture" data-empty={!small || undefined}>
        {small && <img src={small.url} alt={l("要反推的图片", "The picture to read")} />}
        <button type="button" className="xn-cu-sources__add" data-autofocus disabled={looking} onClick={() => input.current?.click()}><ImagePlus size={16} aria-hidden="true" /><span>{act.busy === "read" ? l("正在读图片…", "Reading the picture…") : small ? l("换一张", "Another picture") : l("放一张图片", "Add a picture")}</span><small>{l("拖进来、粘贴，或点这里选", "Drop, paste or click")}</small></button>
        <input ref={input} type="file" hidden accept={KINDS} onChange={(event) => { take(event.target.files?.[0]); event.target.value = ""; }} />
        {!!result?.palette.length && <ul className="xn-cu-reverse__palette" aria-label={l("主要颜色", "Main colours")}>{result.palette.map((colour) => <li key={colour}><i style={{ background: colour }} aria-hidden="true" /><code>{colour}</code></li>)}</ul>}
      </div>
      {small && <div className="xn-cu-reverse__main">
        {facts && <section className="xn-cu-reverse__facts" aria-label={l("图里带着原来的提示词", "The picture carries its original prompt")}>
          <header><strong>{l("图里带着原来的提示词", "The picture carries its original prompt")}</strong><Button kind={result ? "plain" : "main"} busy={act.busy === "use"} disabled={looking} onClick={() => takeFacts(facts)}>{l("直接用", "Use it")}</Button></header>
          <p>{facts.prompt}</p>{facts.negative && <p><small>{l("不想要的：", "Avoid: ")}{facts.negative}</small></p>}
          {factRows.length > 0 && <small>{factRows.join(" · ")}</small>}
          <small>{l("这是作图时写进文件的，比反推准，不用文本模型。", "It was written into the file when the picture was made, so it is exact and needs no text model.")}</small>
        </section>}
        <Choice<Want> label={l("要拿走什么", "What to take")} value={want} onChange={(next) => patch({ want: next })} options={[
          { id: "whole", label: l("整张复现", "The whole picture"), hint: l("内容、构图和画风都要", "Content, arrangement and look") },
          { id: "style", label: l("只要画风", "Only the look"), hint: l("画法、光线、颜色和气氛，不管画了什么", "Medium, light, colours and mood, whatever is shown") },
          { id: "layout", label: l("只要构图", "Only the layout"), hint: l("取景、角度和位置，不管画风", "Framing, angle and placement, whatever the style") },
        ]} />
        {eyes.picker}
        {eyes.ready && <div className="xn-cu-reverse__ask">
          <label><span>{l("另外的要求（可不写）", "Anything else (optional)")}</span><input value={hint} maxLength={600} placeholder={l("比如：换成夜景，不要文字", "For example: at night, without lettering")} onChange={(event) => patch({ hint: event.target.value })} onKeyDown={(event) => { if (event.key === "Enter" && !event.nativeEvent.isComposing && !act.busy && !looking) start(); }} /></label>
        </div>}
        {looking && thought && <ThoughtPanel thought={thought} compact />}
        {!looking && think.error && (thought?.state === "failed" || !think.thought?.error) && <Notice tone="error" onClose={think.clear}>{think.error}</Notice>}
        {result && !looking && <section className="xn-cu-reverse__result" aria-label={l("反推的结果", "Result")} aria-live="polite">
          <header><strong>{result.title}</strong><Button kind="quiet" icon={copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />} disabled={looking} onClick={() => copy(prompt)}>{copied ? l("已复制", "Copied") : l("复制", "Copy")}</Button></header>
          <textarea rows={6} value={prompt} aria-label={l("提示词，可以改", "Prompt, can be edited")} onChange={(event) => setPrompt(event.target.value)} />
          {result.negative && <p><small>{l("不想要的：", "Avoid: ")}{result.negative}</small></p>}
          {result.parts.length > 0 && <dl>{result.parts.map((part, index) => <div key={`${part.key}-${index}`}><dt>{PART_WORDS[part.key] ? pick(PART_WORDS[part.key]) : part.key}</dt><dd>{part.text}</dd></div>)}</dl>}
          <small>{[result.note, result.model && l(`由 ${result.model} 看图写成`, `Written by ${result.model}`)].filter(Boolean).join(" · ")}</small>
          {takesPicture && <label className="xn-cu-reverse__also"><input type="checkbox" checked={reference} onChange={(event) => setReference(event.target.checked)} /><span>{l("把这张图也当参考", "Use this picture as a reference too")}</span></label>}
        </section>}
        {!looking && thought && thought.state !== "failed" && <ThoughtPanel key={thought.id} thought={thought} compact />}
      </div>}
    </div>
    {act.error && <Notice tone="error" onClose={act.clear}>{act.error}</Notice>}
  </Dialog>;
}
