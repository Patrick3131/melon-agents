import { timingSafeEqual } from "node:crypto";
import { extractBearerToken } from "eve/channels/auth";
import { mcpChannel } from "eve/channels/mcp";
import { mcpToken } from "../../agent/lib/config";

export default mcpChannel({
  auth(request) {
    const expected = Buffer.from(mcpToken());
    const supplied = Buffer.from(extractBearerToken(request.headers.get("authorization")) ?? "");
    if (expected.length !== supplied.length || !timingSafeEqual(expected, supplied)) return null;
    return { authenticator: "bearer", principalType: "user", principalId: "owner", attributes: {} };
  },
});
