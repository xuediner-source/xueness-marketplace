/** LoRAs: finding one somebody made, or making one of your own. */
import { Plus } from "lucide-react";
import { useTr } from "./i18n";
import { LoraMarket } from "./LoraMarket";
import { remember, useMemory, useStudio } from "./studio";
import { TrainBench } from "./TrainBench";
import { trainApi, trainPictureUrl, type TrainCard } from "./trainApi";
import { Button, Choice, Notice, useAction, useLoad } from "./ui";

function Card({ card, onOpen }: { card: TrainCard; onOpen(): void }) {
  const { l } = useTr(), { run } = card, state = !run ? card.pictures ? l("还没练", "Not trained yet") : l("还没放图片", "No pictures yet") : run.state === "done" ? l("练好了", "Done") : run.state === "failed" ? l("没练成", "It failed") : run.state === "stopped" ? l("停下了", "Stopped") : run.held ? l("等你开始", "Waits for you") : l(`正在练 ${Math.round(run.step / Math.max(1, run.steps) * 100)}%`, `Training, ${Math.round(run.step / Math.max(1, run.steps) * 100)}%`);
  return <button type="button" className="xn-cu-loracard" onClick={onOpen}>
    {card.cover ? <img className="xn-cu-loracover" src={trainPictureUrl(card.id, card.cover)} alt="" loading="lazy" /> : <span className="xn-cu-loracover" aria-hidden="true" />}
    <span><strong>{card.name || l("未命名", "Untitled")}</strong><small>{[card.model, card.pictures > 0 && l(`${card.pictures} 张图`, card.pictures === 1 ? "1 picture" : `${card.pictures} pictures`)].filter(Boolean).join(" · ")}</small><span className="xn-cu-marks"><i data-tone={run?.state === "done" ? "here" : run?.state === "failed" ? "warn" : undefined}>{state}</i></span></span>
  </button>;
}

function Training() {
  const { l } = useTr(), { status, models } = useStudio(), { trainSet } = useMemory(), act = useAction(), sets = useLoad((signal) => trainApi.list(signal), [trainSet, JSON.stringify(status.training)]), targets = useLoad((signal) => trainApi.targets(false, signal), [status.engine.state, models?.files ? Object.values(models.files).filter((file) => file.there).length : 0]);
  if (trainSet) return <TrainBench key={trainSet} id={trainSet} targets={targets.data?.targets ?? []} onBack={() => remember({ trainSet: null })} />;
  const begin = (): void => { void act.run("new", async () => { const first = targets.data?.targets.find((row) => row.ready && row.ways.length) ?? targets.data?.targets[0], { id } = await trainApi.create({ name: "", purpose: "subject", target: first?.id ?? "" }); remember({ trainSet: id }); }); };
  return <div className="xn-cu-train">
    <p className="xn-cu-hint">{l("用你自己的图片教模型认识一个人物、一样东西或一种画风。这里帮你整理图片、写说明、定好步数，训练交给 ai-toolkit 或 ComfyUI 做，练好直接放上架。", "Teach a model a character, a thing or a style with your own pictures. This page tidies the pictures, writes the captions and works out the numbers; ai-toolkit or ComfyUI does the training, and the result goes straight on the rack.")}</p>
    {(sets.error ?? act.error) && <Notice tone="error" action={<Button onClick={sets.reload}>{l("重试", "Retry")}</Button>}>{sets.error ?? act.error}</Notice>}
    <div><Button kind="main" icon={<Plus size={14} aria-hidden="true" />} busy={act.busy === "new" || (targets.loading && !targets.data)} onClick={begin}>{l("练一个新的", "Make a new one")}</Button></div>
    {!!sets.data?.sets.length && <ul className="xn-cu-loras__grid">{sets.data.sets.map((card) => <li key={card.id}><Card card={card} onOpen={() => remember({ trainSet: card.id })} /></li>)}</ul>}
    <p className="xn-cu-hint">{l("图片只存在这台电脑的 Xueness 文件夹里，删掉素材就一起删掉。自动写说明时，会发给你选的那个模型。", "The pictures stay in Xueness's folder on this computer and go when you delete the collection. For captions they are sent to the model you choose.")}</p>
  </div>;
}

export function LorasView() {
  const { l } = useTr(), { loraTab } = useMemory();
  return <div className="xn-cu-lorasview">
    <Choice label={l("LoRA 从哪来", "Where LoRAs come from")} value={loraTab} options={[{ id: "market", label: l("找现成的", "Find one") }, { id: "train", label: l("自己练", "Make your own") }]} onChange={(id) => remember({ loraTab: id })} />
    {loraTab === "train" ? <Training /> : <LoraMarket />}
  </div>;
}
