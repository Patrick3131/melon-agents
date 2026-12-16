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

export type ToolInspection = {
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
  title?: string;
  question?: string;
  answer?: string;
};

export type AgentInspection = {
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
}): Failure {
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
  return failure(
    "No further safe error details are available.",
    id
      ? "Look up the error ID in the server logs."
      : "Check the server logs for this session and time.",
  );
}
