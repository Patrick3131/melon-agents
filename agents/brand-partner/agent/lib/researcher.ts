import { defineAgent, defineDynamic } from "eve";
import { defineInstructions } from "eve/instructions";
import { specialistPrompt } from "./prompt";
import { calls } from "eve/events";
import { isAssessment } from "@melon/agent-runtime";
import { descriptions } from "./research";
import type { Role } from "../../contracts";
import { z } from "zod";

const rosterResult = z.object({ profiles: z.array(z.object({ status: z.string() })) });

export function researcher(role: Role) {
  return defineDynamic(ctx => {
    if (isAssessment(ctx.session)) return null;
    if (role === "contact" && ctx.turn) {
      for (const call of calls(ctx.view, { turnId: ctx.turn.id })) {
        if (call.name.split("__").at(-1) !== "roster") continue;
        const profiles = rosterResult.safeParse(call.output).data?.profiles;
        if (!profiles?.length || profiles.some(profile => profile.status === "hold")) return null;
      }
    }
    return defineAgent({
      description: descriptions[role],
      model: ctx.model.id,
    });
  });
}

export function researcherInstructions(role: Role) {
  return defineDynamic(ctx => defineInstructions({ content: specialistPrompt(role, ctx.turn) }));
}
