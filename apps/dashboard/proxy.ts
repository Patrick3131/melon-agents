import { ownerDenied } from "@melon/dashboard/backend";

export function proxy(request: Request) {
  return ownerDenied(request.headers, request.method);
}
