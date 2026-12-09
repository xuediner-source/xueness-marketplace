/**
 * The workbench data the phone views read, as far as the Tavern uses it. They mirror the host's own types
 * (webapp `plugins/sessions/workbenchTypes.ts`, `conversationTypes.ts`, `xuenessComposer.ts` and the phone page's
 * `mobileApi.ts`); fields the Tavern never touches are left out or typed loosely.
 */
export type PermissionMode = 'build' | 'edit' | 'yolo' | 'plan' | 'guarded';
export type MobileChoices = { providerId: string; model: string; effort: string; permission: PermissionMode };
export type PhoneAuthBlock = { kind: 'revoked' | 'paused' | 'disabled'; detail?: string };
/** Opaque here: built by the host's `runChoices` and handed back to its `createSession`. */
export type RunChoices = Record<string, unknown>;

export type ComposerModel = {
  id: string; name: string; model: string; configured: boolean; reasoningLevels: string[]; supplierName?: string;
};
export type ComposerCatalog = { root: string | null; models: ComposerModel[] };

export type ConversationSpeaker = { name: string; avatarUrl: string | null };
export type ConversationPresentation = {
  plugin: string; assistant: ConversationSpeaker; user: ConversationSpeaker | null;
  opening: { text: string; index: number; total: number } | null; panel: string | null;
  chat: boolean; stage?: boolean;
  reply?: { statusPanel: boolean; suggestions: boolean } | null;
};
export type ReplyVersionsInfo = { messageIndex: number; count: number; position: number };
export type ReplyAction = { kind: 'regenerate' } | { kind: 'select'; version: number } | { kind: 'edit'; text: string };

export type UserRow = {
  kind: 'user'; seq: number; turnId: string; text: string; displayText?: string;
  messageId?: string; messageIndex?: number; messageRevision?: string;
};
export type AssistantRow = {
  kind: 'assistant'; seq: number; turnId: string; text: string; displayText?: string; reasoning?: string;
  messageId?: string; streamId?: string; messageIndex?: number; messageRevision?: string; streaming?: boolean;
};
/** Tool calls, completions and the like: only handed through to the host's conversation view. */
export type OtherRow = {
  kind: 'subagent' | 'tool' | 'completion' | 'pending_question' | 'citation' | 'preview' | 'artifact';
  seq: number; [field: string]: unknown;
};
export type TimelineRow = UserRow | AssistantRow | OtherRow;

export type ForkParentInfo = { sourceId: string; turn: number };
export type WorkbenchSession = {
  id: string; task: string; title?: string; root?: string; status: string;
  active_turn_id?: string | null;
  queued_messages?: unknown; work_segments?: unknown; tool_activity?: unknown;
  presentation?: ConversationPresentation | null;
  reply_versions?: ReplyVersionsInfo | null;
  streaming?: { id: string; text: string } | null;
  runtime_activity?: { phase: string } | null;
  forkParent?: ForkParentInfo | null;
  compacting?: boolean;
};
export type SessionSummary = { id: string; task: string; title?: string; status: string; updatedAt?: string; plugin?: string | null };

export type ForkBoundary = { token: string; turn: number; endIndex: number; preview: string };
export type ForkBoundaryList = { sourceId: string; revision: string; boundaries: ForkBoundary[] };
export type ForkSessionResponse = { session: { id: string; status: string; root: string; title: string } };

export type ConversationSnapshot = {
  session: WorkbenchSession;
  window?: { start: number; hasOlder: boolean; messageRevision: string };
};
export type Result<T> = { ok: true; value: T } | { ok: false; error: string };
/** A saved turn survives a later run failure and must not be submitted twice. */
export type SubmissionResult<T> = Result<T> & { accepted?: boolean };

export type ConversationFindMatch = { rowKey: string; occurrence: number };
export type RoleplayReplyParts = { body: string; status?: string; suggestions: string[] };
