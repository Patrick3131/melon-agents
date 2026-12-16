// Only the isolated fixture server sees this clock and the synthetic Monid results.
if (
  process.env.MONID_API_KEY === "fixture-only" &&
  process.argv[1]?.endsWith("/.output/server/index.mjs")
) {
  const RealDate = Date;
  const offset = RealDate.parse(process.env.TRACKER_MOCK_CLOCK === "create" ? "2026-01-15T05:55:03Z" : "2026-01-15T05:59:48Z") - RealDate.now();
  if (process.env.TRACKER_MOCK_CLOCK)
    globalThis.Date = class extends RealDate {
      constructor(...args) {
        super(...(args.length ? args : [RealDate.now() + offset]));
      }
      static now() {
        return RealDate.now() + offset;
      }
    };
  const original = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    if (String(url) !== "https://api.monid.ai/v1/run") return original(url, options);
    const { endpoint, input } = JSON.parse(options.body);
    if (endpoint === "/linkedin/posts" && input.queryParams.identifier.endsWith("/quiet")) {
      const items = [3, 4, 5].map((reactionCount, i) => ({
        postUrl: "https://www.linkedin.com/posts/quiet_activity-" + i,
        reactionCount,
        publishedAt: new Date(Date.now() - 86400000 * (i + 1)).toISOString(),
      }));
      return Response.json({ status: "COMPLETED", output: { items } });
    }
    const items =
      endpoint === "/linkedin/posts"
        ? [
            {
              linkedinUrl: "https://www.linkedin.com/posts/fixture-123",
              content: "Conference news. ".repeat(100) + "Clinical evaluation literature screening",
              engagement: { likes: 14, comments: 1 },
              postedAt: new Date(Date.now() - 60000).toISOString(),
            },
          ]
        : endpoint === "/linkedin.post_reactions"
          ? [
              {
                actor: {
                  id: "A1",
                  name: "Example",
                  linkedinUrl: "https://www.linkedin.com/in/example",
                },
                reactionType: "LIKE",
              },
            ]
          : [];
    return Response.json({ status: "COMPLETED", output: { data: { items } } });
  };
}
