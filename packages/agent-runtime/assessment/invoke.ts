import { canPersistUrl, PermanentError, redact } from "@melon/agent-contract";
import type { AssessWithTools, Json, RunContext } from "@melon/agent-contract";

// Keep potentially long provider output out of the polling feed.
export function tracePreview(value: unknown, limit: number): Json {
  const clean = redact(JSON.parse(JSON.stringify(value, (key, v) => {
    if (key === "screenshot" || key === "imageBase64") return "[image omitted]";
    if (typeof v !== "string") return v;
    return v.replace(/https?:\/\/[^\s<>"']+/gi, url => canPersistUrl(url) ? url : "[private URL omitted]");
  })));
  const text = JSON.stringify(clean);
  return text.length <= limit ? clean : text.slice(0, limit) + "…";
}

export type State = {
  request: Parameters<AssessWithTools>[0];
  report: RunContext["report"];
  active: () => Promise<boolean>;
  accepted?: Json;
  failure?: unknown;
  attempt: string;
  step: number;
  sessionId?: string;
  started?: number;
};

export async function invoke(
  state: State,
  callId: string,
  name: string,
  args: Record<string, unknown>,
  child?: AssessWithTools,
) {
  if (state.failure || !(await state.active())) throw Error("Inactive assessment");
  const { request, report, attempt } = state;
  const step = state.step || 1;
  const key = attempt + "/" + callId;
  const started = Date.now();
  const call = { attempt, callId, step, tool: name };
  await report(key + "/start", "Started " + name, {
    ...call,
    kind: "tool-start",
    input: tracePreview(args, 2000),
  });
  try {
    let output: Json;
    if (name === "submit_assessment") {
      const answer = args as Json;
      const feedback = request.submissionFeedback?.(answer);
      if (!feedback) state.accepted ??= answer;
      output = feedback ? { accepted: false, feedback } : { accepted: true };
    } else {
      const tool = request.tools.find((t) => t.name === name);
      if (!tool) throw Error("Tool unavailable");
      output = await tool.execute(args, child);
    }
    const failed = output && typeof output === "object" && "error" in output;
    await report(key + "/end", (failed ? "Failed " : "Finished ") + name, {
      ...call,
      kind: "tool-end",
      status: failed ? "failed" : "completed",
      durationMs: Date.now() - started,
      resultPreview: tracePreview(output, 1200),
      resultBytes: Buffer.byteLength(JSON.stringify(output)),
    });
    return output;
  } catch (error) {
    if (error instanceof PermanentError) state.failure = error;
    await report(key + "/end", "Failed " + name, {
      ...call,
      kind: "tool-end",
      status: "failed",
      durationMs: Date.now() - started,
    });
    if (state.failure) return { fatal: true };
    return { error: "Tool unavailable. Check your inputs or use other evidence." };
  }
}
