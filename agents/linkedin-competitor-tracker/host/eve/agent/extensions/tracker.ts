import { documents } from "@melon/backend/documents";
import { installationFocus, sharedWorkspace } from "@melon/linkedin-competitor-tracker/host/focus";
import tracker from "@melon/linkedin-competitor-tracker";
import { authorize } from "@melon/linkedin-competitor-tracker/host/access";
import { sql } from "@melon/backend/store";

export default tracker({
  sql,
  authorize,
  focus(writable) {
    return installationFocus(
      documents(async () => ({
        agent: "linkedin-competitor-tracker",
        audience: sharedWorkspace.audience,
        author: "tracker",
        writable,
      })),
      writable,
    );
  },
});
