/**
 * The phone page's own helpers, lent to this package as `@xueness/host`.phone (webapp
 * `plugins/phone_remote/mobile/phonePluginHost.ts`). `phone` is null wherever this bundle runs outside the phone
 * page (the desktop), so nothing here reads it until a phone view calls or renders it.
 */
import { createElement, type ComponentType, type JSX, type ReactNode } from 'react';
import { phone } from '@xueness/host';
import type {
  ComposerCatalog, ConversationFindMatch, ConversationPresentation, ConversationSnapshot, ForkBoundaryList, MobileChoices,
  PhoneAuthBlock, ReplyAction, ReplyVersionsInfo, Result, RoleplayReplyParts, RunChoices, SubmissionResult, TimelineRow,
} from './types';

type Choose = { statusPanel: boolean; suggestions: boolean };
type ZCodeConversationProps = {
  sessionId: string; rows: TimelineRow[]; workActivity?: unknown; toolActivity?: unknown;
  currentTurnId?: string; currentStreamId?: string; collapseTools?: boolean; showReasoning?: boolean; autoScroll?: boolean;
  streamingPending?: boolean; activityPhase?: string; pendingToolIds?: ReadonlySet<string>; effectivePluginIds?: ReadonlySet<string>;
  isSessionsEffective?: () => boolean; presentation?: ConversationPresentation | null; replyVersions?: ReplyVersionsInfo | null;
  findQuery?: string; onFindQueryChange?(query: string): void; findRequest?: { id: string; query: string; rowKey?: string; occurrence?: number };
  onReplyAction?(action: ReplyAction, row: Extract<TimelineRow, { kind: 'assistant' }>): Promise<boolean>;
  onEdit?(row: Extract<TimelineRow, { kind: 'user' }>, text: string, onAccepted: () => void): Promise<boolean>;
  onRewind?(row: Extract<TimelineRow, { kind: 'user' }>): Promise<boolean>;
  onFork?(row: Extract<TimelineRow, { kind: 'assistant' }>): void;
  onUseSuggestion?(text: string): void;
};
type TimelineViewportProps = {
  sessionId?: string; autoScroll?: boolean; rowsVersion?: unknown; streamingText?: string; queuedMessages?: unknown; children?: ReactNode;
};
type ErrorBoundaryProps = { children: ReactNode; resetKey?: string; onBack?: () => void };

/** What the phone page lends, as far as the Tavern's phone views use it. */
interface PhoneHost {
  requestGet<T>(path: string, signal?: AbortSignal): Promise<T>;
  requestPost<T>(path: string, body: unknown, signal?: AbortSignal): Promise<T>;
  requestMutation<T>(method: 'POST' | 'PATCH' | 'DELETE', path: string, body: unknown, signal?: AbortSignal): Promise<T>;
  sessionPath(id: string, suffix?: string): string;
  createSessionCommandId(): string;
  createSession(task: string, choices?: RunChoices, context?: { root?: string; plugin_ref?: { plugin: string; id: string } },
    onCreated?: (id: string) => void): Promise<SubmissionResult<string>>;
  renameSession(id: string, title: string): Promise<Result<string>>;
  deleteSession(id: string): Promise<Result<void>>;
  reasoningEffortLabel(value: string | undefined): string;
  parseRoleplayReply(text: string, format: Choose): RoleplayReplyParts;
  roleplayMarkdown(text: string): string;
  buildConversationFindMatches(rows: readonly TimelineRow[], query: string): ConversationFindMatch[];
  projectSnapshotTimelineRows(snapshot: ConversationSnapshot, filesEffective: boolean): TimelineRow[];
  loadOlderConversationPage(id: string, before: number, revision: string, signal?: AbortSignal): Promise<Result<ConversationSnapshot>>;
  mergeTimelineRowsByIdentity(...pages: TimelineRow[][]): TimelineRow[];
  detectPhoneAuthBlock(cause: unknown): PhoneAuthBlock | null;
  localizeMobileError(cause: unknown): string;
  formatMobileAgo(iso?: string): string;
  runChoices(choices: MobileChoices, acknowledgeYolo?: boolean): RunChoices;
  setSessionModel(sessionId: string, choices: MobileChoices): Promise<unknown>;
  loadMobileSnapshot(sessionId: string, signal?: AbortSignal): Promise<ConversationSnapshot>;
  isNativeDownloadBridge(): boolean;
  saveMobileFile(name: string, content: Blob | string, mimeType?: string): Promise<void>;
  useBackHandler(active: boolean, onBack: () => boolean | void): void;
  SimpleMarkdown: ComponentType<{ text: string }>;
  MarkdownRenderOptionsContext: { Provider: ComponentType<{ value: unknown; children?: ReactNode }> };
  settledMarkdown: unknown;
  ConversationTimelineViewport: ComponentType<TimelineViewportProps>;
  ZCodeConversation: ComponentType<ZCodeConversationProps>;
  MobileErrorBoundary: ComponentType<ErrorBoundaryProps>;
}

function host(): PhoneHost {
  if (!phone) throw new Error('The Tavern phone views run only on the phone page');
  return phone as PhoneHost;
}

export const requestGet = <T>(path: string, signal?: AbortSignal): Promise<T> => host().requestGet<T>(path, signal);
export const requestPost = <T>(path: string, body: unknown, signal?: AbortSignal): Promise<T> => host().requestPost<T>(path, body, signal);
export const requestMutation = <T>(method: 'POST' | 'PATCH' | 'DELETE', path: string, body: unknown, signal?: AbortSignal): Promise<T> =>
  host().requestMutation<T>(method, path, body, signal);
export const sessionPath = (id: string, suffix?: string): string => host().sessionPath(id, suffix);
export const createSessionCommandId = (): string => host().createSessionCommandId();
export const createSession: PhoneHost['createSession'] = (...args) => host().createSession(...args);
export const renameSession = (id: string, title: string): Promise<Result<string>> => host().renameSession(id, title);
export const deleteSession = (id: string): Promise<Result<void>> => host().deleteSession(id);
export const reasoningEffortLabel = (value: string | undefined): string => host().reasoningEffortLabel(value);
export const parseRoleplayReply = (text: string, format: Choose): RoleplayReplyParts => host().parseRoleplayReply(text, format);
export const roleplayMarkdown = (text: string): string => host().roleplayMarkdown(text);
export const buildConversationFindMatches = (rows: readonly TimelineRow[], query: string): ConversationFindMatch[] =>
  host().buildConversationFindMatches(rows, query);
export const projectSnapshotTimelineRows = (snapshot: ConversationSnapshot, filesEffective: boolean): TimelineRow[] =>
  host().projectSnapshotTimelineRows(snapshot, filesEffective);
export const loadOlderConversationPage: PhoneHost['loadOlderConversationPage'] = (...args) => host().loadOlderConversationPage(...args);
export const mergeTimelineRowsByIdentity = (...pages: TimelineRow[][]): TimelineRow[] => host().mergeTimelineRowsByIdentity(...pages);
export const detectPhoneAuthBlock = (cause: unknown): PhoneAuthBlock | null => host().detectPhoneAuthBlock(cause);
export const localizeMobileError = (cause: unknown): string => host().localizeMobileError(cause);
export const formatMobileAgo = (iso?: string): string => host().formatMobileAgo(iso);
export const runChoices = (choices: MobileChoices, acknowledgeYolo?: boolean): RunChoices => host().runChoices(choices, acknowledgeYolo);
export const setSessionModel = (sessionId: string, choices: MobileChoices): Promise<unknown> => host().setSessionModel(sessionId, choices);
export const loadMobileSnapshot = (sessionId: string, signal?: AbortSignal): Promise<ConversationSnapshot> => host().loadMobileSnapshot(sessionId, signal);
export const isNativeDownloadBridge = (): boolean => host().isNativeDownloadBridge();
export const saveMobileFile = (name: string, content: Blob | string, mimeType?: string): Promise<void> => host().saveMobileFile(name, content, mimeType);
export const useBackHandler = (active: boolean, onBack: () => boolean | void): void => host().useBackHandler(active, onBack);

export const SimpleMarkdown = (props: { text: string }): JSX.Element => createElement(host().SimpleMarkdown, props);
/** Renders its children with the host's settled markdown options (code highlighted when it scrolls into view). */
export const SettledMarkdownOptions = ({ children }: { children?: ReactNode }): JSX.Element => {
  const { MarkdownRenderOptionsContext, settledMarkdown } = host();
  return createElement(MarkdownRenderOptionsContext.Provider, { value: settledMarkdown }, children);
};
export const ConversationTimelineViewport = (props: TimelineViewportProps): JSX.Element => createElement(host().ConversationTimelineViewport, props);
export const ZCodeConversation = (props: ZCodeConversationProps): JSX.Element => createElement(host().ZCodeConversation, props);
export const MobileErrorBoundary = (props: ErrorBoundaryProps): JSX.Element => createElement(host().MobileErrorBoundary, props);
