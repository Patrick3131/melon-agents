type Fields = Record<string, unknown>;

function documentPath(path: string) {
  return (
    /^(?:\/workspace\/)?documents\/[\w.\-/ ]+$/.test(path) &&
    !path.includes("..")
  );
}

export function filePath(path: string) {
  return documentPath(path) ? path : undefined;
}

function lines(value: unknown) {
  return typeof value === "string" && value
    ? value.replace(/\n$/, "").split("\n")
    : [];
}

// Only a plain listing can yield visible stdout. Never treat a pipeline
// containing arbitrary commands or document reads as a directory listing.
export function shellPreview(args: Fields, data: Fields) {
  const command = typeof args.command === "string" ? args.command.trim() : "";
  const executable = /^([a-z][a-z0-9_-]*)(?:\s|$)/i.exec(command)?.[1];
  const listing =
    /^(?:find (?:\/workspace\/)?documents(?:\/[\w./-]+)?(?: -type [fd])?|ls(?: -[alR]+)? (?:\/workspace\/)?documents(?:\/[\w./-]+)?)(?: 2>\/dev\/null)?(?: \| head -(?:n )?\d+)?$/.test(
      command,
    ) && !command.includes("..");
  const reads = command.split(/\s*(?:;|&&)\s*/).flatMap((part) => {
    const path = /^cat ([\w./-]+)(?: 2>\/dev\/null)?$/.exec(part)?.[1];
    return path && documentPath(path) ? [path] : [];
  });
  const stdout = lines(data.stdout);
  const stderr = lines(data.stderr);
  const paths =
    listing && stdout.length && stdout.every(documentPath) ? stdout : [];
  const status = [
    typeof data.exitCode === "number" && "Exit code " + data.exitCode,
    typeof data.stdout === "string" &&
      (paths.length
        ? paths.length + (paths.length === 1 ? " path" : " paths")
        : stdout.length
          ? stdout.length + " lines of output (hidden)"
          : "No output"),
    stderr.length > 0 && stderr.length + " stderr lines (hidden)",
    data.truncated === true && "Output truncated",
  ]
    .filter(Boolean)
    .join(" · ");
  return {
    summary: listing
      ? command
      : reads.length
        ? "Read " + reads.join(", ")
        : executable,
    request: listing
      ? command
      : [
          executable && "Command: " + executable,
          reads.length && "File reads:\n" + reads.join("\n"),
          command && "Other arguments hidden",
        ]
          .filter(Boolean)
          .join("\n"),
    result: [status, ...paths].filter(Boolean).join("\n") || undefined,
  };
}

export function workflowPreview(args: Fields, data: Fields) {
  const source = typeof args.js === "string" ? args.js : "";
  const query =
    /\bawait\s+search\(\s*\{\s*query:\s*["']([\w -]{1,160})["']\s*\}\s*\)/.exec(
      source,
    )?.[1];
  const references = [
    ...new Set(
      Array.from(
        source.matchAll(/\btools\.([a-z][a-z0-9_]{0,80})\s*\(/g),
        (match) => match[1].split("__").at(-1),
      ),
    ),
  ].slice(0, 20);
  const result = data.result as Fields | undefined;
  const counts = data.calls as Fields | undefined;
  const summary = ["completed", "failed", "cancelled"].flatMap((state) =>
    typeof counts?.[state] === "number" ? [counts[state] + " " + state] : [],
  );
  if (Array.isArray(data.calls))
    summary.push(data.calls.length + " nested calls");
  if (query && Array.isArray(result?.results)) {
    summary.push(
      result.results.length +
        (result.results.length === 1 ? " match" : " matches"),
    );
    if (typeof result.searched === "number")
      summary.push(result.searched + " searched");
  } else if (Array.isArray(data.result))
    summary.push(data.result.length + " returned items");
  else if (typeof data.result === "string")
    summary.push(data.result.length + " characters returned");
  else if (data.result && typeof data.result === "object")
    summary.push(Object.keys(data.result).length + " result fields");
  return {
    summary: query ? "Tool search" : undefined,
    request: query
      ? "Search available tools\nQuery: " + query
      : references.length
        ? "Tools referenced in the script\n" + references.join(", ")
        : undefined,
    result: summary.join(" · ") || undefined,
  };
}
