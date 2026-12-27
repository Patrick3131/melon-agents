import { a2aChannel } from "eve/channels/a2a";
import { defineChannel, GET, POST, DELETE, type HttpRouteDefinition } from "eve/channels";
import { installations } from "../../src/installation";
import { grants, skills, type Grant } from "../../src/delegation";
import { conversationMcp } from "../../src/conversation-mcp";

// Use Eve's public channel handlers in-process so both clients share the same
// owner checks and task lifecycle. No HTTP callback or forwarded credentials.
function native(grant: Grant, source: "MCP" | "A2A", method: "POST" | "GET") {
  const agent = grant.entry.agent.definition;
  const channel = a2aChannel({
    auth: () => ({ ...grant.auth, attributes: { ...grant.auth.attributes, delegationSource: source } }),
    route: "/eve/v1/studio/a2a/" + agent.id,
    uploadPolicy: "disabled",
    failureText: () => "The task failed. Inspect its activity in the dashboard.",
    card: { name: agent.name, description: agent.description, skills: skills([grant]) },
  });
  const route = channel.routes.find(r => r.transport === "http" && r.method === method);
  if (!route || route.transport !== "http") throw Error("Missing Eve A2A route");
  return route.handler;
}

const direct: HttpRouteDefinition["handler"] = async (request, ctx) => {
  const allowed = await grants(installations, request);
  const grant = allowed.find(g => g.entry.agent.definition.id === ctx.params.agent);
  if (!grant) return new Response(null, { status: 401 });
  const response = await native(grant, "A2A", request.method === "GET" ? "GET" : "POST")(request, ctx);
  if (request.method === "GET") response.headers.set("cache-control", "private, no-store");
  return response;
};

const mcp = conversationMcp(installations, grant => native(grant, "MCP", "POST"));
const path = "/eve/v1/studio/mcp";
export default defineChannel({
  uploadPolicy: "disabled",
  routes: [
    GET("/eve/v1/studio/a2a/:agent/card", direct),
    POST("/eve/v1/studio/a2a/:agent", direct),
    POST(path, mcp), GET(path, mcp), DELETE(path, mcp),
  ],
});
