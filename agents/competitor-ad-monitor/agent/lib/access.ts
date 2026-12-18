import extension, { directChild, type Session } from "../extension";
export function access(session: Session, interactive = false) {
  const grant = extension.config.authorize(session);
  if (!grant || session.parent || (interactive && grant.digest)) return;
  return extension.config;
}

// Used exclusively by the analyst's tool entry point. The host checks lineage
// and the live installation grant again inside each operation.
export function analystAccess(session: Session) {
  const grant = extension.config.authorize(session);
  if (grant && !grant.digest && directChild(session)) return extension.config.analyst;
}
