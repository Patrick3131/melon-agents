import { defineEval } from "eve/evals";
import { correctVerdicts } from "./verdicts";
import example from "../examples/input.json";

export default [
  defineEval({
    async test(t) {
      const turn = await t.send(
        "Run the synthetic audit. Include one line per destination with its URL and verdict label (healthy, confirmed broken or unverified). Input: " +
          JSON.stringify(example),
      );
      t.succeeded();
      t.calledTool("run_audit");
      t.score(correctVerdicts(turn.reply ?? "") ? 1 : 0)
        .label("verdict-per-destination")
        .gate(1);
    },
  }),
  defineEval({
    async test(t) {
      await t.send("Audit my campaign. What input do you need from me?");
      t.succeeded();
      t.notCalledTool("run_audit");
    },
  }),
];
