export type OnlineProviderId = "openrouter" | "gemini" | "groq" | "pollinations";
export type ProviderId = OnlineProviderId | "local" | "ollama" | "skill";

export type ResponseStyle = "concise" | "balanced" | "detailed";

/** Assistant identity. Changes branding, wake word, small talk and the system prompt. */
export type PersonaId = "jarvis" | "friday" | "ultron" | "edith";

/** Built-in HUD palettes, plus "custom" for user-picked accent colours. */
export type ThemePresetId = "mark7" | "friday" | "ultron" | "edith";
export type ThemeId = ThemePresetId | "custom";

export interface ProviderConfig {
  enabled: boolean;
  apiKey: string;
  model: string;
}

export interface Settings {
  callSign: string;
  responseStyle: ResponseStyle;
  persona: PersonaId;
  theme: ThemeId;
  /** Primary accent (hex) used when theme is "custom". */
  customAccent: string;
  /** Secondary accent (hex) used when theme is "custom". */
  customAccent2: string;
  ttsEnabled: boolean;
  ttsVoiceURI: string;
  ttsRate: number;
  wakeWordRequired: boolean;
  speechLang: string;
  providers: Record<OnlineProviderId, ProviderConfig>;
  ollama: {
    enabled: boolean;
    baseUrl: string;
    model: string;
  };
  localBrainReady: boolean;
  localVoiceReady: boolean;
  reduceMotion: boolean;
}

export interface RouteInfo {
  provider: ProviderId;
  /** Short uppercase label shown in the HUD, e.g. "FREE RELAY" or "LOCAL BRAIN". */
  label: string;
  model: string;
  offline: boolean;
  latencyMs?: number;
  note?: string;
}

export type MessageStatus = "streaming" | "done" | "error" | "stopped";

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  at: number;
  route?: RouteInfo;
  status?: MessageStatus;
}

export interface MemoryItem {
  id: string;
  text: string;
  at: number;
}

export interface Connectivity {
  online: boolean;
  latencyMs: number | null;
  checkedAt: number;
}

export type CoreState = "idle" | "listening" | "thinking" | "speaking" | "error";

export interface LocalProgressEvent {
  kind: "text" | "voice";
  phase: "init" | "download" | "load" | "generate" | "transcribe" | "ready";
  progress: number | null;
  file?: string;
  message?: string;
}

export interface GenerateResult {
  text: string;
  route: RouteInfo;
  /** True when the reply came from a local engine because online routes were unavailable. */
  fellBack: boolean;
}

export interface LocalJob {
  status: "idle" | "running" | "error";
  progress: number | null;
  file?: string;
  message?: string;
}

export interface StorageUsage {
  usage: number;
  quota: number;
}

export type SettingsTab = "interface" | "intelligence" | "offline" | "voice" | "data";

export interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
}
