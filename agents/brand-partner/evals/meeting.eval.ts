import { defineEval } from "eve/evals";

export default defineEval({
  description:
    "A small creator prepares a pitch and then a meeting question from the same material.",
  async test(t) {
    const session = await t.session({
      stubs: [
        {
          id: "identity",
          tool: "partner__discover_identity",
          outcome: { response: { channels: [], web: "No further matches" } },
        },
        {
          id: "review",
          tool: "partner__research_partnership",
          outcome: {
            response: {
              candidates: null,
              results: [
                {
                  role: "brand",
                  target: "trail.example",
                  sources: [],
                  gaps: ["No campaign was verified"],
                  findings: [],
                  concerns: [],
                },
                {
                  role: "creator",
                  target: "Sam",
                  sources: [],
                  gaps: ["No verified audience breakdown"],
                  findings: [],
                  concerns: [],
                },
              ],
            },
          },
        },
      ],
    });
    const first = await session.send(
      "Research trail.example and Sam (https://www.youtube.com/@sam-example) together in one request. I have a small hiking channel and want to pitch them an authentic trail demo. Give one short draft that avoids reach claims. No additional searches.",
    );
    first.expectOk();
    first.calledTool("partner__research_partnership");
    first.messageIncludes(/hiking|trail|demo/i);
    const second = await session.send(
      "Now make this a single meeting question about success metrics. Use only what we have.",
    );
    second.expectOk();
    second.usedNoTools();
    second.messageIncludes(/success|measure|metric|outcome/i);
  },
});
