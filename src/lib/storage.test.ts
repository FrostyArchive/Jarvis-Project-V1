import { beforeEach, expect, test } from "vite-plus/test";
import { DEFAULT_SETTINGS, STORAGE_KEYS } from "../config";
import { loadSettings, saveSettings } from "./storage";

function installStorage(initial: Record<string, string> = {}) {
  const store = new Map(Object.entries(initial));
  const mock = {
    get length() {
      return store.size;
    },
    clear: () => store.clear(),
    getItem: (key: string) => store.get(key) ?? null,
    key: (index: number) => [...store.keys()][index] ?? null,
    removeItem: (key: string) => void store.delete(key),
    setItem: (key: string, value: string) => void store.set(key, String(value)),
  };
  Object.defineProperty(globalThis, "localStorage", { value: mock, configurable: true, writable: true });
  return store;
}

beforeEach(() => {
  installStorage();
});

test("loadSettings falls back to defaults when nothing is stored", () => {
  expect(loadSettings()).toEqual(DEFAULT_SETTINGS);
});

test("loadSettings survives corrupt JSON", () => {
  installStorage({ [STORAGE_KEYS.settings]: "{not json" });
  expect(loadSettings()).toEqual(DEFAULT_SETTINGS);
});

test("loadSettings merges partial nested settings with defaults", () => {
  installStorage({
    [STORAGE_KEYS.settings]: JSON.stringify({
      callSign: "Tony",
      providers: { openrouter: { enabled: true, apiKey: "test-key" } },
      ollama: { model: "llama3.2:3b" },
    }),
  });
  const settings = loadSettings();
  expect(settings.callSign).toBe("Tony");
  expect(settings.providers.openrouter).toEqual({
    enabled: true,
    apiKey: "test-key",
    model: DEFAULT_SETTINGS.providers.openrouter.model,
  });
  expect(settings.providers.pollinations).toEqual(DEFAULT_SETTINGS.providers.pollinations);
  expect(settings.ollama).toEqual({ ...DEFAULT_SETTINGS.ollama, model: "llama3.2:3b" });
  expect(settings.ttsEnabled).toBe(DEFAULT_SETTINGS.ttsEnabled);
  // Settings saved before personas and themes existed start on JARVIS + Mark VII.
  expect(settings.persona).toBe("jarvis");
  expect(settings.theme).toBe("mark7");
  expect(settings.customAccent).toBe(DEFAULT_SETTINGS.customAccent);
  expect(settings.customAccent2).toBe(DEFAULT_SETTINGS.customAccent2);
});

test("loadSettings keeps a valid persona, theme and custom colours", () => {
  installStorage({
    [STORAGE_KEYS.settings]: JSON.stringify({
      persona: "ultron",
      theme: "custom",
      customAccent: "#12AB34",
      customAccent2: "#FF0088",
    }),
  });
  const settings = loadSettings();
  expect(settings.persona).toBe("ultron");
  expect(settings.theme).toBe("custom");
  expect(settings.customAccent).toBe("#12ab34");
  expect(settings.customAccent2).toBe("#ff0088");
});

test("loadSettings replaces invalid persona, theme and colour values with defaults", () => {
  installStorage({
    [STORAGE_KEYS.settings]: JSON.stringify({
      persona: "hal9000",
      theme: "neon",
      customAccent: "not-a-colour",
      customAccent2: 42,
    }),
  });
  const settings = loadSettings();
  expect(settings.persona).toBe("jarvis");
  expect(settings.theme).toBe("mark7");
  expect(settings.customAccent).toBe(DEFAULT_SETTINGS.customAccent);
  expect(settings.customAccent2).toBe(DEFAULT_SETTINGS.customAccent2);
});

test("saveSettings round-trips through loadSettings", () => {
  const custom = { ...DEFAULT_SETTINGS, callSign: "Friday", localBrainReady: true, ttsRate: 1.2 };
  saveSettings(custom);
  expect(loadSettings()).toEqual(custom);
});
