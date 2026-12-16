import { redact, type Assignment, type Json } from "@melon/agent-contract";

function fields(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function assignment(name: string, text: string, result: unknown): Assignment {
  return {
    title: name.replaceAll("_", " "),
    question: text,
    answer: typeof result === "string" ? result : undefined,
  };
}

// Eve call inputs are JSON. Apply the same exclusions at every depth, including
// objects inside arrays, before generating either the summary or the detail.
const hidden = /^(?:scripts?|js|code|command|headers?|body|content|message|prompt|environment|env|email|privatekey|egresssession|sessionid|taskid|callid|runid|workflowid|revision)$|token$|password|credential|secret|authorization|cookie|apikey|signature/i;

function inputPreview(input: unknown) {
  let summary: string | undefined;
  const request = JSON.stringify(redact(input as Json), (key, value) => {
    if (hidden.test(key.replace(/[_-]/g, ""))) return "[hidden]";
    if (!summary && typeof value === "string" && value.trim()) summary = value;
    return value;
  }, 2);
  return { request, summary: summary ?? Object.keys(fields(input)).join(", ") };
}

export function toolPreview(name: string, input: unknown, output: unknown) {
  const data = fields(output);
  const rows = data.sources ?? data.rows;
  const sources = Array.isArray(rows)
    ? rows.slice(0, 8).map((item) => {
        const { title, url, excerpt } = fields(item);
        return [
          title,
          url,
          typeof excerpt === "string" && excerpt.slice(0, 350),
        ]
          .filter(Boolean)
          .join("\n");
      })
    : [];
  return {
    ...inputPreview(input),
    result:
      [
        ...(typeof data.content === "string" && name === "web_answer" ? [data.content] : []),
        ...sources,
        ...(typeof data.note === "string" ? [data.note] : []),
        ...(Array.isArray(data.gaps)
          ? data.gaps.filter((g) => typeof g === "string")
          : []),
      ].join("\n\n") || undefined,
  };
}

// Local overrides belong to one installation. Never match another mount by suffix.
export function toolLabel(fullName: string, mount?: string, labels?: Record<string, string>) {
  const local = mount && fullName.startsWith(mount + "__") ? fullName.slice(mount.length + 2) : fullName;
  return labels && Object.hasOwn(labels, local) ? labels[local] : undefined;
}
