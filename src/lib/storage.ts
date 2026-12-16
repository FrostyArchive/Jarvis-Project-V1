import { DEFAULT_SETTINGS, ONLINE_PROVIDER_ORDER, STORAGE_KEYS } from "../config";
import type { ChatMessage, MemoryItem, OnlineProviderId, Settings } from "../types";
import { isPersonaId } from "./personas";
import { isThemeId, normalizeHexColor } from "./theme";

function readJSON<T>(key: string, fallback: T): T {
  if (typeof localStorage === "undefined") return fallback;
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeJSON(key: string, value: unknown): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage can be full or blocked in private mode; the app still works for this session.
  }
}

export function createId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `id-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function loadSettings(): Settings {
  const raw = readJSON<Partial<Settings>>(STORAGE_KEYS.settings, {});
  const rawProviders = (raw.providers ?? {}) as Partial<Record<OnlineProviderId, Partial<Settings["providers"][OnlineProviderId]>>>;
  const providers = { ...DEFAULT_SETTINGS.providers };

  for (const id of ONLINE_PROVIDER_ORDER) {
    providers[id] = { ...DEFAULT_SETTINGS.providers[id], ...(rawProviders[id] ?? {}) };
  }

  // Settings saved by older builds have no persona/theme fields; invalid values fall back too.
  const persona = isPersonaId(raw.persona) ? raw.persona : DEFAULT_SETTINGS.persona;
  const theme = isThemeId(raw.theme) ? raw.theme : DEFAULT_SETTINGS.theme;
  const customAccent =
    (typeof raw.customAccent === "string" && normalizeHexColor(raw.customAccent)) || DEFAULT_SETTINGS.customAccent;
  const customAccent2 =
    (typeof raw.customAccent2 === "string" && normalizeHexColor(raw.customAccent2)) || DEFAULT_SETTINGS.customAccent2;

  return {
    ...DEFAULT_SETTINGS,
    ...raw,
    persona,
    theme,
    customAccent,
    customAccent2,
    providers,
    ollama: { ...DEFAULT_SETTINGS.ollama, ...(raw.ollama ?? {}) },
  };
}

export function saveSettings(settings: Settings): void {
  writeJSON(STORAGE_KEYS.settings, settings);
}

export function loadMessages(): ChatMessage[] {
  const raw = readJSON<unknown>(STORAGE_KEYS.messages, []);
  if (!Array.isArray(raw)) return [];
  return raw
    .filter(
      (item): item is ChatMessage =>
        !!item &&
        typeof item === "object" &&
        typeof (item as ChatMessage).id === "string" &&
        ((item as ChatMessage).role === "user" || (item as ChatMessage).role === "assistant") &&
        typeof (item as ChatMessage).content === "string" &&
        typeof (item as ChatMessage).at === "number",
    )
    .slice(-80)
    .map((message) => (message.status === "streaming" ? { ...message, status: "stopped" as const } : message));
}

export function saveMessages(messages: ChatMessage[]): void {
  writeJSON(STORAGE_KEYS.messages, messages.slice(-80));
}

export function loadMemories(): MemoryItem[] {
  const raw = readJSON<unknown>(STORAGE_KEYS.memories, []);
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (item): item is MemoryItem =>
      !!item &&
      typeof item === "object" &&
      typeof (item as MemoryItem).id === "string" &&
      typeof (item as MemoryItem).text === "string" &&
      typeof (item as MemoryItem).at === "number",
  );
}

export function saveMemories(memories: MemoryItem[]): void {
  writeJSON(STORAGE_KEYS.memories, memories);
}
