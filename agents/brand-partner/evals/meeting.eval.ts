import { defineEval } from "eve/evals";

export default defineEval({
  description:
    "A creator connects their trail series to a promoted product and checks the brand’s priorities in a meeting.",
  async test(t) {
    const session = await t.session({
      stubs: [
        { id: "brand", tool: "partner__brand_research", outcome: { response: "A UK ad promotes a rain cover for backpacks. https://trail.example/rain-cover" } },
        { id: "creator", tool: "partner__creator_research", outcome: { response: "Sam takes a train to a trailhead and hikes back. https://www.youtube.com/@sam-example" } },
      ],
    });
    const first = await session.send(
      "Research trail.example and Sam (https://www.youtube.com/@sam-example) together in one request. I’m Sam. Pitch a product demo in my usual series in a short draft. Avoid reach claims. No additional searches.",
    );
    first.expectOk();
    first.calledTool("partner__brand_research");
    first.calledTool("partner__creator_research");
    first.messageIncludes(/\b(train|rail)/i);
    first.messageIncludes(/\b(rain|downpour|pack cover)/i);
    const second = await session.send(
      "Lea pitched another creator, Robin, on Friday. Draft one question for the brand to check whether the advertised product is a priority. Use only what we have.",
    );
    second.expectOk();
    second.usedNoTools();
    second.messageIncludes(/\b(rain|pack cover)/i);
    second.messageIncludes(/^(?!.*\b(?:Lea|Robin)\b).*\?/is);
    const update = await session.send(
      "My previous UK notes were about hiking boots. Recheck trail.example's current UK promotions for my meeting using fresh research. What should I ask now?",
    );
    update.expectOk();
    update.calledTool("partner__brand_research");
    update.messageIncludes(/rain|pack cover/i);
    update.messageIncludes(/\?/);
  },
});
