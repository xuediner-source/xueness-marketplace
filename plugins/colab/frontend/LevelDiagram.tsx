/**
 * The GPU shapes as an energy-level diagram, and the way to choose one. Each level lies as high as the memory it has;
 * the marks under it are the models ranked for it, as high as the memory each needs. A lit dot on a level is a model
 * that is connected, a ring a runtime without one, and a climbing dot the deployment that is under way.
 */
import type { KeyboardEvent } from "react";
import { heightOf, type LevelState } from "./levels";
import { lineColor } from "../../_shared/frontend/physics";
import { useTr } from "./i18n";

export function LevelDiagram({ levels, chosen, onChoose }: { levels: readonly LevelState[]; chosen: string; onChoose(id: string): void }) {
  const { t, tf, pick } = useTr();
  const keys = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const next = event.key === "ArrowRight" || event.key === "ArrowUp" ? index + 1 : event.key === "ArrowLeft" || event.key === "ArrowDown" ? index - 1
      : event.key === "Home" ? 0 : event.key === "End" ? levels.length - 1 : null;
    if (next === null) return;
    event.preventDefault();
    const to = (next + levels.length) % levels.length;
    onChoose(levels[to]!.shape.id);
    (event.currentTarget.parentElement?.children[to] as HTMLElement | undefined)?.focus();
  };
  return <div className="xn-cb-levels" role="radiogroup" aria-label={t("GPU 档位")} style={{ ["--n" as string]: levels.length }}>
    {levels.map(({ shape, needs, live, idle, job }, index) => {
      const nm = levels.length > 1 ? 640 - (index / (levels.length - 1)) * 215 : 540, vram = Math.round(shape.vramGiB * 10) / 10;
      const say = [live ? tf("{0} 个模型在线", [live]) : "", idle ? tf("{0} 个运行时", [idle]) : "", job?.status === "running" ? t("正在部署模型") : ""].filter(Boolean).join(" · ");
      return <button key={shape.id} type="button" role="radio" aria-checked={shape.id === chosen} tabIndex={shape.id === chosen ? 0 : -1} className="xn-cb-level"
        style={{ ["--line" as string]: lineColor(nm), ["--at" as string]: heightOf(shape.vramGiB) }} onClick={() => onChoose(shape.id)} onKeyDown={event => keys(event, index)}>
        <span className="xn-cb-level__well" aria-hidden="true">
          {needs.slice(0, 8).map((need, order) => <i key={order} className="xn-cb-level__need" style={{ ["--at" as string]: heightOf(Math.min(need, shape.vramGiB * 0.95)), opacity: 1 - order * 0.1 }} />)}
          <i className="xn-cb-level__line" />
          <span className="xn-cb-level__gib">{tf("{0} GiB", [vram])}</span>
          {job && <i className="xn-cb-level__climb" data-status={job.status} style={{ ["--part" as string]: job.progress }} />}
          {(live > 0 || idle > 0) && <span className="xn-cb-level__held">
            {Array.from({ length: Math.min(live, 4) }, (_, i) => <i key={`l${i}`} data-live="" />)}{Array.from({ length: Math.min(idle, 4) }, (_, i) => <i key={`i${i}`} />)}
          </span>}
        </span>
        <span className="xn-cb-level__name"><strong>{pick(shape.label, shape.labelEn)}</strong>
          <small>{tf("{0} GiB 内存", [shape.ramAssumed ? `≥${shape.ramGiB}` : shape.ramGiB])}</small></span>
        {say && <span className="xn-cb-sr">{say}</span>}
      </button>;
    })}
  </div>;
}
