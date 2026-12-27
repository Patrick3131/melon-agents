// Limit the shortcut to rendering changes. Auth, routing, manifests, shared
// contracts and mixed diffs follow the normal verification policy.
import { comparison } from "../../packages/agent-standards/runner/preflight.mjs";
import { matchesGlob } from "node:path";

const views = [
  "packages/dashboard/{components,compact}/**/*.{tsx,css}",
  "packages/dashboard/*.css",
  "apps/dashboard/components/**/*.tsx",
  "apps/dashboard/app/**/*.css",
];

export const dashboardOnly = files => files.length > 0 &&
  files.every(file => views.some(pattern => matchesGlob(file, pattern)));

if (import.meta.main && !dashboardOnly(comparison(process.argv[2]).files)) process.exitCode = 1;
