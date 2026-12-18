export type TokenCounts = {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
};

export type SessionMetrics = {
  total?: TokenCounts;
  /** Model requests in this session only, excluding delegated calls. */
  own?: TokenCounts;
  ownTokens?: number;
  latest?: TokenCounts;
  model?: string;
  window?: number;
  requests: number;
  compactions?: number;
};

export type InspectionDetail = {
  lead?: string;
  key: string;
  length: number;
};

export type ToolInspection = {
  requestDetail?: InspectionDetail;
  resultDetail?: InspectionDetail;
  inputNotice?: string;
  outputNotice?: string;
  delegation?: boolean;
  label?: string;
  name: string;
  status: string;
  failure?: Failure;
  start?: string;
  end?: string;
  summary?: string;
  request?: string;
  result?: string;
};

export type Assignment = {
  caller?: string;
  start?: string;
  end?: string;
  original?: string;
  questionDetail?: InspectionDetail;
  answerDetail?: InspectionDetail;
  originalDetail?: InspectionDetail;
  notice?: string;
  title?: string;
  question?: string;
  answer?: string;
};

export type AgentInspection = {
  description?: string;
  name: string;
  status: string;
  failure?: Failure;
  metrics?: SessionMetrics;
  assignments: Assignment[];
  tools: ToolInspection[];
};

export type ActivityInspection = {
  agents: AgentInspection[];
  omitted?: number;
};

// Eve rolls delegated usage into the session total. A request's input already
// includes cache reads. Neither should be added a second time.
export function sessionMetrics(
  total: TokenCounts,
  requests: readonly { modelId?: string; usage?: TokenCounts }[],
): SessionMetrics {
  const last = requests.findLast((request) => request.usage);
  const own = last
    ? requests.reduce<TokenCounts>(
        (sum, { usage }) => {
          if (usage) {
            sum.inputTokens += usage.inputTokens;
            sum.outputTokens += usage.outputTokens;
            sum.cacheReadTokens += usage.cacheReadTokens;
            sum.cacheWriteTokens += usage.cacheWriteTokens;
          }
          return sum;
        },
        {
          inputTokens: 0,
          outputTokens: 0,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
        },
      )
    : undefined;
  return {
    total: last || total.inputTokens || total.outputTokens ? total : undefined,
    own,
    ownTokens: own && own.inputTokens + own.outputTokens,
    latest: last?.usage,
    model: last?.modelId ?? requests.at(-1)?.modelId,
    requests: requests.length,
  };
}

export type Failure = {
  reason: string;
  hint: string;
  code?: string;
  id?: string;
};

// Errors can contain full commands, provider responses and private records.
// Project recognized diagnostics only, never forward arbitrary message text.
export function inspectFailure(error?: {
  message: string;
  code: string;
  name?: string;
  id?: string;
}, hasOutput = false): Failure {
  const message = error?.message ?? "";
  const code = /^[A-Z][A-Z_0-9]{1,63}$/.test(error?.code ?? "")
    ? error?.code
    : undefined;
  const id = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(error?.id ?? "")
    ? error?.id
    : undefined;
  const failure = (reason: string, hint: string) => ({
    reason,
    hint,
    code,
    id,
  });
  // Eve serializes thrown SDK errors to text. Reconstruct only known public
  // diagnostics, including legacy calls that predate field-level validation.
  const ad = /^(?:AdLibraryClientError: )?Ad library request failed \((invalid_request|ad_library_[a-z_]+)\)\.([^\n]*)$/.exec(message);
  if (ad) {
    const reference = / Request: ([a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12})\.$/i.exec(ad[2]);
    const detail = ad[2].slice(0, reference?.index).trim();
    const diagnostic = (reason: string, hint: string) => ({
      ...failure(reason, hint),
      code: ad[1].toUpperCase(),
      id: reference?.[1] ?? id,
    });
    if (ad[1] === "invalid_request") {
      const latest = /^LinkedIn end_date must be before today \(UTC\)\. Use (\d{4}-\d{2}-\d{2}) or earlier\.$/.exec(detail);
      if (latest)
        return diagnostic(
          "LinkedIn end_date must be before today (UTC).",
          `Use ${latest[1]} or earlier.`,
        );
      if (detail === "Use ordered LinkedIn dates spanning at most 364 days inclusive.")
        return diagnostic("Invalid LinkedIn date range.", detail);
      if (/^(?:Missing required field|Invalid value for) (?:keyword|country|date_option|start_date|end_date|max_ads|include_details|include_transparency|sort|cursor|page_id|ad_id|linkedin_url|domain|timeout_ms)\.$/.test(detail))
        return diagnostic(detail, "Check the field against the ad library tool schema.");
      if (detail === "Remove unsupported fields." || detail === "Check the JSON syntax.")
        return diagnostic("Invalid ad library request.", detail);
      return diagnostic(
        "The ad library rejected the request.",
        "Check the search fields. LinkedIn custom dates must end before today (UTC).",
      );
    }
    if (ad[1] === "ad_library_rate_limited" || ad[1] === "ad_library_queue_full")
      return diagnostic("The ad library is busy or rate limited.", "Wait before retrying.");
    if (ad[1] === "ad_library_timeout")
      return diagnostic("The ad library request timed out.", "Retry with a smaller search.");
    if (ad[1] === "ad_library_blocked")
      return diagnostic("The provider blocked the ad library request.", "Retry later. Ad activity is unknown.");
  }
  if (error?.name === "AI_InvalidToolInputError") {
    const field = /^([a-zA-Z_]\w{0,47}):/.exec(message)?.[1];
    const mismatch = message.includes("Instance does not match");
    return failure(
      field ? `Invalid input for “${field}”.` : "The tool rejected its input.",
      mismatch ? "Check that the value matches one of the tool’s allowed options." : "Check the required fields and their formats before retrying.",
    );
  }
  if (
    message.includes("eve__reply") &&
    message.includes("is in your tool list; call it directly")
  )
    return failure(
      "The workflow tried to call Eve’s reply tool indirectly.",
      "Call eve__reply directly from the agent, outside the workflow.",
    );
  if (message.includes("The program returned while a call was still pending"))
    return failure(
      "The workflow ended with a call still pending.",
      "Await every call and check for an earlier exception. Call tools through tools.<name>(...).",
    );
  if (code === "ACTION_RESULT_FAILED" && /ReferenceError: [\w$]+ is not defined/.test(message))
    return failure(
      "The workflow referenced an undefined name.",
      "Check the variable name and use tools.<name>(...) for tool calls.",
    );
  const diagnostic = [code, error?.name, message.slice(0, 512)].join(" ");
  if (/\b(?:HTTP|status)\s*:?\s*429\b|rate[ _-]?limit/i.test(diagnostic))
    return failure(
      "The service rate limit was reached.",
      "Wait before retrying and check the provider’s quota.",
    );
  if (/timed? out|timeout|ETIMEDOUT/i.test(diagnostic))
    return failure(
      "The request timed out.",
      "Check service availability before retrying.",
    );
  if (
    /\b(?:HTTP|status)\s*:?\s*(401|403)\b|permission denied|unauthorized|forbidden/i.test(diagnostic)
  )
    return failure(
      "Access was denied.",
      "Check permissions and the configured credentials.",
    );
  if (/\bENOENT\b|no such file or directory/i.test(diagnostic))
    return failure(
      "A file or directory could not be found.",
      "Check the workspace path and whether the file exists.",
    );
  if (hasOutput) return failure("Tool execution failed.", "See the recorded error in Output.");
  return failure(
    "No further safe error details are available.",
    id
      ? "Look up the error ID in the server logs."
      : "Check the server logs for this session and time.",
  );
}
