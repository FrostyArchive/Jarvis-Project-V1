import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown, Download, Settings } from "lucide-react";
import type { PersonaId } from "../types";
import { PERSONA_LIST, type PersonaProfile } from "../lib/personas";
import { rgbToHex, swatchBackground, themePreset } from "../lib/theme";

interface TopBarProps {
  online: boolean;
  latencyMs: number | null;
  canInstall: boolean;
  persona: PersonaProfile;
  onInstall: () => void;
  onOpenSettings: () => void;
  onPersonaChange: (id: PersonaId) => void;
}

export function TopBar({ online, latencyMs, canInstall, persona, onInstall, onOpenSettings, onPersonaChange }: TopBarProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) setMenuOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenuOpen(false);
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [menuOpen]);

  return (
    <header className="topbar">
      <div className="brand">
        <img className="brand-mark" src="/icon.svg" alt="" width={42} height={42} />
        <div className="brand-copy">
          <h1 className="brand-word">
            {persona.brandWord}
            <span>.</span>
          </h1>
          <p className="brand-sub">{persona.tagline}</p>
        </div>
      </div>

      <div className="topbar-center" aria-hidden="true">
        <span className="topbar-rule" />
        <span className="topbar-tag">{persona.designator}</span>
        <span className="topbar-rule" />
      </div>

      <div className="topbar-actions">
        {canInstall ? (
          <button type="button" className="btn btn-ghost install-btn" onClick={onInstall}>
            <Download size={14} aria-hidden="true" />
            <span>Install app</span>
          </button>
        ) : null}

        <div className="persona-switch-wrap" ref={wrapRef}>
          <button
            type="button"
            className="persona-switch"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            aria-label={`Switch assistant persona — current: ${persona.shortName}`}
            title="Switch persona"
            onClick={() => setMenuOpen((open) => !open)}
          >
            <span className="persona-switch-dot" aria-hidden="true" />
            <span className="persona-switch-name">{persona.shortName}</span>
            <ChevronDown size={13} aria-hidden="true" />
          </button>

          {menuOpen ? (
            <div className="persona-menu" role="menu" aria-label="Choose assistant persona">
              {PERSONA_LIST.map((item) => {
                const preset = themePreset(item.signatureTheme);
                const active = item.id === persona.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="menuitemradio"
                    aria-checked={active}
                    className={`persona-menu-item ${active ? "is-active" : ""}`}
                    onClick={() => {
                      onPersonaChange(item.id);
                      setMenuOpen(false);
                    }}
                  >
                    <span
                      className="persona-menu-swatch"
                      style={{ background: swatchBackground(preset.accentHex, preset.accent2Hex, rgbToHex(preset.bg)) }}
                      aria-hidden="true"
                    />
                    <span className="persona-menu-copy">
                      <strong>{item.shortName}</strong>
                      <small>{item.blurb}</small>
                    </span>
                    {active ? <Check size={14} aria-hidden="true" /> : null}
                  </button>
                );
              })}
            </div>
          ) : null}
        </div>

        <div
          className={`uplink-pill ${online ? "is-online" : "is-offline"}`}
          title={online ? "Internet reachable — online models are used first." : "No internet — local fallback will be used."}
        >
          <span className="status-dot" aria-hidden="true" />
          <span>{online ? "ONLINE" : "OFFLINE"}</span>
          {online && latencyMs !== null ? <small>{latencyMs} ms</small> : null}
        </div>

        <button type="button" className="icon-btn" onClick={onOpenSettings} aria-label="Open system settings" title="System settings">
          <Settings size={18} aria-hidden="true" />
        </button>
      </div>
    </header>
  );
}
