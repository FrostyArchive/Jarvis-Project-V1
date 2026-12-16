import { useEffect, useRef } from "react";
import {
  getSpeechRecognitionConstructor,
  prepareOnDeviceSpeech,
  type OnDeviceProgress,
  type SpeechRecognitionInstance,
} from "../lib/stt";

const ERROR_MESSAGES: Record<string, string> = {
  "not-allowed": "permission",
  "service-not-allowed": "permission",
  "audio-capture": "audio-capture",
  network: "network",
};

interface Options {
  /** When true, keeps a continuous recognition session alive and restarts it if the browser ends it. */
  active: boolean;
  lang: string;
  onFinal: (transcript: string) => void;
  onInterim: (transcript: string) => void;
  onError: (kind: string) => void;
  /** Optional status updates while switching to the browser's on-device recognizer. */
  onNotice?: (notice: "on-device" | OnDeviceProgress) => void;
}

/**
 * Continuous, self-restarting browser speech recognition. Results are passed as
 * final transcript chunks so callers can implement wake-word and follow-up logic.
 *
 * When the browser's cloud speech service is unreachable ("network"), this tries the
 * browser's on-device recognizer once (Chrome 138+), which needs no network at all.
 */
export function useSpeechRecognition({ active, lang, onFinal, onInterim, onError, onNotice }: Options): void {
  const handlers = useRef({ onFinal, onInterim, onError, onNotice });
  handlers.current = { onFinal, onInterim, onError, onNotice };
  // Languages for which the on-device recognizer already took over, so resuming the mic
  // after a reply goes straight to it instead of failing over the network route again.
  const localLangsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (!active) {
      handlers.current.onInterim("");
      return;
    }

    const Constructor = getSpeechRecognitionConstructor();
    if (!Constructor) {
      handlers.current.onError("unsupported");
      return;
    }

    let disposed = false;
    let recognition: SpeechRecognitionInstance | null = null;
    let restartTimer: number | undefined;
    let startedAt = 0;
    let localMode = localLangsRef.current.has(lang);
    let fallbackAttempted = localMode;
    let fallbackPending = false;

    const detach = (instance: SpeechRecognitionInstance) => {
      instance.onstart = null;
      instance.onresult = null;
      instance.onerror = null;
      instance.onend = null;
      try {
        instance.abort();
      } catch {
        // Recognition may already have ended.
      }
    };

    const scheduleRestart = (delay: number) => {
      if (disposed) return;
      window.clearTimeout(restartTimer);
      restartTimer = window.setTimeout(start, delay);
    };

    const switchToOnDevice = async () => {
      fallbackPending = true;
      detach(recognition!);
      recognition = null;
      const ready = await prepareOnDeviceSpeech(lang, (progress) => {
        if (!disposed) handlers.current.onNotice?.(progress);
      });
      fallbackPending = false;
      if (disposed) return;
      if (ready) {
        localMode = true;
        localLangsRef.current.add(lang);
        handlers.current.onNotice?.("on-device");
        scheduleRestart(80);
      } else {
        // No on-device recognizer available: report the network failure to the user.
        disposed = true;
        handlers.current.onError("network");
      }
    };

    const start = () => {
      if (disposed) return;
      try {
        const instance = new Constructor();
        instance.continuous = true;
        instance.interimResults = true;
        instance.lang = lang;
        instance.maxAlternatives = 1;
        if (localMode) instance.processLocally = true;

        instance.onstart = () => {
          startedAt = Date.now();
        };

        instance.onresult = (event) => {
          let interim = "";
          let finalText = "";
          for (let i = event.resultIndex; i < event.results.length; i += 1) {
            const result = event.results[i];
            const transcript = result?.[0]?.transcript ?? "";
            if (result.isFinal) finalText += `${transcript} `;
            else interim += `${transcript} `;
          }
          if (interim.trim()) handlers.current.onInterim(interim.trim());
          if (finalText.trim()) {
            handlers.current.onInterim("");
            handlers.current.onFinal(finalText.trim());
          }
        };

        instance.onerror = (event) => {
          if (event.error === "network" && !localMode && !fallbackAttempted && !fallbackPending && recognition === instance) {
            fallbackAttempted = true;
            void switchToOnDevice();
            return;
          }
          const mapped = ERROR_MESSAGES[event.error];
          if (mapped) {
            // Stop restarting for errors the user must resolve (permission, offline speech service, no mic).
            disposed = true;
            handlers.current.onError(mapped);
            return;
          }
          // "no-speech", "aborted" and transient errors are handled by the restart timer in onend.
        };

        instance.onend = () => {
          if (disposed || fallbackPending) return;
          const lived = Date.now() - startedAt;
          scheduleRestart(lived < 1200 ? 700 : 250);
        };

        recognition = instance;
        instance.start();
      } catch {
        scheduleRestart(900);
      }
    };

    start();

    return () => {
      disposed = true;
      window.clearTimeout(restartTimer);
      if (recognition) {
        const instance = recognition;
        recognition = null;
        detach(instance);
      }
      handlers.current.onInterim("");
    };
  }, [active, lang]);
}
