import { defineInstrumentation } from "eve/instrumentation";
import { liveAssessment, systemPrompt } from "./eve";
import { tracePreview } from "./invoke";

export default defineInstrumentation({
  tracePolicy: () => ({ emit: true, recordInputs: false, recordOutputs: false }),
  events: {
    async "model.call.started"({ scope, model }) {
      const state = liveAssessment(scope.sessionId);
      if (!state) return;
      const { request, report, attempt } = state;
      const step = ++state.step;
      state.started = Date.now();
      await report(attempt + "/step-" + step, "Requesting model step " + step, {
        kind: "model-start",
        attempt,
        step,
        sessionId: scope.sessionId,
        model: model.modelId,
        ...(request.actor && { actor: request.actor }),
        tools: [...request.tools.map((t) => t.name), "submit_assessment"],
        ...(step === 1 && {
          instructions: tracePreview(systemPrompt(request), 8000),
          addedMessages: [{ role: "user", content: tracePreview(request.input, 8000) }],
        }),
      });
    },
    async "model.call.settled"(event) {
      const state = liveAssessment(event.scope.sessionId);
      if (!state) return;
      const { attempt, step, report } = state;
      const key = attempt + "/usage-" + step;
      if (event.outcome === "failed")
        return report(key, "Model request failed", { kind: "model-error", attempt, step });
      const { inputTokens, outputTokens, inputTokenDetails } = event.usage;
      await report(key, "Model step " + step + " completed", {
        kind: "model-usage",
        attempt,
        step,
        durationMs: Date.now() - (state.started ?? Date.now()),
        inputTokens: inputTokens ?? null,
        outputTokens: outputTokens ?? null,
        cacheReadTokens: inputTokenDetails?.cacheReadTokens ?? null,
        cacheWriteTokens: inputTokenDetails?.cacheWriteTokens ?? null,
        tokens: inputTokens != null && outputTokens != null ? inputTokens + outputTokens : null,
        finishReason: event.finishReason,
        model: event.responseModelId ?? null,
      });
    },
  },
});
