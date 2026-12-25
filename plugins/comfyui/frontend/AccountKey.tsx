/** The user's own key for a site that gives some files only to signed-in accounts. */
import { useId, useState } from "react";
import { ExternalLink, KeyRound } from "lucide-react";
import { useTr } from "./i18n";
import { loraApi, type Account, type AccountSite } from "./loraApi";
import { Button, Notice, useAction, useLoad } from "./ui";

const HOSTS: Record<AccountSite, string> = { civitai: "civitai.com", huggingface: "huggingface.co" };

export function KeyForm({ account, onSaved }: { account: Account; onSaved(proven: boolean): void }) {
  const { l } = useTr(), id = useId(), act = useAction(), [key, setKey] = useState("");
  const save = (): void => { void act.run("save", async () => { const { proven } = await loraApi.saveKey(account.id, key.trim()); setKey(""); onSaved(proven); }); };
  return <form className="xn-cu-key" onSubmit={(event) => { event.preventDefault(); if (key.trim() && !act.busy) save(); }}>
    <label htmlFor={id}>{account.id === "civitai" ? l("你的 Civitai API Key", "Your Civitai API key") : l("你的 Hugging Face Access Token", "Your Hugging Face access token")}</label>
    <div className="xn-cu-row"><input id={id} type="password" autoComplete="off" spellCheck={false} value={key} aria-describedby={`${id}-note`} placeholder={l("粘贴到这里", "Paste it here")} onChange={(event) => setKey(event.target.value)} /><Button type="submit" kind="main" busy={act.busy === "save"} disabled={!key.trim()} icon={<KeyRound size={14} aria-hidden="true" />}>{l("保存", "Save")}</Button></div>
    <p id={`${id}-note`} className="xn-cu-hint"><a href={account.page} target="_blank" rel="noreferrer">{l(`去 ${account.name} 的账号设置里生成一个`, `Make one in your ${account.name} account settings`)}<ExternalLink size={11} aria-hidden="true" /></a>{account.id === "huggingface" ? l("，选只读（Read）就够。", "; read access is enough.") : l("。", ".")} {l(`它只存在这台电脑上，只在 ${HOSTS[account.id]} 要求登录时发给它。`, `It is kept on this computer only, and told only to ${HOSTS[account.id]} when that site asks who is there.`)}</p>
    {act.error && <Notice tone="error" onClose={act.clear}>{act.error}</Notice>}
  </form>;
}

/** Said right where a file turns out to need an account. */
export function NeedsAccount({ site, page, onReady }: { site: AccountSite; page: string | null; onReady(): void }) {
  const { l } = useTr(), { data, error, reload } = useLoad((signal) => loraApi.accounts(signal), []), account = data?.accounts.find((row) => row.id === site);
  if (!account) return error ? <Notice tone="error" action={<Button onClick={reload}>{l("重试", "Retry")}</Button>}>{error}</Notice> : null;
  return <section className="xn-cu-needkey">
    <Notice tone="warn"><strong>{account.tail ? l("你的 Key 打不开这个文件", "Your key does not open this file") : l("这个文件要登录才能下载", "This file is only for signed-in accounts")}</strong><span>{account.tail ? l("可能要先在它的网页上同意条款，或者它是付费的。", "Its page may ask you to accept terms first, or it may be a paid one.") : l(`是作者在 ${account.name} 上设的。填一次你自己的 Key，以后就能直接装。`, `Its author set it so on ${account.name}. Add your own key once and such files install directly.`)}</span></Notice>
    {!account.tail && <KeyForm account={account} onSaved={() => { reload(); onReady(); }} />}
    <p className="xn-cu-hint">{page && <><a href={page} target="_blank" rel="noreferrer">{l("打开它的网页", "Open its page")}<ExternalLink size={11} aria-hidden="true" /></a>{l("。", ". ")}</>}{l("也可以用浏览器下载，放进 LoRA 文件夹，再回来补一次审查。", "You can also download it in a browser, put it into the LoRA folder and have it reviewed here.")}</p>
  </section>;
}

/** All keys, with a way to take each back. */
export function Accounts() {
  const { l } = useTr(), { data, reload } = useLoad((signal) => loraApi.accounts(signal), []), act = useAction(), [open, setOpen] = useState<AccountSite | null>(null), [unproven, setUnproven] = useState<AccountSite | null>(null);
  if (!data) return null;
  return <details className="xn-cu-accounts"><summary>{l("登录下载用的 Key", "Keys for downloads that need an account")}<small>{data.accounts.filter((row) => row.tail).length ? l(`已填 ${data.accounts.filter((row) => row.tail).length} 个`, `${data.accounts.filter((row) => row.tail).length} added`) : l("可以不填", "optional")}</small></summary>
    <p className="xn-cu-hint">{l("浏览和搜索不用登录。有些作者只让登录的人下载，填上你自己的 Key 就能在这里直接装。", "Looking around needs no account. Some authors only give files to signed-in people; with your own key these install here directly.")}</p>
    <ul>{data.accounts.map((row) => <li key={row.id}><div className="xn-cu-row"><strong>{row.name}</strong><small>{row.tail ? l(`已填，结尾是 ${row.tail}`, `Added, ends in ${row.tail}`) : l("没有填", "None")}</small>
      {row.tail ? <Button busy={act.busy === row.id} onClick={() => { void act.run(row.id, async () => { await loraApi.saveKey(row.id, null); setUnproven(null); reload(); }); }}>{l("去掉", "Remove")}</Button> : <Button aria-expanded={open === row.id} onClick={() => setOpen(open === row.id ? null : row.id)}>{l("填写", "Add")}</Button>}</div>
      {unproven === row.id && <Notice>{l("已经存下，不过网站没有回应，还不知道它对不对。", "It is saved, but the site did not answer, so it is not known whether it works.")}</Notice>}
      {open === row.id && !row.tail && <KeyForm account={row} onSaved={(proven) => { setOpen(null); setUnproven(proven ? null : row.id); reload(); }} />}</li>)}</ul>
    {act.error && <Notice tone="error" onClose={act.clear}>{act.error}</Notice>}
  </details>;
}
