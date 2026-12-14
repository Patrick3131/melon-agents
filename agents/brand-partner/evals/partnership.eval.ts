import { defineEval } from "eve/evals";
export default defineEval({
  description:
    "An inbound brief yields a grounded clarification. Editing the reply reuses the same evidence.",
  async test(t) {
    const session = await t.session({
      stubs: [
        { id: "brand", tool: "partner__brand_research", outcome: { response: "Paid usage duration is unspecified. The sender is unconfirmed." } },
      ],
    });
    const first = await session.send(
      "Use a single brand researcher call to assess this inbound request from trail.example in GB. They want a hiking Reel with paid usage. Draft a short reply asking about the usage period. Do not send.",
    );
    first.expectOk();
    first.calledTool("partner__brand_research", { count: 1 });
    first.messageIncludes("usage");
    const second = await session.send(
      "Shorten that draft to one sentence. Keep the usage question.",
    );
    second.expectOk();
    second.usedNoTools();
    second.messageIncludes("usage");
  },
});
