import { LOCAL_BRAIN, MAX_HISTORY_MESSAGES, ONLINE_PROVIDER_ORDER, PROVIDER_META } from "../config";
import type { ChatMessage, OnlineProviderId, RouteInfo, Settings } from "../types";
import { personaFor } from "./personas";
import {
  createSSEParser,
  extractErrorMessage,
  extractGeminiDelta,
  inspectOpenAIChunk,
  type OpenAIChunkInfo,
} from "./sse";

export interface ProviderMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export class ProviderError extends Error {
  provider: OnlineProviderId | "ollama";
  status?: number;

  constructor(provider: OnlineProviderId | "ollama", message: string, status?: number) {
    super(message);
    this.name = "ProviderError";
    this.provider = provider;
    this.status = status;
  }
}

export interface OnlineCallInput {
  id: OnlineProviderId;
  apiKey: string;
  model: string;
  system: string;
  messages: ProviderMessage[];
  temperature: number;
  maxTokens: number;
  signal?: AbortSignal;
  onDelta?: (delta: string) => void;
}

export function isAbortError(error: unknown): boolean {
  return (
    (error instanceof DOMException && error.name === "AbortError") ||
    (error instanceof Error && error.name === "AbortError")
  );
}

export function isProviderConfigured(id: OnlineProviderId, settings: Settings): boolean {
  const config = settings.providers[id];
  if (!config.enabled) return false;
  if (PROVIDER_META[id].requiresKey && !config.apiKey.trim()) return false;
  return true;
}

/** Keyed providers come first (higher limits), then the keyless public relay. */
export function onlineProviderChain(settings: Settings): OnlineProviderId[] {
  return ONLINE_PROVIDER_ORDER.filter((id) => isProviderConfigured(id, settings));
}

export function providerModel(id: OnlineProviderId, settings: Settings): string {
  return settings.providers[id].model.trim() || PROVIDER_META[id].routeLabel;
}

export function buildSystemPrompt(settings: Settings, memories: string[], compact = false): string {
  const callSign = settings.callSign.trim() || "sir";
  const styleGuide: Record<Settings["responseStyle"], string> = {
    concise: "Be concise: one to three short sentences unless the user asks for more detail.",
    balanced: "Give clear, complete answers with light structure. Keep casual replies conversational.",
    detailed: "Give thorough, well-organized answers with relevant context and examples when helpful.",
  };

  const persona = personaFor(settings.persona);
  const parts = [
    persona.systemPrompt,
    `Address the user as "${callSign}". ${styleGuide[settings.responseStyle]}`,
    "Be accurate and honest. Never invent facts, live data, device access, or actions you did not perform. If unsure, say so. Do not claim to open apps, place calls, control smart devices, or touch files unless the conversation shows it happened.",
    "Reply in plain text: no markdown headings or tables. Short bullet lists and fenced code blocks are fine when useful.",
  ];

  if (compact) {
    parts.push("You are the compact offline engine, so prefer short, reliable answers.");
  }
  if (memories.length > 0) {
    parts.push(
      "Facts the user asked you to remember. Use them only when relevant:\n" +
        memories
          .slice(-12)
          .map((fact) => `- ${fact.slice(0, 240)}`)
          .join("\n"),
    );
  }
  return parts.join("\n\n");
}

export function buildConversation(messages: ChatMessage[]): ProviderMessage[] {
  return messages
    .filter((message) => message.content.trim().length > 0 && message.status !== "error" && message.status !== "streaming")
    .slice(-MAX_HISTORY_MESSAGES)
    .map((message) => ({
      role: message.role,
      content: message.content.slice(0, 4000),
    }));
}

function friendlyStatusMessage(id: OnlineProviderId, status: number, rawMessage: string): string {
  const meta = PROVIDER_META[id];
  if (status === 401 || status === 403) {
    return id === "pollinations" ? "free relay key rejected" : `${meta.label} API key rejected`;
  }
  if (status === 402) {
    const retry = /retry after\s+(\d+)\s*s/i.exec(rawMessage)?.[1];
    if (id === "pollinations") return retry ? `free relay cooling down, retry in ${retry}s` : "free relay limit reached";
    return `${meta.label} billing or quota limit reached`;
  }
  if (status === 429) {
    const retry = /retry after\s+(\d+)\s*s/i.exec(rawMessage)?.[1];
    return retry ? `${meta.label} rate limit, retry in ${retry}s` : `${meta.label} rate limit reached`;
  }
  if (status === 404) return `${meta.label} model not found`;
  if (status >= 500) return `${meta.label} is temporarily unavailable`;
  return `${meta.label} request failed (${status})${rawMessage ? `: ${rawMessage.slice(0, 100)}` : ""}`;
}

async function throwForResponse(id: OnlineProviderId, response: Response): Promise<never> {
  const raw = await response.text().catch(() => "");
  let message = raw.slice(0, 300);
  try {
    message = extractErrorMessage(JSON.parse(raw), message);
  } catch {
    // Keep the plain-text error body.
  }
  throw new ProviderError(id, friendlyStatusMessage(id, response.status, message), response.status);
}

async function requestProvider(id: OnlineProviderId, url: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch (error) {
    if (isAbortError(error)) throw error;
    throw new ProviderError(id, `${PROVIDER_META[id].label} network error`);
  }
}

interface StreamedResponseOptions {
  id: OnlineProviderId;
  extract: (payload: unknown) => string;
  onDelta?: (delta: string) => void;
  /** Optional observer that explains empty replies (hidden reasoning, mid-stream errors). */
  inspect?: (payload: unknown) => OpenAIChunkInfo;
}

async function readProviderResponse(response: Response, { id, extract, onDelta, inspect }: StreamedResponseOptions): Promise<string> {
  const label = PROVIDER_META[id].label;
  const contentType = (response.headers.get("content-type") ?? "").toLowerCase();
  const isEventStream = contentType.includes("text/event-stream") && response.body;

  let reasoningChars = 0;
  let finishReason: string | null = null;
  let streamError: string | null = null;

  const observe = (payload: unknown) => {
    if (!inspect) return;
    const info = inspect(payload);
    reasoningChars += info.reasoningChars;
    if (info.finishReason) finishReason = info.finishReason;
    if (info.error && !streamError) streamError = info.error;
  };

  // Works out why nothing (or nothing visible) came back, so the router's message can say so.
  const failureFor = (partialText: string): ProviderError => {
    if (streamError) return new ProviderError(id, `${label} error: ${streamError}`);
    if (partialText.trim()) return new ProviderError(id, `${label} returned an empty response`);
    if (reasoningChars > 0) {
      return new ProviderError(
        id,
        `${label} model spent its whole reply on internal reasoning, so there was no answer to show. ` +
          "Switch to a non-reasoning model (for example google/gemma-4-31b-it:free) or a longer reply style.",
      );
    }
    if (finishReason === "length") return new ProviderError(id, `${label} ran out of reply space before answering`);
    return new ProviderError(id, `${label} returned an empty response`);
  };

  if (!isEventStream) {
    const payload: unknown = await response.json().catch(() => null);
    // Gemini's non-SSE streamGenerateContent returns an array of chunks.
    const chunks = Array.isArray(payload) ? payload : [payload];
    chunks.forEach(observe);
    const text = chunks.map(extract).join("");
    if (!text.trim() || streamError) throw failureFor(text);
    onDelta?.(text);
    return text;
  }

  let text = "";
  const parser = createSSEParser((data) => {
    if (data.trim() === "[DONE]") return;
    try {
      const payload: unknown = JSON.parse(data);
      observe(payload);
      const delta = extract(payload);
      if (delta) {
        text += delta;
        onDelta?.(delta);
      }
    } catch {
      // Ignore keep-alives and malformed events; if nothing valid arrives we report empty below.
    }
  });

  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      parser.push(decoder.decode(value, { stream: true }));
    }
    parser.push(decoder.decode());
    parser.flush();
  } catch (error) {
    if (isAbortError(error)) throw error;
    if (!text) throw new ProviderError(id, `${PROVIDER_META[id].label} connection failed`);
    throw new ProviderError(id, "connection dropped mid-reply");
  }

  if (!text.trim() || streamError) throw failureFor(text);
  return text;
}

const OPENAI_COMPATIBLE_URLS: Record<Exclude<OnlineProviderId, "gemini">, string> = {
  openrouter: "https://openrouter.ai/api/v1/chat/completions",
  groq: "https://api.groq.com/openai/v1/chat/completions",
  pollinations: "https://text.pollinations.ai/openai",
};

/** Request body for the OpenAI-compatible providers (OpenRouter, Groq and the public relay). */
export function buildOpenAICompatibleBody(input: OnlineCallInput): Record<string, unknown> {
  const id = input.id as Exclude<OnlineProviderId, "gemini">;
  // The public relay's streaming mode stalls and its "private" flag resolves to an invalid model,
  // so it is called as a plain JSON request. Its shared limit is one reply per 45 seconds.
  const isRelay = id === "pollinations";
  const body: Record<string, unknown> = {
    model: input.model,
    messages: [{ role: "system", content: input.system }, ...input.messages],
    stream: !isRelay,
    temperature: input.temperature,
    // Hidden reasoning counts against max_tokens on OpenRouter, so leave extra room for the answer.
    max_tokens: id === "openrouter" ? input.maxTokens + 512 : input.maxTokens,
  };
  if (id === "openrouter") {
    // Keeps replies direct and avoids reasoning using up the whole budget. Models that require
    // reasoning ignore this flag; readProviderResponse reports that case clearly.
    body.reasoning = { enabled: false };
  }
  return body;
}

async function callOpenAICompatible(input: OnlineCallInput): Promise<string> {
  const id = input.id as Exclude<OnlineProviderId, "gemini">;
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (input.apiKey.trim()) headers.Authorization = `Bearer ${input.apiKey.trim()}`;

  const response = await requestProvider(id, OPENAI_COMPATIBLE_URLS[id], {
    method: "POST",
    headers,
    body: JSON.stringify(buildOpenAICompatibleBody(input)),
    signal: input.signal,
  });
  if (!response.ok) await throwForResponse(id, response);

  return readProviderResponse(response, {
    id,
    extract: (payload) => inspectOpenAIChunk(payload).text,
    onDelta: input.onDelta,
    inspect: inspectOpenAIChunk,
  });
}

async function callGemini(input: OnlineCallInput): Promise<string> {
  const url =
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(input.model)}` +
    ":streamGenerateContent?alt=sse";
  const body = {
    systemInstruction: { parts: [{ text: input.system }] },
    contents: input.messages.map((message) => ({
      role: message.role === "assistant" ? "model" : "user",
      parts: [{ text: message.content }],
    })),
    generationConfig: {
      temperature: input.temperature,
      topP: 0.95,
      maxOutputTokens: input.maxTokens,
    },
  };

  const response = await requestProvider("gemini", url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-goog-api-key": input.apiKey.trim(),
    },
    body: JSON.stringify(body),
    signal: input.signal,
  });
  if (!response.ok) await throwForResponse("gemini", response);

  return readProviderResponse(response, {
    id: "gemini",
    extract: extractGeminiDelta,
    onDelta: input.onDelta,
  });
}

export async function callOnlineProvider(input: OnlineCallInput): Promise<string> {
  if (input.id === "gemini") return callGemini(input);
  return callOpenAICompatible(input);
}

export function routeForOnlineProvider(id: OnlineProviderId, settings: Settings, latencyMs?: number): RouteInfo {
  return {
    provider: id,
    label: PROVIDER_META[id].routeLabel,
    model: providerModel(id, settings),
    offline: false,
    latencyMs,
  };
}

export function localRoute(device = "WASM CPU", latencyMs?: number): RouteInfo {
  return {
    provider: "local",
    label: "LOCAL BRAIN",
    model: LOCAL_BRAIN.label,
    offline: true,
    latencyMs,
    note: device,
  };
}

/* ------------------------------- Ollama (optional local desktop engine) ------------------------------- */

function cleanBaseUrl(baseUrl: string): string {
  return (baseUrl.trim() || "http://127.0.0.1:11434").replace(/\/+$/, "");
}

export async function callOllama(input: {
  baseUrl: string;
  model: string;
  system: string;
  messages: ProviderMessage[];
  signal?: AbortSignal;
}): Promise<string> {
  const model = input.model.trim() || "qwen2.5:3b";
  let response: Response;
  try {
    response = await fetch(`${cleanBaseUrl(input.baseUrl)}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        stream: false,
        messages: [{ role: "system", content: input.system }, ...input.messages],
        options: { temperature: 0.65 },
      }),
      signal: input.signal,
    });
  } catch (error) {
    if (isAbortError(error)) throw error;
    throw new ProviderError("ollama", "Ollama is not reachable");
  }
  if (!response.ok) {
    const raw = await response.text().catch(() => "");
    throw new ProviderError("ollama", raw ? `Ollama error: ${raw.slice(0, 120)}` : `Ollama HTTP ${response.status}`, response.status);
  }
  const payload = (await response.json().catch(() => null)) as { message?: { content?: unknown } } | null;
  const text = typeof payload?.message?.content === "string" ? payload.message.content : "";
  if (!text.trim()) throw new ProviderError("ollama", "Ollama returned an empty response");
  return text;
}

export async function testOllama(baseUrl: string, signal?: AbortSignal): Promise<string[]> {
  let response: Response;
  try {
    response = await fetch(`${cleanBaseUrl(baseUrl)}/api/tags`, { method: "GET", signal });
  } catch (error) {
    if (isAbortError(error)) throw error;
    throw new Error("Could not reach Ollama on this device.");
  }
  if (!response.ok) throw new Error(`Ollama responded with HTTP ${response.status}.`);
  const payload = (await response.json().catch(() => null)) as { models?: Array<{ name?: string }> } | null;
  return (payload?.models ?? []).map((model) => model.name ?? "").filter(Boolean);
}
