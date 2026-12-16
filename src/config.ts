import type { OnlineProviderId, Settings } from "./types";

export const APP_VERSION = "0.1.0";

export const STORAGE_KEYS = {
  settings: "jarvis.settings.v1",
  messages: "jarvis.messages.v1",
  memories: "jarvis.memories.v1",
  booted: "jarvis.booted.session",
} as const;

/** Tried in this order. Free relay is always last, and keyed providers only run when configured. */
export const ONLINE_PROVIDER_ORDER: OnlineProviderId[] = ["openrouter", "gemini", "groq", "pollinations"];

export const LOCAL_BRAIN = {
  model: "onnx-community/Qwen2.5-0.5B-Instruct",
  label: "Qwen2.5 · 0.5B",
  description: "Compact instruction model quantized for in-app inference. About 0.5 GB, downloaded once.",
} as const;

export const LOCAL_VOICE = {
  model: "onnx-community/whisper-tiny.en",
  label: "Whisper Tiny · English",
  description: "Push-to-talk speech recognition that works with no network. About 90 MB, downloaded once.",
} as const;

export const PROVIDER_META: Record<
  OnlineProviderId,
  {
    label: string;
    routeLabel: string;
    keyLabel: string;
    keyPlaceholder: string;
    keyUrl: string;
    requiresKey: boolean;
    modelHint: string;
  }
> = {
  openrouter: {
    label: "OpenRouter",
    routeLabel: "OPENROUTER",
    keyLabel: "OpenRouter API key",
    keyPlaceholder: "sk-or-v1-…",
    keyUrl: "https://openrouter.ai/keys",
    requiresKey: true,
    modelHint: "Use a model ending in :free. Models that do not reason by default (like Gemma 4) reply fastest.",
  },
  gemini: {
    label: "Google Gemini",
    routeLabel: "GEMINI",
    keyLabel: "Gemini API key",
    keyPlaceholder: "AIza…",
    keyUrl: "https://aistudio.google.com/apikey",
    requiresKey: true,
    modelHint: "A free API key from Google AI Studio includes a limited free tier.",
  },
  groq: {
    label: "Groq",
    routeLabel: "GROQ",
    keyLabel: "Groq API key",
    keyPlaceholder: "gsk_…",
    keyUrl: "https://console.groq.com/keys",
    requiresKey: true,
    modelHint: "Groq's free tier is fast and rate-limited. Model names can change.",
  },
  pollinations: {
    label: "Pollinations free relay",
    routeLabel: "FREE RELAY",
    keyLabel: "Relay API key (optional)",
    keyPlaceholder: "Optional — raises rate limits",
    keyUrl: "https://enter.pollinations.ai/",
    requiresKey: false,
    modelHint: "Works with no key at a shared rate limit. An optional key raises the limit.",
  },
};

export const DEFAULT_SETTINGS: Settings = {
  callSign: "sir",
  responseStyle: "balanced",
  persona: "jarvis",
  theme: "mark7",
  customAccent: "#59e2ff",
  customAccent2: "#ffbb5c",
  ttsEnabled: true,
  ttsVoiceURI: "",
  ttsRate: 1,
  wakeWordRequired: true,
  speechLang: "en-US",
  providers: {
    openrouter: {
      enabled: false,
      apiKey: "",
      model: "google/gemma-4-31b-it:free",
    },
    gemini: {
      enabled: false,
      apiKey: "",
      model: "gemini-2.5-flash",
    },
    groq: {
      enabled: false,
      apiKey: "",
      model: "llama-3.3-70b-versatile",
    },
    pollinations: {
      enabled: true,
      apiKey: "",
      model: "openai",
    },
  },
  ollama: {
    enabled: false,
    baseUrl: "http://127.0.0.1:11434",
    model: "qwen2.5:3b",
  },
  localBrainReady: false,
  localVoiceReady: false,
  reduceMotion: false,
};

export const FOLLOW_UP_WINDOW_MS = 30_000;
export const MAX_HISTORY_MESSAGES = 12;

export const STARTER_PROMPTS = [
  "What's the weather in Tokyo?",
  "Set a timer for 5 minutes",
  "Open GitHub",
  "Remember that I prefer short answers",
  "What can you do?",
] as const;
