import { defineHook, type HookContext } from "eve/hooks";
import { call, calls, position, turn } from "eve/events";
import { coordination, projectAssignments } from "./coordination";

type Publisher = {
  ledger: ReturnType<typeof coordination>;
  ticket: string;
  lead: string;
  branch?: string;
  parent?: {actor:string;message:string};
};
type Resolve = (ctx: HookContext) => Publisher | undefined | Promise<Publisher | undefined>;

// Keep custom handoff names and access checks in the installation. Every
// publisher uses the same durable call projection and replay cursor.
export function assignmentHook(resolve: Resolve, peers: Parameters<typeof projectAssignments>[1] = {}) {
  async function update(ctx:HookContext, id?:string, settled?:string, outcome?:string) {
    if (ctx.session.parent) return;
    const current = id ? call(ctx.view,id) : undefined;
    if (id && (!current || (current.kind !== "agent" && !Object.hasOwn(peers,current.name)) ||
      (current.turnId && turn(ctx.view,current.turnId)?.status === "settled"))) return;
    try {
      const member = await resolve(ctx);
      if (!member) return;
      const { ledger,ticket,branch,lead,parent } = member;
      const message = ctx.turn?.input.find(p => p.kind === "text")?.text;
      const rows = current || settled
        ? projectAssignments(calls(ctx.view),peers,parent,current?.turnId ?? settled,message)
        : [];
      await ledger.publish(ticket,rows,{
        branch,position:position(ctx.view),lead,
        pending:current?.turnId ? {session:ctx.session.id,turn:current.turnId,peers} : undefined,
        ended:current ? undefined : outcome === "cancelled" || outcome === "failed" ? outcome : "unknown",
      });
    } catch {
      console.warn("Could not refresh workspace assignments");
    }
  }
  return defineHook({events:{
    "call.started": (event,ctx) => update(ctx,event.data.callId),
    "call.settled": (event,ctx) => update(ctx,event.data.callId),
    "turn.started": (event,ctx) => {
      const prior = event.data.follows && turn(ctx.view,event.data.follows);
      if (prior && prior.status === "settled") return update(ctx,undefined,prior.turnId,prior.outcome);
    },
    "turn.settled": (event,ctx) => update(ctx,undefined,event.data.turnId,event.data.outcome),
    "session.ended": (_,ctx) => update(ctx),
  }});
}
