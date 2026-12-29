import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { CallObservation } from "eve/events";
import type { KnowledgeSource } from "../host";

type Status = "working" | "completed" | "failed" | "cancelled" | "waiting" | "unavailable" | "unknown";
type Role = { actor: string; responsibility: string };
type Assignment = Role & {
  scope: string;
  isolated?: boolean;
  callId: string;
  messageId?: string;
  status: Status;
  parent?: string;
};
type Reader = {
  ticket: string;
  actor: string;
  message: string;
  branch?: string;
  callId?: string;
};
export type CoordinationReader = (reader: Reader) => Promise<string | null>;

const filename = "coordination.json";
const digest = (text: string) => createHash("sha256").update(text).digest("hex");

// Keep message text inside the direct conversation. A work label can
// distinguish multiple assignments that reference the same source.
const marker = /^\s*\[work:([a-z0-9_-]{1,64})\]/i;
function subject(message: string) {
  const label = marker.exec(message);
  if (label) return digest(label[1].toLowerCase());
  return singleUrl(message);
}
function singleUrl(message: string, match?: string) {
  const urls = message.match(/https?:\/\/[^\s<>"\]]+/gi);
  const keys = new Set(urls?.map((url) => digest(url.replace(/[.,;:)]+$/, ""))));
  return match && keys.has(match) ? match : keys.size === 1 ? [...keys][0] : undefined;
}

function agentLabel(name: string) {
  return name
    .split("__")
    .at(-1)!
    .split("_")
    .map((word) => word[0]?.toUpperCase() + word.slice(1))
    .join(" ");
}

// A successful tool invocation can still return a pending or unsuccessful peer task.
function peerStatus(state: unknown): Status {
  switch (state) {
    case "TASK_STATE_SUBMITTED":
    case "TASK_STATE_WORKING":
      return "working";
    case "TASK_STATE_AUTH_REQUIRED":
    case "TASK_STATE_INPUT_REQUIRED":
      return "waiting";
    case "TASK_STATE_COMPLETED":
      return "completed";
    case "TASK_STATE_CANCELED":
    case "TASK_STATE_CANCELLED":
      return "cancelled";
    case "TASK_STATE_REJECTED":
    case "TASK_STATE_FAILED":
      return "failed";
    case "busy":
    case "unavailable":
      return "unavailable";
    default:
      return "unknown";
  }
}

export function projectAssignments(
  calls: readonly CallObservation[],
  peers: Record<string, Role>,
  parent?: { actor: string; message: string },
  turnId?: string,
  request?: string,
): Assignment[] {
  const prior = new Map<string, Assignment>();
  const rows = new Map<string, Assignment>();
  const source = singleUrl(request ?? "");
  const inferred = new Set<string>();
  for (const call of calls) {
    const peer = Object.hasOwn(peers, call.name) ? peers[call.name] : undefined;
    if (!peer && call.kind !== "agent") continue;
    if (call.state === "requested" || call.state === "approval") continue;
    const input = (call.inputRef?.withheld ? undefined : call.input) as
      | {
          message?: string;
          question?: string;
          resultId?: string;
          taskId?: string;
          request?: { question?: string; kind?: string; resultId?: string };
        }
      | undefined;
    const result = (call.outputRef?.withheld ? undefined : call.output) as
      | { status?: string; resultId?: string }
      | undefined;
    const ref = input?.resultId ?? input?.request?.resultId;
    const handle = (id: string) => call.name + ":" + id;
    if (peer && (input?.request?.kind === "status" || (input?.resultId && !input.question && !input.request))) {
      // Only update a task already observed on this channel. A status read
      // never starts an assignment or revives one from a settled turn.
      const id = result?.resultId ?? ref;
      if (call.state !== "completed" || !id || !result?.status || (ref && id !== ref)) continue;
      const previous = prior.get(handle(id));
      if (previous && !["completed", "failed", "cancelled"].includes(previous.status))
        previous.status = peerStatus(result.status);
      continue;
    }

    const previousId = peer ? ref : (input?.taskId ?? call.taskId);
    const previous = previousId ? prior.get(handle(previousId)) : undefined;
    const text = input?.message ?? input?.question ?? input?.request?.question;
    const message = typeof text === "string" ? text : "";
    const scope = parent
      ? subject(parent.message)
      : previous && !previous.isolated
        ? previous.scope
        : (subject(message) ?? singleUrl(message, source));
    if (scope && !marker.test(parent?.message ?? message) && !previous) inferred.add(scope);
    const status =
      call.state === "completed"
        ? peer
          ? peerStatus(result?.status)
          : "completed"
        : call.state === "running" || call.state === "blocked"
          ? "working"
          : call.state === "cancelled"
            ? "cancelled"
            : "failed";
    const row: Assignment = {
      actor: peer?.actor ?? agentLabel(call.name),
      responsibility: peer?.responsibility ?? "delegated task",
      status,
      parent: parent?.actor,
      scope: scope ?? digest("call:" + call.callId),
      ...(!scope && { isolated: true }),
      callId: previous?.callId ?? digest(call.callId),
      ...(message && { messageId: digest(message) }),
    };
    // A follow-up can have a new result handle, but continues the same assignment.
    // Keep old handles bound to their own replies so stale polls cannot update it.
    const id = peer ? result?.resultId : (call.taskId ?? input?.taskId);
    if (id) prior.set(handle(id), row);
    if (!turnId || call.turnId === turnId) rows.set(row.callId, row);
  }
  // A repeated role at one URL may be working on different openings. A work
  // label explicitly groups them. Without one keep the jobs separate.
  const seen = new Set<string>();
  const ambiguous = new Set<string>();
  for (const row of rows.values()) {
    if (!inferred.has(row.scope)) continue;
    const key = row.scope + ":" + row.actor;
    if (seen.has(key)) ambiguous.add(row.scope);
    seen.add(key);
  }
  for (const row of rows.values()) {
    if (ambiguous.has(row.scope)) {
      row.scope = row.callId;
      row.isolated = true;
    }
  }
  return [...rows.values()];
}

async function read(path: string) {
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw error;
  }
}

export function coordination(root: string) {
  const active = join(root, "active");
  // Each coordinator replaces only its own file, even when two children finish together.
  type Snapshot = { rows: Assignment[] };
  async function snapshot(folder: string, branch = "root"): Promise<Snapshot> {
    return JSON.parse((await read(join(folder, branch))) ?? '{"rows":[]}');
  }
  async function entries(path: string) {
    try {
      return (await readdir(path)).filter((name) => /^[a-f0-9]{64}$/.test(name)).sort();
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw error;
    }
  }
  async function combined(folder: string) {
    const main = await snapshot(folder);
    const children = await Promise.all(
      (await entries(folder)).map(async (name) => {
        const { rows } = await snapshot(folder, name);
        return rows
          .filter((row) =>
            main.rows.some(
              (p) =>
                (row.isolated || p.scope === row.scope) && p.actor === row.parent && p.status === "working",
            ),
          )
          .map((row) => ({ ...row, branch: name }));
      }),
    );
    return [...main.rows, ...children.flat()];
  }

  // Keep partial writes outside the workspace. Reopening an unchanged file preserves its revision.
  async function replace(path: string, value: unknown) {
    const body = JSON.stringify(value, null, 2) + "\n";
    if ((await read(path)) === body) return;
    const tmp = join(root, randomUUID());
    try {
      await writeFile(tmp, body, { mode: 0o600 });
      await rename(tmp, path);
    } finally {
      await rm(tmp, { force: true });
    }
  }

  async function publish(ticket: string, rows: Assignment[], options: { branch?: string } = {}) {
    const folder = join(active, digest(ticket));
    const path = join(folder, options.branch ? digest(options.branch) : "root");
    if (!rows.length) {
      await rm(options.branch ? path : folder, {
        recursive: !options.branch,
        force: true,
      });
      return;
    }
    await mkdir(folder, { recursive: true, mode: 0o700 });
    await replace(path, { rows });
  }

  const context: CoordinationReader = async ({ ticket, actor, message, branch, callId }) => {
    if (!ticket) return null;
    const rows = await combined(join(active, digest(ticket)));
    const scope = subject(message);
    const owner = branch && digest(branch);
    const caller = callId && digest(callId);
    const messageId = digest(message);
    const candidates = rows.filter(
      (row) =>
        row.actor === actor &&
        row.status === "working" &&
        !row.isolated &&
        ("branch" in row ? row.branch : undefined) === owner &&
        (caller ? row.callId === caller : row.messageId === messageId || row.scope === scope),
    );
    if (candidates.length !== 1) return null;
    const [self] = candidates;
    const peers = rows.filter((row) => row !== self && !row.isolated && row.scope === self.scope);
    if (!peers.length) return null;
    return [
      "Related assignments. Follow your brief and return unresolved dependencies to your caller.",
      ...peers.map((r) =>
        [r.parent ? r.parent + " → " + r.actor : r.actor, r.responsibility, r.status].join(" · "),
      ),
    ].join("\n");
  };
  // Only the owning installation's dashboard can inspect all its assignments.
  const workspace: KnowledgeSource = {
    id: "coordination",
    label: filename,
    audience: "Local operator",
    document: { file: filename, maxLength: 1024 * 1024, inExplorer: true },
    collection: { id: "shared-files", name: "Shared files", shared: true },
    access: (caller) => (caller.kind === "dashboard" && caller.mode === "local" ? "read" : null),
    async open() {
      const folder = join(root, "view");
      await mkdir(folder, { recursive: true, mode: 0o700 });
      const groups = await Promise.all(
        (await entries(active)).map(async (name) => {
          const rows = await combined(join(active, name));
          return rows.map(({ scope, actor, parent, responsibility, status }) => ({
            work: digest(name + scope).slice(0, 10),
            actor,
            parent,
            responsibility,
            status,
          }));
        }),
      );
      await replace(join(folder, filename), {
        active: groups.flat(),
      });
      return { kind: "local", root: folder };
    },
  };
  return { publish, context, workspace };
}
