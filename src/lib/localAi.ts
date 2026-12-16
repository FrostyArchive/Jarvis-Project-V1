import { LOCAL_BRAIN, LOCAL_VOICE } from "../config";
import type { LocalProgressEvent } from "../types";

export type LocalProgressHandler = (event: LocalProgressEvent) => void;

interface LocalMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

interface PendingRequest {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  onEvent?: LocalProgressHandler;
}

let worker: Worker | null = null;
let nextId = 1;
let epoch = 0;
let chain: Promise<void> = Promise.resolve();
const pending = new Map<number, PendingRequest>();

function rejectAll(message: string): void {
  for (const request of pending.values()) request.reject(new Error(message));
  pending.clear();
}

function getWorker(): Worker {
  if (worker) return worker;
  worker = new Worker(new URL("../workers/localAi.worker.ts", import.meta.url), { type: "module" });
  worker.onmessage = (event: MessageEvent) => {
    const data = event.data as {
      id: number;
      type: "progress" | "result" | "error";
      event?: LocalProgressEvent;
      result?: unknown;
      message?: string;
    };
    const request = pending.get(data.id);
    if (!request) return;
    if (data.type === "progress") {
      if (data.event) request.onEvent?.(data.event);
      return;
    }
    pending.delete(data.id);
    if (data.type === "result") request.resolve(data.result);
    else request.reject(new Error(data.message ?? "Local engine error"));
  };
  worker.onerror = (event) => {
    rejectAll(event.message || "Local engine crashed. It will restart on the next request.");
    worker?.terminate();
    worker = null;
  };
  return worker;
}

function rawRequest<T>(
  type: "prepare-text" | "generate-text" | "prepare-voice" | "transcribe",
  payload: Record<string, unknown>,
  onEvent?: LocalProgressHandler,
  transfer?: Transferable[],
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve: resolve as (value: unknown) => void, reject, onEvent });
    getWorker().postMessage({ id, type, payload }, transfer ?? []);
  });
}

function enqueue<T>(run: () => Promise<T>): Promise<T> {
  const myEpoch = epoch;
  const result = chain.then(() => {
    if (myEpoch !== epoch) throw new Error("Local engine request was cancelled.");
    return run();
  });
  chain = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}

export function isLocalEngineSupported(): boolean {
  return typeof Worker !== "undefined";
}

export function prepareLocalBrain(onEvent?: LocalProgressHandler): Promise<{ device?: string }> {
  return enqueue(() => rawRequest<{ device?: string }>("prepare-text", { model: LOCAL_BRAIN.model }, onEvent));
}

export function generateLocalBrain(input: {
  messages: LocalMessage[];
  temperature?: number;
  maxNewTokens?: number;
  signal?: AbortSignal;
  onEvent?: LocalProgressHandler;
}): Promise<{ text: string; device?: string }> {
  if (input.signal?.aborted) return Promise.reject(new DOMException("The operation was aborted.", "AbortError"));
  return enqueue(() =>
    rawRequest<{ text: string; device?: string }>(
      "generate-text",
      {
        model: LOCAL_BRAIN.model,
        messages: input.messages,
        temperature: input.temperature,
        maxNewTokens: input.maxNewTokens,
      },
      input.onEvent,
    ),
  );
}

export function prepareLocalVoice(onEvent?: LocalProgressHandler): Promise<{ ready: boolean }> {
  return enqueue(() => rawRequest<{ ready: boolean }>("prepare-voice", { model: LOCAL_VOICE.model }, onEvent));
}

export async function transcribeLocal(audio: Float32Array, onEvent?: LocalProgressHandler): Promise<string> {
  const copy = new Float32Array(audio);
  const result = await enqueue(() =>
    rawRequest<{ text: string }>("transcribe", { model: LOCAL_VOICE.model, audioBuffer: copy.buffer }, onEvent, [copy.buffer]),
  );
  return result.text;
}

/** Stops the worker (including an in-flight model download or generation) and rejects pending work. */
export function cancelLocalWork(): void {
  epoch += 1;
  if (worker) {
    worker.terminate();
    worker = null;
  }
  rejectAll("Local engine request was cancelled.");
  chain = Promise.resolve();
}
