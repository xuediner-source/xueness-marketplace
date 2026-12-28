/** Small shared pieces: actions with their error, buttons, dialogs, notices. */
import { useCallback, useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type KeyboardEvent, type ReactNode } from "react";
import { CheckCircle2, Info, LoaderCircle, TriangleAlert, X } from "lucide-react";
import { refusalText } from "./api";
import { useTr } from "./i18n";

/** One action at a time, with its error in the interface language. A second call stops the first. */
export function useAction() {
  const { locale } = useTr();
  const [busy, setBusy] = useState<string | null>(null), [error, setError] = useState<string | null>(null), [cause, setCause] = useState<unknown>(null);
  const abort = useRef<AbortController | null>(null), language = useRef(locale);
  language.current = locale;
  useEffect(() => () => abort.current?.abort(), []);
  const run = useCallback(async <R,>(key: string, task: (signal: AbortSignal) => Promise<R>): Promise<R | undefined> => {
    abort.current?.abort();
    const mine = abort.current = new AbortController();
    setBusy(key); setError(null); setCause(null);
    try { const value = await task(mine.signal); return mine.signal.aborted ? undefined : value; }
    catch (reason) { if (!mine.signal.aborted) { setError(refusalText(reason, language.current)); setCause(reason); } return undefined; }
    finally { if (abort.current === mine) setBusy(null); }
  }, []);
  const stop = useCallback(() => { abort.current?.abort(); setBusy(null); }, []);
  const clear = useCallback(() => { setError(null); setCause(null); }, []);
  return { busy, error, cause, run, stop, clear };
}

export function Button({ kind = "plain", busy = false, icon, children, className = "", ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { kind?: "plain" | "main" | "quiet" | "danger"; busy?: boolean; icon?: ReactNode }) {
  return <button type="button" {...rest} className={`xn-cu-btn xn-cu-btn--${kind} ${className}`} disabled={rest.disabled || busy} aria-busy={busy || undefined}>
    {busy ? <LoaderCircle size={14} className="xn-cu-spin" aria-hidden="true" /> : icon}{children !== undefined && <span>{children}</span>}
  </button>;
}
export function IconButton({ label, children, className = "", ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return <button type="button" {...rest} className={`xn-cu-icon ${className}`} aria-label={label} title={label}>{children}</button>;
}

export function Notice({ tone = "info", children, action, onClose }: { tone?: "info" | "ok" | "warn" | "error"; children: ReactNode; action?: ReactNode; onClose?: () => void }) {
  const { l } = useTr(), Icon = tone === "ok" ? CheckCircle2 : tone === "info" ? Info : TriangleAlert;
  return <div className={`xn-cu-notice xn-cu-notice--${tone}`} role={tone === "error" ? "alert" : "status"}>
    <Icon size={15} aria-hidden="true" /><div>{children}</div>{action}
    {onClose && <IconButton label={l("关闭", "Close")} onClick={onClose}><X size={14} aria-hidden="true" /></IconButton>}
  </div>;
}

/** A row of choices of which one holds. Arrow keys move between them. */
export function Choice<T extends string>({ label, value, options, onChange, small = false }: { label: string; value: T; options: readonly { id: NoInfer<T>; label: string; icon?: ReactNode; hint?: string }[]; onChange(value: T): void; small?: boolean }) {
  const move = (event: KeyboardEvent<HTMLDivElement>): void => {
    const step = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const at = options.findIndex((option) => option.id === value), next = options[(at + step + options.length) % options.length]!;
    onChange(next.id);
    event.currentTarget.querySelector<HTMLElement>(`[data-choice="${CSS.escape(next.id)}"]`)?.focus();
  };
  return <div className="xn-cu-choice" data-small={small || undefined} role="radiogroup" aria-label={label} onKeyDown={move}>
    {options.map((option) => <button key={option.id} type="button" role="radio" data-choice={option.id} aria-checked={option.id === value} tabIndex={option.id === value ? 0 : -1} title={option.hint} onClick={() => onChange(option.id)}>{option.icon}<span>{option.label}</span></button>)}
  </div>;
}

export function Switch({ checked, onChange, label, disabled = false }: { checked: boolean; onChange(value: boolean): void; label: string; disabled?: boolean }) {
  return <button type="button" role="switch" className="xn-cu-switch" aria-checked={checked} aria-label={label} disabled={disabled} onClick={() => onChange(!checked)}><span /></button>;
}

const FOCUSABLE = 'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
/** Modal dialog on the browser's own element: it keeps the focus, closes with Escape and gives the focus back. */
export function Dialog({ title, onClose, children, footer, wide = false }: { title: string; onClose(): void; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  const { l } = useTr(), ref = useRef<HTMLDialogElement>(null), id = useId(), close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const dialog = ref.current!, before = document.activeElement as HTMLElement | null;
    dialog.showModal();
    (dialog.querySelector<HTMLElement>("[data-autofocus]") ?? dialog.querySelector<HTMLElement>(`.xn-cu-dialog__body :is(${FOCUSABLE})`))?.focus();
    return () => { dialog.close(); before?.focus?.(); };
  }, []);
  return <dialog ref={ref} className="xn-cu-dialog" data-wide={wide || undefined} aria-labelledby={id} onCancel={(event) => { event.preventDefault(); close.current(); }} onMouseDown={(event) => { if (event.target === event.currentTarget) close.current(); }}
    // Shortcuts of the workbench stay out of an open dialog.
    onKeyDown={(event) => { event.stopPropagation(); }}>
    <div className="xn-cu-dialog__box">
      <header><h3 id={id}>{title}</h3><IconButton label={l("关闭", "Close")} onClick={onClose}><X size={16} aria-hidden="true" /></IconButton></header>
      <div className="xn-cu-dialog__body">{children}</div>
      {footer && <footer>{footer}</footer>}
    </div>
  </dialog>;
}

/** How much room an element takes, also while it changes; nothing for one that is not there. */
export function useSize(element: HTMLElement | null): { width: number; height: number } {
  const [size, setSize] = useState({ width: 0, height: 0 });
  useEffect(() => {
    if (!element) { setSize({ width: 0, height: 0 }); return; }
    const read = (): void => setSize((now) => now.width === element.offsetWidth && now.height === element.offsetHeight ? now : { width: element.offsetWidth, height: element.offsetHeight }), watch = new ResizeObserver(read);
    watch.observe(element); read();
    return () => watch.disconnect();
  }, [element]);
  return size;
}

/** A number that can be typed freely; it only counts once it is one, and is put back when the field is left. */
export function NumberInput({ value, min, max, step = 1, onChange, label, id, disabled }: { value: number; min?: number; max?: number; step?: number; onChange(value: number): void; label?: string; id?: string; disabled?: boolean }) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = (raw: string): void => { const number = Number(raw); if (raw.trim() && Number.isFinite(number)) onChange(Math.min(max ?? Infinity, Math.max(min ?? -Infinity, number))); };
  const shown = draft ?? String(Math.round(value * 1000) / 1000);
  return <input id={id} className="xn-cu-number" type="text" inputMode="decimal" aria-label={label} disabled={disabled} value={shown} style={{ minWidth: `${Math.min(20, shown.length + 4)}ch` }}
    onChange={(event) => { setDraft(event.target.value); const number = Number(event.target.value); if (event.target.value.trim() && Number.isFinite(number) && number >= (min ?? -Infinity) && number <= (max ?? Infinity)) onChange(number); }}
    onBlur={() => { if (draft !== null) commit(draft); setDraft(null); }}
    onKeyDown={(event) => { const sign = event.key === "ArrowUp" ? 1 : event.key === "ArrowDown" ? -1 : 0; if (sign) { event.preventDefault(); setDraft(null); commit(String(Math.round((value + sign * step) * 1000) / 1000)); } }} />;
}

export function Bar({ value, max, label }: { value: number; max: number; label: string }) {
  const part = max > 0 ? Math.min(1, value / max) : 0;
  return <div className="xn-cu-bar" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(part * 100)}><span style={{ transform: `scaleX(${part})` }} /></div>;
}

/** Load something, again whenever `deps` change; keeps the old value while the new one comes. */
export function useLoad<T>(load: (signal: AbortSignal) => Promise<T>, deps: unknown[]) {
  const { locale } = useTr(), [state, setState] = useState<{ data: T | null; error: string | null; loading: boolean }>({ data: null, error: null, loading: true }), [tick, setTick] = useState(0), latest = useRef(load);
  latest.current = load;
  useEffect(() => {
    const abort = new AbortController();
    setState((now) => ({ ...now, loading: true, error: null }));
    latest.current(abort.signal).then((data) => { if (!abort.signal.aborted) setState({ data, error: null, loading: false }); }, (cause) => { if (!abort.signal.aborted) setState((now) => ({ ...now, loading: false, error: refusalText(cause, locale) })); });
    return () => abort.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `deps` are the caller's
  }, [tick, ...deps]);
  return { ...state, reload: useCallback(() => setTick((now) => now + 1), []) };
}
