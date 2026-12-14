import { workspaceGuides } from "./guides";
import { z } from "zod";
import { DocumentError, documents } from "./documents";
import { sql } from "../store";
import { installations } from "../installation";
import { workbenchMode } from "../config";

function operator(request: Request) {
  const mode = workbenchMode();
  if (mode !== "local" && mode !== "private") throw new DocumentError(403);
  const url = new URL(request.url);
  if (
    mode === "local" &&
    !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)
  )
    throw new DocumentError(403);
  if (
    request.headers.get("origin") !== url.origin ||
    request.headers.get("x-melon-workbench") !== "dashboard" ||
    request.headers.get("sec-fetch-site") === "cross-site"
  )
    throw new DocumentError(403);
  return mode;
}

const headers = {
  "cache-control": "private, no-store",
  "x-content-type-options": "nosniff",
};
const json = (value: unknown, status = 200) =>
  Response.json(value, { status, headers });
export async function workspaceRequest(request: Request, agent: string) {
  try {
    const mode = operator(request);
    const url = new URL(request.url);
    const params = url.searchParams;
    const write = request.method === "POST";
    if (
      write &&
      (request.headers.get("origin") !== url.origin ||
        request.headers.get("content-type") !== "application/json")
    )
      throw new DocumentError(403);
    const entry = installations.find(({ agent: installed }) => installed.definition.id === agent);
    const externalViews = () => entry?.views?.(mode) ?? [];
    const id = params.get("view");
    if (!id && !write) {
      const runs = await sql(
        "SELECT r.id,r.created,t.subject,t.predecessor FROM melon_runs r LEFT JOIN melon_turns t ON t.run_id=r.id WHERE r.agent=$1 ORDER BY r.created DESC",
        [agent],
      );
      const external = externalViews();
      const activityViews = await Promise.all(
        external.map(async (view) => {
          if (!entry?.activityLabel) return [];
          const rows = await sql(
            `SELECT run_id FROM melon_documents
          WHERE agent=$1 AND audience=$2 AND run_id IS NOT NULL
          UNION SELECT run_id FROM melon_document_reads
          WHERE agent=$1 AND audience=$2 AND run_id IS NOT NULL
          ORDER BY run_id DESC LIMIT 50`,
            [agent, view.audience],
          );
          return rows.flatMap(({ run_id }) => {
            const label = entry.activityLabel?.(String(run_id));
            return label ? [{ id: view.id + "/" + run_id, label: view.label + " · " + label }] : [];
          });
        }),
      );
      return json({
        viewer: "Dashboard",
        writable: true,
        views: [
          ...external.map(({ id, label }) => ({ id, label })),
          ...activityViews.flat(),
          ...runs.map((r) => ({
            id: r.id,
            ...(r.predecessor ? { alias: true } : {}),
            label: r.subject
              ? String(r.subject) + " · " + String(r.id).slice(0, 8)
              : "Run · " +
                String(r.created).slice(0, 16).replace("T", " ") +
                " · " +
                String(r.id).slice(0, 8),
          })),
        ],
      });
    }
    if (!id) throw new DocumentError(400);
    const separator = id.indexOf("/");
    const activity = separator < 0 ? undefined : id.slice(separator + 1);
    if (activity !== undefined && !entry?.activityLabel?.(activity)) throw new DocumentError(403);
    const viewId = activity ? id.slice(0, separator) : id;
    const authorize = async () => {
      if (operator(request) !== mode) return null;
      let audience = externalViews().find(
        (v) => v.id === viewId,
      )?.audience;
      if (!audience && z.uuid().safeParse(id).success) {
        const [run] = await sql(
          "SELECT COALESCE(t.conversation,r.id) AS id FROM melon_runs r LEFT JOIN melon_turns t ON t.run_id=r.id WHERE r.agent=$1 AND r.id=$2",
          [agent, id],
        );
        if (run) audience = "run/" + run.id;
      }
      return audience
        ? { agent, audience, author: "dashboard", writable: true }
        : null;
    };
    const store = documents(authorize);
    let result;
    if (
      !write &&
      !activity &&
      !params.has("activity") &&
      !params.has("history") &&
      !params.has("revision") &&
      !params.get("q") &&
      !Number(params.get("offset"))
    ) {
      await store.initialize(workspaceGuides(agent));
    }
    if (write) {
      const body = await request.text();
      if (body.length > 6 * 1024 * 1024) throw new DocumentError(413);
      result = await store.save(JSON.parse(body));
    } else if (params.has("file")) {
      result = await store.read(
        params.get("file")!,
        params.get("revision") ?? undefined,
      );
    } else {
      result = await store.list({
        query: params.get("q") ?? undefined,
        path: params.get("history") ?? undefined,
        runId:
          activity && !params.has("history")
            ? activity
            : params.has("activity")
              ? id
              : undefined,
        offset: Number(params.get("offset") ?? 0),
      });
    }
    if (!(await authorize())) throw new DocumentError(403);
    return json(result);
  } catch (error) {
    if (error instanceof DocumentError)
      return json({ error: error.message }, error.status);
    if (error instanceof SyntaxError || error instanceof z.ZodError)
      return json({ error: "Invalid workspace configuration or request" }, 400);
    return json({ error: "Workspace unavailable" }, 503);
  }
}
