# J.A.R.V.I.S. — voice AI with a HUD and an offline fallback

A free, standalone voice assistant with an Iron Man–style interface. It talks to online AI models first, and when the internet is gone (or a provider fails) it switches automatically to models that run on your own device. No account is required, and your phone does not need to be paired to your laptop: the same app runs in a browser, as an installable PWA, and as source for Windows, Android and Ubuntu shells.

Inspired in product shape by [OpenUltron](https://github.com/codeWithNitish01/OpenUltron); all code here is original.

![HUD preview](artifacts/hud-desktop.png)

## What works today

- **Futuristic HUD** — boot sequence, animated neural core, conversation log, live system telemetry, quick commands, routing panel, settings modal, desktop and phone layouts (no horizontal overflow from 360 px up).
- **Personas & themes** — switch between **J.A.R.V.I.S.**, **F.R.I.D.A.Y.**, **ULTRON** and **E.D.I.T.H.** from the top-bar switcher or Settings → Interface. Each persona changes the name, tagline, wake word, greetings and the model's personality, and brings its own HUD palette (Mark VII cyan, Rescue Gold, Ultron Red, Edith Violet). Pick any palette independently or choose **Custom** and set your own primary and secondary colours — the whole HUD re-tints live and the choice is saved on this device.
- **Online-first routing** — OpenRouter → Gemini → Groq (whichever you enable with a free key) → keyless public relay. If online models fail or the network drops, it falls back automatically with no action from you.
- **Offline fallback** — optional Ollama on your machine, otherwise a built-in in-app model (Qwen2.5 0.5B Instruct via transformers.js) that you download once while online. WebGPU is used when the browser offers it, WASM otherwise.
- **Voice** — hands-free conversation through the browser's Web Speech API with a wake word (“Jarvis” by default, or the active persona's name; plus a follow-up window), spoken replies through built-in system voices, and push-to-talk that uses an on-device Whisper model once you download the offline voice pack.
- **Instant local skills** (no model call, online or offline): arithmetic, timers and reminders, “remember that…”, open websites, small talk, and live weather via Open-Meteo.
- **Private by default** — keys, chat history, memories and settings stay in your browser's local storage. There is no server and no telemetry.
- **Installable** — installs as a PWA from the browser (Install button appears in the top bar when available).

## Try it

```bash
bun install
bun run dev        # http://localhost:3000
bun run build      # production build in dist/
bun run preview    # serve the production build on http://localhost:4173
```

Click through the boot sequence, then try the quick commands on the right or type a question. Good first checks: “What is 12 * 8 + 4?”, “What's the weather in Tokyo?”, “Set a timer for 5 minutes”, “Remember that I prefer short answers”, “Open GitHub”.

## Models and keys

Open **Settings → Intelligence** to enable providers. Keys are free to create and are stored only on this device.

| Route | Key needed | Default model | Notes |
| --- | --- | --- | --- |
| OpenRouter | Yes (free tier) | `google/gemma-4-31b-it:free` | Any `:free` model works. Prefer models that do not reason by default; reasoning is requested off, and models that require it can spend the whole budget thinking and return no text. |
| Google Gemini | Yes (free tier) | `gemini-2.5-flash` | Uses the `x-goog-api-key` header. |
| Groq | Yes (free tier) | `llama-3.3-70b-versatile` | Fast OpenAI-compatible endpoint. |
| Public relay (Pollinations) | No | `openai` | Keyless and on by default. Called as a plain JSON request (its streaming mode stalls and its `private` flag fails). Shared limit of one reply per 45 seconds per network; when it refuses, the HUD says why. |

Without any key, JARVIS depends on the public relay, which is the least reliable link in the chain. Adding one free key is the most dependable way to keep online answers flowing.

**CORS:** preflight requests from an app-like browser origin to OpenRouter, Groq, Gemini's streaming endpoint and the Pollinations relay all returned permissive CORS headers, so no proxy is needed. Actual authenticated calls with real keys were not exercised in this workspace.

## Offline mode

1. Open **Settings → Offline packs** while you have internet.
2. Download the **offline brain** (about 0.5 GB) for text answers with no connection.
3. Optionally download the **offline voice pack** (Whisper Tiny English, about 90 MB) for push-to-talk speech recognition with no connection.
4. Optional, for desktop users who already run it: enable **Ollama** in the same tab and point it at `http://127.0.0.1:11434`. If Ollama is enabled, it is tried before the built-in brain.

When you are offline, the top bar shows **OFFLINE**, the core turns amber/red on errors, and general questions route to the selected offline engine. Local skills (math, timers, memory, opening sites) always answer instantly regardless of connection.

The offline packs were wired up and the model files exist on Hugging Face, but the full download-and-inference path has not been exercised end-to-end in this workspace (no GPU here, limited disk quota).

## Voice

- **Hands-free:** open Settings → Voice, keep “wake word” on, then click the microphone dock button and say “Jarvis, …” (or “Friday, …”, “Ultron, …”, “Edith, …” for the other personas). This relies on the browser's `SpeechRecognition` API, which today means Chromium-based browsers (Chrome, Edge). Where it is unavailable the app says so and falls back to typing and push-to-talk.
  - If the browser's online speech service can't be reached (`network` error), JARVIS automatically tries Chrome's on-device recognizer once (Chrome 138+, downloading its language pack if offered). If that isn't available either, it explains the likely causes: Brave, Opera and plain Chromium ship without a speech service, and a firewall, VPN or ad-blocker can block it. Microsoft Edge (built into Windows 11) and Google Chrome work best; on Linux Chromium builds the service is usually missing, so use push-to-talk there.
- **Push-to-talk:** hold the PTT button and speak. It always records and transcribes on your device with the offline voice pack (Whisper Tiny English), so it works online and offline and needs no network at all — download the pack once in Settings → Offline packs.
- **Spoken replies:** on by default; pick a voice and rate in Settings → Voice. What the voice sounds like depends on voices installed on your device.

Real microphone input, wake-word detection and speech output were not verified in the headless test browser used here.

## Install as an app

- **Any desktop or Android browser:** use the **Install** button in the top bar (or the browser's own “Install app” menu). The production build ships a service worker that precaches the app shell (scripts, styles, fonts and icons, 44 files) on the first visit. Checked in the production preview: after one online visit, reloading with the network disabled brings the full HUD back and local skills still answer; model calls and offline models behave as described above. Installing through the browser's OS prompt itself was not exercised in the headless test browser.
- **Windows / Linux desktop shell (Tauri 2):** source and configuration are in `src-tauri/` (window, app icons, opener plugin permission for opening links). With Rust installed:
  ```bash
  bun add -g @tauri-apps/cli   # or use the local dev dependency via bun run
  bun run desktop:dev           # live desktop window
  bun run desktop:build         # installers: NSIS/MSI on Windows, deb/AppImage/rpm on Ubuntu
  ```
- **Android shell (Capacitor 9):** configuration is in `capacitor.config.ts`, and the generated native project is in `android/` (app id `ai.jarvis.hud`, microphone and internet permissions, launcher icons). With JDK 21 and the Android SDK installed:
  ```bash
  bun run build
  bun run android:sync          # copies dist/ into the Android project
  bun run android:build         # ./gradlew assembleDebug → android/app/build/outputs/apk/debug/
  ```
- **CI:** `.github/workflows/native-builds.yml` builds the web bundle, Windows and Ubuntu desktop bundles, and the Android debug APK on GitHub-hosted runners and uploads them as artifacts. It has not been run yet.

**Nothing has been compiled for Windows, Android or Ubuntu in this workspace** — it has no Rust toolchain, no JDK/Android SDK and no Windows host. The PWA path is the only route verified here, and only as a production build served locally (offline shell reload); a real OS-level install prompt was not exercised.

## Tests and checks

```bash
bun run typecheck
bun run lint
bun run test
bun run build
```

Unit tests cover the safe math evaluator, duration parsing, local skills, SSE parsing and delta extraction, speech chunking, settings storage merging, and the full online → Ollama → local fallback router logic with a mocked transport. The repository's JUnit report is written with `bun run test -- --reporter=default --reporter=junit --outputFile.junit=test-results/junit.xml`.

## Honest limits

- The keyless public relay was rate-limited or rejected its default model from this network during development; expect it to be flaky.
- Offline brain/voice downloads, WebGPU/WASM inference inside the app, and Android WebView storage for large model caches are untested end to end.
- Hands-free speech recognition needs a Chromium-based browser; the Android WebView may not provide it, leaving push-to-talk with the offline pack as the voice input there.
- Timers and reminders only run while the app page is open. There is no background service.
- JARVIS cannot launch apps, control smart devices, make calls or read files, and does not pretend to.
- HUD telemetry shows real values from this device (uplink probe, active route, pack readiness, memory count). Nothing is sent anywhere.
- The right column fits a 1440×900 window; on shorter windows it scrolls inside the panel.

## Project map

```
src/                 React UI, hooks, libs and the local-AI worker
  lib/router.ts      online-first routing + automatic fallback
  lib/providers.ts   OpenRouter / Gemini / Groq / relay / Ollama clients
  lib/skills.ts      instant local skills (math, timers, memory, weather, links)
  workers/           transformers.js worker for offline text + speech
public/              PWA manifest, service worker, icons, self-hosted ONNX runtime
src-tauri/           Tauri 2 desktop shell (Rust)
android/             Capacitor 9 Android project (generated, icons and permissions applied)
scripts/             icon rendering, ONNX runtime asset copy
artifacts/           screenshots from browser checks
```

## Credits

- Fonts: Orbitron, Rajdhani and Share Tech Mono via Fontsource (SIL Open Font License).
- Icons: [Lucide](https://lucide.dev) (ISC License).
- In-app inference: [Transformers.js](https://huggingface.co/docs/transformers.js) with ONNX Runtime Web (MIT), models [Qwen2.5-0.5B-Instruct](https://huggingface.co/onnx-community/Qwen2.5-0.5B-Instruct) and [whisper-tiny.en](https://huggingface.co/onnx-community/whisper-tiny.en) (Apache-2.0 / MIT).
- Weather data: [Open-Meteo](https://open-meteo.com) (free, no key).
