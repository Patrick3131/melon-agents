import { inspectionText, type Assignment } from "@melon/agent-contract";

function fields(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function assignment(name: string, text: string, result: unknown): Assignment {
  return {
    title: name.replaceAll("_", " "),
    question: text,
    answer: inspectionText(result),
  };
}

export function toolPreview(_name: string, input: unknown, output: unknown) {
  const request = inspectionText(input, true);
  const summary = Object.values(fields(request?.startsWith("{") && typeof input === "object"
    ? JSON.parse(request) : undefined)).find((v) => typeof v === "string" && v !== "[hidden]");
  return {
    request,
    summary: typeof summary === "string" ? summary : Object.keys(fields(input)).join(", "),
    result: inspectionText(output),
  };
}

// Local overrides belong to one installation. Never match another mount by suffix.
export function localToolName(fullName: string, mount?: string) {
  return mount && fullName.startsWith(mount + "__") ? fullName.slice(mount.length + 2) : fullName;
}

export function toolLabel(fullName: string, mount?: string, labels?: Record<string, string>) {
  const local = localToolName(fullName, mount);
  return labels && Object.hasOwn(labels, local) ? labels[local] : undefined;
}
