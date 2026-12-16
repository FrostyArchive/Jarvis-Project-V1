/* Thin typed wrapper around the browser's free SpeechRecognition API (Chrome, Edge, Android Chrome). */

export interface RecognitionAlternative {
  transcript: string;
  confidence: number;
}

export interface RecognitionResult {
  isFinal: boolean;
  length: number;
  [index: number]: RecognitionAlternative;
}

export interface RecognitionEvent {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: RecognitionResult;
  };
}

export interface RecognitionErrorEvent {
  error: string;
  message?: string;
}

export interface SpeechRecognitionInstance {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  maxAlternatives: number;
  /** Chrome's on-device recognition: when true the browser does not call a cloud speech service. */
  processLocally?: boolean;
  start: () => void;
  stop: () => void;
  abort: () => void;
  onresult: ((event: RecognitionEvent) => void) | null;
  onerror: ((event: RecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
  onstart: (() => void) | null;
}

export type SpeechRecognitionConstructor = new () => SpeechRecognitionInstance;

export type OnDeviceAvailability = "available" | "downloadable" | "downloading" | "unavailable";

interface SpeechRecognitionConstructorWithOnDevice extends SpeechRecognitionConstructor {
  available?: (options: { langs: string[]; processLocally?: boolean }) => Promise<OnDeviceAvailability>;
  install?: (options: { langs: string[]; processLocally?: boolean }) => Promise<boolean>;
}

export function getSpeechRecognitionConstructor(): SpeechRecognitionConstructor | null {
  if (typeof window === "undefined") return null;
  const candidate = window as unknown as {
    SpeechRecognition?: SpeechRecognitionConstructor;
    webkitSpeechRecognition?: SpeechRecognitionConstructor;
  };
  return candidate.SpeechRecognition ?? candidate.webkitSpeechRecognition ?? null;
}

export function isSpeechRecognitionSupported(): boolean {
  return getSpeechRecognitionConstructor() !== null;
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        clearTimeout(timer);
        resolve(null);
      },
    );
  });
}

export type OnDeviceProgress = "preparing-on-device";

/**
 * Chrome's on-device recognizer ships for desktop Chrome/Edge on Windows, macOS and ChromeOS.
 * Elsewhere (Linux, Android) the API object may exist but the speech service does not, and
 * probing it can take the page down, so the fallback is only attempted where it can work.
 */
function platformOffersOnDeviceSpeech(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent || "";
  if (/Android|iPhone|iPad|Mobile/i.test(ua)) return false;
  return /Windows NT|Macintosh|CrOS/i.test(ua);
}

/**
 * Makes Chrome's on-device speech recognizer usable for a language, downloading the
 * language pack if the browser offers one (needs internet once, then works offline).
 * Returns false when the browser has no on-device recognizer or no pack is offered.
 * Deliberately never throws: any failure just means "keep using the network path".
 */
export async function prepareOnDeviceSpeech(
  lang: string,
  onProgress?: (progress: OnDeviceProgress) => void,
): Promise<boolean> {
  if (!platformOffersOnDeviceSpeech()) return false;
  const Constructor = getSpeechRecognitionConstructor() as SpeechRecognitionConstructorWithOnDevice | null;
  if (!Constructor || typeof Constructor.available !== "function") return false;

  try {
    const status = await withTimeout(Constructor.available({ langs: [lang], processLocally: true }), 5000);
    if (status === "available") return true;
    if (status !== "downloadable" && status !== "downloading") return false;
    if (typeof Constructor.install !== "function") return false;

    onProgress?.("preparing-on-device");
    const installed = await withTimeout(Constructor.install({ langs: [lang], processLocally: true }), 180_000);
    if (installed !== true) return false;
    const after = await withTimeout(Constructor.available({ langs: [lang], processLocally: true }), 5000);
    return after === "available";
  } catch {
    return false;
  }
}
