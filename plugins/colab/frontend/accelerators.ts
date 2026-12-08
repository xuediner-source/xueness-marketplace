/** Accelerator choices for the runtime forms, built from the lists the backend reports in `/api/colab/status`. */
import type { ColabAccelerators } from "./api";

export type AcceleratorChoice = { id: string; kind: "gpu" | "tpu" | "cpu"; highMemOk: boolean };

export function acceleratorChoices(lists: ColabAccelerators, withCpu: boolean): AcceleratorChoice[] {
  const noHighMemory = new Set(lists.noHighMemory.map((id) => id.toLowerCase()));
  const pick = (id: string, kind: "gpu" | "tpu"): AcceleratorChoice => ({ id, kind, highMemOk: !noHighMemory.has(id.toLowerCase()) });
  return [
    ...lists.gpu.map((id) => pick(id, "gpu")),
    ...lists.tpu.map((id) => pick(id, "tpu")),
    ...(withCpu ? [{ id: "CPU", kind: "cpu" as const, highMemOk: true }] : []),
  ];
}
