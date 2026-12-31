import { randomBytes, randomUUID } from "node:crypto";
import { z } from "zod";
import { digest, grantStore, type StoredGrant } from "./mcp-grants";

export type OAuthConfig = {
  installation: string; store: string; key: string;
  issuer: string; clientId: string; redirectUri: string; scopes: readonly string[];
  expectedSubject?: string;
};
export type ConnectRequest =
  | { action: "connect"; browser: string }
  | { action: "callback"; browser: string; code?: string; state: string; issuer?: string }
  | { action: "disconnect" };
export type ConnectResult = { status: "connected" | "disconnected" | "revocation-failed" | "cancelled" }
  | { status: "redirect"; url: string };
export function secureEndpoint(value: string) {
  const url = new URL(value);
  if ((url.protocol !== "https:" && !(url.protocol === "http:" && url.hostname === "127.0.0.1"))
      || url.username || url.password || url.search || url.hash) throw Error("Invalid endpoint");
  return url;
}
const nonce = () => randomBytes(32).toString("base64url");
const metadata = z.object({
  issuer: z.string(), authorization_endpoint: z.string(), token_endpoint: z.string(),
  revocation_endpoint: z.string(), code_challenge_methods_supported: z.array(z.string()).optional(),
});
const reply = z.object({
  access_token: z.string().min(1), refresh_token: z.string().min(1).optional(),
  token_type: z.string().toLowerCase().pipe(z.literal("bearer")), scope: z.string().optional(),
});
const claims = z.object({
  iss: z.string(), sub: z.string().min(1), aud: z.union([z.string(), z.array(z.string())]),
  client_id: z.string(), azp: z.string().optional(), exp: z.number(), scope: z.string(),
});
const request = (url: string | URL, body?: URLSearchParams) => fetch(url, {
  method: body ? "POST" : "GET", signal: AbortSignal.timeout(6000),
  redirect: "error", cache: "no-store", headers: { accept: "application/json" }, body,
});

export function oauthLink(id: string, resource: string, config: OAuthConfig) {
  const { installation, issuer, clientId, scopes, redirectUri } = config;
  const target = secureEndpoint(resource), auth = secureEndpoint(issuer);
  if (!installation || !clientId || !scopes.length || secureEndpoint(redirectUri).pathname !==
      "/api/connections/" + id + "/callback") throw Error("Invalid connection configuration");
  const store = grantStore(config.store, config.key, JSON.stringify([installation, id, issuer, clientId, resource]));
  const params = (fields: Record<string, string>) => new URLSearchParams({client_id: clientId, resource, ...fields});
  async function discover() {
    const path = (url: URL) => url.pathname === "/" ? "" : url.pathname;
    const [rs, as] = await Promise.all([
      request(new URL("/.well-known/oauth-protected-resource" + path(target), target)),
      request(new URL("/.well-known/oauth-authorization-server" + path(auth), auth)),
    ]);
    if (!rs.ok || !as.ok) throw Error("Metadata unavailable");
    const resourceInfo = z.object({resource: z.literal(resource), authorization_servers: z.array(z.string())})
      .parse(await rs.json());
    const server = metadata.parse(await as.json());
    if (!resourceInfo.authorization_servers.includes(issuer) || server.issuer !== issuer ||
      (server.code_challenge_methods_supported && !server.code_challenge_methods_supported.includes("S256")) ||
      [server.authorization_endpoint, server.token_endpoint, server.revocation_endpoint]
        .some(value => secureEndpoint(value).origin !== auth.origin)) throw Error("Invalid metadata");
    return server;
  }
  async function exchange(fields: Record<string, string>, prior?: StoredGrant) {
    const response = await request((await discover()).token_endpoint, params(fields));
    if (!response.ok) {
      if (response.status === 400 && (await response.json().catch(() => null))?.error === "invalid_grant")
        return null;
      throw Error("Exchange failed");
    }
    const token = reply.parse(await response.json());
    // Read account binding only from a direct response from the pinned issuer.
    // The resource server validates the signed token on every request.
    const data = claims.parse(JSON.parse(Buffer.from(token.access_token.split(".")[1], "base64url").toString()));
    const audiences = Array.isArray(data.aud) ? data.aud : [data.aud];
    const refresh = token.refresh_token ?? prior?.refresh;
    const granted = (token.scope ?? data.scope).split(/\s+/);
    const expiresAt = data.exp * 1000;
    if (data.iss !== issuer || !audiences.includes(resource) || data.client_id !== clientId ||
        (data.azp && data.azp !== clientId) || !refresh || expiresAt <= Date.now() ||
        !scopes.every(s => granted.includes(s) && (s === "offline_access" || data.scope.split(/\s+/).includes(s))) ||
        (config.expectedSubject && data.sub !== config.expectedSubject) || (prior && data.sub !== prior.account))
      throw Error("Invalid grant");
    return {account: data.sub, token: token.access_token, refresh, expiresAt,
      generation: prior?.generation ?? randomUUID()};
  }
  async function manage(input: ConnectRequest): Promise<ConnectResult> {
    return store.change<ConnectResult>(async (link, save) => {
      if (input.action === "disconnect") {
        const grant = link.grant;
        delete link.pending;
        delete link.grant;
        delete link.expired;
        link.disconnected = true;
        save(); // Local use stops even if the remote server is down.
        if (grant) {
          try {
            const server = await discover();
            const results = await Promise.all(["refresh_token", "access_token"].map(token_type_hint =>
              request(server.revocation_endpoint, params({token_type_hint,
                token: token_type_hint === "refresh_token" ? grant.refresh : grant.token}))));
            if (!results.every(r => r.ok)) return {status: "revocation-failed"};
          } catch { return {status: "revocation-failed"}; }
        }
        return {status: "disconnected"};
      }
      if (!input.browser) throw Error("Missing browser binding");
      if (input.action === "connect") {
        const url = new URL((await discover()).authorization_endpoint);
        const state = nonce(), verifier = nonce();
        link.pending = {browser: digest(input.browser), verifier, state, expiresAt: Date.now() + 600000};
        save();
        url.search = params({response_type: "code", redirect_uri: redirectUri, state, scope: scopes.join(" "),
          code_challenge: digest(verifier), code_challenge_method: "S256"}).toString();
        return {status: "redirect", url: url.href};
      }
      const pending = link.pending;
      if (!pending || pending.state !== input.state || pending.browser !== digest(input.browser) ||
          pending.expiresAt <= Date.now() || (input.issuer !== undefined && input.issuer !== issuer))
        throw Error("Authorization attempt unavailable");
      delete link.pending;
      save(); // One use, including cancellation or an interrupted exchange.
      if (!input.code) return {status: "cancelled"};
      const grant = await exchange({grant_type: "authorization_code", code: input.code,
        redirect_uri: redirectUri, code_verifier: pending.verifier});
      if (!grant || (link.grant && grant.account !== link.grant.account))
        throw Error("Disconnect before switching accounts");
      link.grant = grant;
      delete link.disconnected;
      delete link.expired;
      save();
      return {status: "connected"};
    });
  }
  function status() {
    const {grant, expired, disconnected} = store.read();
    return {linked: !!grant, expired: !!expired, disconnected: !!disconnected, account: grant ? "Account " + digest(grant.account).slice(0, 8) : undefined};
  }
  async function credential(rejected?: string): Promise<StoredGrant | null> {
    const valid = (g: StoredGrant) => g.expiresAt > Date.now() + 30000 && g.token !== rejected &&
      (!config.expectedSubject || g.account === config.expectedSubject);
    const previous = store.read();
    if (previous.expired || previous.disconnected) throw Error("Reconnect account");
    if (!previous.grant || valid(previous.grant)) return previous.grant ?? null;
    return store.change(async (link, save) => {
      if (!link.grant || previous.grant?.generation !== link.grant.generation) throw Error("Link changed");
      if (valid(link.grant)) return link.grant;
      const next = await exchange({grant_type: "refresh_token", refresh_token: link.grant.refresh}, link.grant);
      if (!next) {
        delete link.grant;
        link.expired = true;
        save();
        throw Error("Reconnect account");
      }
      link.grant = next;
      save();
      return next;
    });
  }
  return {manage, credential, status};
}
