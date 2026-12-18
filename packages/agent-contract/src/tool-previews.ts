import { redact } from "./redaction";
import { safeText } from "./inspection-content";
import type { Json } from "./catalog";

type Fields = Record<string, unknown>;

// Only use with authorized session data in the Activity inspector.
// Keep tool payloads separate from public summaries and model-facing results.
function payload(value: unknown): string | undefined {
  if (value === undefined) return;
  if (typeof value === "string") return safeText(value);
  return JSON.stringify(redact(value as Json), (key, item) => {
    if (/^(?:env|environment|reasoning|thinking|privateKey|egressSession|sessionId|taskId|callId|runId)$/i.test(key.replace(/[_-]/g, "")))
      return "[redacted]";
    return typeof item === "string" ? safeText(item) : item;
  }, 2);
}

export function operatorPreview(name: string, input: unknown, output: unknown) {
  const args = (input ?? {}) as Fields;
  const source = name === "workflow" ? args.js : name === "bash" ? args.command : undefined;
  const summary = name === "workflow" ? "JavaScript" :
    name === "bash" ? String(args.command ?? "").split("\n")[0] :
    args.filePath ?? args.path ?? args.query ?? args.action;
  return {
    summary: typeof summary === "string" ? summary : undefined,
    request: payload(typeof source === "string" && Object.keys(args).length === 1 ? source : input),
    result: payload(output),
  };
}

// Eve may record a workflow failure as a serialized result in error.message.
export function failureOutput(message: string | undefined, output: unknown) {
  if (!message) return output;
  let error: unknown = message;
  if (message.trimStart().startsWith("{")) {
    try { error = JSON.parse(message); } catch { /* Plain diagnostic. */ }
  }
  if (output === undefined) return error;
  if (output === message || JSON.stringify(output) === message) return output;
  return { error, output };
}
