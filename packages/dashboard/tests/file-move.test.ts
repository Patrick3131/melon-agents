import { strict as assert } from "node:assert";
import test from "node:test";
import { moveTarget } from "../components/workspace/file-move";

test("moves preserve the basename and skip a drop into the same directory", () => {
  const file = "Investigations/2027/01/Research #2.CSV";
  assert.equal(moveTarget(file,""),"Research #2.CSV");
  assert.equal(moveTarget(file,"Investigations/2027/01"),undefined);
  assert.equal(moveTarget("report.txt",""),undefined);
  assert.equal(moveTarget("plan.md","In progress/January"),"In progress/January/plan.md");
  assert.equal(moveTarget("draft.json","Results"),"Results/draft.json");
});

test("only recoverable file types use the move route", () => {
  for (const file of ["notes","data.sqlite","test.py","report.pdf","attachment.png","plan.md.js"])
    assert.equal(moveTarget(file,"target"),undefined);
});
