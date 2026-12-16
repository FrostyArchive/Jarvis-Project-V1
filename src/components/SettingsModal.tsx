import { useEffect, useState } from "react";
import {
  Check,
  Cpu,
  Database,
  Download,
  Eye,
  EyeOff,
  ExternalLink,
  HardDrive,
  KeyRound,
  LoaderCircle,
  Palette,
  RotateCcw,
  ShieldCheck,
  Trash2,
  Users,
  X,
} from "lucide-react";
import { APP_VERSION, LOCAL_BRAIN, LOCAL_VOICE, ONLINE_PROVIDER_ORDER, PROVIDER_META } from "../config";
import { testOllama } from "../lib/providers";
import { openExternal } from "../lib/native";
import { isLocalEngineSupported } from "../lib/localAi";
import { isSpeechSynthesisSupported, stopSpeaking } from "../lib/speech";
import { PERSONA_LIST, personaFor } from "../lib/personas";
import { resolveTheme, rgbToHex, swatchBackground, THEME_PRESETS, themePreset } from "../lib/theme";
import type {
  LocalJob,
  MemoryItem,
  OnlineProviderId,
  PersonaId,
  Settings,
  SettingsTab,
  StorageUsage,
} from "../types";

interface SettingsModalProps {
  open: boolean;
  tab: SettingsTab;
  onTabChange: (tab: SettingsTab) => void;
  settings: Settings;
  memories: MemoryItem[];
  messageCount: number;
  online: boolean;
  localJobs: { text: LocalJob; voice: LocalJob };
  voices: SpeechSynthesisVoice[];
  storage: StorageUsage | null;
  onChange: (patch: Partial<Settings>) => void;
  onPersonaSelect: (id: PersonaId) => void;
  onProviderChange: (id: OnlineProviderId, patch: Partial<Settings["providers"][OnlineProviderId]>) => void;
  onDownloadBrain: () => void;
  onDownloadVoice: () => void;
  onCancelLocal: () => void;
  onClearMemories: () => void;
  onClearConversation: () => void;
  onResetSettings: () => void;
  onEraseAll: () => void;
  onClose: () => void;
}

const TABS: Array<{ id: SettingsTab; label: string; hint: string }> = [
  { id: "interface", label: "Interface", hint: "Persona, palette and colours" },
  { id: "intelligence", label: "Intelligence", hint: "Online models + fallback" },
  { id: "offline", label: "Offline packs", hint: "On-device brain and voice" },
  { id: "voice", label: "Voice", hint: "Wake word and speech" },
  { id: "data", label: "Data & privacy", hint: "Local storage controls" },
];

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 MB";
  if (bytes >= 1_000_000_000) return `${(bytes / 1_000_000_000).toFixed(2)} GB`;
  return `${Math.round(bytes / 1_000_000)} MB`;
}

function Toggle({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (value: boolean) => void;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      className={`toggle ${checked ? "is-on" : ""}`}
      onClick={() => onChange(!checked)}
    >
      <span />
    </button>
  );
}

function OfflinePackCard({
  kind,
  title,
  description,
  meta,
  ready,
  job,
  supported,
  onDownload,
  onCancel,
}: {
  kind: "text" | "voice";
  title: string;
  description: string;
  meta: string;
  ready: boolean;
  job: LocalJob;
  supported: boolean;
  onDownload: () => void;
  onCancel: () => void;
}) {
  const running = job.status === "running";
  const percent = typeof job.progress === "number" ? Math.round(job.progress) : null;
  const statusCopy = running
    ? percent !== null
      ? `Downloading ${job.file ?? "model files"} — ${percent}%`
      : (job.message ?? "Preparing local engine…")
    : job.status === "error"
      ? (job.message ?? "Preparation failed.")
      : ready
        ? "Ready on this device"
        : "Not downloaded yet";

  return (
    <article className="pack-card">
      <div className="pack-icon">{kind === "text" ? <Cpu size={18} aria-hidden="true" /> : <Download size={18} aria-hidden="true" />}</div>
      <div className="pack-copy">
        <div className="pack-head">
          <h4>{title}</h4>
          <span className={`pack-badge ${ready ? "is-ready" : running ? "is-busy" : job.status === "error" ? "is-error" : ""}`}>
            {ready ? "READY" : running ? "WORKING" : job.status === "error" ? "NEEDS ATTENTION" : "NOT LOADED"}
          </span>
        </div>
        <p className="pack-desc">{description}</p>
        <p className="pack-meta">{meta}</p>
        <div className="pack-progress" aria-hidden="true">
          <span style={{ width: `${ready ? 100 : (percent ?? (running ? 12 : 0))}%` }} />
        </div>
        <p className={`pack-status ${job.status === "error" && !running ? "is-error" : ""}`} role="status">
          {statusCopy}
        </p>
        <div className="pack-actions">
          {running ? (
            <button type="button" className="btn btn-ghost" onClick={onCancel}>
              Cancel
            </button>
          ) : (
            <button type="button" className="btn btn-primary" onClick={onDownload} disabled={!supported}>
              <Download size={14} aria-hidden="true" />
              {ready ? "Verify pack" : job.status === "error" ? "Try again" : "Download & prepare"}
            </button>
          )}
        </div>
        {!supported ? <p className="field-note">Workers aren't available in this environment, so on-device packs can't load here.</p> : null}
      </div>
    </article>
  );
}

export function SettingsModal({
  open,
  tab,
  onTabChange,
  settings,
  memories,
  messageCount,
  online,
  localJobs,
  voices,
  storage,
  onChange,
  onPersonaSelect,
  onProviderChange,
  onDownloadBrain,
  onDownloadVoice,
  onCancelLocal,
  onClearMemories,
  onClearConversation,
  onResetSettings,
  onEraseAll,
  onClose,
}: SettingsModalProps) {
  const [visibleKeys, setVisibleKeys] = useState<Partial<Record<OnlineProviderId, boolean>>>({});
  const [ollamaState, setOllamaState] = useState<{ status: "idle" | "testing" | "ok" | "error"; message: string }>({
    status: "idle",
    message: "",
  });

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const callSign = settings.callSign.trim() || "sir";
  const providerSupported = isLocalEngineSupported();
  const persona = personaFor(settings.persona);
  const activeTheme = resolveTheme(settings.theme, settings.customAccent, settings.customAccent2);
  // The colour pickers start from the palette currently on screen, so tweaking a preset
  // carries its other colour over into Custom instead of jumping back to old saved colours.
  const customAccentValue = settings.theme === "custom" ? settings.customAccent : activeTheme.accentHex;
  const customAccent2Value = settings.theme === "custom" ? settings.customAccent2 : activeTheme.accent2Hex;

  const testOllamaNow = async () => {
    setOllamaState({ status: "testing", message: "Looking for Ollama on this device…" });
    try {
      const models = await testOllama(settings.ollama.baseUrl);
      if (models.length === 0) {
        setOllamaState({ status: "error", message: "Ollama is running, but no models are installed yet." });
        return;
      }
      const wanted = settings.ollama.model.trim();
      const hasModel = models.some((name) => name === wanted || name.startsWith(`${wanted}:`));
      setOllamaState({
        status: hasModel ? "ok" : "error",
        message: hasModel
          ? `Connected. ${wanted} is available.`
          : `Connected. Installed: ${models.slice(0, 4).join(", ")}. Update the model name to match.`,
      });
    } catch (error) {
      setOllamaState({ status: "error", message: error instanceof Error ? error.message : "Could not reach Ollama." });
    }
  };

  const tryVoice = () => {
    stopSpeaking();
    if (!isSpeechSynthesisSupported()) return;
    const utterance = new SpeechSynthesisUtterance(`${persona.talk.greeting("Good evening", callSign)} Voice synthesis is online.`);
    const voice = voices.find((item) => item.voiceURI === settings.ttsVoiceURI);
    if (voice) utterance.voice = voice;
    utterance.rate = settings.ttsRate;
    utterance.pitch = 0.9;
    window.speechSynthesis.speak(utterance);
  };

  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <section className="modal" role="dialog" aria-modal="true" aria-label="System settings">
        <header className="modal-head">
          <div>
            <p className="modal-eyebrow">{persona.displayName} // CONFIGURATION</p>
            <h2>System settings</h2>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close settings">
            <X size={18} aria-hidden="true" />
          </button>
        </header>

        <div className="modal-body">
          <nav className="settings-tabs" role="tablist" aria-label="Settings sections">
            {TABS.map((item) => (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={tab === item.id}
                className={`settings-tab ${tab === item.id ? "is-active" : ""}`}
                onClick={() => onTabChange(item.id)}
              >
                <span>{item.label}</span>
                <small>{item.hint}</small>
              </button>
            ))}
          </nav>

          <div className="settings-content" role="tabpanel">
            {tab === "interface" ? (
              <div className="settings-stack">
                <div className="callout">
                  <Users size={17} aria-hidden="true" />
                  <p>
                    <strong>Who answers, and how the HUD looks.</strong> Each persona changes the name, wake word, greeting
                    and personality of your assistant, and brings its own signature palette. Pick any palette or mix your
                    own colours below — changes apply instantly and are saved on this device.
                  </p>
                </div>

                <div className="section-label">
                  <Users size={14} aria-hidden="true" /> Persona
                  <span className="mini-pill is-online">{persona.displayName} ACTIVE</span>
                </div>

                <div className="persona-grid" role="radiogroup" aria-label="Assistant persona">
                  {PERSONA_LIST.map((item) => {
                    const active = item.id === settings.persona;
                    const preset = themePreset(item.signatureTheme);
                    return (
                      <button
                        key={item.id}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        className={`persona-card ${active ? "is-active" : ""}`}
                        onClick={() => onPersonaSelect(item.id)}
                      >
                        <span className="persona-card-head">
                          <span
                            className="persona-card-swatch"
                            style={{ background: swatchBackground(preset.accentHex, preset.accent2Hex, rgbToHex(preset.bg)) }}
                            aria-hidden="true"
                          />
                          <span className="persona-card-name">
                            <strong>{item.displayName}</strong>
                            <small>{item.designator}</small>
                          </span>
                          {active ? <Check size={15} className="persona-card-check" aria-hidden="true" /> : null}
                        </span>
                        <span className="persona-card-blurb">{item.blurb}</span>
                        <span className="persona-card-wake">WAKE WORD // “{item.plainName.toUpperCase()}”</span>
                      </button>
                    );
                  })}
                </div>
                <p className="field-note">
                  Switching persona also applies its signature palette. Your own colours stay saved under Custom.
                </p>

                <div className="section-label">
                  <Palette size={14} aria-hidden="true" /> HUD palette
                  <span className="mini-pill is-online">{activeTheme.label.toUpperCase()} ACTIVE</span>
                </div>

                <div className="theme-grid" role="radiogroup" aria-label="HUD colour palette">
                  {THEME_PRESETS.map((preset) => {
                    const active = settings.theme === preset.id;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        className={`theme-card ${active ? "is-active" : ""}`}
                        onClick={() => onChange({ theme: preset.id })}
                      >
                        <span
                          className="theme-swatch"
                          style={{ background: swatchBackground(preset.accentHex, preset.accent2Hex, rgbToHex(preset.bg)) }}
                          aria-hidden="true"
                        />
                        <span className="theme-card-copy">
                          <strong>{preset.label}</strong>
                          <small>{preset.hint}</small>
                        </span>
                        {active ? <Check size={15} className="theme-card-check" aria-hidden="true" /> : null}
                      </button>
                    );
                  })}
                  <button
                    type="button"
                    role="radio"
                    aria-checked={settings.theme === "custom"}
                    className={`theme-card ${settings.theme === "custom" ? "is-active" : ""}`}
                    onClick={() => onChange({ theme: "custom" })}
                  >
                    <span
                      className="theme-swatch"
                      style={{
                        background: swatchBackground(settings.customAccent, settings.customAccent2, "#04070d"),
                      }}
                      aria-hidden="true"
                    />
                    <span className="theme-card-copy">
                      <strong>Custom</strong>
                      <small>Your own two colours</small>
                    </span>
                    {settings.theme === "custom" ? <Check size={15} className="theme-card-check" aria-hidden="true" /> : null}
                  </button>
                </div>

                <article className="provider-card">
                  <div className="provider-head">
                    <div>
                      <h4>
                        Custom colours <span className="tag">INSTANT PREVIEW</span>
                      </h4>
                      <p>
                        Pick the primary glow and the secondary highlight. Changing either switches the palette to Custom,
                        starting from the colours currently on screen.
                      </p>
                    </div>
                  </div>
                  <div className="custom-colors">
                    <label className="color-field">
                      <input
                        type="color"
                        value={customAccentValue}
                        aria-label="Primary glow colour"
                        onChange={(event) =>
                          onChange({ theme: "custom", customAccent: event.target.value, customAccent2: customAccent2Value })
                        }
                      />
                      <span className="color-field-copy">
                        <span>Primary glow</span>
                        <code>{customAccentValue.toUpperCase()}</code>
                      </span>
                    </label>
                    <label className="color-field">
                      <input
                        type="color"
                        value={customAccent2Value}
                        aria-label="Secondary highlight colour"
                        onChange={(event) =>
                          onChange({ theme: "custom", customAccent: customAccentValue, customAccent2: event.target.value })
                        }
                      />
                      <span className="color-field-copy">
                        <span>Secondary highlight</span>
                        <code>{customAccent2Value.toUpperCase()}</code>
                      </span>
                    </label>
                  </div>
                </article>
              </div>
            ) : null}

            {tab === "intelligence" ? (
              <div className="settings-stack">
                <div className="callout">
                  <ShieldCheck size={17} aria-hidden="true" />
                  <p>
                    <strong>Online first, local when needed.</strong> With a connection, {persona.shortName} tries your configured
                    online providers in order, then the key-free public relay. If none can answer — or you go offline —
                    it switches automatically to the offline engine on this device.
                  </p>
                </div>

                <div className="form-grid">
                  <label className="field">
                    <span>Call sign</span>
                    <input
                      type="text"
                      value={settings.callSign}
                      maxLength={24}
                      placeholder="sir"
                      onChange={(event) => onChange({ callSign: event.target.value })}
                    />
                    <small>How {persona.shortName} addresses you in text and speech.</small>
                  </label>
                  <label className="field">
                    <span>Reply style</span>
                    <select
                      value={settings.responseStyle}
                      onChange={(event) => onChange({ responseStyle: event.target.value as Settings["responseStyle"] })}
                    >
                      <option value="concise">Concise</option>
                      <option value="balanced">Balanced</option>
                      <option value="detailed">Detailed</option>
                    </select>
                    <small>Controls answer depth for AI-model replies.</small>
                  </label>
                </div>

                <div className="section-label">
                  <KeyRound size={14} aria-hidden="true" /> Online providers
                  <span className={`mini-pill ${online ? "is-online" : "is-offline"}`}>{online ? "INTERNET READY" : "NO INTERNET"}</span>
                </div>

                {ONLINE_PROVIDER_ORDER.map((id) => {
                  const meta = PROVIDER_META[id];
                  const config = settings.providers[id];
                  const configured = config.enabled && (!meta.requiresKey || config.apiKey.trim().length > 0);
                  return (
                    <article key={id} className="provider-card">
                      <div className="provider-head">
                        <div>
                          <h4>
                            {meta.label}
                            {!meta.requiresKey ? <span className="tag">NO KEY NEEDED</span> : null}
                          </h4>
                          <p>{meta.modelHint}</p>
                        </div>
                        <div className="provider-toggle">
                          <span>{configured ? "ACTIVE" : config.enabled ? "NEEDS KEY" : "OFF"}</span>
                          <Toggle
                            checked={config.enabled}
                            onChange={(value) => onProviderChange(id, { enabled: value })}
                            label={`Enable ${meta.label}`}
                          />
                        </div>
                      </div>

                      <div className="provider-fields">
                        <label className="field">
                          <span>{meta.keyLabel}</span>
                          <div className="input-with-action">
                            <input
                              type={visibleKeys[id] ? "text" : "password"}
                              value={config.apiKey}
                              autoComplete="off"
                              spellCheck={false}
                              placeholder={meta.keyPlaceholder}
                              onChange={(event) => onProviderChange(id, { apiKey: event.target.value })}
                            />
                            <button
                              type="button"
                              className="input-action"
                              onClick={() => setVisibleKeys((prev) => ({ ...prev, [id]: !prev[id] }))}
                              aria-label={visibleKeys[id] ? "Hide API key" : "Show API key"}
                            >
                              {visibleKeys[id] ? <EyeOff size={15} aria-hidden="true" /> : <Eye size={15} aria-hidden="true" />}
                            </button>
                          </div>
                        </label>

                        <label className="field">
                          <span>Model</span>
                          <input
                            type="text"
                            value={config.model}
                            spellCheck={false}
                            placeholder="Model identifier"
                            onChange={(event) => onProviderChange(id, { model: event.target.value })}
                          />
                        </label>
                      </div>

                      <div className="provider-foot">
                        <span>Stored only in this browser or app on this device. Never sent anywhere except {meta.label}.</span>
                        <button type="button" className="link-btn" onClick={() => void openExternal(meta.keyUrl)}>
                          Get a key <ExternalLink size={12} aria-hidden="true" />
                        </button>
                      </div>
                    </article>
                  );
                })}

                <div className="section-label">
                  <Cpu size={14} aria-hidden="true" /> Offline engines on this device
                </div>

                <article className="provider-card">
                  <div className="provider-head">
                    <div>
                      <h4>Built-in local brain <span className="tag">WASM / WEBGPU</span></h4>
                      <p>{LOCAL_BRAIN.model} · {LOCAL_BRAIN.description}</p>
                    </div>
                    <span className={`pack-badge ${settings.localBrainReady ? "is-ready" : ""}`}>
                      {settings.localBrainReady ? "READY" : "NOT LOADED"}
                    </span>
                  </div>
                  <button type="button" className="link-btn" onClick={() => onTabChange("offline")}>
                    Manage offline packs →
                  </button>
                </article>

                <article className="provider-card">
                  <div className="provider-head">
                    <div>
                      <h4>Ollama <span className="tag">OPTIONAL</span></h4>
                      <p>
                        If Ollama runs on this device, it's used before the built-in brain when offline. It listens on
                        localhost only and works best on desktop.
                      </p>
                    </div>
                    <div className="provider-toggle">
                      <span>{settings.ollama.enabled ? "PREFERRED OFFLINE" : "OFF"}</span>
                      <Toggle
                        checked={settings.ollama.enabled}
                        onChange={(value) => onChange({ ollama: { ...settings.ollama, enabled: value } })}
                        label="Use Ollama as preferred offline engine"
                      />
                    </div>
                  </div>
                  <div className="provider-fields">
                    <label className="field">
                      <span>Ollama address</span>
                      <input
                        type="url"
                        value={settings.ollama.baseUrl}
                        spellCheck={false}
                        onChange={(event) => onChange({ ollama: { ...settings.ollama, baseUrl: event.target.value } })}
                      />
                    </label>
                    <label className="field">
                      <span>Ollama model</span>
                      <input
                        type="text"
                        value={settings.ollama.model}
                        spellCheck={false}
                        placeholder="qwen2.5:3b"
                        onChange={(event) => onChange({ ollama: { ...settings.ollama, model: event.target.value } })}
                      />
                    </label>
                  </div>
                  <div className="provider-foot">
                    <button type="button" className="btn btn-ghost" onClick={() => void testOllamaNow()} disabled={ollamaState.status === "testing"}>
                      {ollamaState.status === "testing" ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : null}
                      Test connection
                    </button>
                    {ollamaState.status !== "idle" ? (
                      <span className={`inline-result ${ollamaState.status === "ok" ? "is-ok" : ollamaState.status === "error" ? "is-error" : ""}`} role="status">
                        {ollamaState.status === "ok" ? <Check size={13} aria-hidden="true" /> : null}
                        {ollamaState.message}
                      </span>
                    ) : (
                      <span>Needs Ollama installed separately. Pull a model such as qwen2.5:3b first.</span>
                    )}
                  </div>
                </article>
              </div>
            ) : null}

            {tab === "offline" ? (
              <div className="settings-stack">
                <div className="callout">
                  <Download size={17} aria-hidden="true" />
                  <p>
                    <strong>Prepare for no internet.</strong> Each device keeps its own copy of the offline packs. Download
                    them once while online; after that, {persona.shortName} can answer questions and transcribe speech with no network.
                    Packs are cached by this browser or app on this device.
                  </p>
                </div>

                <OfflinePackCard
                  kind="text"
                  title="Offline brain"
                  description={`${LOCAL_BRAIN.label} — answers questions and holds conversations without a connection. Runs in a background worker so the HUD stays responsive.`}
                  meta="About 0.5 GB download · Needs roughly 1 GB free memory · GPU (WebGPU) or CPU (WASM)"
                  ready={settings.localBrainReady}
                  job={localJobs.text}
                  supported={providerSupported}
                  onDownload={onDownloadBrain}
                  onCancel={onCancelLocal}
                />

                <OfflinePackCard
                  kind="voice"
                  title="Offline voice pack"
                  description={`${LOCAL_VOICE.label} — push-to-talk speech-to-text for when the browser's online recognizer isn't available. Your audio never leaves the device.`}
                  meta="About 90 MB download · English speech · Works over WASM CPU"
                  ready={settings.localVoiceReady}
                  job={localJobs.voice}
                  supported={providerSupported}
                  onDownload={onDownloadVoice}
                  onCancel={onCancelLocal}
                />

                <div className="info-grid">
                  <div>
                    <h5>What works offline</h5>
                    <p>Typed chat with the local brain, offline push-to-talk with the voice pack, local skills (math, timers, memory, time, opening sites), and spoken replies using voices installed on your device.</p>
                  </div>
                  <div>
                    <h5>What needs internet</h5>
                    <p>Online models, live weather and Wikipedia lookups, hands-free browser speech recognition, and downloading packs. If a lookup needs the network while offline, {persona.shortName} falls back to your local brain.</p>
                  </div>
                  <div>
                    <h5>On-device cache</h5>
                    <p>
                      {storage
                        ? `${formatBytes(storage.usage)} used of about ${formatBytes(storage.quota)} available to this app.`
                        : "Storage usage will appear once the browser reports it."}
                    </p>
                  </div>
                </div>
              </div>
            ) : null}

            {tab === "voice" ? (
              <div className="settings-stack">
                <div className="callout">
                  <ShieldCheck size={17} aria-hidden="true" />
                  <p>
                    <strong>Voice stays yours.</strong> Speeches are read aloud using voices built into this device. Hands-free
                    listening uses your browser's speech recognizer (Edge or Chrome on Windows and Android; Chrome switches to
                    on-device recognition when its online service is blocked). For a connection-free option, download the
                    offline voice pack and hold the push-to-talk button.
                  </p>
                </div>

                <article className="provider-card">
                  <div className="provider-head">
                    <div>
                      <h4>Speak replies aloud</h4>
                      <p>Uses the free speech engine already on this device. Nothing to download or pay for.</p>
                    </div>
                    <Toggle checked={settings.ttsEnabled} onChange={(value) => onChange({ ttsEnabled: value })} label="Speak replies aloud" />
                  </div>
                  <div className="form-grid">
                    <label className="field">
                      <span>Voice</span>
                      <select value={settings.ttsVoiceURI} onChange={(event) => onChange({ ttsVoiceURI: event.target.value })}>
                        <option value="">Auto — best voice on this device</option>
                        {voices.map((voice) => (
                          <option key={voice.voiceURI} value={voice.voiceURI}>
                            {voice.name} ({voice.lang}){voice.localService ? " · on-device" : ""}
                          </option>
                        ))}
                      </select>
                      <small>{voices.length === 0 ? "No system voices found yet." : `${voices.length} English voices detected.`}</small>
                    </label>
                    <label className="field">
                      <span>Speaking rate — {settings.ttsRate.toFixed(2)}×</span>
                      <input
                        type="range"
                        min={0.75}
                        max={1.35}
                        step={0.05}
                        value={settings.ttsRate}
                        onChange={(event) => onChange({ ttsRate: Number(event.target.value) })}
                      />
                      <small>Lower is calmer and more deliberate.</small>
                    </label>
                  </div>
                  <div className="provider-foot">
                    <button type="button" className="btn btn-ghost" onClick={tryVoice} disabled={!isSpeechSynthesisSupported()}>
                      Test voice
                    </button>
                    <span>
                      {isSpeechSynthesisSupported()
                        ? "Replies are summarised and read in short sentences."
                        : "Speech synthesis isn't available in this environment."}
                    </span>
                  </div>
                </article>

                <article className="provider-card">
                  <div className="provider-head">
                    <div>
                      <h4>Hands-free wake word</h4>
                      <p>
                        When the mic is engaged, say <strong>“{persona.plainName}, …”</strong> followed by your request. After{" "}
                        {persona.shortName} answers, you can follow up for 30 seconds without repeating the wake word.
                      </p>
                    </div>
                    <Toggle
                      checked={settings.wakeWordRequired}
                      onChange={(value) => onChange({ wakeWordRequired: value })}
                      label="Require wake word"
                    />
                  </div>
                  <div className="form-grid">
                    <label className="field">
                      <span>Recognition language</span>
                      <select value={settings.speechLang} onChange={(event) => onChange({ speechLang: event.target.value })}>
                        <option value="en-US">English (United States)</option>
                        <option value="en-GB">English (United Kingdom)</option>
                        <option value="en-AU">English (Australia)</option>
                        <option value="en-IN">English (India)</option>
                        <option value="en-CA">English (Canada)</option>
                      </select>
                      <small>
                        {settings.wakeWordRequired
                          ? `Wake word is “${persona.plainName}” — change it by switching persona in Interface.`
                          : "Always-listening: every phrase you say is sent."}
                      </small>
                    </label>
                  </div>
                </article>
              </div>
            ) : null}

            {tab === "data" ? (
              <div className="settings-stack">
                <div className="info-grid">
                  <div>
                    <h5>Conversation history</h5>
                    <p>{messageCount} {messageCount === 1 ? "message" : "messages"} saved on this device only.</p>
                    <button type="button" className="btn btn-ghost" onClick={onClearConversation}>
                      <Trash2 size={14} aria-hidden="true" /> Clear conversation
                    </button>
                  </div>
                  <div>
                    <h5>Memory core</h5>
                    <p>{memories.length === 0 ? "Nothing remembered yet." : `${memories.length} saved ${memories.length === 1 ? "fact" : "facts"} used as context for replies.`}</p>
                    <button type="button" className="btn btn-ghost" onClick={onClearMemories} disabled={memories.length === 0}>
                      <Database size={14} aria-hidden="true" /> Clear memories
                    </button>
                  </div>
                  <div>
                    <h5>Device storage</h5>
                    <p>
                      {storage
                        ? `${formatBytes(storage.usage)} used of about ${formatBytes(storage.quota)}. Includes cached model files and the app shell.`
                        : "Usage details are not available in this environment."}
                    </p>
                  </div>
                </div>

                <div className="callout">
                  <HardDrive size={17} aria-hidden="true" />
                  <p>
                    <strong>Nothing is synced.</strong> Chat history, memories, API keys, and offline models live in this app on
                    this device. There is no {persona.shortName} account and no analytics. Clearing site data or uninstalling the app
                    removes them; API keys are only sent to the provider they belong to, and chat text is sent only to the
                    model provider answering that message.
                  </p>
                </div>

                <div className="danger-zone">
                  <div>
                    <h5>Reset settings</h5>
                    <p>Restores default providers and voice options. Chat history and model downloads stay.</p>
                    <button type="button" className="btn btn-ghost" onClick={onResetSettings}>
                      <RotateCcw size={14} aria-hidden="true" /> Reset settings
                    </button>
                  </div>
                  <div>
                    <h5>Erase all local data</h5>
                    <p>Removes chat history, memories, settings, API keys, and cached files from this device. This cannot be undone.</p>
                    <button type="button" className="btn btn-danger" onClick={onEraseAll}>
                      <Trash2 size={14} aria-hidden="true" /> Erase everything
                    </button>
                  </div>
                </div>

                <p className="version-line">{persona.displayName} HUD v{APP_VERSION} · open-source client · runs independently on Windows, Android, and Ubuntu</p>
              </div>
            ) : null}
          </div>
        </div>
      </section>
    </div>
  );
}
