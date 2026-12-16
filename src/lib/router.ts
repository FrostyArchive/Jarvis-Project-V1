import { LOCAL_BRAIN } from "../config";
import type { GenerateResult, MemoryItem, RouteInfo, Settings } from "../types";
import type { ChatMessage } from "../types";
import { probeInternet } from "./connectivity";
import {
  buildConversation,
  buildSystemPrompt,
  callOllama,
  isAbortError,
  onlineProviderChain,
  ProviderError,
  providerModel,
  routeForOnlineProvider,
  type OnlineCallInput,
  type ProviderMessage,
} from "./providers";

export class OfflineUnavailableError extends Error {
  reasons: string[];

  constructor(message: string, reasons: string[]) {
    super(message);
    this.name = "OfflineUnavailableError";
    this.reasons = reasons;
  }
}

export interface GenerateInput {
  messages: ChatMessage[];
  settings: Settings;
  memories: MemoryItem[];
  signal?: AbortSignal;
  onDelta?: (delta: string) => void;
  onRoute?: (route: RouteInfo) => void;
  /** Test seam: skip the connectivity probe and force online/offline. */
  onlineOverride?: boolean;
}

export interface LocalEngineResult {
  text: string;
  device?: string;
}

export interface RouterDeps {
  probe: typeof probeInternet;
  callOnline: (input: OnlineCallInput) => Promise<string>;
  callLocal: (input: {
    messages: ProviderMessage[];
    temperature: number;
    maxNewTokens: number;
    signal?: AbortSignal;
  }) => Promise<LocalEngineResult>;
  callOllama: typeof callOllama;
}

export function friendlyErrorMessage(error: unknown): string {
  if (error instanceof ProviderError) return error.message;
  if (error instanceof Error) return error.message;
  return "Unknown error";
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw new DOMException("The operation was aborted.", "AbortError");
}

export function createGenerateReply(deps: RouterDeps) {
  return async function generateReplyWithDeps(input: GenerateInput): Promise<GenerateResult> {
    const started = Date.now();
    const { settings } = input;
    const reasons: string[] = [];
    const conversation = buildConversation(input.messages);
    const memoryTexts = input.memories.map((memory) => memory.text);
    const online = input.onlineOverride ?? (await deps.probe(input.signal)).online;

    if (online) {
      for (const id of onlineProviderChain(settings)) {
        throwIfAborted(input.signal);
        let emittedAny = false;
        try {
          const text = await deps.callOnline({
            id,
            apiKey: settings.providers[id].apiKey,
            model: providerModel(id, settings),
            system: buildSystemPrompt(settings, memoryTexts, false),
            messages: conversation,
            temperature: settings.responseStyle === "concise" ? 0.55 : 0.7,
            maxTokens: settings.responseStyle === "detailed" ? 1200 : settings.responseStyle === "concise" ? 350 : 750,
            signal: input.signal,
            onDelta: (delta) => {
              if (!delta) return;
              emittedAny = true;
              input.onDelta?.(delta);
            },
          });
          const route = routeForOnlineProvider(id, settings, Date.now() - started);
          return { text: sanitizeReply(text), route, fellBack: false };
        } catch (error) {
          if (isAbortError(error) || input.signal?.aborted) throw error;
          if (emittedAny) {
            throw new Error(`The online reply was interrupted. ${friendlyErrorMessage(error)}.`);
          }
          reasons.push(friendlyErrorMessage(error));
        }
      }
    } else {
      reasons.push("No internet connection");
    }

    // Offline fallback. Ollama is optional and preferred when the user has it on this device;
    // otherwise use the built-in in-app model that they prepared ahead of time.
    if (settings.ollama.enabled) {
      throwIfAborted(input.signal);
      try {
        const text = await deps.callOllama({
          baseUrl: settings.ollama.baseUrl,
          model: settings.ollama.model,
          system: buildSystemPrompt(settings, memoryTexts, true),
          messages: conversation,
          signal: input.signal,
        });
        return {
          text: sanitizeReply(text),
          route: {
            provider: "ollama",
            label: "OLLAMA LOCAL",
            model: settings.ollama.model || "qwen2.5:3b",
            offline: true,
            latencyMs: Date.now() - started,
          },
          fellBack: true,
        };
      } catch (error) {
        if (isAbortError(error) || input.signal?.aborted) throw error;
        reasons.push(friendlyErrorMessage(error));
      }
    }

    if (settings.localBrainReady) {
      throwIfAborted(input.signal);
      try {
        const result = await deps.callLocal({
          messages: [
            { role: "system", content: buildSystemPrompt(settings, memoryTexts, true) },
            ...conversation,
          ],
          temperature: 0.6,
          maxNewTokens: 260,
          signal: input.signal,
        });
        const clean = sanitizeReply(result.text);
        if (!clean) throw new Error("returned an empty response");
        return {
          text: clean,
          route: {
            provider: "local",
            label: "LOCAL BRAIN",
            model: LOCAL_BRAIN.label,
            offline: true,
            latencyMs: Date.now() - started,
            note: result.device === "webgpu" ? "WebGPU" : "WASM CPU",
          },
          fellBack: true,
        };
      } catch (error) {
        if (isAbortError(error) || input.signal?.aborted) throw error;
        reasons.push(`Local brain: ${friendlyErrorMessage(error)}`);
      }
    }

    const why = reasons.length > 0 ? ` (${reasons.slice(0, 3).join("; ")})` : "";
    const message = online
      ? `None of the online models could answer right now${why}, and the offline fallback is not ready. ` +
        "Add a free provider key in Settings → Intelligence, or download the offline brain in Settings → Offline."
      : "You're offline, and the offline fallback is not ready yet. " +
        "Connect once and download the offline brain in Settings → Offline so I can keep answering without a connection.";
    throw new OfflineUnavailableError(message, reasons);
  };
}

/** Removes reasoning wrappers some free models emit and trims stray whitespace. */
export function sanitizeReply(text: string): string {
  return text
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .replace(/^```(?:text|markdown)?\s*\n([\s\S]*?)\n```$/i, "$1")
    .trim();
}
