const evidencePath = /^\/api\/runs\/[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}\/evidence\/[a-z\d-]+$/i;

export function isEvidencePath(value: string) {
  return evidencePath.test(value);
}
