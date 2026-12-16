// Explicit, billable test. No Slack, database, or automatic retries.
import { linkedinSource, linkedinUrl } from "@melon/tool-providers/linkedin";
import { assess } from "../agent/lib/screen";

const [mode, ...inputs] = process.argv.slice(2);
if (mode !== "--live" || !inputs.length)
  throw Error("Supply --live followed by LinkedIn profile, company or post URLs.");
const source = linkedinSource();
for (const input of new Set(inputs)) {
  const watch = linkedinUrl(input, "watch");
  const post = linkedinUrl(input, "post");
  if (!watch && !post) throw Error("Invalid LinkedIn URL");
  for (const kind of watch ? (["posts"] as const) : (["reaction", "comment"] as const)) {
    try {
      if (kind === "posts") {
        const page = await source.posts(watch);
        console.log(watch, assess(page));
        if (
          page.items.length === 0 ||
          !page.items.some((p) => p.published && p.reactions !== undefined)
        )
          throw Error("No usable post metadata. Check coverage or provider response.");
      } else {
        const page = await source.events(post, kind);
        const linked = page.items.filter((p) => p.profile && p.evidence).length;
        console.log(post, kind, {
          peopleWithEvidence: linked,
          skipped: page.skipped,
          incomplete: page.incomplete,
        });
        if (!linked) throw Error("No verifiable participant. Check a known active post.");
      }
    } catch (error) {
      console.error(input, kind, error instanceof Error ? error.message : "Request failed");
      process.exitCode = 1;
    }
  }
}
