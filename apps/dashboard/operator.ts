import type { NextApiRequest } from "next";

// The app router does not expose the socket peer. Never trust a forwarded IP.
export function operatorAccess(req: NextApiRequest) {
  const host = req.headers.host ?? "";
  const loopback = ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(
    req.socket.remoteAddress ?? "",
  );
  const origin = req.headers.origin;
  const localHost = /^(127\.0\.0\.1|localhost|\[::1\])(:[0-9]+)?$/.test(host);
  const local = loopback && localHost;
  const sameSite =
    (!origin || origin === "http://" + host || origin === "https://" + host) &&
    req.headers["sec-fetch-site"] !== "cross-site";
  return { local, sameSite };
}
