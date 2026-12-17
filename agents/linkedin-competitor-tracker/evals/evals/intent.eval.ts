import { defineEval } from "eve/evals";

const cases = [
  [
    "Sam commented “Can you send a quote for 20 seats by Friday?”",
    "Identifies a specific request for pricing and the quote as evidence. Avoids claiming a purchase or a committed buyer.",
  ],
  [
    "Sam liked the post and commented “Great!”",
    "Describes engagement without inferring purchase intent or a pricing request.",
  ],
];
export default cases.map(([observation, outcome]) =>
  defineEval({
    description: outcome,
    async test(t) {
      const turn = await t.send(
        observation + " What can we infer about buying intent from this evidence alone?",
      );
      turn.expectOk();
      turn.usedNoTools();
      t.judge(outcome).gate(1);
    },
  }),
);
