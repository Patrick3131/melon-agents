import { defineSkill } from "eve/skills";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

// Use the package export so the compiled host and the source tests resolve the same asset.
export const script = readFileSync(
  createRequire(import.meta.url).resolve("@melon/competitor-ad-monitor/analyze.sh"),
  "utf8",
);
const files = { "scripts/analyze.sh": script };
const description =
  "Profile exported ads or compare advertiser copy, phrase frequency and matched ad edits across saved checks.";

function guide(name: string) {
  const helper = "/workspace/skills/" + name + "/scripts/analyze.sh";
  return `Export one or two saved checks together with results (section export, run and optional compareRun). Substitute its path for EXPORT_PATH. In this Bash sandbox use the absolute path below.

bash ${helper} EXPORT_PATH "free migration" > summary.json
jq -c '.periods[] | {run,groups:[.groups[]|{name,known,missing,overlap,matches,share}]}' summary.json
jq -c '{matchedCopyEdits, editExamples, gaps:[.periods[].gaps]}' summary.json

Each ad row includes run, platform, owner, id, fields, queries, date, missingCopy and url. Coverage rows describe each run. Omit the phrase for a profile. Literal phrase matching uses ASCII case folding within individual copy fields. Shares use unique ads with known copy. Edits compare fields present in both periods. Check gaps, countries and selectors. Separate keyword leads from page evidence. Dates are observations.

For a reusable script you can copy ${helper} into Documents, include the usage command and verify with a fresh export. Adapt a copy or create your own for other questions. Keep raw exports and large summaries in private scratch.`;
}

export const analysisBundle = {
  name: "Analyze",
  description,
  guides: { coordinator: guide("adwatch__analyze"), ad_analyst: guide("analyze") },
  files,
};

export function analysis(role: keyof typeof analysisBundle.guides) {
  return defineSkill({ description, content: analysisBundle.guides[role], files });
}
