import { expect, test } from "vite-plus/test";
import { createSSEParser, extractErrorMessage, extractGeminiDelta, extractOpenAIDelta, inspectOpenAIChunk } from "./sse";

test("SSE parser emits complete events and tolerates arbitrary chunk splits", () => {
  const seen: string[] = [];
  const parser = createSSEParser((data) => seen.push(data));
  const stream = 'data: {"a":1}\n\ndata: {"b":\ndata: 2}\n\nevent: ping\n\ndata: [DONE]\n\n';
  for (const char of stream) parser.push(char);
  expect(seen).toEqual(['{"a":1}', '{"b":\n2}', "[DONE]"]);
});

test("SSE parser handles CRLF line endings and flush()", () => {
  const seen: string[] = [];
  const parser = createSSEParser((data) => seen.push(data));
  parser.push("data: one\r\n\r\ndata: two");
  expect(seen).toEqual(["one"]);
  parser.flush();
  expect(seen).toEqual(["one", "two"]);
});

test("extractOpenAIDelta reads streaming deltas and full messages", () => {
  expect(extractOpenAIDelta({ choices: [{ delta: { content: "Hel" } }] })).toBe("Hel");
  expect(extractOpenAIDelta({ choices: [{ message: { content: "Full reply" } }] })).toBe("Full reply");
  expect(extractOpenAIDelta({ choices: [{ delta: { content: [{ type: "text", text: "part" }] } }] })).toBe("part");
  expect(extractOpenAIDelta({ choices: [] })).toBe("");
  expect(extractOpenAIDelta(null)).toBe("");
});

test("extractGeminiDelta skips thought parts", () => {
  const payload = {
    candidates: [
      {
        content: {
          parts: [{ text: "internal reasoning", thought: true }, { text: "Visible answer" }],
        },
      },
    ],
  };
  expect(extractGeminiDelta(payload)).toBe("Visible answer");
  expect(extractGeminiDelta({ candidates: [] })).toBe("");
});

test("extractErrorMessage reads common error shapes", () => {
  expect(extractErrorMessage({ error: { message: "Bad key" } }, "fallback")).toBe("Bad key");
  expect(extractErrorMessage({ error: "Rate limited" }, "fallback")).toBe("Rate limited");
  expect(extractErrorMessage({ detail: "Nope" }, "fallback")).toBe("Nope");
  expect(extractErrorMessage({}, "fallback")).toBe("fallback");
});

test("inspectOpenAIChunk separates answer text from hidden reasoning and reports finish/error", () => {
  const reasoningChunk = inspectOpenAIChunk({
    choices: [{ delta: { reasoning: "Let me think", content: null }, finish_reason: null }],
  });
  expect(reasoningChunk).toEqual({ text: "", reasoningChars: 12, finishReason: null, error: null });

  const answerChunk = inspectOpenAIChunk({ choices: [{ delta: { content: "Hello" }, finish_reason: "stop" }] });
  expect(answerChunk).toEqual({ text: "Hello", reasoningChars: 0, finishReason: "stop", error: null });

  const errorChunk = inspectOpenAIChunk({ error: { message: "Provider returned an error" } });
  expect(errorChunk.error).toBe("Provider returned an error");
  expect(errorChunk.text).toBe("");
});
