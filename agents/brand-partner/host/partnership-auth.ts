import { createHmac, timingSafeEqual } from "node:crypto";
import { partnershipConfig } from "../config";
export function credential(id: string, conversation = id) {
  const key = partnershipConfig().key;
  if (!key || key.length < 32) throw new Error("Missing backend session key");
  return (
    conversation +
    "." +
    id +
    "." +
    createHmac("sha256", key)
      .update("brand-partner/" + conversation + "/" + id)
      .digest("hex")
  );
}
export function authenticate(header: string | null) {
  const match = header?.match(
    /^Bearer (([a-f0-9-]{36})\.([a-f0-9-]{36})\.[a-f0-9]{64})$/,
  );
  if (
    !match ||
    !partnershipConfig().key ||
    !timingSafeEqual(
      Buffer.from(credential(match[3], match[2])),
      Buffer.from(match[1]),
    )
  )
    return null;
  return {
    authenticator: "partner",
    principalId: match[2],
    principalType: "user" as const,
    attributes: { melonMount: "partner", partnerRun: match[3] },
  };
}
