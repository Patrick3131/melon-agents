import { defineChannel, GET as get, POST as post } from "eve/channels";
import { getRun, start } from "eve/workflow/api";
import { z } from "zod";
import { historyQuery, runHistory } from "../../src/runs/history";
import { activityPage, activityQuery } from "../../src/runs/activity";
import { scheduleSummaries } from "../../src/runs/activity-schedules";
import { linkScheduledChats, channelList, inspectChannel, controlChannel, startChat, sharedResults, visibleChannel } from "../../src/conversations";
import { workspaceRequest } from "../../src/workspace/api";
import { mountedName } from "@melon/agent-contract/eve";
import { installations } from "../../src/installation";
import { acceptWake } from "../../src/scheduled-wake";
import { clockRequest } from "../../src/scheduled-tools";
import { dashboardRequest, operator } from "../../src/operator";
import { workbenchMode } from "../../src/config";
import { sql } from "../../src/store";
import { manageConnection } from "../../src/connection";
import { readCatalog } from "../../src/directory";
import { catalogEntry, publicDefinition } from "../../src/eve-catalog";
import { catalog, recordedAgent } from "../../src/catalog";
import { recoverReport } from "../../src/runs/reviews";
import { canResume, historyEvents, resolveRun } from "../../src/runs/resume";
import { execute } from "../../src/execute";
import { listConversations, readConversation, bindTurn, progressFor, completedItemOutputs, eventDetail, isRunning, failLaunch, listRuns, readRun, readScreenshot, reserve, settle } from "../../src/store";
import { type Json, type Run, redact } from "@melon/agent-contract";

const json = (value: unknown, status = 200) =>
  Response.json(value, { status, headers: { "cache-control": "no-store" } });
const missing = () => json({ error: "Run not found" }, 404);
function protectedRoute(method: typeof get) {
  return (path: string, handler: Parameters<typeof get<undefined>>[1]) =>
    method(path, (request, ctx) => {
      if (!dashboardRequest(request)) return Promise.resolve(missing());
      return handler(request, ctx);
    });
}
const GET = protectedRoute(get);
const POST = protectedRoute(post);

async function launch(run: Run) {
  if (run.status === "queued") {
    try {
      await start(execute, [run.id]);
    } catch (error) {
      if (error instanceof Error && error.message.includes("invalid workflow function")) await failLaunch(run.id);
      console.error("Workflow launch failed", run.id, error);
      return json({ error: "Eve could not start the run. Check the backend log and retry." }, 503);
    }
  }
  return json({ id: run.id }, 202);
}

export default defineChannel({
  routes: [
    post("/api/scheduled-wake", (req, { attachSession, from }) => acceptWake(req, attachSession, installations, from)),
    GET("/api/workspaces/:id", (req,{params})=>catalog.has(params.id!)?workspaceRequest(req,params.id!):Promise.resolve(missing())),
    POST("/api/workspaces/:id", (req,{params})=>catalog.has(params.id!)?workspaceRequest(req,params.id!):Promise.resolve(missing())),
    post("/api/schedules/:id", async (req, { params, invokeTool }) => {
      const entry = installations.find(i => i.agent.definition.id === params.id);
      if (!entry) return missing();
      const scheduledWorkspace = new URL(req.url).searchParams.get("workspace") === "1";
      const clock = clockRequest(req, params.id! + (scheduledWorkspace ? "/workspace" : ""));
      if (!clock && operator(req) !== "local") return missing();
      const body = clock ? { action: "tick", workspace: scheduledWorkspace } : await req.json().catch(() => null);
      if (!body || (!clock && body.action === "tick")) return missing();
      const { workspace, ...input } = body;
      const tool = workspace ? entry.workspaceSchedules?.adapter : entry.scheduleTool;
      if (!tool) return missing();
      const result = await invokeTool(tool, input, { auth: {
        authenticator: "schedule-adapter", principalId: tool, principalType: "service",
        attributes: { clock: String(clock) },
      } });
      if (result.outcome !== "completed") return json({ error: "Schedule operation unavailable" }, 400);
      if (!clock && input.action === "list") {
        const page = result.output as { history?: import("@melon/agent-contract").ScheduleRun[] };
        await linkScheduledChats(req, params.id!, page.history);
      }
      return json(result.output);
    }),
    POST("/api/connections/:id", async (req, { params }) =>
      manageConnection(req, params.id!, installations)),
    GET("/api/catalog", async req => {
      const entries = await readCatalog(req, installations);
      return entries ? json(entries) : json({ error: "Agent unavailable" }, 404);
    }),
    GET("/api/catalog/:id/status", async (req, { params }) => {
      if (!["private", "local"].includes(workbenchMode() ?? "")) return missing();
      const entry = installations.find(({ agent }) => agent.definition.id === params.id);
      if (!entry?.status) return missing();
      try {
        const status = await entry.status(sql);
        await linkScheduledChats(req, params.id!, status.scheduleHistory);
        return json(status);
      } catch {
        return json({ error: "Status unavailable" }, 503);
      }
    }),
    GET("/api/catalog/:id/tools", async (req, { params }) => {
      const entry = installations.find(i => i.agent.definition.id === params.id);
      if (!entry) return json({ error: "Definition unavailable" }, 404);
      const { agent } = entry;
      const access = operator(req);
      const signal = AbortSignal.any([req.signal, AbortSignal.timeout(15000)]);
      const [providers, connections] = await Promise.all([
        agent.providerTools?.(signal),
        access === "local" ? entry.connections?.(signal) : undefined,
      ]);
      const definition = catalogEntry(await publicDefinition(entry), entry, access === "private" ? access : !!access, installations);
      return json({
        tools: [...(connections?.tools ?? []), ...(definition.capabilities ?? []), ...(providers?.tools ?? []).map(tool => ({
          ...tool, name: mountedName(agent.eve?.mount, tool.name),
        }))],
        connections: [...(connections?.connections ?? []), ...(providers?.connections ?? [])],
        notices: [...(connections?.notices ?? []), ...(definition.catalogNotice ? [definition.catalogNotice] : []), ...(providers?.notices ?? [])],
      });
    }),
    GET("/api/activity", async (req, { invokeTool }) => {
      const query = activityQuery.safeParse(Object.fromEntries(new URL(req.url).searchParams));
      if (!query.success) return json({ error: "Invalid activity filters" }, 400);
      const local = operator(req) === "local";
      const schedules = await scheduleSummaries(query.data, local ? installations : [], req.signal, async tool => {
        const result = await invokeTool(tool, { action: "list" }, { auth: {
          authenticator: "schedule-adapter", principalId: tool, principalType: "service", attributes: { clock: "false" },
        } });
        if (result.outcome !== "completed") throw Error("Schedule history unavailable");
        return (result.output as { history?: import("@melon/agent-contract").ScheduleRun[] }).history ?? [];
      });
      const page = await activityPage(query.data, installations.map(entry => entry.agent.definition),
        schedules.rows, local ? row => visibleChannel(req, row) : undefined, req.signal);
      return json({ ...page, schedulesUnavailable: schedules.unavailable });
    }),
    GET("/api/runs", async req => {
      const params = new URL(req.url).searchParams;
      if (!params.has("page")) return json(await listRuns(params.get("conversation") ?? undefined));
      const query = historyQuery.safeParse(Object.fromEntries(params));
      if (!query.success) return json({ error: "Invalid run history filters" }, 400);
      const chats = Array.from(catalog.values()).filter(a => a.definition.conversation).map(a => a.definition.id);
      return json(await runHistory(query.data, chats));
    }),
    GET("/api/conversations", async req=>{
      const agent=catalog.get(new URL(req.url).searchParams.get("agent") ?? "")?.definition;
      if (agent && new URL(req.url).searchParams.get("results") === "1")
        return await sharedResults(req, agent.id) ?? missing();
      if (!agent || (!agent.conversation && !agent.channelOnly && !installations.some(i => i.delegation && i.agent.definition.id === agent.id))) return missing();
      const rows = agent.conversation ? await listConversations(agent.id,agent.conversation.field) : [];
      const channels = await channelList(req, agent.id);
      return json([...rows, ...channels].sort((a,b) =>
        String(b.createdAt).localeCompare(String(a.createdAt)) || String(a.id).localeCompare(String(b.id))));
    }),
    POST("/api/conversations", (req, { from }) => startChat(req, from)),
    POST("/api/conversations/:id", (req, { params, attachSession }) => controlChannel(req, params.id!, attachSession)),
    GET("/api/conversations/:id", async (req,{params})=>{
      const rows = await readConversation(params.id!);
      if (rows.length) {
        if (new URL(req.url).searchParams.get("activity") === "1")
          return await inspectChannel(req, params.id!, rows[0]!.agentId) ?? missing();
        return json(rows);
      }
      const old = await readRun(params.id!);
      if (!old) return await inspectChannel(req, params.id!) ?? missing();
      if (old.conversationId || !catalog.get(old.agentId)?.definition.conversation) return missing();
      return json([old]);
    }),
    GET("/api/runs/:id", async (req, { params }) => {
      const history = await resolveRun(params.id!);
      if (!history) return missing();
      const { run } = history;
      const agent = recordedAgent(run.agentId,run.version);
      if (run.result === undefined && (run.status === "cancelled" || run.status === "failed") &&
          agent?.failedItem && agent.definition.version === run.version) {
        const completed = await completedItemOutputs(run.id);
        if (completed.length) run.result = agent.finish(completed);
      }
      const query = new URL(req.url).searchParams;
      if (query.has("summary") && agent?.progress && agent.definition.version === run.version)
        run.progress = await progressFor(run, agent.progress(run.input));
      if (agent && run.status === "completed" && run.done < run.total) {
        run.reportNote = "Some reviews are missing from the activity log. The original totals may be incomplete.";
        await recoverReport(run, agent).catch(() => { /* Keep the original report and warning. */ });
      }
      if (run.result !== undefined && query.has("path")) {
        let detail: Json = run.result;
        for (const key of query.get("path")!.split("/")) {
          if (!detail || typeof detail !== "object" || !Object.hasOwn(detail, key)) return missing();
          detail = (detail as Record<string, Json>)[key];
        }
        return json(detail);
      }
      if (query.has("summary") && run.result && agent?.summarize && agent.definition.version === run.version) {
        run.result = agent.summarize(run.result);
      }
      return json({ ...run, id: history.originalId, createdAt: history.createdAt,
        canResume: canResume(run, agent) });
    }),
    GET("/api/runs/:id/event", async (req, { params }) => {
      const history = await resolveRun(params.id!);
      if (!history) return missing();
      const key = new URL(req.url).searchParams.get("id") ?? "";
      if (history.originalId !== history.run.id && key.startsWith("continued/"))
        return json(await eventDetail(history.run.id, key.slice("continued/".length)));
      const value = await eventDetail(history.originalId, key);
      if (value || history.originalId === history.run.id) return json(value);
      if (key === "resume-" + history.run.id) return json({ kind: "resume" });
      return json(await eventDetail(history.run.id, key));
    }),
    GET("/api/runs/:id/stream", async (req, { params }) => {
      const history = await resolveRun(params.id!);
      if (!history) return missing();
      const { run } = history;
      const id = run.id;
      const sent = new Set<string>();
      let since = "";
      let cancelled = false;
      const body = new ReadableStream({
        cancel() { cancelled = true; },
        async pull(controller) {
          if (cancelled || req.signal.aborted) return controller.close();
          const active = await isRunning(id) || (run.status === "queued" && (await readRun(id))?.status === "queued");
          // Reconcile on completion so late commits with earlier timestamps are included.
          const rows = await historyEvents(history, active ? since : "");
          const batch = [];
          for (const event of rows) {
            if (sent.has(event.id)) continue;
            sent.add(event.id);
            const data = event.data;
            if (data && typeof data === "object" && !Array.isArray(data)) {
              if (event.parent === "run") delete data.input;
              for (const key of ["output", "addedMessages", "instructions", "submitted", "resultPreview"]) delete data[key];
            }
            batch.push(event);
          }
          if (rows.length) since = rows.at(-1)!.time;
          if (cancelled) return;
          controller.enqueue(new TextEncoder().encode("data: " + JSON.stringify({ batch, done: !active }) + "\n\n"));
          if (!active) controller.close();
          else await new Promise(resolve => setTimeout(resolve, 1000));
        },
      });
      return new Response(body, { headers: { "content-type": "text/event-stream", "cache-control": "no-store" } });
    }),
    GET("/api/runs/:id/activity", async (_req, { params }) => {
      const history = await resolveRun(params.id!);
      return history ? json(await historyEvents(history)) : missing();
    }),
    GET("/api/runs/:id/evidence/:key", async (_req, { params }) => {
      const screenshot = await readScreenshot(params.id!, params.key!);
      if (!screenshot) return json({ error: "Screenshot not found" }, 404);
      return new Response(new Uint8Array(screenshot.bytes), { headers: {
        "content-type": screenshot.type,
        "cache-control": "private, no-store",
        "x-content-type-options": "nosniff",
      } });
    }),
    POST("/api/runs", async (req) => {
      const body = z
        .object({ id: z.uuid(), agent: z.string(), input: z.unknown(), after: z.uuid().optional() })
        .safeParse(await req.json().catch(() => null));
      if (!body.success)
        return json({ error: "Expected launch ID, agent and input" }, 400);
      const agent = catalog.get(body.data.agent);
      if (!agent) return json({ error: "Unknown agent" }, 404);
      if (agent.definition.channelOnly)
        return json({ error: "Start this agent in " + agent.definition.channelOnly.channel + "." }, 422);
      let input;
      try {
        input = agent.validate(body.data.input);
      } catch {
        return json({ error: "Input does not match the agent schema" }, 422);
      }
      if (JSON.stringify(redact(input)) !== JSON.stringify(input))
        return json({ error: "Remove credentials from run inputs" }, 422);
      const items = agent.prepare(input);
      if (!items.length)
        return json({ error: "At least one step is required" }, 422);
      const def = agent.definition;
      if (body.data.after && !def.conversation) return missing();
      if (def.conversation) {
        const title = String((input as Record<string,Json>)[def.conversation.field]);
        if (!await bindTurn(body.data.id, def.id, title, body.data.after))
          return json({error:"Conversation changed or unavailable. Reopen it before sending."},409);
      }
      let run;
      try {
        run = await reserve(
          body.data.id,
          def.id,
          def.name,
          def.version,
          input,
          items.length,
        );
      } catch (e) {
        if (e instanceof Error && e.message.startsWith("Launch ID"))
          return json({ error: e.message }, 409);
        throw e;
      }
      return launch(run);
    }),
    POST("/api/runs/:id/resume", async (req, { params }) => {
      const history = await resolveRun(params.id!);
      if (!history) return missing();
      const { run, originalId } = history;
      const body = z.object({ workflowId: z.string().min(1) }).safeParse(await req.json().catch(() => null));
      if (!body.success) return json({ error: "Expected the interrupted workflow ID." }, 400);
      // A late click cannot restart a subsequent failed attempt.
      if (body.data.workflowId !== run.workflowId) return json({ id: originalId }, 202);
      if (!canResume(run, recordedAgent(run.agentId, run.version)))
        return json({ error: "This run has no compatible saved work to resume." }, 409);
      try {
        await start(execute, [run.id, body.data.workflowId]);
      } catch {
        return json({ error: "Could not resume the run. Your saved results are intact." }, 503);
      }
      return json({ id: originalId }, 202);
    }),
    POST("/api/runs/:id/cancel", async (_req, { params }) => {
      const history = await resolveRun(params.id!);
      if (!history) return missing();
      const { run } = history;
      await settle(run.id, "cancelled");
      if (run.workflowId && ["running", "queued"].includes(run.status))
        await getRun(run.workflowId).cancel();
      return json(await readRun(run.id));
    }),
  ],
});
