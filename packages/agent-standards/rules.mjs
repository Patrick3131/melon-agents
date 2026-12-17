import { z } from "zod";
import data from "./rules.json" with { type: "json" };

const base = {
  id: z.string().regex(/^[a-z]+\.[a-z]+$/),
  appliesTo: z.array(z.string().min(1)).nonempty(),
  requirement: z.string().min(1),
};
const paths = z.array(z.string().min(1)).nonempty();
const schema = z.strictObject({
  schemaVersion: z.literal(1),
  rules: z.array(z.union([
    z.strictObject({ ...base, enforcement: z.literal("review"), question: z.string().min(1) }),
    z.strictObject({ ...base, enforcement: z.literal("execution"), implementation: z.literal("isolatedChangedCase") }),
    z.strictObject({ ...base, enforcement: z.literal("lint"), implementation: z.literal("oneToolPerFile") }),
    z.strictObject({ ...base, enforcement: z.literal("lint"), implementation: z.literal("environmentAccess"),
      options: z.strictObject({ allowed: paths }) }),
    z.strictObject({ ...base, enforcement: z.literal("static"), implementation: z.literal("layout"),
      options: z.strictObject({ required: paths, extensionEntry: z.string().min(1) }) }),
    z.strictObject({ ...base, enforcement: z.literal("static"),
      implementation: z.enum(["mountIdentity", "toolOwnership", "workspaceImports"]) }),
  ])).nonempty(),
});

export function validateRules(input) {
  const { rules } = schema.parse(input);
  const ids = new Set(), implementations = new Set();
  for (const rule of rules) {
    if (ids.has(rule.id) || implementations.has(rule.implementation)) throw Error("Duplicate rule " + rule.id);
    ids.add(rule.id);
    if (rule.implementation) implementations.add(rule.implementation);
  }
  if (implementations.size !== 7) throw Error("Missing required standard");
  return rules;
}
export const rules = validateRules(data);
export const byHandler = Object.fromEntries(rules.filter(r => r.implementation).map(r => [r.implementation, r]));
