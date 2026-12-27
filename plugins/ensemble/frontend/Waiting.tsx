/** Everything the bots stopped to ask, answered where it stands. */
import { useState } from "react";
import type { Bot, View, Waiting as Row } from "./api";
import { api } from "./api";
import { Face } from "./Face";
import { type L, wants } from "./words";

/** In the conversation itself (`here`) its face and its way back are already there. */
export function Asked({ row, bot, l, here = false, open, fail, done }: { row: Row; bot: Bot | undefined; l: L; here?: boolean; open(talk: string): void; fail(error: unknown): void; done(): void }) {
  const [sent, setSent] = useState(false), { title, what } = wants(row, l);
  const give = (yes: boolean, always = false): void => { setSent(true); api.answer(row, yes, always).then(done, (error) => { setSent(false); fail(error); }); };
  return <li className="xn-ens-asked">
    {bot && !here && <Face look={bot.look} size={34} mood="waiting" />}
    <div className="xn-ens-asked__what"><p><strong>{bot?.name}</strong> {title}</p>{what && <code>{what}</code>}{!here && <button type="button" className="xn-ens-link" onClick={() => open(row.talk)}>{row.title || l("打开对话", "Open the conversation")}</button>}</div>
    <div className="xn-ens-asked__give">{row.kind === "question" ? <button type="button" className="xn-ens-btn xn-ens-btn--main" onClick={() => open(row.talk)}>{l("去回答", "Answer it")}</button> : <>
      <button type="button" className="xn-ens-btn" disabled={sent} onClick={() => give(false)}>{l("不要", "No")}</button>
      {row.canRemember && <button type="button" className="xn-ens-btn" disabled={sent} title={l("以后在它的文件夹里再做一模一样的事，就不问了", "From now on it does exactly this in its folder without asking")} onClick={() => give(true, true)}>{l("以后这件不用问", "Always allow this")}</button>}
      <button type="button" className="xn-ens-btn xn-ens-btn--main" disabled={sent} onClick={() => give(true)}>{l("允许这一次", "Allow this once")}</button></>}</div>
  </li>;
}
export function WaitingList({ view, botId, l, open, fail, done }: { view: View; botId?: string; l: L; open(talk: string): void; fail(error: unknown): void; done(): void }) {
  const rows = view.waiting.filter((row) => !botId || row.botId === botId);
  if (!rows.length) return null;
  return <section className="xn-ens-waiting" aria-labelledby="xn-ens-waiting"><h3 id="xn-ens-waiting">{l("等你处理", "Waiting for you")}</h3>
    <ul>{rows.map((row) => <Asked key={`${row.talk}:${row.callId}`} row={row} bot={view.bots.find((bot) => bot.id === row.botId)} l={l} open={open} fail={fail} done={done} />)}</ul></section>;
}
