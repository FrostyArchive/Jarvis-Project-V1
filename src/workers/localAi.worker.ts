import { env, pipeline } from "@huggingface/transformers";

type ChatMessage = { role: "system" | "user" | "assistant"; content: string };
type ProgressInfo = { status?: string; file?: string; name?: string; progress?: number; loaded?: number; total?: number };
type TextPipe = (messages: ChatMessage[], options: Record<string, unknown>) => Promise<Array<{ generated_text: string | ChatMessage[] }>>;
type VoicePipe = (
  audio: Float32Array,
  options?: Record<string, unknown>,
) => Promise<{ text?: string } | Array<{ text?: string }>>;

interface WorkerScope {
  postMessage: (message: unknown) => void;
  onmessage: ((event: MessageEvent) => void) | null;
  location: { origin: string };
  navigator: {
    gpu?: { requestAdapter: () => Promise<unknown> };
    hardwareConcurrency?: number;
  };
  crossOriginIsolated?: boolean;
}

interface WorkerRequest {
  id: number;
  type: "prepare-text" | "generate-text" | "prepare-voice" | "transcribe";
  payload: {
    model?: string;
    messages?: ChatMessage[];
    temperature?: number;
    maxNewTokens?: number;
    audioBuffer?: ArrayBuffer;
  };
}

const scope = self as unknown as WorkerScope;

// Everything is fetched locally or from the Hugging Face Hub and cached by the browser.
env.allowLocalModels = false;
env.useBrowserCache = true;

// Self-hosted ONNX Runtime files keep offline inference independent of any CDN.
const wasmBackend = env.backends.onnx.wasm;
if (wasmBackend) {
  const base = scope.location.origin;
  wasmBackend.wasmPaths = {
    wasm: `${base}/ort/ort-wasm-simd-threaded.asyncify.wasm`,
    mjs: `${base}/ort/ort-wasm-simd-threaded.asyncify.mjs`,
  };
}

let textPipe: TextPipe | null = null;
let textPipeDevice: "webgpu" | "wasm" | null = null;
let voicePipe: VoicePipe | null = null;

function post(id: number, type: "progress" | "result" | "error", data: Record<string, unknown>) {
  scope.postMessage({ id, type, ...data });
}

function progressReporter(id: number, kind: "text" | "voice") {
  return (info: ProgressInfo) => {
    if (!info || info.status !== "progress" || typeof info.progress !== "number") return;
    const file = (info.file ?? info.name ?? "model").split("/").pop() ?? "model";
    post(id, "progress", {
      event: {
        kind,
        phase: "download",
        progress: Math.max(0, Math.min(100, info.progress)),
        file,
      },
    });
  };
}

async function hasUsableWebGpu(): Promise<boolean> {
  try {
    const gpu = scope.navigator.gpu;
    if (!gpu) return false;
    const adapter = await gpu.requestAdapter();
    return !!adapter;
  } catch {
    return false;
  }
}

async function loadTextPipe(id: number, model: string): Promise<TextPipe> {
  if (textPipe) return textPipe;

  post(id, "progress", { event: { kind: "text", phase: "init", progress: null, message: "Checking acceleration…" } });
  const attempts: Array<{ device: "webgpu" | "wasm"; dtype: "q4f16" | "q4" }> = [];
  if (await hasUsableWebGpu()) attempts.push({ device: "webgpu", dtype: "q4f16" });
  attempts.push({ device: "wasm", dtype: "q4" });

  let lastError: unknown = null;
  for (const attempt of attempts) {
    try {
      if (attempt.device === "wasm" && lastError) {
        post(id, "progress", {
          event: { kind: "text", phase: "load", progress: null, message: "GPU route unavailable — switching to CPU mode…" },
        });
      }
      const pipe = await pipeline("text-generation", model, {
        device: attempt.device,
        dtype: attempt.dtype,
        progress_callback: progressReporter(id, "text"),
      });
      textPipe = pipe as unknown as TextPipe;
      textPipeDevice = attempt.device;
      return textPipe;
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError instanceof Error ? lastError : new Error("Could not load the local brain on this device.");
}

function extractGeneratedText(output: Array<{ generated_text: string | ChatMessage[] }>): string {
  const generated = output?.[0]?.generated_text;
  if (Array.isArray(generated)) {
    const last: unknown = generated[generated.length - 1];
    if (typeof last === "string") return last.trim();
    if (last && typeof last === "object" && "content" in last) {
      const content = (last as ChatMessage).content;
      return typeof content === "string" ? content.trim() : "";
    }
    return "";
  }
  return typeof generated === "string" ? generated.trim() : "";
}

async function ensureVoicePipe(id: number, model: string): Promise<VoicePipe> {
  if (voicePipe) return voicePipe;
  post(id, "progress", { event: { kind: "voice", phase: "init", progress: null, message: "Loading speech engine…" } });
  const pipe = await pipeline("automatic-speech-recognition", model, {
    device: "wasm",
    dtype: { encoder_model: "q8", decoder_model_merged: "q8" },
    progress_callback: progressReporter(id, "voice"),
  });
  voicePipe = pipe as unknown as VoicePipe;
  return voicePipe;
}

scope.onmessage = async (event: MessageEvent) => {
  const request = event.data as WorkerRequest;
  const { id, type, payload } = request;
  try {
    if (type === "prepare-text") {
      const pipe = await loadTextPipe(id, payload.model ?? "");
      void pipe;
      post(id, "progress", { event: { kind: "text", phase: "ready", progress: 100 } });
      post(id, "result", { result: { device: textPipeDevice } });
      return;
    }

    if (type === "generate-text") {
      const pipe = await loadTextPipe(id, payload.model ?? "");
      post(id, "progress", { event: { kind: "text", phase: "generate", progress: null } });
      const output = await pipe(payload.messages ?? [], {
        max_new_tokens: Math.max(32, Math.min(600, payload.maxNewTokens ?? 220)),
        do_sample: true,
        temperature: Math.max(0.1, Math.min(1.2, payload.temperature ?? 0.6)),
        top_p: 0.9,
        repetition_penalty: 1.08,
        return_full_text: false,
      });
      post(id, "result", { result: { text: extractGeneratedText(output), device: textPipeDevice ?? "wasm" } });
      return;
    }

    if (type === "prepare-voice") {
      await ensureVoicePipe(id, payload.model ?? "");
      post(id, "progress", { event: { kind: "voice", phase: "ready", progress: 100 } });
      post(id, "result", { result: { ready: true } });
      return;
    }

    if (type === "transcribe") {
      const pipe = await ensureVoicePipe(id, payload.model ?? "");
      if (!payload.audioBuffer || payload.audioBuffer.byteLength === 0) throw new Error("No audio was received.");
      const audio = new Float32Array(payload.audioBuffer);
      post(id, "progress", { event: { kind: "voice", phase: "transcribe", progress: null } });
      const output = await pipe(audio);
      const text = (Array.isArray(output) ? output[0]?.text : output?.text) ?? "";
      post(id, "result", { result: { text: String(text).trim() } });
      return;
    }

    throw new Error("Unknown local engine request.");
  } catch (error) {
    const raw = error instanceof Error ? error.message : String(error);
    post(id, "error", { message: raw.length > 500 ? `${raw.slice(0, 500)}…` : raw });
  }
};
