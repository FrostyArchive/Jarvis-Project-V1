/** Incremental Server-Sent Events parser that tolerates chunks split anywhere. */
export function createSSEParser(onData: (data: string) => void) {
  let buffer = "";

  const emit = (block: string) => {
    const data = block
      .split("\n")
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).replace(/^ /, ""))
      .join("\n");
    if (data) onData(data);
  };

  const drain = () => {
    let boundary = buffer.indexOf("\n\n");
    while (boundary !== -1) {
      emit(buffer.slice(0, boundary));
      buffer = buffer.slice(boundary + 2);
      boundary = buffer.indexOf("\n\n");
    }
  };

  return {
    push(chunk: string) {
      buffer += chunk.replace(/\r\n/g, "\n");
      drain();
    },
    flush() {
      buffer += "\n\n";
      drain();
    },
  };
}

type JsonRecord = Record<string, unknown>;

function asRecord(value: unknown): JsonRecord | null {
  return value && typeof value === "object" ? (value as JsonRecord) : null;
}

function textFromContent(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((part) => {
      if (typeof part === "string") return part;
      const record = asRecord(part);
      return typeof record?.text === "string" ? record.text : "";
    })
    .join("");
}

export interface OpenAIChunkInfo {
  /** Visible answer text in this chunk. */
  text: string;
  /** How many characters of hidden reasoning the model emitted (never shown as the answer). */
  reasoningChars: number;
  finishReason: string | null;
  /** Error reported inside the payload (some gateways send errors with HTTP 200). */
  error: string | null;
}

function reasoningLength(value: unknown): number {
  if (typeof value === "string") return value.length;
  if (Array.isArray(value)) return value.join("").length;
  return 0;
}

/** Reads everything the app needs from one OpenAI-compatible chunk or full response. */
export function inspectOpenAIChunk(payload: unknown): OpenAIChunkInfo {
  const info: OpenAIChunkInfo = { text: "", reasoningChars: 0, finishReason: null, error: null };
  const root = asRecord(payload);
  if (!root) return info;
  if (root.error) info.error = extractErrorMessage(payload, "") || "unknown error";

  const choices = root.choices;
  if (!Array.isArray(choices) || choices.length === 0) return info;
  const choice = asRecord(choices[0]);
  if (!choice) return info;

  const delta = asRecord(choice.delta);
  const message = asRecord(choice.message);
  info.text =
    textFromContent(delta?.content) || textFromContent(message?.content) || (typeof choice.text === "string" ? choice.text : "");
  info.reasoningChars =
    reasoningLength(delta?.reasoning) +
    reasoningLength(delta?.reasoning_content) +
    reasoningLength(message?.reasoning) +
    reasoningLength(message?.reasoning_content);
  if (typeof choice.finish_reason === "string") info.finishReason = choice.finish_reason;
  return info;
}

/** Extracts text from an OpenAI-compatible chat completion chunk or full response. */
export function extractOpenAIDelta(payload: unknown): string {
  return inspectOpenAIChunk(payload).text;
}

/** Extracts text from a Gemini streamGenerateContent chunk or full response. */
export function extractGeminiDelta(payload: unknown): string {
  const root = asRecord(payload);
  const candidates = root?.candidates;
  if (!Array.isArray(candidates) || candidates.length === 0) return "";
  const candidate = asRecord(candidates[0]);
  const content = asRecord(candidate?.content);
  const parts = content?.parts;
  if (!Array.isArray(parts)) return "";
  return parts
    .map((part) => {
      const record = asRecord(part);
      // Gemini can attach internal "thought" parts; those are not the user-facing answer.
      if (!record || record.thought === true) return "";
      return typeof record.text === "string" ? record.text : "";
    })
    .join("");
}

export function extractErrorMessage(payload: unknown, fallback: string): string {
  const root = asRecord(payload);
  const error = root?.error;
  if (typeof error === "string") return error;
  const errorRecord = asRecord(error);
  if (typeof errorRecord?.message === "string") return errorRecord.message;
  if (typeof root?.message === "string") return root.message;
  if (typeof root?.detail === "string") return root.detail;
  return fallback;
}
