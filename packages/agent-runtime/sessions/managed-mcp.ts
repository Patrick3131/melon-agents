import type { Capability, ToolCatalog } from "@melon/agent-contract";
import { defineMcpClientConnection } from "eve/connections";
import { offloadContent } from "eve/tools";
import { digest } from "./mcp-grants";
import { inventory } from "./mcp-inventory";
import { oauthLink, secureEndpoint, type OAuthConfig, type ConnectRequest } from "./mcp-oauth";

export type ManagedCaller = {
  mount: string; authenticator: string; principalId: string; roleId: string; sessionId: string;
  parentId?: string; attributes?: Record<string, unknown>; dashboard?: boolean;
};
type Credential = {token: string; expiresAt: number};
type Linked = () => Promise<(Credential & {account: string}) | null>;
type Service = {
  id: string; name: string; description: string;
  operations: { namespace: string } | readonly string[];
  resource: () => string;
  oauth: () => OAuthConfig | undefined;
  resolve: (caller: ManagedCaller, linked: Linked) => Promise<(Credential & {key: string}) | null>;
  operationId?: (input: {sessionId: string; callId: string}) => string;
};
type Connection = NonNullable<ToolCatalog["connections"]>[number];
type Tool = Awaited<ReturnType<typeof inventory>>[number];

function schemaOf(tool: Tool, provided: boolean) {
  const input = structuredClone(tool.inputSchema);
  if (provided) {
    if (input.properties && typeof input.properties === "object") Reflect.deleteProperty(input.properties, "operationId");
    if (Array.isArray(input.required)) input.required = input.required.filter(n => n !== "operationId");
  }
  return input;
}

export function managedMcpService(service: Service) {
  const {id, name, description, operations, operationId} = service;
  const matches = (op: string) => "namespace" in operations
    ? op.startsWith(operations.namespace + ".") : operations.includes(op);
  function link() {
    const config = service.oauth();
    return config && oauthLink(id, service.resource(), config);
  }
  function access(caller: ManagedCaller) {
    const resource = secureEndpoint(service.resource()).href;
    let active: string | undefined, rejected: string | undefined;
    async function resolve() {
      let generation: string | undefined;
      const auth = await service.resolve(caller, async () => {
        const grant = await link()?.credential(rejected);
        if (!grant) return null;
        generation = grant.generation;
        active = grant.token;
        return {token: grant.token, account: grant.account, expiresAt: grant.expiresAt};
      });
      if (!auth) return null;
      if (!auth.token || !auth.key || !Number.isFinite(auth.expiresAt) || auth.expiresAt <= Date.now()) throw Error("Credential unavailable");
      const key = digest(JSON.stringify([id, resource, caller.mount, caller.authenticator, caller.principalId,
        caller.roleId, caller.sessionId, auth.key, generation]));
      return {key, resource, token: auth.token, expiresAt: auth.expiresAt};
    }
    function evict() { rejected = active; }
    async function discover(signal: AbortSignal) {
      let auth = await resolve();
      if (!auth) return null;
      try {
        return {key: auth.key, tools: await inventory(auth, signal, matches)};
      } catch (error) {
        if (!(error instanceof Error && error.message === "Unauthorized")) throw error;
        evict();
        auth = await resolve();
        if (!auth) return null;
        return {key: auth.key, tools: await inventory(auth, signal, matches)};
      }
    }
    return {resource, resolve, discover, evict};
  }
  async function connect(caller: ManagedCaller) {
    const source = access(caller);
    const snapshot = await source.discover(AbortSignal.timeout(10000)).catch(() => null);
    if (!snapshot?.tools.length) return null;
    return defineMcpClientConnection({
      url: source.resource, description, protocolVersionDiscovery: false,
      instanceKey: digest(snapshot.key + JSON.stringify(snapshot.tools)),
      tools: { allow: snapshot.tools.map(t => t.name) },
      toolCall: {
        toModelOutput: offloadContent(),
        providedArguments: operationId ? {
          operationId: ({callId}) => operationId({callId, sessionId: caller.sessionId}),
        } : undefined,
      },
      auth: {
        async getToken() {
          const result = await source.resolve().catch(() => null);
          if (!result || result.key !== snapshot.key) throw Error("Reconnect " + name);
          return {token: result.token, expiresAt: result.expiresAt};
        },
        evict: source.evict,
      },
    });
  }
  function catalog(mount: string, roleIds: string[], contexts?: Connection["contexts"]) {
    const discover = async (signal: AbortSignal): Promise<ToolCatalog> => {
      const connection: Connection = {id, name, description, contexts, status: "not-configured", actions: 0};
      const notices: string[] = [];
      const actions = new Map<string, Capability>();
      let failed = false;
      const roles = await Promise.all(roleIds.map(roleId => Promise.resolve().then(() =>
        access({mount, roleId, authenticator: "workbench-operator", principalId: "local-operator",
          sessionId: "dashboard", dashboard: true, attributes: {address: "dashboard", melonMount: mount}})
          .discover(signal)).catch(() => { failed = true; return null; })));
      for (const [index, result] of roles.entries()) {
        if (!result) continue;
        connection.status = "connected";
        for (const tool of result.tools) {
          const role = roleIds[index];
          const prior = actions.get(tool.name);
          const schema = schemaOf(tool, !!operationId);
          const detail = tool.description ?? tool.name;
          if (prior) {
            prior.roleIds!.push(role);
            (prior.byRole ??= {})[role] = {schema, description: detail};
            continue;
          }
          actions.set(tool.name, {
            name: mount + "__" + id + "__" + tool.name, label: name + " · " + tool.name,
            service: name, source: name + " MCP", deferred: true, conditional: true, roleIds: [role],
            schema, outputSchema: tool.outputSchema, description: detail,
            condition: tool.annotations?.readOnlyHint ? "Read-only" : tool.annotations?.destructiveHint
              ? "Can change records" : undefined,
          });
        }
      }
      connection.actions = actions.size;
      connection.checkedAt = new Date().toISOString();
      if (failed) {
        if (connection.status === "connected") notices.push("Some roles could not load their tools.");
        else connection.status = "unavailable";
      }
      try {
        const state = link()?.status();
        if (state) {
          connection.linked = state.linked;
          connection.account = state.account;
          if (state.expired) connection.status = "expired";
          if (state.disconnected) connection.status = "not-configured";
        }
      } catch { connection.status = "unavailable"; }
      return {tools: [...actions.values()], connections: [connection], notices};
    };
    return Object.assign(discover, {
      integration: { id, name, description, roleIds, kind: "service" as const, mcp: true, status: "unknown" as const },
      async manage(input: ConnectRequest) {
        const provider = link();
        if (!provider) throw Error("OAuth unavailable");
        return provider.manage(input);
      },
      serviceForAction(fullName: string) {
        const action = fullName.startsWith(mount + "__") ? fullName.slice(mount.length + 2) : fullName;
        return action.startsWith(id + "__") && matches(action.slice(id.length + 2)) ? id : undefined;
      },
    });
  }
  return {connect, catalog};
}
