import { defineEval } from "eve/evals";
import { includes } from "eve/evals/expect";
import example from "../examples/input.json";

export default [
  defineEval({
    async test(t) {
      const turn = await t.send("Audit these advertiser domains and include each verdict label: " + JSON.stringify(example));
      t.succeeded();
      t.calledTool("run_audit");
      t.check((turn.reply ?? "").toLowerCase(), includes("unverified"));
      t.check((turn.reply ?? "").toLowerCase(), includes("confirmed broken"));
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
