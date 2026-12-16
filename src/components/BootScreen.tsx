import { useCallback, useEffect, useRef, useState } from "react";
import type { PersonaProfile } from "../lib/personas";

const LINES = ["NEURAL CORE", "VOICE INTERFACE", "SECURITY LAYER", "ONLINE ROUTER"];

interface BootScreenProps {
  persona: PersonaProfile;
  onDone: () => void;
}

export function BootScreen({ persona, onDone }: BootScreenProps) {
  const [step, setStep] = useState(0);
  const [leaving, setLeaving] = useState(false);
  const finishedRef = useRef(false);

  const finish = useCallback(() => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    setLeaving(true);
    window.setTimeout(onDone, reduce ? 0 : 420);
  }, [onDone]);

  useEffect(() => {
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const timers: number[] = [];
    if (reduce) {
      timers.push(window.setTimeout(finish, 220));
    } else {
      LINES.forEach((_, index) => {
        timers.push(window.setTimeout(() => setStep(index + 1), 360 + index * 270));
      });
      timers.push(window.setTimeout(finish, 1850));
    }
    const onKey = () => finish();
    window.addEventListener("keydown", onKey);
    return () => {
      timers.forEach((timer) => window.clearTimeout(timer));
      window.removeEventListener("keydown", onKey);
    };
  }, [finish]);

  return (
    <div
      className={`boot-screen ${leaving ? "is-leaving" : ""}`}
      role="status"
      aria-label={`${persona.displayName} is starting`}
      onClick={finish}
    >
      <div className="boot-grid" aria-hidden="true" />
      <div className="boot-frame">
        <div className="boot-reticle" aria-hidden="true">
          <span className="boot-ring boot-ring--outer" />
          <span className="boot-ring boot-ring--inner" />
          <img src="/icon.svg" alt="" width={132} height={132} />
          <span className="boot-scan" />
        </div>

        <p className="boot-eyebrow">{persona.bootEyebrow}</p>
        <h1 className="boot-word">
          {persona.brandWord}
          <span>.</span>
        </h1>
        <p className="boot-tag">{persona.tagline}</p>

        <div className="boot-lines" aria-hidden="true">
          {LINES.map((line, index) => (
            <div key={line} className={`boot-line ${index < step ? "is-done" : ""}`}>
              <span>{line}</span>
              <i />
              <b>{index < step ? "ONLINE" : "SYNCING"}</b>
            </div>
          ))}
        </div>

        <div className="boot-progress" aria-hidden="true">
          <span style={{ width: `${(step / LINES.length) * 100}%` }} />
        </div>

        <button
          type="button"
          className="boot-skip"
          onClick={(event) => {
            event.stopPropagation();
            finish();
          }}
        >
          Skip intro
        </button>
      </div>
    </div>
  );
}
