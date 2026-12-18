import { redact } from "./redaction";
import type { Json } from "./catalog";

// Both inspectors and every display mode use the same safe representation.
const internal = /^(?:scripts?|js|command|headers?|body|prompt|environment|env|email|privatekey|egresssession|sessionid|taskid|callid|runid|workflowid|revision|reasoning|thinking|next|stdout|stderr)$|token$|password|credential|secret|authorization|cookie|apikey|signature/i;
const inputOnly = /^(code|content|message)$/i;

export function safeText(text: string) {
  return String(redact(text))
    .replace(/\b(?:Bearer\s+|xox[baprs]-|sk-)[\w.-]+/gi, "[redacted]")
    .replace(/((?:api[_-]?key|password|authorization|cookie|secret|token)["']?\s*[:=]\s*)[^\n]+/gi, "$1[redacted]")
    .replace(/\b(?:wrun_|wstep_)[\w-]+/g, "[internal]");
}

export function inspectionText(value: unknown, input = false): string | undefined {
  if (value === undefined) return;
  if (typeof value === "string") return safeText(value);
  return JSON.stringify(value as Json, (key, item) => {
    const field = key.replace(/[_-]/g, "");
    if (internal.test(field) || (input && inputOnly.test(field))) return "[hidden]";
    return typeof item === "string" ? safeText(item) : item;
  }, 2);
}

export function referenceNotice(ref?: { withheld?: true; preview?: string }) {
  if (!ref) return;
  if (ref.withheld) return "Withheld by Eve.";
  return "Stored separately by Eve. Full content is unavailable in this session view.";
}
