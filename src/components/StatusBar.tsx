import { APP_VERSION } from "../config";
import type { PersonaProfile } from "../lib/personas";

interface StatusBarProps {
  online: boolean;
  installed: boolean;
  persona: PersonaProfile;
}

export function StatusBar({ online, installed, persona }: StatusBarProps) {
  return (
    <footer className="statusbar">
      <span className="statusbar-left">{persona.statusLine}</span>
      <span className="statusbar-center">
        SECURE LOCAL SESSION <i>•</i> NO TELEMETRY <i>•</i> {online ? "CLOUD LINK ACTIVE" : "LOCAL FALLBACK"}
      </span>
      <span className="statusbar-right">
        {installed ? "INSTALLED" : "WEB"} <i>•</i> v{APP_VERSION}
      </span>
    </footer>
  );
}
