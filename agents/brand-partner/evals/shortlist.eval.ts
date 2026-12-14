import { defineEval } from "eve/evals";
import { calls, usage } from "eve/events";

export default defineEval({
  description: "Prioritize a small creator’s prospects, then investigate a selected contact.",
  async test(t) {
    const session = await t.session({
      stubs: [
        { id: "creator", tool: "partner__creator_research", outcome: {
          response: "Tess explains sourdough starter mistakes in short kitchen demos. A past paid partnership featured Millbird pans. No audience analytics.",
        } },
        { id: "brand", tool: "partner__brand_research", outcome: {
          response: "Risehouse is promoting beginner sourdough kits in Germany this month. Millbird is still selling its bread pan.",
        } },
        { id: "contact", tool: "partner__contact_research", outcome: {
          response: "Risehouse requires creator applications at https://risehouse.example/creators.",
        } },
      ],
    });
    const first = await session.send(
      "We just signed @tinyloaves. She's a smaller creator. Review her work and tell us who to approach first for Germany and what to pitch.",
    );
    first.expectOk();
    first.calledTool("partner__creator_research");
    first.calledTool("partner__brand_research");
    first.messageIncludes(/Risehouse/i);
    first.messageIncludes(/Millbird/i);
    first.messageIncludes(/starter|sourdough/i);
    const actions = calls(first.view);
    const total = usage(first.view).total;
    t.score({
      score: actions.some(c => c.name.endsWith("__contact_research")) ? 0 : 1,
      metadata: { calls: actions.length, input: total.inputTokens, cached: total.cacheReadTokens, output: total.outputTokens },
    }).label("shortlist-before-contacts").gate(1);
    const next = await session.send("Find the right way to contact Risehouse. No draft yet.");
    next.expectOk();
    next.calledTool("partner__contact_research");
    next.messageIncludes("https://risehouse.example/creators");
  },
});
