// The workspace sandbox and its guarded command share one interpreter configuration.
export const interpreters = { python: true, javascript: true };
export const scriptLanguages = [...(interpreters.python ? ["Python 3"] : []), ...(interpreters.javascript ? ["JavaScript"] : [])];
export const scriptGuide = [
  interpreters.python && "python3 (standard library)",
  interpreters.javascript && "js-exec",
].filter(Boolean).join(" or ");
export const commandTimeout = { default: 60, max: 120 };
export const bashDescription = `Run Bash${scriptGuide ? ", " + scriptGuide : ""} in the sandbox. Use sqlite3 for scratch data only. Commands run in the foreground for ${commandTimeout.default} seconds by default, up to ${commandTimeout.max} seconds. Returns stdout, stderr and nonzero exit status.`;
