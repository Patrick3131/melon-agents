import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

// Build-time only. The installation explicitly selects the directories and
// roles whose public instructions may be displayed in the dashboard.
export function publishedSkills(sources) {
  const skills = new Map();
  for (const { role, directory } of sources) {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const name = entry.name;
      const text = readFileSync(join(directory, name, "SKILL.md"), "utf8");
      const description = text.match(/^description:[ \t]*(.+)$/m)?.[1]?.trim() ?? name;
      const skill = skills.get(name) ?? { name, description, guides: {}, files: {} };
      if (Object.hasOwn(skill.guides, role)) throw new Error("Duplicate published skill " + name);
      skill.guides[role] = text;
      skills.set(name, skill);
    }
  }
  return [...skills.values()].sort((a,b) => a.name.localeCompare(b.name));
}
