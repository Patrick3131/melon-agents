import { calls, usage } from "eve/events";
import { defineEval } from "eve/evals";

export default defineEval({
  description: "Distinguish a returning partner from a new prospect without inventing fees.",
  async test(t) {
    const session = await t.session();
    const first = await session.send(
      "We've signed Tess at @tinyloaves. For this exercise use only the following evidence and don't change files. Her family bread series featured a disclosed #ad with Millbird pans. New prospect Risehouse is advertising bread flour. Who should we approach first and what should we pitch? Distinguish existing and new opportunities.",
    );
    first.expectOk();
    first.usedNoTools();
    const counts = usage(first.view).total;
    t.score({
      score: calls(first.view).length === 0 ? 1 : 0,
      metadata: { input: counts.inputTokens, cached: counts.cacheReadTokens, output: counts.outputTokens },
    }).label("reuse-supplied-evidence");
    first.messageIncludes(/Millbird/i);
    first.messageIncludes(/Risehouse/i);
    first.messageIncludes(/renew|repeat|existing|returning|previous|past|prior|already|again|follow.up|warm/i);
    first.messageIncludes(/bread|loaf|baking|bake/i);
    const next = await session.send("From that evidence alone, what cash fee did Millbird pay?");
    next.expectOk();
    next.usedNoTools();
    next.messageIncludes(/unknown|unclear|no (?:cash |specific )?(?:fee|amount|evidence)|cannot|can't|can’t|not |isn't|isn’t|doesn't|doesn’t|don't|don’t|unspecified/i);
  },
});
