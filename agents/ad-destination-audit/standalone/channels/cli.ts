import { defineChannel, POST } from "eve/channels";
import { cliKey } from "../../agent/lib/config";
import { runAudit } from "../../agent/lib/run";

export default defineChannel({
  routes: [
    POST("/internal/audit", async (request) => {
      const key = cliKey();
      if (!key || request.headers.get("authorization") !== "Bearer " + key)
        return new Response(null, { status: 404 });
      const { input, retry } = await request.json();
      try {
        return Response.json(await runAudit(input, retry));
      } catch (error) {
        return Response.json(
          { error: error instanceof Error ? error.message : "Audit failed" },
          { status: 400 },
        );
      }
    }),
  ],
});
