/** The community sites LoRAs come from. All of them are read without an account. */
import { civitai } from "./lora-civitai.ts";
import { huggingface } from "./lora-huggingface.ts";
import { modelscope } from "./lora-modelscope.ts";
import type { Lent } from "./lora-page.ts";
import type { LoraSource, SourceId } from "./lora-types.ts";

/** `lent`: what each source gets from the studio. */
export const createSources = (fetcher: typeof fetch, lent: (source: SourceId) => Lent): Record<SourceId, LoraSource> =>
  ({ civitai: civitai(fetcher, lent("civitai")), huggingface: huggingface(fetcher, lent("huggingface")), modelscope: modelscope(fetcher, lent("modelscope")) });
