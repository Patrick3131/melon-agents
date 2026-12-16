import { workspaceGuides } from "./guides";
import { z } from "zod";
import { DocumentError, documents } from "./documents";
import { sql } from "../store";
import { installations } from "../installation";
import { operator } from "../operator";

const headers = {
  "cache-control": "private, no-store",
  "x-content-type-options": "nosniff",
};
const json = (value: unknown, status = 200) =>
  Response.json(value, { status, headers });
export async function workspaceRequest(request: Request, agent: string) {
  try {
    const mode = operator(request);
    if (!mode) throw new DocumentError(403);
    const url = new URL(request.url);
    const params = url.searchParams;
    const write = request.method === "POST";
    if (
      write &&
      (request.headers.get("origin") !== url.origin ||
        request.headers.get("content-type") !== "application/json")
    )
      throw new DocumentError(403);
    const entry = installations.find(
      ({ agent: installed }) => installed.definition.id === agent,
    );
    const shared = entry?.sharedWorkspace;
    const doc = shared?.document;
    const id = params.get("view");
    if (!id && !write) {
      if (shared) {
        const { id, label } = shared;
        return json({
          viewer: "Dashboard",
          writable: true,
          sharedView: id,
          fixedFile: doc?.file, maxLength: doc?.maxLength,
          label: doc?.label, hint: doc?.hint,
          views: [{ id, label }],
        });
      }
      const runs = await sql(
        "SELECT r.id,r.created,t.subject,t.predecessor FROM melon_runs r LEFT JOIN melon_turns t ON t.run_id=r.id WHERE r.agent=$1 ORDER BY r.created DESC",
        [agent],
      );
      return json({
        viewer: "Dashboard",
        writable: true,
        views: [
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
    const authorize = async () => {
      if (operator(request) !== mode) return null;
      let audience = shared?.id === id ? shared.audience : undefined;
      if (!shared && z.uuid().safeParse(id).success) {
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
    const grant = await authorize();
    if (!grant) throw new DocumentError(403);
    if (doc) {
      if (params.has("file") && params.get("file") !== doc.file) throw new DocumentError(403);
      await store.initialize({[doc.file]: ""});
    }
    if (["activity", "history", "revision"].some((key) => params.has(key)))
      throw new DocumentError(400);
    let result;
    if (
      !doc && !write &&
      !params.has("file") &&
      !params.get("q") &&
      !Number(params.get("offset"))
    ) {
      await store.initialize(workspaceGuides(agent));
    }
    if (write) {
      const body = await request.text();
      if (body.length > 6 * 1024 * 1024) throw new DocumentError(413);
      const input = JSON.parse(body);
      if (doc && input?.path !== doc.file) throw new DocumentError(403);
      if (doc && input?.body?.length > doc.maxLength) throw new DocumentError(413);
      result = await store.save(input);
    } else if (params.has("file")) {
      result = await store.read(params.get("file")!);
    } else if (doc) {
      result = [{path: doc.file}];
    } else {
      result = await store.list({
        query: params.get("q") ?? undefined,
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
