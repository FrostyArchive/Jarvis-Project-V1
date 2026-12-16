import { expect, test } from "vite-plus/test";
import { DEFAULT_SETTINGS } from "../config";
import type { OnlineProviderId } from "../types";
import {
  buildOpenAICompatibleBody,
  buildSystemPrompt,
  callOnlineProvider,
  ProviderError,
  type OnlineCallInput,
} from "./providers";

function makeInput(patch: Partial<OnlineCallInput> = {}): OnlineCallInput {
  return {
    id: "openrouter" as OnlineProviderId,
    apiKey: "test-key",
    model: "google/gemma-4-31b-it:free",
    system: "You are JARVIS.",
    messages: [{ role: "user", content: "Why is the sky blue?" }],
    temperature: 0.7,
    maxTokens: 350,
    ...patch,
  };
}

interface Captured {
  url: string;
  init: RequestInit;
  body: Record<string, unknown>;
}

async function withFetch(
  respond: (captured: Captured) => Response,
  run: (captured: Captured[]) => Promise<void>,
): Promise<void> {
  const original = globalThis.fetch;
  const captured: Captured[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const entry: Captured = {
      url: String(input),
      init,
      body: init.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {},
    };
    captured.push(entry);
    return respond(entry);
  }) as typeof fetch;
  try {
    await run(captured);
  } finally {
    globalThis.fetch = original;
  }
}

const sse = (events: unknown[]) =>
  new Response(events.map((event) => `data: ${typeof event === "string" ? event : JSON.stringify(event)}\n\n`).join(""), {
    status: 200,
    headers: { "content-type": "text/event-stream" },
  });

test("OpenRouter requests turn reasoning off, pad the token budget and stream", () => {
  const body = buildOpenAICompatibleBody(makeInput());
  expect(body.stream).toBe(true);
  expect(body.reasoning).toEqual({ enabled: false });
  expect(body.max_tokens).toBe(862);
  expect(body.model).toBe("google/gemma-4-31b-it:free");
  expect(body.messages).toEqual([
    { role: "system", content: "You are JARVIS." },
    { role: "user", content: "Why is the sky blue?" },
  ]);
});

test("the public relay is called as a plain JSON request without the private flag", () => {
  const body = buildOpenAICompatibleBody(makeInput({ id: "pollinations", apiKey: "", model: "openai" }));
  expect(body.stream).toBe(false);
  expect("private" in body).toBe(false);
  expect("reasoning" in body).toBe(false);
  expect(body.max_tokens).toBe(350);
});

test("Groq keeps its own token budget and stream setting", () => {
  const body = buildOpenAICompatibleBody(makeInput({ id: "groq", model: "llama-3.3-70b-versatile" }));
  expect(body.stream).toBe(true);
  expect("reasoning" in body).toBe(false);
  expect(body.max_tokens).toBe(350);
});

test("callOnlineProvider streams an OpenRouter reply through the SSE parser", async () => {
  await withFetch(
    () =>
      sse([
        { choices: [{ delta: { reasoning: "thinking quietly" } }] },
        { choices: [{ delta: { content: "Rayleigh " } }] },
        { choices: [{ delta: { content: "scattering." }, finish_reason: "stop" }] },
        "[DONE]",
      ]),
    async (captured) => {
      const deltas: string[] = [];
      const text = await callOnlineProvider(makeInput({ onDelta: (delta) => deltas.push(delta) }));
      expect(text).toBe("Rayleigh scattering.");
      expect(deltas).toEqual(["Rayleigh ", "scattering."]);
      expect(captured[0].url).toBe("https://openrouter.ai/api/v1/chat/completions");
      expect((captured[0].init.headers as Record<string, string>).Authorization).toBe("Bearer test-key");
    },
  );
});

test("a reasoning-only OpenRouter reply explains what happened instead of saying empty", async () => {
  await withFetch(
    () =>
      sse([
        { choices: [{ delta: { reasoning: "Long chain of thought…" } }] },
        { choices: [{ delta: { content: "" }, finish_reason: "length" }] },
        "[DONE]",
      ]),
    async () => {
      const error = await callOnlineProvider(makeInput()).catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(ProviderError);
      expect((error as ProviderError).message).toMatch(/spent its whole reply on internal reasoning/);
      expect((error as ProviderError).message).toContain("google/gemma-4-31b-it:free");
    },
  );
});

test("an error event inside the stream is surfaced", async () => {
  await withFetch(
    () => sse([{ error: { message: "Provider returned an error", code: 502 } }]),
    async () => {
      const error = await callOnlineProvider(makeInput()).catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(ProviderError);
      expect((error as ProviderError).message).toContain("Provider returned an error");
    },
  );
});

test("a JSON error body sent with HTTP 200 is surfaced", async () => {
  await withFetch(
    () =>
      new Response(JSON.stringify({ error: { message: "Rate limit exceeded" } }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    async () => {
      const error = await callOnlineProvider(makeInput()).catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(ProviderError);
      expect((error as ProviderError).message).toContain("Rate limit exceeded");
    },
  );
});

test("the relay's plain JSON reply is returned without an Authorization header", async () => {
  await withFetch(
    () =>
      new Response(
        JSON.stringify({ choices: [{ message: { role: "assistant", content: "Ready, sir." }, finish_reason: "stop" }] }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    async (captured) => {
      const text = await callOnlineProvider(makeInput({ id: "pollinations", apiKey: "", model: "openai" }));
      expect(text).toBe("Ready, sir.");
      expect(captured[0].url).toBe("https://text.pollinations.ai/openai");
      expect((captured[0].init.headers as Record<string, string>).Authorization).toBeUndefined();
      expect(captured[0].body.stream).toBe(false);
    },
  );
});

test("HTTP errors are translated into friendly provider messages", async () => {
  await withFetch(
    () =>
      new Response(JSON.stringify({ error: { message: "No auth credentials found" } }), {
        status: 401,
        headers: { "content-type": "application/json" },
      }),
    async () => {
      const error = await callOnlineProvider(makeInput()).catch((caught: unknown) => caught);
      expect((error as ProviderError).message).toBe("OpenRouter API key rejected");
      expect((error as ProviderError).status).toBe(401);
    },
  );
});

test("buildSystemPrompt follows the selected persona and keeps the honesty rules", () => {
  const jarvis = buildSystemPrompt(DEFAULT_SETTINGS, []);
  expect(jarvis).toContain("You are J.A.R.V.I.S.");
  expect(jarvis).toContain('Address the user as "sir".');
  expect(jarvis).toContain("Be accurate and honest.");

  const friday = buildSystemPrompt({ ...DEFAULT_SETTINGS, persona: "friday" }, []);
  expect(friday).toContain("You are F.R.I.D.A.Y.");
  expect(friday).not.toContain("J.A.R.V.I.S.");

  const ultron = buildSystemPrompt({ ...DEFAULT_SETTINGS, persona: "ultron" }, []);
  expect(ultron).toContain("You are ULTRON");
  expect(ultron).not.toContain("J.A.R.V.I.S.");
  expect(ultron).toContain("never threaten, insult or demean the user");
  expect(ultron).toContain("Be accurate and honest.");

  const edith = buildSystemPrompt({ ...DEFAULT_SETTINGS, persona: "edith" }, []);
  expect(edith).toContain("You are E.D.I.T.H.");
  expect(edith).toContain("Be accurate and honest.");
});
