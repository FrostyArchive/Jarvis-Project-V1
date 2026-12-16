import { expect, test } from "vite-plus/test";
import { DEFAULT_SETTINGS } from "../config";
import type { ChatMessage, Settings } from "../types";
import { ProviderError } from "./providers";
import { createGenerateReply, OfflineUnavailableError, sanitizeReply, type GenerateInput, type RouterDeps } from "./router";

const conversation: ChatMessage[] = [
  { id: "m1", role: "user", content: "Hello there", at: 0 },
];

function settingsWith(patch: Partial<Settings> = {}): Settings {
  return {
    ...DEFAULT_SETTINGS,
    ...patch,
    providers: {
      openrouter: { ...DEFAULT_SETTINGS.providers.openrouter, ...(patch.providers?.openrouter ?? {}) },
      gemini: { ...DEFAULT_SETTINGS.providers.gemini, ...(patch.providers?.gemini ?? {}) },
      groq: { ...DEFAULT_SETTINGS.providers.groq, ...(patch.providers?.groq ?? {}) },
      pollinations: { ...DEFAULT_SETTINGS.providers.pollinations, ...(patch.providers?.pollinations ?? {}) },
    },
    ollama: { ...DEFAULT_SETTINGS.ollama, ...(patch.ollama ?? {}) },
  };
}

function makeDeps(overrides: Partial<RouterDeps> = {}): RouterDeps {
  return {
    probe: async () => ({ online: true, latencyMs: 12, checkedAt: 0 }),
    callOnline: async () => "stubbed online reply",
    callLocal: async () => ({ text: "stubbed local reply", device: "wasm" }),
    callOllama: async () => "stubbed ollama reply",
    ...overrides,
  };
}

function input(settings: Settings, patch: Partial<GenerateInput> = {}): GenerateInput {
  return { messages: conversation, settings, memories: [], ...patch };
}

test("online: uses the keyless relay first when no keys are configured", async () => {
  const reply = await createGenerateReply(makeDeps())(input(DEFAULT_SETTINGS));
  expect(reply.text).toBe("stubbed online reply");
  expect(reply.route.provider).toBe("pollinations");
  expect(reply.route.offline).toBe(false);
  expect(reply.fellBack).toBe(false);
});

test("online: tries keyed providers in order and falls through to the relay", async () => {
  const settings = settingsWith({ localBrainReady: true });
  settings.providers.openrouter = { enabled: true, apiKey: "key-a", model: "model-a" };
  settings.providers.groq = { enabled: true, apiKey: "key-b", model: "model-b" };
  expect(DEFAULT_SETTINGS.providers.openrouter.enabled).toBe(false);
  const calls: string[] = [];
  const deps = makeDeps({
    callOnline: async (call) => {
      calls.push(call.id);
      if (call.id === "pollinations") return "relay answered";
      throw new ProviderError(call.id, `${call.id} is rate limited`, 429);
    },
  });

  const reply = await createGenerateReply(deps)(input(settings));
  expect(calls).toEqual(["openrouter", "groq", "pollinations"]);
  expect(reply.text).toBe("relay answered");
  expect(reply.route.provider).toBe("pollinations");
  expect(reply.fellBack).toBe(false);
});

test("online: streams deltas from the provider", async () => {
  const deltas: string[] = [];
  const deps = makeDeps({
    callOnline: async (call) => {
      call.onDelta?.("Hel");
      call.onDelta?.("lo");
      return "Hello";
    },
  });
  const reply = await createGenerateReply(deps)(input(DEFAULT_SETTINGS, { onDelta: (delta) => deltas.push(delta) }));
  expect(deltas).toEqual(["Hel", "lo"]);
  expect(reply.text).toBe("Hello");
});

test("online failure falls back to Ollama when it is enabled", async () => {
  const settings = settingsWith({ ollama: { enabled: true, baseUrl: "http://127.0.0.1:11434", model: "qwen2.5:3b" } });
  let localCalled = false;
  const deps = makeDeps({
    callOnline: async () => {
      throw new ProviderError("pollinations", "relay cooling down", 402);
    },
    callLocal: async () => {
      localCalled = true;
      return { text: "local" };
    },
  });
  const reply = await createGenerateReply(deps)(input(settings));
  expect(reply.text).toBe("stubbed ollama reply");
  expect(reply.route.provider).toBe("ollama");
  expect(reply.route.label).toBe("OLLAMA LOCAL");
  expect(reply.route.offline).toBe(true);
  expect(reply.fellBack).toBe(true);
  expect(localCalled).toBe(false);
});

test("offline: probe result skips all online models and uses the built-in local brain", async () => {
  const settings = settingsWith({ localBrainReady: true });
  let onlineCalled = false;
  const deps = makeDeps({
    probe: async () => ({ online: false, latencyMs: null, checkedAt: 0 }),
    callOnline: async () => {
      onlineCalled = true;
      return "should not happen";
    },
    callLocal: async () => ({ text: "A local haiku.", device: "webgpu" }),
  });

  const reply = await createGenerateReply(deps)(input(settings));
  expect(onlineCalled).toBe(false);
  expect(reply.text).toBe("A local haiku.");
  expect(reply.route).toMatchObject({ provider: "local", label: "LOCAL BRAIN", offline: true, note: "WebGPU" });
  expect(reply.fellBack).toBe(true);
});

test("offline: Ollama failure falls through to the built-in local brain", async () => {
  const settings = settingsWith({
    localBrainReady: true,
    ollama: { enabled: true, baseUrl: "http://127.0.0.1:11434", model: "qwen2.5:3b" },
  });
  const deps = makeDeps({
    probe: async () => ({ online: false, latencyMs: null, checkedAt: 0 }),
    callOllama: async () => {
      throw new ProviderError("ollama", "Ollama is not running", 503);
    },
    callLocal: async () => ({ text: "fallback answer", device: "wasm" }),
  });
  const reply = await createGenerateReply(deps)(input(settings));
  expect(reply.route.provider).toBe("local");
  expect(reply.route.note).toBe("WASM CPU");
  expect(reply.text).toBe("fallback answer");
});

test("offline with no fallback ready explains what to do", async () => {
  const generate = createGenerateReply(makeDeps({ probe: async () => ({ online: false, latencyMs: null, checkedAt: 0 }) }));
  const error = await generate(input(DEFAULT_SETTINGS)).catch((caught: unknown) => caught);
  expect(error).toBeInstanceOf(OfflineUnavailableError);
  const offlineError = error as OfflineUnavailableError;
  expect(offlineError.message).toContain("You're offline, and the offline fallback is not ready yet.");
  expect(offlineError.reasons).toEqual(["No internet connection"]);
});

test("online failure with no fallback ready includes provider reasons", async () => {
  const deps = makeDeps({
    callOnline: async () => {
      throw new ProviderError("pollinations", "free relay limit reached (402)", 402);
    },
  });
  const error = await createGenerateReply(deps)(input(DEFAULT_SETTINGS)).catch((caught: unknown) => caught);
  expect(error).toBeInstanceOf(OfflineUnavailableError);
  const offlineError = error as OfflineUnavailableError;
  expect(offlineError.message).toContain("None of the online models could answer right now");
  expect(offlineError.message).toContain("free relay limit reached (402)");
  expect(offlineError.reasons).toEqual(["free relay limit reached (402)"]);
});

test("an empty local-brain reply counts as a failure", async () => {
  const settings = settingsWith({ localBrainReady: true });
  const deps = makeDeps({
    probe: async () => ({ online: false, latencyMs: null, checkedAt: 0 }),
    callLocal: async () => ({ text: "   " }),
  });
  const error = await createGenerateReply(deps)(input(settings)).catch((caught: unknown) => caught);
  expect(error).toBeInstanceOf(OfflineUnavailableError);
  expect((error as OfflineUnavailableError).reasons).toContain("Local brain: returned an empty response");
});

test("an interrupted stream is reported instead of silently retried", async () => {
  const deps = makeDeps({
    callOnline: async (call) => {
      call.onDelta?.("partial");
      throw new ProviderError("pollinations", "connection reset");
    },
  });
  await expect(createGenerateReply(deps)(input(DEFAULT_SETTINGS))).rejects.toThrow(/interrupted\. connection reset/);
});

test("an aborted request rejects with AbortError and does not fall back", async () => {
  const controller = new AbortController();
  controller.abort();
  let onlineCalled = false;
  const deps = makeDeps({
    callOnline: async () => {
      onlineCalled = true;
      return "late";
    },
  });
  await expect(
    createGenerateReply(deps)(input(settingsWith({ localBrainReady: true }), { signal: controller.signal })),
  ).rejects.toMatchObject({ name: "AbortError" });
  expect(onlineCalled).toBe(false);
});

test("sanitizeReply strips reasoning wrappers and code fences", () => {
  expect(sanitizeReply("  hello  ")).toBe("hello");
  const openTag = "<" + "think" + ">";
  const closeTag = "<" + "/" + "think" + ">";
  expect(sanitizeReply(`${openTag}private reasoning${closeTag}final answer`)).toBe("final answer");
  expect(sanitizeReply(`${openTag}unfinished reasoning`)).toContain("unfinished reasoning");
  expect(sanitizeReply("```markdown\n# Title\nBody\n```")).toBe("# Title\nBody");
  expect(sanitizeReply("```js\nconst a = 1;\n```")).toBe("```js\nconst a = 1;\n```");
});
