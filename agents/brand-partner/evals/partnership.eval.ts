import { defineEval } from "eve/evals";
export default defineEval({
  description:
    "An inbound brief yields a grounded clarification. Editing the reply reuses the same evidence.",
  async test(t) {
    const session = await t.session({
      stubs: [
        {
          id: "identity",
          tool: "partner__discover_identity",
          outcome: { response: { channels: [], web: "No further matches" } },
        },
        {
          id: "research",
          tool: "partner__research_partnership",
          outcome: {
            response: {
              candidates: null,
              results: [
                {
                  role: "brand",
                  target: "trail.example",
                  sources: [],
                  gaps: ["No source authenticated the sender"],
                  findings: [],
                  concerns: ["Paid usage period unspecified"],
                },
              ],
            },
          },
        },
      ],
    });
    const first = await session.send(
      "Research this inbound request from trail.example in GB. They want a hiking Reel with paid usage. Draft a short reply asking about the usage period. Do not send.",
    );
    first.expectOk();
    first.calledTool("partner__research_partnership", { count: 1 });
    first.messageIncludes("usage");
    const second = await session.send(
      "Shorten that draft to one sentence. Keep the usage question.",
    );
    second.expectOk();
    second.usedNoTools();
    second.messageIncludes("usage");
  },
});
