import { randomUUID } from "node:crypto";

export function modelReply(input, res, response, promptTokens = 2) {
  const id = randomUUID(),
    tool = Array.isArray(response);
  const msg = {
    role: "assistant",
    ...(tool
      ? {
          tool_calls: [
            {
              index: 0,
              id: "call_" + id,
              type: "function",
              function: {
                name: response[0],
                arguments: JSON.stringify(response[1]),
              },
            },
          ],
        }
      : { content: response }),
  };
  const result = {
    id,
    model: "fixture",
    created: 1,
    choices: [
      {
        index: 0,
        [input.stream ? "delta" : "message"]: msg,
        finish_reason: tool ? "tool_calls" : "stop",
      },
    ],
    usage: { prompt_tokens: promptTokens, completion_tokens: 2, total_tokens: promptTokens + 2 },
  };
  res.setHeader(
    "Content-Type",
    input.stream ? "text/event-stream" : "application/json",
  );
  res.end(
    input.stream
      ? "data: " + JSON.stringify(result) + "\n\ndata: [DONE]\n\n"
      : JSON.stringify(result),
  );
}
