/** Which model looks at a picture: one of Xueness's text models that can see, or the vision model in ComfyUI's folder. */
import type { ReactNode } from "react";
import type { TextModel } from "./api";
import { useTr } from "./i18n";
import { modelKey } from "./modelKey";
import { remember, useMemory, useStudio } from "./studio";
import { Button, Notice } from "./ui";

const HERE = "here";
/** What a request carries. */
export type EyesChoice = { eyes: "here" } | { textModel: TextModel | null };

export function useEyes(): { choice: EyesChoice; ready: boolean; /** The choice, or what to do when there is none. */ picker: ReactNode } {
  const { l } = useTr(), { status, models, openModels, getModels } = useStudio(), { eyes } = useMemory(), here = models?.eyes.here ?? null, rows = status.canThink ? status.textModels : [];
  const own = rows.find((row) => modelKey(row) === eyes) ?? rows.find((row) => modelKey(row) === modelKey(status.settings.textModel)) ?? rows[0] ?? null, local = here !== null && (eyes === HERE || !own);
  const get = models && !here && models.files[models.eyes.get], fetchOne = get && <Button onClick={() => getModels({ files: [get.id] })}>{l("下载一个本机的", "Get one for this computer")}</Button>;
  if (!own && !here) return { choice: { textModel: null }, ready: false, picker: <Notice tone="warn" action={<>{openModels && <Button onClick={openModels}>{l("去模型设置", "Model settings")}</Button>}{fetchOne}</>}>{l("看图要靠一个能看图的模型，现在还没有。", "Looking at pictures needs a model that can see, and there is none yet.")}</Notice> };
  const file = here?.split(/[\\/]/u).at(-1)!.replace(/\.\w+$/u, "");
  return {
    ready: true, choice: local ? { eyes: HERE } : { textModel: own && { providerId: own.providerId, model: own.model } },
    picker: <div className="xn-cu-eyes">
      <label><span>{l("用哪个模型看图", "Which model looks")}</span><select value={local ? HERE : modelKey(own)} onChange={(event) => remember({ eyes: event.target.value })}>
        {rows.map((row) => <option key={modelKey(row)} value={modelKey(row)}>{row.name}</option>)}{here && <option value={HERE}>{l(`本机的 ${file}`, `${file} on this computer`)}</option>}</select></label>
      <small>{local ? status.engine.state === "running" ? l("在 ComfyUI 里跑，图片不离开这台电脑", "Runs in ComfyUI; the picture stays on this computer") : l("要先启动 ComfyUI；图片不离开这台电脑", "Start ComfyUI first; the picture stays on this computer") : l("要选能看图的模型，图片会发给它", "Choose one that can see pictures; the picture is sent to it")}</small>
      {!local && fetchOne}
    </div>,
  };
}
