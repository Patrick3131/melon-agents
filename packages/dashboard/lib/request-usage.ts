import type { CallObservation, RunObservation } from "eve/events";

// Parallel calls may share the next measured prompt. Never charge that prompt to each tool.
export function requestAfterCall(models: readonly RunObservation[], call: CallObservation) {
  if (!call.endedAt || !call.turnId) return;
  const owner = models.findIndex(model => model.runId === call.runId);
  return models.find((model, index) => index > owner && model.turnId === call.turnId &&
    model.startedAt !== undefined && model.startedAt >= call.endedAt!);
}
