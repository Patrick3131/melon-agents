// Node reports a passing wrapper at line 1 when no test matches a filter.
import { resolve } from "node:path";
export default async function* report(source) {
  const path = [];
  for await (const { type, data } of source) {
    if (type === "test:start") {
      path.length = data.nesting;
      path.push(data.name);
      continue;
    }
    if (type !== "test:pass" && type !== "test:fail") continue;
    if (data.skip || data.todo) continue;
    if (type === "test:fail") {
      yield JSON.stringify({
        failure: data.name,
        reason: data.details.error?.cause?.stack ?? data.details.error?.message,
      }) + "\n";
    } else if (data.file && resolve(data.name) !== resolve(data.file)) {
      yield JSON.stringify({
        name: data.name,
        line: data.line,
        file: data.file,
        path: [...path.slice(0, data.nesting), data.name],
        suite: data.details.type === "suite",
      }) + "\n";
    }
  }
}
