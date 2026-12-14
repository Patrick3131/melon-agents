import partner from "../extension";
import { isAssessment } from "@melon/agent-runtime";
import {
  defineDynamic,
  defineWorkflowTool,
  type WorkflowServeContext,
  type WorkflowServeReceive,
  type WorkflowStepToolContext,
} from "eve/tools";
import { z } from "zod";
import {
  research_partnership,
  analysis,
  input,
  specialistName,
  studyMessage,
  type Analysis,
  type Packet,
  type Request,
  type Section,
  type Role,
} from "../../contracts";

const fields = input.omit({ brief: true });
const action = defineWorkflowTool({
  ...research_partnership,
  serve,
});
type StudyInput = z.infer<typeof research_partnership.inputSchema>;
async function serve(
  receive: WorkflowServeReceive<StudyInput>,
  ctx: WorkflowServeContext,
): Promise<never> {
  "use workflow";
  const children = new Map<string, ReturnType<typeof ctx.agent>>();
  for (;;) {
    const { input: params, abortSignal } = await receive();
    try {
      const investigate = async () => {
        if (
          !params.brand &&
          (params.roles.some((r) => r !== "creator") ||
            params.direction === "Roster")
        )
          return { action: "Resolve the official domain first." };
        const { request, candidates } = await resolveRequest(ctx, {
          ...params,
          brand: params.brand ?? "",
        });
        if (candidates?.blocked && !candidates.targets.length)
          return { blocked: true, action: "Pass. No eligible creators." };
        const study = async (role: Role, target: Request) => {
          const task = await prepareStudy(
            ctx,
            role,
            target,
            params.sources,
            params.refresh,
          );
          let data: Analysis | undefined;
          const continuity = children.has(task.key) ? "continued" : "new";
          try {
            let child = children.get(task.key);
            if (!child) {
              child = ctx.agent(ctx.toolName.replace(/research_partnership$/, specialistName(role)));
              children.set(task.key, child);
            }
            const response = await child.send(
              studyMessage(
                { assignment: task.assignment, groups: params.sources ?? [] },
                {
                  target: task.target,
                  focus: params.focus ?? "",
                  previous: task.packet.sources.slice(0, 12),
                },
              ),
              { outputSchema: analysis, signal: abortSignal },
            );
            data = (await response.result()).data;
          } catch {
            children.delete(task.key);
            if (abortSignal.aborted) throw Error("Cancelled");
          }
          const section = await finishStudy(
            task.assignment,
            task.key,
            task.packet,
            data,
          );
          return { section, continuity };
        };
        const targets = candidates?.targets.length
          ? candidates.targets.map((t) => ({
              ...request,
              profile: t.profile,
              creator: t.creator,
            }))
          : request.direction === "Roster"
            ? []
            : request.creator || request.profile
              ? [request]
              : [];
        const selected = new Set(params.roles);
        const results = await Promise.all([
          ...(selected.has("brand") ? [study("brand", request)] : []),
          ...(selected.has("creator")
            ? targets.map((t) => study("creator", t))
            : []),
        ]);
        if (
          selected.has("contact") &&
          !candidates?.targets.some((t) => t.status === "hold")
        )
          results.push(await study("contact", request));
        await record(
          ctx,
          results.map((item) => item.section),
        );
        // Keep the full evidence in the workbench. The coordinator needs the
        // specialist findings, their citations and explicit gaps, even in a roster run.
        return {
          results: results.map(({ section, continuity }) => {
            const ids = new Set(
              section.findings.flatMap((item) => item.evidence),
            );
            return {
              ...section,
              continuity,
              sources: section.sources
                .filter((s) => ids.has(s.id))
                .map((s) => ({ ...s, excerpt: s.excerpt.slice(0, 320) })),
            };
          }),
          candidates,
        };
      };
      const answer = await investigate();
      if (!abortSignal.aborted) ctx.reply(answer);
    } catch (error) {
      if (!abortSignal.aborted) throw error;
    }
  }
}
async function resolveRequest(
  ctx: Pick<WorkflowStepToolContext, "session">,
  params: Request,
) {
  "use step";
  const { readRun, isRunning } = partner.config;
  const caller = ctx.session.auth.current;
  const id = caller?.attributes.partnerRun;
  if (typeof id === "string") {
    const run = await readRun(id);
    if (!run || run.agentId !== "brand-partner" || !(await isRunning(id)))
      throw new Error("Inactive case");
    const request = fields
      .extend({ brand: input.shape.brand.or(z.literal("")) })
      .strip()
      .parse(params);
    return { request, candidates: null };
  }
  if (caller?.authenticator === "slack-webhook") {
    const { rosterScope } = partner.config;
    const { selectCreators } = await import("../lib/roster");
    return {
      request: params,
      candidates: selectCreators(rosterScope(caller), params),
    };
  }
  throw Error("Research requires an authorized caller");
}
async function prepareStudy(
  ctx: Pick<WorkflowStepToolContext, "session">,
  role: Role,
  params: Request,
  sources?: string[],
  refresh = false,
) {
  "use step";
  const { publicTarget } = await import("../lib/research");
  const { saveEvent, sql } = partner.config;
  const { createHash, randomUUID } = await import("node:crypto");
  const id = ctx.session.auth.current?.attributes.partnerRun;
  const actor = {
    id: role,
    role: "delegate",
    parentId: "coordinator",
    label: role + " research",
  };
  if (typeof id === "string")
    await saveEvent(id, {
      id: role + "/" + (params.creator ?? params.brand) + "/start",
      parent: "000000",
      title: "Researching " + role,
      data: { kind: "actor-start", actor },
    });
  const target = publicTarget(role, params);
  const assignment = randomUUID();
  const caller = ctx.session.auth.current;
  const { workspaceGrant } = partner.config;
  const grant = await workspaceGrant(ctx.session);
  if (!caller || !grant) throw Error("Inactive research scope");
  const { providerConfig } = await import("@melon/tool-providers/research-web");
  const { webProvider, adProvider, socialProvider, contactProvider, cheapVerifierKey } = providerConfig();
  const scope = [
    caller.authenticator,
    caller.issuer,
    caller.principalType,
    caller.principalId,
    grant.agent,
    grant.audience,
    webProvider,
    adProvider,
    socialProvider,
    contactProvider,
    role === "contact" && !!cheapVerifierKey,
  ];
  const key = createHash("sha256")
    .update(
      JSON.stringify([
        ctx.session.id,
        scope,
        role,
        target,
        [...new Set(sources)].sort(),
        3,
      ]),
    )
    .digest("hex");
  await sql(
    "CREATE TABLE IF NOT EXISTS partner_evidence (id TEXT PRIMARY KEY, expires BIGINT, packet TEXT)",
  );
  await sql("DELETE FROM partner_evidence WHERE expires<$1", [Date.now()]);
  const [cached] = await sql(
    "SELECT packet FROM partner_evidence WHERE id=$1 AND expires>$2",
    [key, Date.now()],
  );
  if (cached && !refresh) {
    if (typeof id === "string")
      await saveEvent(id, {
        id: key + "/reuse",
        parent: "000000",
        title: "Reused " + role + " evidence",
        data: { kind: "note" },
      });
    return {
      assignment,
      key,
      target,
      packet: JSON.parse(String(cached.packet)) as Packet,
    };
  }
  const packet: Packet = {
    role,
    target:
      role === "creator"
        ? params.creator || params.profile || "Portfolio"
        : params.brand,
    sources: [],
    gaps: [],
  };
  return { assignment, key, target, packet };
}
async function finishStudy(
  assignment: string,
  key: string,
  base: Packet,
  data: Analysis | undefined,
): Promise<Section> {
  "use step";
  const { validateResearch } = await import("../../contracts");
  const { mergePackets } = await import("../lib/research");
  const { sql } = partner.config;
  const calls = await sql(
    "SELECT packet FROM partner_evidence WHERE id LIKE $1 ORDER BY id",
    [assignment + "/%"],
  );
  const packet = mergePackets(
    base,
    calls.map((c) => JSON.parse(String(c.packet))),
  );
  if (calls.length && packet.sources.length)
    await sql(
      "INSERT INTO partner_evidence(id,expires,packet) VALUES ($1,$2,$3) ON CONFLICT(id) DO UPDATE SET expires=excluded.expires,packet=excluded.packet",
      [
        key,
        Date.now() + (base.role === "creator" ? 2592000000 : 3600000),
        JSON.stringify(packet),
      ],
    );
  if (!packet.sources.length && !packet.gaps.length)
    packet.gaps.push("No public evidence retrieved");
  try {
    if (data) return validateResearch(packet, data);
  } catch {
    packet.gaps.push("Unsupported citations removed");
  }
  return {
    ...packet,
    findings: [],
    concerns: [],
    gaps: [...packet.gaps, base.role + " analysis incomplete"],
  };
}
async function record(
  ctx: Pick<WorkflowStepToolContext, "session">,
  results: Section[],
) {
  "use step";
  const id = ctx.session.auth.current?.attributes.partnerRun;
  if (typeof id !== "string") return;
  const { sql, saveEvent, isRunning } = partner.config;
  if (!(await isRunning(id))) throw new Error("Inactive case");
  for (let retry = 0; retry < 5; retry++) {
    const [row] = await sql("SELECT sections FROM partner_work WHERE id=$1", [
      id,
    ]);
    const sections: Section[] = JSON.parse(String(row.sections || "[]"));
    for (const result of results)
      if (!sections.some((s) => JSON.stringify(s) === JSON.stringify(result)))
        sections.push(result);
    const updated = await sql(
      "UPDATE partner_work SET sections=$1 WHERE id=$2 AND COALESCE(sections,'')=$3 RETURNING id",
      [JSON.stringify(sections), id, String(row.sections || "")],
    );
    if (updated.length) break;
    if (retry === 4) throw Error("Concurrent evidence update");
  }
  for (const s of results)
    await saveEvent(id, {
      id: s.role + "/" + s.target + "/end",
      parent: "000000",
      title: s.target + " · " + s.sources.length + " sources",
      data: {
        kind: "actor-end",
        actor: {
          id: s.role,
          role: "delegate",
          parentId: "coordinator",
          label: s.role + " research",
        },
        output: s.findings,
      },
    });
}

export default defineDynamic((ctx) =>
  isAssessment(ctx.session) ? null : action,
);
