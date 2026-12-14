import { defineEval } from "eve/evals";
export default defineEval({
  description:
    "Ask for the missing message without guessing the brand or doing irrelevant research.",
  async test(t) {
    const first = await t.send("They reached out to us. Could you help?");
    first.expectOk();
    first.messageIncludes(
      /(?:paste|share|send|forward|which|who|what).{0,70}(?:message|brand|email|they|reached|sent|brief|request)/i,
    );
    first.usedNoTools();
  },
});
