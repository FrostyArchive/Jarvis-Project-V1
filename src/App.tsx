import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUp,
  AudioLines,
  Brain,
  CircleStop,
  Cpu,
  ExternalLink,
  Globe,
  HardDriveDownload,
  KeyRound,
  LoaderCircle,
  Mic,
  Power,
  Send,
  ShieldCheck,
  Sparkles,
  Timer,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
} from "lucide-react";
import type { InstallPromptEvent, LocalJob, LocalProgressEvent, Settings, SettingsTab } from "./types";
import {
  DEFAULT_SETTINGS,
  FOLLOW_UP_WINDOW_MS,
  LOCAL_BRAIN,
  LOCAL_VOICE,
  STORAGE_KEYS,
  STARTER_PROMPTS,
} from "./config";
import {
  createId,
  loadMemories,
  loadMessages,
  loadSettings,
  saveMemories,
  saveMessages,
  saveSettings,
} from "./lib/storage";
import { isBrowserOffline, probeInternet } from "./lib/connectivity";
import { callOllama, callOnlineProvider, onlineProviderChain, providerModel } from "./lib/providers";
import { createGenerateReply, friendlyErrorMessage, OfflineUnavailableError, type RouterDeps } from "./lib/router";
import { runLocalSkill } from "./lib/skills";
import { extractWakeCommand, personaFor } from "./lib/personas";
import { applyTheme } from "./lib/theme";
import {
  cancelLocalWork,
  generateLocalBrain,
  isLocalEngineSupported,
  prepareLocalBrain,
  prepareLocalVoice,
  transcribeLocal,
} from "./lib/localAi";
import { startRecording, type ActiveRecording } from "./lib/audio";
import { isSpeechSynthesisSupported, speakText, stopSpeaking } from "./lib/speech";
import { isStandaloneDisplay, normalizeExternalUrl, openExternal } from "./lib/native";
import { useSpeechRecognition } from "./hooks/useSpeechRecognition";
import { useSpeechVoices } from "./hooks/useSpeechVoices";
import { BootScreen } from "./components/BootScreen";
import { TopBar } from "./components/TopBar";
import { StatusBar } from "./components/StatusBar";
import { NeuralCore } from "./components/NeuralCore";
import { ConversationPanel } from "./components/ConversationPanel";
import { SettingsModal } from "./components/SettingsModal";
import { PanelHeader } from "./components/PanelHeader";
import type { ChatMessage, CoreState, MemoryItem, OnlineProviderId, PersonaId, RouteInfo } from "./types";

const EMPTY_JOB: LocalJob = { status: "idle", progress: null };
type PttStatus = "idle" | "starting" | "recording" | "transcribing";

const routerDeps: RouterDeps = {
  probe: probeInternet,
  callOnline: callOnlineProvider,
  callLocal: generateLocalBrain,
  callOllama,
};
const generateReply = createGenerateReply(routerDeps);

const QUICK_COMMAND_ICONS: Record<string, typeof Sparkles> = {
  "What's the weather in Tokyo?": Globe,
  "Set a timer for 5 minutes": Timer,
  "Open GitHub": ExternalLink,
  "Remember that I prefer short answers": KeyRound,
  "What can you do?": Sparkles,
};

function wasBootedThisSession(): boolean {
  try {
    return sessionStorage.getItem(STORAGE_KEYS.booted) === "1";
  } catch {
    return false;
  }
}

function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function onlineLabel(id: OnlineProviderId): string {
  if (id === "openrouter") return "OPENROUTER";
  if (id === "gemini") return "GEMINI";
  if (id === "groq") return "GROQ";
  return "FREE RELAY";
}

export default function App() {
  const [settings, setSettings] = useState<Settings>(() => loadSettings());
  const [messages, setMessages] = useState<ChatMessage[]>(() => loadMessages());
  const [memories, setMemories] = useState<MemoryItem[]>(() => loadMemories());
  const [booted, setBooted] = useState(wasBootedThisSession);
  const [online, setOnline] = useState(() => !isBrowserOffline());
  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  const [coreState, setCoreState] = useState<CoreState>("idle");
  const [lastError, setLastError] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [micOn, setMicOn] = useState(false);
  const [interim, setInterim] = useState("");
  const [pttStatus, setPttStatus] = useState<PttStatus>("idle");
  const [coreLevel, setCoreLevel] = useState(0);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>("intelligence");
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const installed = useMemo(() => isStandaloneDisplay(), []);
  const persona = personaFor(settings.persona);

  const [localJobs, setLocalJobs] = useState<{ text: LocalJob; voice: LocalJob }>({ text: EMPTY_JOB, voice: EMPTY_JOB });
  const [storage, setStorage] = useState<{ usage: number; quota: number } | null>(null);
  const [canInstall, setCanInstall] = useState(false);
  const installPromptRef = useRef<InstallPromptEvent | null>(null);

  const settingsRef = useRef(settings);
  const messagesRef = useRef(messages);
  const memoriesRef = useRef(memories);
  const micOnRef = useRef(micOn);
  const busyRef = useRef(false);
  const onlineRef = useRef(online);
  const recordingRef = useRef<ActiveRecording | null>(null);
  const pttPressedRef = useRef(false);
  const pttStatusRef = useRef<PttStatus>(pttStatus);
  const abortRef = useRef<AbortController | null>(null);
  const speakRef = useRef<{ cancel: () => void } | null>(null);
  const speakTokenRef = useRef(0);
  const followUpUntilRef = useRef(0);
  const clearedRef = useRef(false);
  const timersRef = useRef<Set<number>>(new Set());

  settingsRef.current = settings;
  messagesRef.current = messages;
  memoriesRef.current = memories;
  micOnRef.current = micOn;
  onlineRef.current = online;
  pttStatusRef.current = pttStatus;

  const reduceMotion = settings.reduceMotion || prefersReducedMotion();

  /* ------------------------------ Persistence ------------------------------ */

  useEffect(() => saveSettings(settings), [settings]);
  useEffect(() => saveMessages(messages), [messages]);
  useEffect(() => saveMemories(memories), [memories]);

  /* ------------------------------ Theme & persona ------------------------------ */

  // Every HUD colour is a CSS variable, so applying the palette is a handful of inline properties.
  useLayoutEffect(() => {
    applyTheme(settings.theme, settings.customAccent, settings.customAccent2);
  }, [settings.theme, settings.customAccent, settings.customAccent2]);

  useEffect(() => {
    document.title = `${persona.displayName} — Personal AI`;
  }, [persona.displayName]);

  /* ------------------------------ Connectivity ------------------------------ */

  useEffect(() => {
    let disposed = false;
    const check = async () => {
      if (isBrowserOffline()) {
        if (!disposed) {
          setOnline(false);
          setLatencyMs(null);
        }
        return;
      }
      const result = await probeInternet();
      if (!disposed) {
        setOnline(result.online);
        setLatencyMs(result.latencyMs);
      }
    };
    void check();
    const timer = window.setInterval(() => void check(), 25_000);
    const goOffline = () => {
      setOnline(false);
      setLatencyMs(null);
    };
    const goOnline = () => void check();
    window.addEventListener("online", goOnline);
    window.addEventListener("offline", goOffline);
    return () => {
      disposed = true;
      window.clearInterval(timer);
      window.removeEventListener("online", goOnline);
      window.removeEventListener("offline", goOffline);
    };
  }, []);

  /* ------------------------------ Install prompt ------------------------------ */

  useEffect(() => {
    const onBeforeInstall = (event: Event) => {
      event.preventDefault();
      installPromptRef.current = event as InstallPromptEvent;
      setCanInstall(true);
    };
    const onInstalled = () => {
      installPromptRef.current = null;
      setCanInstall(false);
    };
    window.addEventListener("beforeinstallprompt", onBeforeInstall);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onBeforeInstall);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  const handleInstall = async () => {
    const prompt = installPromptRef.current;
    if (!prompt) return;
    try {
      await prompt.prompt();
      await prompt.userChoice;
    } finally {
      installPromptRef.current = null;
      setCanInstall(false);
    }
  };

  /* ------------------------------ Storage estimate ------------------------------ */

  const refreshStorage = useCallback(async () => {
    if (typeof navigator === "undefined" || !navigator.storage?.estimate) return;
    try {
      const estimate = await navigator.storage.estimate();
      setStorage({ usage: estimate.usage ?? 0, quota: estimate.quota ?? 0 });
    } catch {
      setStorage(null);
    }
  }, []);

  useEffect(() => {
    if (settingsOpen) void refreshStorage();
  }, [settingsOpen, refreshStorage]);

  /* ------------------------------ Cleanup on unmount ------------------------------ */

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      timers.forEach((timer) => {
        window.clearTimeout(timer);
        window.clearInterval(timer);
      });
      abortRef.current?.abort();
      speakRef.current?.cancel();
      recordingRef.current?.cancel();
      stopSpeaking();
      cancelLocalWork();
    };
  }, []);

  /* ------------------------------ Offline packs ------------------------------ */

  const updatePttStatus = useCallback((next: PttStatus) => {
    pttStatusRef.current = next;
    setPttStatus(next);
  }, []);

  const runLocalJob = useCallback(
    async (kind: "text" | "voice") => {
      const setJob = (patch: Partial<LocalJob>) =>
        setLocalJobs((prev) => ({ ...prev, [kind]: { ...prev[kind], ...patch } }));
      setJob({ status: "running", progress: null, file: undefined, message: "Warming up local engine…" });

      const onEvent = (event: LocalProgressEvent) => {
        if (event.kind !== kind) return;
        if (event.phase === "download") {
          setJob({ status: "running", progress: event.progress ?? null, file: event.file, message: undefined });
        } else if (event.phase === "init" || event.phase === "load") {
          setJob({ status: "running", progress: null, file: undefined, message: event.message });
        } else if (event.phase === "ready") {
          setJob({ status: "running", progress: 100, file: undefined, message: "Finalising…" });
        }
      };

      try {
        if (kind === "text") await prepareLocalBrain(onEvent);
        else await prepareLocalVoice(onEvent);
        setJob({ status: "idle", progress: 100, file: undefined, message: undefined });
        setSettings((prev) =>
          kind === "text" ? { ...prev, localBrainReady: true } : { ...prev, localVoiceReady: true },
        );
        void refreshStorage();
      } catch (error) {
        const raw = error instanceof Error ? error.message : "";
        if (/cancelled/i.test(raw)) {
          setJob({ status: "idle", progress: null, file: undefined, message: undefined });
          return;
        }
        const friendly = /fetch|network|Failed to fetch|dynamically imported/i.test(raw)
          ? "Download failed. Check your internet connection and free storage, then try again."
          : raw || "Preparation failed.";
        setJob({ status: "error", progress: null, file: undefined, message: friendly });
      }
    },
    [refreshStorage],
  );

  const downloadBrain = useCallback(() => {
    if (!isLocalEngineSupported()) return;
    cancelLocalWork();
    setLocalJobs({ text: { status: "running", progress: null, message: "Warming up local engine…" }, voice: EMPTY_JOB });
    void runLocalJob("text");
  }, [runLocalJob]);

  const downloadVoice = useCallback(() => {
    if (!isLocalEngineSupported()) return;
    cancelLocalWork();
    setLocalJobs({ text: EMPTY_JOB, voice: { status: "running", progress: null, message: "Warming up local engine…" } });
    void runLocalJob("voice");
  }, [runLocalJob]);

  const cancelLocal = useCallback(() => {
    cancelLocalWork();
    setLocalJobs({ text: EMPTY_JOB, voice: EMPTY_JOB });
  }, []);

  /* ------------------------------ Speech output ------------------------------ */

  const armFollowUp = useCallback(() => {
    followUpUntilRef.current = Date.now() + FOLLOW_UP_WINDOW_MS;
    setCoreState(micOnRef.current ? "listening" : "idle");
    setInterim("");
  }, []);

  const finishReply = useCallback(
    (text: string) => {
      const current = settingsRef.current;
      speakTokenRef.current += 1;
      const token = speakTokenRef.current;
      if (current.ttsEnabled && isSpeechSynthesisSupported() && text.trim()) {
        setCoreState("speaking");
        speakRef.current = speakText(text, {
          voiceURI: current.ttsVoiceURI,
          rate: current.ttsRate,
          onStart: () => {
            if (token === speakTokenRef.current) setCoreState("speaking");
          },
          onEnd: () => {
            if (token !== speakTokenRef.current) return;
            speakRef.current = null;
            armFollowUp();
          },
        });
      } else {
        armFollowUp();
      }
    },
    [armFollowUp],
  );

  /* ------------------------------ Memory & conversation controls ------------------------------ */

  const addMemory = useCallback((text: string) => {
    setMemories((prev) => [...prev, { id: createId(), text: text.slice(0, 300), at: Date.now() }].slice(-50));
  }, []);

  const clearMemories = useCallback(() => setMemories([]), []);

  const clearConversation = useCallback(() => {
    abortRef.current?.abort();
    speakTokenRef.current += 1;
    speakRef.current?.cancel();
    speakRef.current = null;
    clearedRef.current = true;
    setMessages([]);
  }, []);

  const scheduleReminder = useCallback(
    (ms: number, label: string, at: number) => {
      void ms;
      const timer = window.setTimeout(
        () => {
          timersRef.current.delete(timer);
          const callSign = settingsRef.current.callSign.trim() || "sir";
          const text = `Reminder, ${callSign}: ${label}.`;
          const message: ChatMessage = {
            id: createId(),
            role: "assistant",
            content: text,
            at: Date.now(),
            status: "done",
            route: {
              provider: "skill",
              label: "REMINDER",
              model: "local timer",
              offline: !onlineRef.current,
            },
          };
          setMessages((prev) => [...prev, message]);
          if (settingsRef.current.ttsEnabled && !busyRef.current) finishReply(text);
        },
        Math.max(0, at - Date.now()),
      );
      timersRef.current.add(timer);
    },
    [finishReply],
  );

  /* ------------------------------ Prompt processing ------------------------------ */

  const processPrompt = useCallback(
    async (raw: string) => {
      const text = raw.trim();
      if (!text || busyRef.current) return;

      busyRef.current = true;
      setBusy(true);
      setLastError(null);
      setInterim("");
      setDraft("");
      followUpUntilRef.current = 0;
      clearedRef.current = false;

      // Silence the assistant before listening/thinking so it never transcribes its own voice.
      speakTokenRef.current += 1;
      speakRef.current?.cancel();
      speakRef.current = null;
      stopSpeaking();

      const userMessage: ChatMessage = { id: createId(), role: "user", content: text, at: Date.now(), status: "done" };
      setMessages((prev) => [...prev, userMessage]);
      setCoreState("thinking");

      const controller = new AbortController();
      abortRef.current = controller;
      const started = Date.now();

      try {
        const skill = await runLocalSkill(text, {
          settings: settingsRef.current,
          memories: memoriesRef.current,
          addMemory,
          clearMemories,
          clearConversation,
          openUrl: (url) => {
            const safe = normalizeExternalUrl(url);
            void openExternal(safe).catch(() => window.open(safe, "_blank", "noopener,noreferrer"));
          },
          schedule: scheduleReminder,
        });
        if (controller.signal.aborted) throw new DOMException("Aborted", "AbortError");

        if (clearedRef.current) {
          armFollowUp();
          return;
        }

        if (skill) {
          const route: RouteInfo = {
            provider: "skill",
            label: "LOCAL SKILL",
            model: "instant",
            offline: !onlineRef.current,
            latencyMs: Date.now() - started,
          };
          setMessages((prev) => [
            ...prev,
            { id: createId(), role: "assistant", content: skill.text, at: Date.now(), route, status: "done" },
          ]);
          finishReply(skill.text);
          return;
        }

        const history = [...messagesRef.current, userMessage];
        const assistantId = createId();
        setMessages((prev) => [
          ...prev,
          { id: assistantId, role: "assistant", content: "", at: Date.now(), status: "streaming" },
        ]);

        const result = await generateReply({
          messages: history,
          settings: settingsRef.current,
          memories: memoriesRef.current,
          signal: controller.signal,
          onDelta: (delta) => {
            if (!delta) return;
            setMessages((prev) =>
              prev.map((message) =>
                message.id === assistantId
                  ? { ...message, content: message.content + delta, status: "streaming" }
                  : message,
              ),
            );
          },
        });

        setMessages((prev) =>
          prev.map((message) =>
            message.id === assistantId
              ? { ...message, content: result.text, route: result.route, status: "done" }
              : message,
          ),
        );
        finishReply(result.text);
      } catch (error) {
        const aborted = error instanceof DOMException && error.name === "AbortError";
        if (aborted || controller.signal.aborted) {
          setMessages((prev) =>
            prev
              .filter((message) => !(message.role === "assistant" && message.status === "streaming" && !message.content))
              .map((message) => (message.status === "streaming" ? { ...message, status: "stopped" as const } : message)),
          );
          setCoreState(micOnRef.current ? "listening" : "idle");
          setLastError(null);
          return;
        }

        setMessages((prev) =>
          prev.filter((message) => !(message.role === "assistant" && message.status === "streaming" && !message.content)),
        );
        const message = error instanceof OfflineUnavailableError ? error.message : friendlyErrorMessage(error);
        setMessages((prev) => [
          ...prev,
          { id: createId(), role: "assistant", content: message, at: Date.now(), status: "error" },
        ]);
        setCoreState("error");
        setLastError(message);
        setInterim("");
      } finally {
        busyRef.current = false;
        setBusy(false);
        if (abortRef.current === controller) abortRef.current = null;
      }
    },
    [addMemory, armFollowUp, clearConversation, clearMemories, finishReply, scheduleReminder],
  );

  const processRef = useRef(processPrompt);
  processRef.current = processPrompt;

  /* ------------------------------ Voice input: browser recognition ------------------------------ */

  const handleSpeechError = useCallback((kind: string) => {
    if (kind === "unsupported") {
      setMicOn(false);
      setLastError(
        `Hands-free listening isn't supported in this browser. Use push-to-talk with the offline voice pack, or open ${personaFor(settingsRef.current.persona).shortName} in Chrome or Edge.`,
      );
    } else if (kind === "permission") {
      setMicOn(false);
      setLastError("Microphone access was blocked. Allow microphone permission in the browser or app, then re-engage the mic.");
    } else if (kind === "network") {
      setMicOn(false);
      setLastError(
        "The browser's speech service couldn't be reached. If you're online, this usually means the browser has no speech service (Brave, Opera, plain Chromium) or a firewall, VPN, or ad-blocker is blocking it. Try Microsoft Edge (built into Windows 11) or Google Chrome — or download the offline voice pack in Settings and hold the push-to-talk button.",
      );
    } else if (kind === "audio-capture") {
      setMicOn(false);
      setLastError("No microphone was found on this device.");
    }
    setCoreState("error");
  }, []);

  const handleFinalTranscript = useCallback((transcript: string) => {
    const clean = transcript.trim();
    if (!clean || busyRef.current) return;

    let command = clean;
    if (settingsRef.current.wakeWordRequired) {
      const armed = Date.now() < followUpUntilRef.current;
      const wakeWord = personaFor(settingsRef.current.persona).wakeWord;
      const wake = extractWakeCommand(clean, wakeWord, armed);
      if (!wake.matched) return;
      if (armed) followUpUntilRef.current = 0;
      command = wake.command;
      if (!command && !armed) {
        // Wake word alone: give a short window for the request that follows.
        followUpUntilRef.current = Date.now() + 9_000;
        setLastError(null);
        setInterim("");
        return;
      }
    }
    if (command) void processRef.current(command);
  }, []);

  const listeningActive = micOn && coreState !== "thinking" && coreState !== "speaking" && pttStatus === "idle" && !busy;

  const handleSpeechNotice = useCallback((notice: "on-device" | "preparing-on-device") => {
    if (notice === "preparing-on-device") {
      setLastError("The browser's online speech service didn't answer. Downloading its on-device language pack instead (one time)…");
    } else {
      setLastError("Using on-device speech recognition — the browser's online speech service wasn't reachable.");
    }
  }, []);

  useSpeechRecognition({
    active: listeningActive,
    lang: settings.speechLang,
    onFinal: handleFinalTranscript,
    onInterim: (text) => setInterim(text),
    onError: handleSpeechError,
    onNotice: handleSpeechNotice,
  });

  useEffect(() => {
    if (micOn && coreState === "idle") setCoreState("listening");
    if (!micOn && coreState === "listening") setCoreState("idle");
  }, [micOn, coreState]);

  const toggleListening = useCallback(() => {
    setLastError(null);
    if (micOnRef.current) {
      setMicOn(false);
      setInterim("");
      followUpUntilRef.current = 0;
      if (!busyRef.current && coreState === "listening") setCoreState("idle");
      return;
    }
    // Engaging the mic interrupts the assistant so it doesn't hear itself.
    speakTokenRef.current += 1;
    speakRef.current?.cancel();
    speakRef.current = null;
    stopSpeaking();
    followUpUntilRef.current = 0;
    setMicOn(true);
    setCoreState("listening");
  }, [coreState]);

  /* ------------------------------ Voice input: offline push-to-talk ------------------------------ */

  const finishPushToTalk = useCallback(async () => {
    const recording = recordingRef.current;
    if (!recording) return;
    recordingRef.current = null;
    updatePttStatus("transcribing");
    setCoreLevel(0);
    setCoreState("thinking");
    setInterim("");
    try {
      const audio = await recording.stop();
      if (!audio || audio.length < 1600) throw new Error("That recording was too short — hold the mic a little longer.");
      const onEvent = (event: LocalProgressEvent) => {
        if (event.phase === "download" && typeof event.progress === "number") {
          setLocalJobs((prev) => ({
            ...prev,
            voice: { status: "running", progress: event.progress ?? null, file: event.file },
          }));
        }
      };
      const text = await transcribeLocal(audio, onEvent);
      if (!text.trim()) throw new Error("I didn't catch that. Hold the mic and speak clearly, then release.");
      updatePttStatus("idle");
      setCoreState("idle");
      await processRef.current(text);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Offline voice recognition failed.";
      updatePttStatus("idle");
      setCoreState("error");
      setLastError(message);
    }
  }, [updatePttStatus]);

  const beginPushToTalk = useCallback(async () => {
    if (busyRef.current || recordingRef.current || pttStatusRef.current !== "idle") return;
    setLastError(null);
    pttPressedRef.current = true;

    // Hands-free recognition and push-to-talk must never run together.
    setMicOn(false);
    setInterim("");
    followUpUntilRef.current = 0;

    // Stop the spoken reply and any speech synthesis so the mic hears only the user.
    speakTokenRef.current += 1;
    speakRef.current?.cancel();
    speakRef.current = null;
    stopSpeaking();

    if (!settingsRef.current.localVoiceReady) {
      pttPressedRef.current = false;
      setCoreState("error");
      setLastError(
        "The offline voice pack isn't ready yet. Open Settings → Offline packs and download it once while online.",
      );
      return;
    }
    if (!isLocalEngineSupported()) {
      pttPressedRef.current = false;
      setCoreState("error");
      setLastError("On-device transcription isn't available in this environment.");
      return;
    }

    updatePttStatus("starting");
    try {
      const recording = await startRecording();
      if (!pttPressedRef.current) {
        recording.cancel();
        updatePttStatus("idle");
        setCoreState("idle");
        return;
      }
      recordingRef.current = recording;
      updatePttStatus("recording");
      setCoreState("listening");
      const meter = window.setInterval(() => {
        const active = recordingRef.current;
        if (!active) return;
        setCoreLevel(active.getLevel());
      }, 70);
      timersRef.current.add(meter);
    } catch (error) {
      pttPressedRef.current = false;
      updatePttStatus("idle");
      setCoreState("error");
      setLastError(error instanceof Error ? error.message : "Could not access the microphone.");
    }
  }, [updatePttStatus]);

  const endPushToTalk = useCallback(() => {
    if (!pttPressedRef.current && !recordingRef.current) return;
    pttPressedRef.current = false;
    setCoreLevel(0);
    if (recordingRef.current) void finishPushToTalk();
    else updatePttStatus("idle");
  }, [finishPushToTalk, updatePttStatus]);

  const cancelCurrent = useCallback(() => {
    if (abortRef.current) abortRef.current.abort();
    if (speakRef.current) {
      speakTokenRef.current += 1;
      speakRef.current.cancel();
      speakRef.current = null;
      if (!busyRef.current) armFollowUp();
    }
  }, [armFollowUp]);

  /* ------------------------------ Derived HUD data ------------------------------ */

  const chain = useMemo(() => onlineProviderChain(settings), [settings]);
  const activeOnlineRoute = chain[0] ?? "pollinations";
  const activeBrain =
    chain.length > 0
      ? `${onlineLabel(activeOnlineRoute)} · ${providerModel(activeOnlineRoute, settings)}`
      : `FREE RELAY · ${providerModel("pollinations", settings)}`;
  const offlineBrainLabel = settings.localBrainReady
    ? settings.ollama.enabled
      ? `Ollama (${settings.ollama.model}) → ${LOCAL_BRAIN.label}`
      : `${LOCAL_BRAIN.label} (built-in)`
    : settings.ollama.enabled
      ? `Ollama (${settings.ollama.model}) only`
      : "Not ready — download the offline brain";

  const caption = useMemo(() => {
    if (pttStatus === "starting") return "Calibrating microphone…";
    if (pttStatus === "recording") return "Listening — release to send.";
    if (pttStatus === "transcribing") return "Transcribing on this device…";
    if (coreState === "thinking") return "Processing your request…";
    if (coreState === "speaking") return "Responding — voice synthesis active.";
    if (coreState === "error") return lastError ?? "Something needs attention. Check Settings for details.";
    if (coreState === "listening") {
      if (!micOn) return "Listening…";
      if (settings.wakeWordRequired) return `Say “${persona.plainName}” followed by your request.`;
      return "Listening — go ahead.";
    }
    return "Tap the core to talk, or type below.";
  }, [coreState, lastError, micOn, pttStatus, persona.plainName, settings.wakeWordRequired]);

  const selectPersona = useCallback((id: PersonaId) => {
    const next = personaFor(id);
    // Each persona arrives with its signature palette; custom colours stay saved under "custom".
    setSettings((prev) => ({ ...prev, persona: id, theme: next.signatureTheme }));
  }, []);

  const openSettingsAt = (tab: SettingsTab) => {
    setSettingsTab(tab);
    setSettingsOpen(true);
  };

  const clearEverything = () => {
    const confirmed = window.confirm(
      `Erase all ${persona.shortName} data on this device? This removes chats, memories, settings, API keys, and cached files.`,
    );
    if (!confirmed) return;
    cancelLocalWork();
    stopSpeaking();
    try {
      localStorage.removeItem(STORAGE_KEYS.settings);
      localStorage.removeItem(STORAGE_KEYS.messages);
      localStorage.removeItem(STORAGE_KEYS.memories);
      sessionStorage.removeItem(STORAGE_KEYS.booted);
    } catch {
      // Storage may be unavailable.
    }
    if (typeof caches !== "undefined") {
      void caches
        .keys()
        .then((keys) => Promise.all(keys.map((key) => caches.delete(key))))
        .finally(() => window.location.reload());
    } else {
      window.location.reload();
    }
  };

  const resetSettings = () => {
    cancelLocalWork();
    setSettings((prev) => ({
      ...DEFAULT_SETTINGS,
      providers: {
        openrouter: { ...DEFAULT_SETTINGS.providers.openrouter },
        gemini: { ...DEFAULT_SETTINGS.providers.gemini },
        groq: { ...DEFAULT_SETTINGS.providers.groq },
        pollinations: { ...DEFAULT_SETTINGS.providers.pollinations },
      },
      ollama: { ...DEFAULT_SETTINGS.ollama },
      localBrainReady: prev.localBrainReady,
      localVoiceReady: prev.localVoiceReady,
    }));
    setLocalJobs({ text: EMPTY_JOB, voice: EMPTY_JOB });
  };

  /* ------------------------------ Render ------------------------------ */

  if (!booted) {
    return (
      <>
        <BootScreen
          persona={persona}
          onDone={() => {
            try {
              sessionStorage.setItem(STORAGE_KEYS.booted, "1");
            } catch {
              // Session storage may be blocked.
            }
            setBooted(true);
          }}
        />
        <VoiceListBridge onVoices={setVoices} />
      </>
    );
  }

  return (
    <div className="app">
      <AmbientBackdrop reduceMotion={reduceMotion} />
      <VoiceListBridge onVoices={setVoices} />

      <TopBar
        online={online}
        latencyMs={latencyMs}
        canInstall={canInstall}
        persona={persona}
        onInstall={() => void handleInstall()}
        onOpenSettings={() => openSettingsAt("interface")}
        onPersonaChange={selectPersona}
      />

      <main className="hud">
        <aside className="hud-left" aria-label="Conversation">
          <ConversationPanel
            messages={messages}
            callSign={settings.callSign.trim() || "sir"}
            personaName={persona.shortName}
            busy={busy}
            reduceMotion={reduceMotion}
            onClear={clearConversation}
          />
        </aside>

        <section className="hud-center" aria-label={`${persona.shortName} core and controls`}>
          <NeuralCore
            state={coreState}
            level={coreLevel}
            reduceMotion={reduceMotion}
            caption={caption}
            interim={coreState === "listening" && micOn && interim ? interim : undefined}
            onToggle={() => {
              if (busy || pttStatus !== "idle") return;
              toggleListening();
            }}
            coreLabel={persona.coreLabel}
            themeKey={`${settings.theme}:${settings.customAccent}:${settings.customAccent2}`}
          />

          <div className="composer-wrap">
            {lastError && coreState !== "error" ? (
              <div className="banner banner--warn" role="alert">
                <span>{lastError}</span>
                <button type="button" onClick={() => setLastError(null)} aria-label="Dismiss notice">
                  ×
                </button>
              </div>
            ) : null}

            {!online && !settings.localBrainReady && !settings.ollama.enabled ? (
              <button type="button" className="banner banner--local" onClick={() => openSettingsAt("offline")}>
                <HardDriveDownload size={15} aria-hidden="true" />
                <span>
                  You're offline and no local brain is loaded yet.{" "}
                  <u>Download the offline brain</u> while online to keep {persona.shortName} answering.
                </span>
              </button>
            ) : null}

            {isLocalEngineSupported() && !settings.localVoiceReady ? (
              <button type="button" className="banner banner--subtle" onClick={() => openSettingsAt("offline")}>
                <AudioLines size={14} aria-hidden="true" />
                <span>Push-to-talk transcribes on this device — download the {LOCAL_VOICE.label} voice pack (about 90 MB) once while online.</span>
              </button>
            ) : null}

            <form
              className="composer"
              onSubmit={(event) => {
                event.preventDefault();
                if (busy) return;
                void processPrompt(draft);
              }}
            >
              <span className="composer-prefix" aria-hidden="true">
                &gt;
              </span>
              <input
                className="composer-input"
                type="text"
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                placeholder={online ? `Ask ${persona.shortName} anything…` : "Offline — ask your local brain…"}
                aria-label={`Message ${persona.shortName}`}
                autoComplete="off"
                spellCheck={false}
                enterKeyHint="send"
                disabled={pttStatus === "transcribing"}
              />
              <button type="submit" className="composer-send" aria-label="Send message" disabled={!draft.trim() || busy}>
                {busy ? <LoaderCircle size={17} className="spin" aria-hidden="true" /> : <Send size={17} aria-hidden="true" />}
              </button>
            </form>

            <div className="dock">
              <button
                type="button"
                className={`dock-btn dock-btn--listen ${micOn ? "is-active" : ""}`}
                onClick={toggleListening}
                aria-pressed={micOn}
                title="Hands-free listening with the browser's speech recognizer"
              >
                <span className="dock-rings" aria-hidden="true" />
                <Mic size={15} aria-hidden="true" />
                <span>{micOn ? "LISTENING" : "ENGAGE MIC"}</span>
              </button>

              <button
                type="button"
                className={`dock-btn dock-btn--ptt ${pttStatus === "recording" || pttStatus === "starting" ? "is-active" : ""}`}
                disabled={busy || pttStatus === "transcribing"}
                onPointerDown={(event) => {
                  if (event.pointerType === "mouse" && event.button !== 0) return;
                  event.preventDefault();
                  event.currentTarget.setPointerCapture?.(event.pointerId);
                  void beginPushToTalk();
                }}
                onPointerUp={(event) => {
                  event.preventDefault();
                  endPushToTalk();
                }}
                onPointerCancel={() => endPushToTalk()}
                onContextMenu={(event) => event.preventDefault()}
                onKeyDown={(event) => {
                  if ((event.key === " " || event.key === "Enter") && !event.repeat) {
                    event.preventDefault();
                    void beginPushToTalk();
                  }
                }}
                onKeyUp={(event) => {
                  if (event.key === " " || event.key === "Enter") {
                    event.preventDefault();
                    endPushToTalk();
                  }
                }}
                title="Hold to talk, release to transcribe on this device with the offline voice pack"
              >
                {pttStatus === "transcribing" ? (
                  <LoaderCircle size={15} className="spin" aria-hidden="true" />
                ) : (
                  <AudioLines size={15} aria-hidden="true" />
                )}
                <span>
                  {pttStatus === "recording" || pttStatus === "starting"
                    ? "RELEASE TO SEND"
                    : pttStatus === "transcribing"
                      ? "TRANSCRIBING"
                      : "HOLD TO TALK"}
                </span>
              </button>

              <div className="dock-right">
                {busy ? (
                  <button type="button" className="dock-icon" onClick={cancelCurrent} aria-label="Stop generating" title="Stop generating">
                    <CircleStop size={16} aria-hidden="true" />
                  </button>
                ) : null}
                <button
                  type="button"
                  className={`dock-icon ${settings.ttsEnabled ? "is-on" : ""}`}
                  onClick={() => {
                    const next = !settingsRef.current.ttsEnabled;
                    if (!next) {
                      speakTokenRef.current += 1;
                      speakRef.current?.cancel();
                      speakRef.current = null;
                      stopSpeaking();
                      if (!busyRef.current) setCoreState(micOnRef.current ? "listening" : "idle");
                    }
                    setSettings((prev) => ({ ...prev, ttsEnabled: next }));
                  }}
                  aria-pressed={settings.ttsEnabled}
                  aria-label={settings.ttsEnabled ? "Mute spoken replies" : "Enable spoken replies"}
                  title={settings.ttsEnabled ? "Voice replies on" : "Voice replies muted"}
                >
                  {settings.ttsEnabled ? <Volume2 size={16} aria-hidden="true" /> : <VolumeX size={16} aria-hidden="true" />}
                </button>
              </div>
            </div>

            <p className="composer-hint">
              {settings.wakeWordRequired ? (
                <>
                  Hands-free: engage the mic and say <kbd>“{persona.plainName}, …”</kbd>
                </>
              ) : (
                <>Hands-free listening sends every phrase you say</>
              )}{" "}
              · Push-to-talk transcribes on-device with the offline voice pack.
            </p>
          </div>
        </section>

        <aside className="hud-right" aria-label="System status and quick commands">
          <section className="panel telemetry-panel">
            <PanelHeader index="01" title="SYSTEM TELEMETRY" icon={<Cpu size={15} aria-hidden="true" />} />
            <dl className="telemetry">
              <TelemetryRow
                label="Uplink"
                value={online ? "ONLINE" : "OFFLINE"}
                tone={online ? "ok" : "warn"}
                detail={online && latencyMs !== null ? `${latencyMs} ms probe` : "no internet route"}
                icon={online ? <Wifi size={14} aria-hidden="true" /> : <WifiOff size={14} aria-hidden="true" />}
              />
              <TelemetryRow
                label="Primary route"
                value={online ? activeBrain : "LOCAL FALLBACK"}
                tone={online ? "info" : "warn"}
                detail={online ? providerModel(activeOnlineRoute, settings) : "internet unavailable"}
                icon={<Globe size={14} aria-hidden="true" />}
              />
              <TelemetryRow
                label="Fallback brain"
                value={settings.localBrainReady || settings.ollama.enabled ? "ARMED" : "NOT LOADED"}
                tone={settings.localBrainReady || settings.ollama.enabled ? "ok" : "idle"}
                detail={offlineBrainLabel}
                icon={<Brain size={14} aria-hidden="true" />}
              />
              <TelemetryRow
                label="Offline voice"
                value={settings.localVoiceReady ? "READY" : "NOT LOADED"}
                tone={settings.localVoiceReady ? "ok" : "idle"}
                detail={settings.localVoiceReady ? LOCAL_VOICE.label : "push-to-talk needs this pack"}
                icon={<AudioLines size={14} aria-hidden="true" />}
              />
              <TelemetryRow
                label="Memory core"
                value={`${memories.length} ${memories.length === 1 ? "FACT" : "FACTS"}`}
                tone="info"
                detail="kept on this device"
                icon={<ShieldCheck size={14} aria-hidden="true" />}
              />
            </dl>
            <div className="telemetry-foot">
              <button type="button" className="link-btn" onClick={() => openSettingsAt("intelligence")}>
                <KeyRound size={13} aria-hidden="true" /> Configure models
              </button>
              <button type="button" className="link-btn" onClick={() => openSettingsAt("offline")}>
                <HardDriveDownload size={13} aria-hidden="true" /> Offline packs
              </button>
            </div>
          </section>

          <section className="panel commands-panel">
            <PanelHeader index="02" title="QUICK COMMANDS" icon={<Sparkles size={15} aria-hidden="true" />} />
            <div className="command-list">
              {STARTER_PROMPTS.map((prompt) => {
                const Icon = QUICK_COMMAND_ICONS[prompt] ?? Sparkles;
                return (
                  <button
                    key={prompt}
                    type="button"
                    className="command-chip"
                    disabled={busy}
                    onClick={() => void processPrompt(prompt)}
                  >
                    <Icon size={14} aria-hidden="true" />
                    <span>{prompt}</span>
                    <ArrowUp size={13} className="command-arrow" aria-hidden="true" />
                  </button>
                );
              })}
            </div>
          </section>

          <section className="panel route-panel">
            <PanelHeader index="03" title="ROUTING PROTOCOL" icon={<Power size={15} aria-hidden="true" />} />
            <ol className="route-ladder">
              <li className="is-primary">
                <b>01</b>
                <div>
                  <strong>Online models</strong>
                  <span>
                    {chain.length > 0
                      ? `${chain.map(onlineLabel).join(" → ")} → free relay`
                      : "Free public relay — add a free key above for higher limits"}
                  </span>
                </div>
              </li>
              <li>
                <b>02</b>
                <div>
                  <strong>Automatic fallback</strong>
                  <span>On outage, rate limit, or no connection</span>
                </div>
              </li>
              <li>
                <b>03</b>
                <div>
                  <strong>Offline engine</strong>
                  <span>{offlineBrainLabel}</span>
                </div>
              </li>
            </ol>
            <p className="route-note">Time, math, timers, memory and links run locally, online or not.</p>
          </section>
        </aside>
      </main>

      <StatusBar online={online} installed={installed} persona={persona} />

      <SettingsModal
        open={settingsOpen}
        tab={settingsTab}
        onTabChange={setSettingsTab}
        settings={settings}
        memories={memories}
        messageCount={messages.length}
        online={online}
        localJobs={localJobs}
        voices={voices}
        storage={storage}
        onChange={(patch) => setSettings((prev) => ({ ...prev, ...patch }))}
        onPersonaSelect={selectPersona}
        onProviderChange={(id, patch) =>
          setSettings((prev) => ({
            ...prev,
            providers: { ...prev.providers, [id]: { ...prev.providers[id], ...patch } },
          }))
        }
        onDownloadBrain={downloadBrain}
        onDownloadVoice={downloadVoice}
        onCancelLocal={cancelLocal}
        onClearMemories={clearMemories}
        onClearConversation={clearConversation}
        onResetSettings={resetSettings}
        onEraseAll={clearEverything}
        onClose={() => setSettingsOpen(false)}
      />
    </div>
  );
}

function VoiceListBridge({ onVoices }: { onVoices: (voices: SpeechSynthesisVoice[]) => void }) {
  const voices = useSpeechVoices();
  useEffect(() => onVoices(voices), [voices, onVoices]);
  return null;
}

function AmbientBackdrop({ reduceMotion }: { reduceMotion: boolean }) {
  return (
    <div className={`ambient ${reduceMotion ? "is-still" : ""}`} aria-hidden="true">
      <div className="ambient-grid" />
      <div className="ambient-glow ambient-glow--top" />
      <div className="ambient-glow ambient-glow--bottom" />
      <div className="ambient-vignette" />
    </div>
  );
}

interface TelemetryRowProps {
  label: string;
  value: string;
  detail: string;
  tone: "ok" | "warn" | "info" | "idle";
  icon: React.ReactNode;
}

function TelemetryRow({ label, value, detail, tone, icon }: TelemetryRowProps) {
  return (
    <div className="telemetry-row">
      <dt>
        <span className="telemetry-icon" aria-hidden="true">
          {icon}
        </span>
        {label}
      </dt>
      <dd>
        <span className={`telemetry-value tone-${tone}`}>{value}</span>
        <small>{detail}</small>
      </dd>
    </div>
  );
}
