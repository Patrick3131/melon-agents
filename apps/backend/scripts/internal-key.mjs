import { randomBytes } from "node:crypto";
process.env.MELON_INTERNAL_KEY ||= randomBytes(32).toString("base64url");
