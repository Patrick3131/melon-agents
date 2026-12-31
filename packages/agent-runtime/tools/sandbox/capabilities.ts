// The workspace sandbox and its guarded command share one interpreter configuration.
export const interpreters = { python: true, javascript: true };
export const scriptGuide = [
  interpreters.python && "python3 (standard library)",
  interpreters.javascript && "js-exec",
].filter(Boolean).join(" or ");
export const bashDescription = "Run a foreground command in the workspace sandbox. Use bash for shell scripts and sqlite3 for scratch data only. Returns stdout, stderr and nonzero exit status.";
