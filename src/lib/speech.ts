/* Text-to-speech helpers built on the free, system-provided Web Speech API. */

export interface SpeakResult {
  cancel: () => void;
}

export interface SpeakOptions {
  voiceURI?: string;
  rate?: number;
  onStart?: () => void;
  onEnd?: () => void;
}

export function isSpeechSynthesisSupported(): boolean {
  return typeof window !== "undefined" && "speechSynthesis" in window && typeof SpeechSynthesisUtterance !== "undefined";
}

export function getEnglishVoices(): SpeechSynthesisVoice[] {
  if (!isSpeechSynthesisSupported()) return [];
  return window.speechSynthesis.getVoices().filter((voice) => voice.lang.toLowerCase().startsWith("en"));
}

const PREFERRED_VOICE_NAMES = /daniel|george|arthur|oliver|ryan|guy|christopher|david|libby|sonia|google uk english male/i;

export function pickVoice(voices: SpeechSynthesisVoice[], voiceURI: string): SpeechSynthesisVoice | null {
  if (voices.length === 0) return null;
  if (voiceURI) {
    const exact = voices.find((voice) => voice.voiceURI === voiceURI);
    if (exact) return exact;
  }
  const english = voices.filter((voice) => voice.lang.toLowerCase().startsWith("en"));
  const pool = english.length > 0 ? english : voices;
  const preferred = pool.find((voice) => PREFERRED_VOICE_NAMES.test(voice.name));
  if (preferred) return preferred;
  const localBritish = pool.find((voice) => voice.localService && /^en[-_]GB/i.test(voice.lang));
  if (localBritish) return localBritish;
  return pool.find((voice) => voice.localService) ?? pool[0] ?? null;
}

/** Converts markdown-ish model output into something pleasant to hear. */
export function stripForSpeech(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, " Code block omitted. ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/https?:\/\/\S+/g, " a web link ")
    .replace(/^[\s>*#-]+/gm, "")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/[*_~|]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function splitForSpeech(text: string, maxLength = 220): string[] {
  const clean = stripForSpeech(text);
  if (!clean) return [];
  const sentences = clean.match(/[^.!?]+[.!?]+|[^.!?]+$/g) ?? [clean];
  const chunks: string[] = [];
  let current = "";

  const pushLong = (sentence: string) => {
    let remaining = sentence.trim();
    while (remaining.length > maxLength) {
      let cut = remaining.lastIndexOf(" ", maxLength);
      if (cut < maxLength * 0.5) cut = maxLength;
      chunks.push(remaining.slice(0, cut).trim());
      remaining = remaining.slice(cut).trim();
    }
    if (remaining) current = remaining;
  };

  for (const rawSentence of sentences) {
    const sentence = rawSentence.trim();
    if (!sentence) continue;
    if (sentence.length > maxLength) {
      if (current) {
        chunks.push(current);
        current = "";
      }
      pushLong(sentence);
      if (current) {
        chunks.push(current);
        current = "";
      }
      continue;
    }
    if ((current + " " + sentence).trim().length > maxLength) {
      if (current) chunks.push(current);
      current = sentence;
    } else {
      current = `${current} ${sentence}`.trim();
    }
  }
  if (current) chunks.push(current);
  return chunks.filter(Boolean);
}

export function speakText(text: string, options: SpeakOptions = {}): SpeakResult {
  if (!isSpeechSynthesisSupported()) {
    options.onEnd?.();
    return { cancel: () => undefined };
  }

  const synth = window.speechSynthesis;
  const chunks = splitForSpeech(text).slice(0, 8);
  if (chunks.length === 0) {
    options.onEnd?.();
    return { cancel: () => undefined };
  }

  const voices = synth.getVoices();
  const voice = pickVoice(voices, options.voiceURI ?? "");
  const rate = Math.min(1.35, Math.max(0.75, options.rate ?? 1));
  let finished = false;
  let started = false;
  let completed = 0;

  const finish = () => {
    if (finished) return;
    finished = true;
    window.clearTimeout(safetyTimer);
    options.onEnd?.();
  };

  const safetyTimer = window.setTimeout(
    () => {
      synth.cancel();
      finish();
    },
    Math.max(12_000, text.length * 110 + 9_000),
  );

  synth.cancel();

  chunks.forEach((chunk, index) => {
    const utterance = new SpeechSynthesisUtterance(chunk);
    if (voice) utterance.voice = voice;
    utterance.lang = voice?.lang ?? "en-US";
    utterance.rate = rate;
    utterance.pitch = 0.9;
    utterance.volume = 1;
    utterance.onstart = () => {
      if (!started && !finished) {
        started = true;
        options.onStart?.();
      }
    };
    const chunkDone = () => {
      completed += 1;
      if (completed >= chunks.length) finish();
    };
    utterance.onend = chunkDone;
    utterance.onerror = chunkDone;
    synth.speak(utterance);
    if (index === 0 && !started) {
      // Some engines skip onstart; still reflect speaking state immediately.
      started = true;
      options.onStart?.();
    }
  });

  return {
    cancel: () => {
      synth.cancel();
      finish();
    },
  };
}

export function stopSpeaking(): void {
  if (isSpeechSynthesisSupported()) window.speechSynthesis.cancel();
}
