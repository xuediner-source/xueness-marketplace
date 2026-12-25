import type { TextModel } from "./api";

/** One text of a provider and its model, for lists and for remembering a choice. */
export const modelKey = (model: TextModel | null): string => model ? JSON.stringify([model.providerId, model.model]) : "";
