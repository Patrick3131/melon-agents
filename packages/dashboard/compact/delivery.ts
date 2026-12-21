export type Reference = { id: string; label: string; section?: string };
export type Destination = {
  key: string;
  parent?: string;
  links?: { from: string; href: string; label: string }[];
  endpoint: string;
  agent: string;
  name: string;
  scope: string;
  role: string;
  revision?: string;
  context?: Reference;
  source?: string;
  capability?: string;
};
export type Attempt = {
  turnPolicy?: "steer" | "queue";
  text: string;
  key: string;
};
export type Draft = {
  dispatching?: boolean;
  queue?: import("./follow-ups").FollowUp[];
  local: string;
  dismissed?: string;
  id?: string;
  receipt?: string;
  target: Destination;
  text: string;
  attempt?: Attempt;
  state?: "sending" | "uncertain" | "retry" | "invalid" | "accepted";
  position: { top?: number };
};
export function createDraft(target: Destination, id?: string): Draft {
  return {
    local: crypto.randomUUID(),
    id,
    target: id ? { ...target, context: undefined } : target,
    text: "",
    position: {},
  };
}
export function serialize({ text, target, id }: Draft) {
  const ref = !id && target.context;
  return (
    text.trim() +
    (ref
      ? "\n\nRecord ID: " +
        ref.id +
        (ref.section ? "\nSection: " + ref.section : "")
      : "")
  );
}
export function prepare(d: Draft) {
  const text = serialize(d);
  if (
    !d.text.trim() ||
    text.length > 8000 ||
    d.state === "sending" ||
    d.state === "uncertain"
  )
    return;
  return d.state === "retry" && d.attempt?.text === text
    ? d.attempt
    : { text, key: crypto.randomUUID() };
}
export const scopeKey = (d: Destination) =>
  JSON.stringify([d.key, d.agent, d.revision]);
export class MissingConversation extends Error {}
export class Denied extends Error {}
export async function request(
  target: Destination,
  id?: string,
  attempt?: Attempt,
  signal?: AbortSignal,
) {
  const timeout = AbortSignal.timeout(32000);
  const response = await fetch(
    target.endpoint + (id ? "?id=" + encodeURIComponent(id) : ""),
    {
      cache: "no-store",
      redirect: "error",
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      method: attempt ? "POST" : "GET",
      headers: {
        "content-type": "application/json",
        ...(target.revision ? { "x-chat-revision": target.revision } : {}),
      },
      body: attempt ? JSON.stringify(attempt) : undefined,
    },
  );
  const result = await response.json();
  if (!response.ok) {
    if (result?.error === "denied") throw new Denied();
    if (!attempt && id && response.status === 404)
      throw new MissingConversation();
    if (attempt && result?.error === "not_dispatched")
      return { state: "retry" };
    if (attempt && result?.error === "invalid") return { state: "invalid" };
    throw Error("Unavailable");
  }
  if (attempt) {
    if (
      response.status !== 202 ||
      typeof result?.id !== "string" ||
      !uuid.test(result.id) ||
      (id && id !== result.id)
    )
      throw Error("Missing receipt");
    return { state: "accepted", id: result.id };
  }
  if (id ? !Array.isArray(result?.messages) : !Array.isArray(result))
    throw Error("Invalid read");
  return result;
}
export const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
