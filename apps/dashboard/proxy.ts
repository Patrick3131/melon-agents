import { ownerDenied } from "@melon/dashboard/backend";
import { NextResponse } from "next/server";
import { compactChatConfig } from "./config";

export function proxy(request: Request) {
  const denied = ownerDenied(request.headers, request.method);
  if (denied) return denied;
  if (new URL(request.url).pathname === "/compact") {
    const response = NextResponse.next();
    response.headers.set(
      "Content-Security-Policy",
      "frame-ancestors " + (compactChatConfig()?.parent ?? "'none'"),
    );
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  }
}
