import { useEffect, useState } from "react";
import { getEnglishVoices } from "../lib/speech";

/** Voices load asynchronously in most browsers, so listen for voiceschanged. */
export function useSpeechVoices(): SpeechSynthesisVoice[] {
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>(() => getEnglishVoices());

  useEffect(() => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    const refresh = () => setVoices(getEnglishVoices());
    refresh();
    window.speechSynthesis.addEventListener("voiceschanged", refresh);
    const timer = window.setTimeout(refresh, 500);
    return () => {
      window.speechSynthesis.removeEventListener("voiceschanged", refresh);
      window.clearTimeout(timer);
    };
  }, []);

  return voices;
}
