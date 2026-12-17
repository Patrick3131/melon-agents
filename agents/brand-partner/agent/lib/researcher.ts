import { specialistName } from "../../contracts";
import { delegatedModel } from "@melon/agent-runtime";
import { models } from "../../config";
import { partnerSession } from "./access";
import { defineAgent, defineDynamic } from "eve";
import { defineInstructions } from "eve/instructions";
import { specialistPrompt } from "./prompt";
import { calls } from "eve/events";
import { descriptions } from "./research";
import type { Role } from "../../contracts";
import { z } from "zod";

const rosterResult = z.object({ profiles: z.array(z.object({ status: z.string() })) });

export function researcher(role: Role) {
  return defineDynamic(ctx => {
    if (!partnerSession(ctx.session)) return null;
    if (role === "contact" && ctx.turn) {
      for (const call of calls(ctx.view, { turnId: ctx.turn.id })) {
        if (call.name.split("__").at(-1) !== "roster") continue;
        const profiles = rosterResult.safeParse(call.output).data?.profiles;
        if (!profiles?.length || profiles.some(profile => profile.status === "hold")) return null;
      }
    }
    return defineAgent({
      description: descriptions[role],
      model: delegatedModel(ctx.model.id, models.subagents[specialistName(role)]),
    });
  });
}

export function researcherInstructions(role: Role) {
  return defineDynamic(ctx => partnerSession(ctx.session) ? defineInstructions({ content: specialistPrompt(role, ctx.turn) }) : null);
}
