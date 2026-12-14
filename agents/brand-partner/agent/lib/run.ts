import { researchSections } from "./report";
import { runSession, watchRun } from "@melon/agent-runtime/eve-delivery";
import type { Host } from "../extension";
import { type RunContext, PermanentError } from "@melon/agent-contract";
import {
  type Launch,
  type Result,
  reply,
} from "../../contracts";

export async function investigate(
  request: Launch,
  context: RunContext,
  { sql, origin, credential }: Pick<Host, "sql"> & {
    origin: string;
    credential: (id: string, conversation: string) => string;
  },
): Promise<Result> {
  const id = context.runId;
  if (!id) throw new PermanentError("Missing authenticated case.");
  await sql(
    "CREATE TABLE IF NOT EXISTS partner_work (id TEXT PRIMARY KEY, session_id TEXT, result TEXT)",
  );
  const [binding] = await sql("SELECT * FROM melon_turns WHERE run_id=$1", [
    id,
  ]);
  const conversation = String(binding?.conversation ?? id);
  const client = runSession(
    origin,
    credential(id, conversation),
  );
  let [row] = await sql("SELECT * FROM partner_work WHERE id=$1", [id]);
  if (!row) {
    const [prior] = binding?.predecessor
      ? await sql("SELECT session_id FROM partner_work WHERE id=$1", [
          String(binding.predecessor),
        ])
      : [];
    if (binding?.predecessor && !prior?.session_id)
      throw new PermanentError(
        "Session unavailable. Start a new conversation.",
      );
    const state = prior
      ? JSON.parse(String(prior.session_id))
      : await client.create("launch-" + id);
    await sql(
      "INSERT INTO partner_work(id,session_id) VALUES ($1,$2) ON CONFLICT(id) DO NOTHING",
      [id, JSON.stringify(state)],
    );
    [row] = await sql("SELECT * FROM partner_work WHERE id=$1", [id]);
  }
  if (row.result) return JSON.parse(String(row.result));
  const session = client.attach({ ...JSON.parse(String(row.session_id)), streamIndex: 0 });
  let observedTurn = binding?.turn ? String(binding.turn) : undefined;
  const run = watchRun(context.isActive, 3000);
  try {
    await context.report("lead", "Checking portfolio and brand evidence", {
      kind: "actor-start",
      actor: {
        id: "coordinator",
        role: "lead",
        label: "Partnership coordinator",
      },
    });

    const response = await client.send(
      session,
      "research-" + id,
      request.question,
      reply,
      run.signal,
      binding?.delivery ? String(binding.delivery) : undefined,
      async (delivery, turn) => {
        if (turn) observedTurn = turn;
        if (!binding) return;
        const saved = await sql(
          `UPDATE melon_turns SET delivery=$1, turn=COALESCE(turn,NULLIF($2,''))
          WHERE run_id=$3 AND (delivery IS NULL OR delivery=$1) RETURNING run_id`,
          [delivery, turn ?? "", id],
        );
        if (!saved.length)
          throw new PermanentError("Delivery ownership changed.");
      },
    );
    const answer = reply.parse(response.result);
    const sections = await researchSections(response.view, session.id, response.turnId, run.signal);
    run.signal.throwIfAborted();
    const result = { ...answer, sections };
    await sql("UPDATE partner_work SET result=$1,session_id=$3 WHERE id=$2", [
      JSON.stringify(result),
      id,
      JSON.stringify(session.state),
    ]);
    return result;
  } catch (error) {
    // A later message can already be queued on the same conversation.
    if (run.signal.aborted && observedTurn)
      await session.cancel({ turnId: observedTurn }).catch(() => {});
    throw error;
  } finally {
    run.stop();
  }
}
