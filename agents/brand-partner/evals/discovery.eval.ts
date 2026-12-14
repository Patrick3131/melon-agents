import { calls } from "eve/events";
import { defineEval } from "eve/evals";

export default defineEval({
  description: "Start from a cycling creator, cite an active advertiser and reuse the shortlist.",
  async test(t) {
    const session = await t.session({
      stubs: [
        { id: "brand", tool: "partner__brand_research", outcome: { response: "Rainwheel promotes waterproof panniers in Germany. https://www.facebook.com/ads/library/?id=123456789" } },
      ],
    });
    const first = await session.send(
      "I film my bike commute. Use only one active ad search for Fahrradtaschen in Germany to find up to three advertisers. Link the ads. No other sources.",
    );
    first.expectOk();
    first.calledTool("partner__brand_research", { count: 1 });
    const unsolicited = calls(first.view).filter(c => c.name.endsWith("__contact_research"));
    t.score(unsolicited.length === 0 ? 1 : 0).label("discovery-without-contact-search").gate(1);
    first.messageIncludes(/Rainwheel/i);
    first.messageIncludes("123456789");
    const next = await session.send("Using only those results, draft one question for the first advertiser about rain protection.");
    next.expectOk();
    next.usedNoTools();
    next.messageIncludes(/rain|waterproof|wet/i);
  },
});
