import { inventory } from "./mcp-inventory";
import { readFile } from "node:fs/promises";
import { offloadContent } from "eve/tools";
import { defineMcpClientConnection } from "eve/connections";
import type { ToolCatalog } from "@melon/agent-contract";
import { z } from "zod";

const grant = z.strictObject({
  resource: z.string(), account: z.string().min(1), mount: z.string(), authenticator: z.string(),
  principalId: z.string(), token: z.string().min(1), expiresAt: z.number().int().positive(),
});
type Grant = z.infer<typeof grant>;
export type McpCaller = Pick<Grant, "mount" | "authenticator" | "principalId">;
export type McpContext = Omit<McpCaller, "mount"> & { id: string; name: string };
type Grants = Grant[] | "not-configured" | "unavailable";
type Service = {
  id: string;
  name: string;
  description: string;
  setup: string;
  operations: readonly string[] | { namespace: string };
  config: () => { resource: string; file?: string };
};
// Only the selected grant is usable. A scheduled or delegated identity never
// falls back to the operator. Read again at invocation so revocation takes effect.
async function readGrants(service: Service): Promise<Grants> {
  try {
    const { file, resource } = service.config();
    if (!file) return "not-configured";
    const url = new URL(resource);
    if ((url.protocol !== "https:" && !(url.protocol === "http:" && url.hostname === "127.0.0.1")) ||
        url.username || url.password || url.search || url.hash) return "unavailable";
    const grants = z.array(grant).parse(JSON.parse(await readFile(file, "utf8")));
    return grants.filter(g => g.resource === url.href);
  } catch {
    return "unavailable";
  }
}

function resolve(grants: Grants, caller: McpCaller) {
  if (typeof grants === "string") return grants;
  const rows = grants.filter(g => g.mount === caller.mount && g.authenticator === caller.authenticator &&
    g.principalId === caller.principalId && g.expiresAt > Date.now());
  if (!rows.length) return "not-configured";
  return rows.length === 1 ? rows[0] : "unavailable";
}

// For stateless Streamable HTTP services. The same operation list powers the
// live Eve connection and the authenticated dashboard's read-only discovery.
export function mcpService(service: Service) {
  const { id, name, description, setup } = service;
  const { operations } = service;
  const prefix = "namespace" in operations ? operations.namespace + "." : undefined;
  const fixed = "namespace" in operations ? [] : [...new Set(operations)];
  const matches = (op: string) => prefix ? op.startsWith(prefix) : fixed.includes(op);
  const label = (op: string) => name + " · " + op;
  const labels = Object.fromEntries(fixed.map(op => [id + "__" + op, label(op)]));

  async function connect(caller: McpCaller) {
    const binding = resolve(await readGrants(service), caller);
    if (typeof binding === "string") return null;
    const { resource, account } = binding;
    let allowed = fixed;
    if (prefix) {
      try {
        allowed = (await inventory(binding, AbortSignal.timeout(10000), matches)).map(tool => tool.name);
      } catch {
        return null;
      }
    }
    if (!allowed.length) return null;
    return defineMcpClientConnection({
      url: resource,
      instanceKey: JSON.stringify([id, resource, caller.mount, caller.authenticator, caller.principalId, account, allowed]),
      description, tools: { allow: allowed }, protocolVersionDiscovery: false,
      toolCall: { toModelOutput: offloadContent() },
      auth: {
        async getToken() {
          const current = resolve(await readGrants(service), caller);
          if (typeof current === "string" || current.resource !== resource || current.account !== account)
            throw Error("Reconnect " + name);
          return { token: current.token, expiresAt: current.expiresAt };
        },
      },
    });
  }

  function catalog(mount: string, roleIds: string[], registrations?: readonly McpContext[]) {
    const discover = async (signal: AbortSignal): Promise<ToolCatalog> => {
      const grants = await readGrants(service);
      // The public projection never spreads registrations or bindings. Only
      // the dashboard subject below may issue a discovery request.
      const contexts = registrations?.map(({ id, name, authenticator, principalId }) => {
        const match = resolve(grants, { mount, authenticator, principalId });
        return { id, name, status: typeof match === "string" ? match : "configured" as const };
      });
      const unavailable = (status: "not-configured" | "unavailable"): ToolCatalog => ({
        tools: [], notices: [], connections: [{ id, name, description, status, actions: 0, setup, contexts }],
      });
      const binding = resolve(grants, { mount, authenticator: "workbench-operator", principalId: "local-operator" });
      if (typeof binding === "string") return unavailable(binding);
      try {
        const visible = await inventory(binding, signal, matches);
        return {
          notices: [],
          connections: [{ id, name, description, status: "connected", actions: visible.length, contexts }],
          tools: visible.map(tool => ({
            name: mount + "__" + id + "__" + tool.name, service: name, label: label(tool.name),
            roleIds, deferred: true, conditional: true, description: tool.description ?? tool.name, schema: tool.inputSchema,
          })),
        };
      } catch {
        return unavailable("unavailable");
      }
    };
    return Object.assign(discover, {
      // The directory can describe the installed service without reading grants or discovering actions.
      integration: { id, name, description, roleIds, kind: "service" as const, mcp: true, status: "unknown" as const },
      serviceForAction(fullName: string) {
        const action = fullName.startsWith(mount + "__") ? fullName.slice(mount.length + 2) : fullName;
        return action.startsWith(id + "__") && matches(action.slice(id.length + 2)) ? id : undefined;
      },
    });
  }
  return { connect, catalog, labels };
}

export { managedMcpService, type ManagedCaller } from "./managed-mcp";
export type { OAuthConfig, ConnectRequest, ConnectResult } from "./mcp-oauth";
