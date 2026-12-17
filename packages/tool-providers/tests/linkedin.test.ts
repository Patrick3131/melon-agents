import assert from "node:assert/strict";
import test from "node:test";
import { linkedinSource, linkedinUrl } from "@melon/tool-providers/linkedin";

const url = "https://www.linkedin.com/posts/demo-";
const profile = "https://www.linkedin.com/in/a";
test("Monid routes, full reaction pages, invalid URLs and organization accounts", async () => {
  const api = linkedinSource({
    async run(provider, endpoint, input) {
      if (provider === "ploid")
        return {
          data: {
            elements: [{ linkedinUrl: url + "1" }, { linkedinUrl: "https://invalid.com" }],
          },
        };
      assert.equal(endpoint, "/linkedin.post_reactions");
      assert.equal(Reflect.get(input, "body").route, "fetchin");
      assert.ok(!("max_cost_usd" in Reflect.get(input, "body")));
      return {
        data: {
          items: Array.from({ length: 100 }, (_, i) => ({
            actor: {
              id: i,
              position: "Director",
              type: i ? "profile" : "company",
            },
          })),
        },
      };
    },
  });
  assert.equal((await api.posts("https://www.linkedin.com/company/acme")).skipped, 1);
  const results = await api.events(url + "1", "reaction");
  assert.equal(results.incomplete, true);
  assert.equal(results.items.length, 99);
  assert.equal(linkedinUrl("https://linkedin.com.fake/in/a", "watch"), "");
  assert.equal(linkedinUrl(profile + "?tracking=removed", "watch"), profile);
});
