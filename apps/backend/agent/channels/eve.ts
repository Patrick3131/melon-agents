import { eveChannel } from "eve/channels/eve";
import { localDev, vercelOidc, type AuthFn } from "eve/channels/auth";
import { installations } from "../../src/installation";

import { isInspection } from "../../src/eve-catalog";

const internal: AuthFn<Request> = async (request) =>
  isInspection(request)
    ? {
        authenticator: "catalog",
        principalId: "workbench",
        principalType: "service" as const,
        attributes: {},
        allowAgentInfo: true,
      }
    : null;
const dev = localDev();
export default eveChannel({
  auth: [
    internal,
    ...installations.flatMap(entry => entry.authenticate ? [entry.authenticate] : []),
    vercelOidc(),
    async (request) => {
      const caller = await dev(request);
      return caller ? { ...caller, allowToolStubs: true } : null;
    },
  ],
});
