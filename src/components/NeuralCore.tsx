import { useEffect, useLayoutEffect, useRef } from "react";
import type { CoreState } from "../types";
import { mixRgb, type Rgb } from "../lib/theme";

interface NeuralCoreProps {
  state: CoreState;
  level?: number;
  reduceMotion: boolean;
  caption: string;
  interim?: string;
  onToggle: () => void;
  /** Short designation shown in the corner bracket, e.g. "MK VII". */
  coreLabel: string;
  /** Changes whenever the HUD palette changes, so the canvas picks up new colours. */
  themeKey: string;
}

interface Particle {
  x: number;
  y: number;
  z: number;
  size: number;
  phase: number;
  warm: boolean;
}

interface Dust {
  x: number;
  y: number;
  phase: number;
  speed: number;
}

const TAU = Math.PI * 2;
const PARTICLE_COUNT = 420;

type CorePalette = { main: Rgb; bright: Rgb; accent: Rgb };
type CorePalettes = Record<CoreState, CorePalette>;

const WHITE: Rgb = [255, 255, 255];
const BLACK: Rgb = [0, 0, 0];
const FALLBACK_ACCENT: Rgb = [89, 226, 255];
const FALLBACK_ACCENT_2: Rgb = [255, 187, 92];

/** Derives every core state palette from the active HUD accent colours. */
function palettesFor(accent: Rgb, accent2: Rgb): CorePalettes {
  return {
    idle: {
      main: accent,
      bright: mixRgb(accent, WHITE, 0.72),
      accent: accent2,
    },
    listening: {
      main: mixRgb(accent, WHITE, 0.1),
      bright: mixRgb(accent, WHITE, 0.86),
      accent: mixRgb(accent2, WHITE, 0.12),
    },
    thinking: {
      main: mixRgb(accent2, BLACK, 0.03),
      bright: mixRgb(accent2, WHITE, 0.7),
      accent: mixRgb(accent, WHITE, 0.04),
    },
    speaking: {
      main: mixRgb(accent, WHITE, 0.12),
      bright: mixRgb(accent, WHITE, 0.9),
      accent: mixRgb(accent2, WHITE, 0.18),
    },
    error: {
      main: [255, 96, 112],
      bright: [255, 211, 215],
      accent: accent2,
    },
  };
}

/** Reads the active theme's accent channels from the CSS variables set by `applyTheme`. */
function readCoreColors(): { accent: Rgb; accent2: Rgb } {
  if (typeof window === "undefined") return { accent: FALLBACK_ACCENT, accent2: FALLBACK_ACCENT_2 };
  const style = window.getComputedStyle(document.documentElement);
  const parse = (name: string, fallback: Rgb): Rgb => {
    const parts = style.getPropertyValue(name).trim().split(/\s+/).map(Number);
    return parts.length === 3 && parts.every((value) => Number.isFinite(value)) ? (parts as Rgb) : fallback;
  };
  return {
    accent: parse("--accent-rgb", FALLBACK_ACCENT),
    accent2: parse("--accent-2-rgb", FALLBACK_ACCENT_2),
  };
}

const STATE_COPY: Record<CoreState, string> = {
  idle: "AWAITING COMMAND",
  listening: "CHANNEL OPEN",
  thinking: "NEURAL PROCESS",
  speaking: "VOICE SYNTHESIS",
  error: "SIGNAL FAULT",
};

function mulberry32(seed: number) {
  let value = seed;
  return () => {
    value = (value + 0x6d2b79f5) | 0;
    let t = Math.imul(value ^ (value >>> 15), value | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const random = mulberry32(90417);

const PARTICLES: Particle[] = Array.from({ length: PARTICLE_COUNT }, (_, index) => {
  const y = 1 - (index / (PARTICLE_COUNT - 1)) * 2;
  const ring = Math.sqrt(Math.max(0, 1 - y * y));
  const theta = index * 2.399963229728653;
  const jitter = 0.93 + random() * 0.1;
  return {
    x: Math.cos(theta) * ring * jitter,
    y: y * jitter,
    z: Math.sin(theta) * ring * jitter,
    size: 0.65 + random() * 1.45,
    phase: random() * TAU,
    warm: random() < 0.13,
  };
});

const DUST: Dust[] = Array.from({ length: 54 }, () => ({
  x: random(),
  y: random(),
  phase: random() * TAU,
  speed: 0.5 + random() * 1.1,
}));

/** Short-range links between nearby particles on the sphere, computed once. */
const CONNECTIONS: Array<[number, number]> = (() => {
  const links: Array<[number, number]> = [];
  for (let i = 0; i < PARTICLE_COUNT; i += 7) {
    let best = -1;
    let bestDistance = 0.34;
    for (let j = 0; j < PARTICLE_COUNT; j += 11) {
      if (j === i) continue;
      const a = PARTICLES[i];
      const b = PARTICLES[j];
      const distance = Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
      if (distance < bestDistance && distance > 0.08) {
        bestDistance = distance;
        best = j;
      }
    }
    if (best !== -1) links.push([i, best]);
  }
  return links;
})();

function rgba(color: Rgb, alpha: number): string {
  return `rgba(${color[0]},${color[1]},${color[2]},${Math.max(0, Math.min(1, alpha)).toFixed(3)})`;
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

export function NeuralCore({
  state,
  level = 0,
  reduceMotion,
  caption,
  interim,
  onToggle,
  coreLabel,
  themeKey,
}: NeuralCoreProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drawRef = useRef<(time: number) => void>(() => undefined);
  const colors = readCoreColors();
  const palettes = palettesFor(colors.accent, colors.accent2);
  const liveRef = useRef({ state, level, palettes });
  // The animation loop reads the latest state and colours after each commit.
  useLayoutEffect(() => {
    liveRef.current = { state, level, palettes };
  });

  // Sets up the canvas, keeps it sized to its container, and builds the frame renderer.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let width = 1;
    let height = 1;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      width = Math.max(1, rect.width);
      height = Math.max(1, rect.height);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    const draw = (time: number, activeState: CoreState, liveLevel: number, paletteSet: CorePalettes) => {
      const w = width;
      const h = height;
      ctx.clearRect(0, 0, w, h);

      const cx = w / 2;
      const cy = h * 0.5;
      const base = Math.min(w * 0.275, h * 0.262);
      const palette = paletteSet[activeState];
      const hasWebGpu = typeof navigator !== "undefined" && "gpu" in navigator;
      void hasWebGpu;

      const audio = activeState === "listening" ? clamp01(Math.max(liveLevel, 0.2 + 0.12 * Math.sin(time * 4.4))) : 0;
      const speechPulse =
        activeState === "speaking" ? clamp01(0.38 + 0.36 * Math.abs(Math.sin(time * 8.6)) + 0.24 * Math.abs(Math.sin(time * 15.7))) : 0;
      const energy =
        activeState === "thinking"
          ? 0.24 + 0.06 * Math.sin(time * 5)
          : activeState === "speaking"
            ? speechPulse
            : activeState === "listening"
              ? audio * 0.85
              : 0.035 + 0.02 * Math.sin(time * 1.6);

      const radius = base * (1 + energy * 0.05);
      const cosTilt = Math.cos(-0.22 + 0.04 * Math.sin(time * 0.3));
      const sinTilt = Math.sin(-0.22 + 0.04 * Math.sin(time * 0.3));
      const spinSpeed =
        activeState === "thinking" ? 0.66 : activeState === "listening" ? 0.36 : activeState === "speaking" ? 0.44 : 0.16;
      const spin = time * spinSpeed;

      const project = (particle: Particle): [number, number, number] => {
        const shell =
          activeState === "thinking"
            ? 1.02 - 0.11 + 0.075 * Math.sin(particle.y * 8 + time * 4.2 + particle.phase)
            : 1 + energy * 0.065 * Math.sin(particle.phase * 3 + time * 2.5);
        const px = particle.x * shell;
        const py = particle.y * shell * (1 + energy * 0.04 * Math.sin(time * 3 + particle.phase));
        const pz = particle.z * shell;
        const cosSpin = Math.cos(spin);
        const sinSpin = Math.sin(spin);
        const rx = px * cosSpin - pz * sinSpin;
        const rz = px * sinSpin + pz * cosSpin;
        const ty = py * cosTilt - rz * sinTilt;
        const tz = py * sinTilt + rz * cosTilt;
        const perspective = 3.3 / (3.3 + tz);
        return [cx + rx * radius * perspective, cy + ty * radius * perspective, clamp01((tz + 1) / 2)];
      };

      ctx.save();
      ctx.globalCompositeOperation = "lighter";

      // Backdrop aura.
      const backdrop = ctx.createRadialGradient(cx, cy, 0, cx, cy, radius * 2.4);
      backdrop.addColorStop(0, rgba(palette.main, 0.11 + energy * 0.07));
      backdrop.addColorStop(0.45, rgba(palette.main, 0.035));
      backdrop.addColorStop(1, rgba(palette.main, 0));
      ctx.fillStyle = backdrop;
      ctx.beginPath();
      ctx.arc(cx, cy, radius * 2.4, 0, TAU);
      ctx.fill();

      // Floating dust motes.
      for (const mote of DUST) {
        const dx = mote.x * w + Math.sin(time * mote.speed + mote.phase) * 12;
        const dy = mote.y * h + Math.cos(time * mote.speed * 0.8 + mote.phase) * 8;
        const alpha = 0.07 + 0.22 * (0.5 + 0.5 * Math.sin(time * 1.1 + mote.phase));
        ctx.fillStyle = rgba(palette.bright, alpha);
        ctx.beginPath();
        ctx.arc(dx, dy, 1, 0, TAU);
        ctx.fill();
      }

      // Outer instrument ring with ticks and a slow radar sweep.
      const tickRadius = radius * 1.71;
      ctx.lineWidth = 1;
      ctx.strokeStyle = rgba(palette.main, 0.1);
      ctx.beginPath();
      ctx.arc(cx, cy, tickRadius, 0, TAU);
      ctx.stroke();

      const tickDirection = activeState === "thinking" ? 2.2 : 1;
      for (let i = 0; i < 72; i += 1) {
        const angle = (i / 72) * TAU + time * 0.035 * tickDirection;
        const major = i % 6 === 0;
        const inner = tickRadius + (major ? 8 : 4);
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(angle) * tickRadius, cy + Math.sin(angle) * tickRadius);
        ctx.lineTo(cx + Math.cos(angle) * inner, cy + Math.sin(angle) * inner);
        ctx.strokeStyle = rgba(major ? palette.accent : palette.main, major ? 0.42 : 0.2);
        ctx.lineWidth = major ? 1.4 : 1;
        ctx.stroke();
      }

      const sweep = time * (activeState === "thinking" ? 1.5 : 0.8);
      ctx.beginPath();
      ctx.arc(cx, cy, tickRadius + 13, 0, TAU);
      ctx.setLineDash([1, 9]);
      ctx.strokeStyle = rgba(palette.main, 0.16);
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.arc(cx, cy, tickRadius + 13, sweep, sweep + 0.42);
      ctx.strokeStyle = rgba(palette.accent, 0.7);
      ctx.lineWidth = 2;
      ctx.lineCap = "round";
      ctx.stroke();
      ctx.lineCap = "butt";

      // Energy ripples for active states.
      if (activeState !== "idle" && activeState !== "error") {
        const speed = activeState === "thinking" ? 0.42 : 0.68;
        for (let i = 0; i < 3; i += 1) {
          const progress = (time * speed + i / 3) % 1;
          const ringRadius = radius * (0.56 + progress * 1.02);
          ctx.beginPath();
          ctx.arc(cx, cy, ringRadius, 0, TAU);
          ctx.strokeStyle = rgba(palette.main, (1 - progress) ** 2 * (activeState === "thinking" ? 0.16 : 0.25));
          ctx.lineWidth = 1.2;
          ctx.stroke();
        }
      }

      // Tilted orbit rings with moving arcs and bright heads.
      const drawOrbit = (
        rxFactor: number,
        ryFactor: number,
        rotation: number,
        offset: number,
        direction: 1 | -1,
        arcs: Array<[number, number]>,
        alpha: number,
        lineWidth = 1.4,
      ) => {
        const rx = radius * rxFactor;
        const ry = radius * ryFactor;
        for (const [start, length] of arcs) {
          const from = direction * offset + start;
          const to = from + length;
          ctx.beginPath();
          ctx.ellipse(cx, cy, rx, ry, rotation, from, to);
          ctx.strokeStyle = rgba(palette.main, alpha);
          ctx.lineWidth = lineWidth;
          ctx.lineCap = "round";
          ctx.stroke();
          const hx = cx + Math.cos(to) * rx * Math.cos(rotation) - Math.sin(to) * ry * Math.sin(rotation);
          const hy = cy + Math.cos(to) * rx * Math.sin(rotation) + Math.sin(to) * ry * Math.cos(rotation);
          ctx.fillStyle = rgba(palette.bright, 0.92);
          ctx.beginPath();
          ctx.arc(hx, hy, lineWidth + 1.3, 0, TAU);
          ctx.fill();
        }
      };

      const wobble = 0.045 * Math.sin(time * 0.45);
      drawOrbit(1.56, 0.4, -0.43 + wobble, time * 0.5, 1, [[0.2, 0.9], [1.7, 0.65], [3.0, 1.15]], 0.56, 1.6);
      drawOrbit(1.67, 0.44, 0.57 - wobble, time * 0.4, -1, [[0.5, 0.6], [1.8, 0.95], [3.3, 0.75]], 0.36, 1.3);
      drawOrbit(
        1.12,
        0.22,
        0.14 + 0.18 * Math.sin(time * 0.4),
        time * (activeState === "thinking" ? 1.25 : 0.68),
        1,
        [[0.3, 1.35], [2.5, 0.95]],
        0.48,
        1.1,
      );

      // Faint neural links between neighbouring nodes.
      ctx.lineWidth = 0.6;
      for (const [a, b] of CONNECTIONS) {
        const [ax, ay, aDepth] = project(PARTICLES[a]);
        const [bx, by, bDepth] = project(PARTICLES[b]);
        const depth = (aDepth + bDepth) / 2;
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.lineTo(bx, by);
        ctx.strokeStyle = rgba(palette.main, 0.04 + depth * 0.14 * (0.5 + energy));
        ctx.stroke();
      }

      // Holographic particle sphere.
      for (const particle of PARTICLES) {
        const [sx, sy, depth] = project(particle);
        const alpha = (0.24 + 0.76 * depth) * (activeState === "idle" ? 0.72 : 0.94);
        const color = particle.warm ? palette.accent : particle.size > 1.45 ? palette.bright : palette.main;
        const size = particle.size * (0.62 + depth * 0.78) * (1 + energy * 0.16);
        if (particle.size > 1.5 && depth > 0.62) {
          ctx.fillStyle = rgba(color, alpha * 0.15);
          ctx.beginPath();
          ctx.arc(sx, sy, size * 3.4, 0, TAU);
          ctx.fill();
        }
        ctx.fillStyle = rgba(color, alpha);
        ctx.beginPath();
        ctx.arc(sx, sy, size, 0, TAU);
        ctx.fill();
      }

      // Front orbit accents passing in front of the sphere.
      drawOrbit(1.56, 0.4, -0.43 + wobble, time * 0.5, 1, [[4.2, 0.42]], 0.8, 1.8);

      // Luminous core.
      const coreRadius = radius * 0.285 * (1 + energy * 0.15);
      const glow = ctx.createRadialGradient(cx, cy, 0, cx, cy, coreRadius * 3.6);
      glow.addColorStop(0, rgba(palette.main, 0.72));
      glow.addColorStop(0.24, rgba(palette.main, 0.28));
      glow.addColorStop(0.58, rgba(palette.main, 0.07));
      glow.addColorStop(1, rgba(palette.main, 0));
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(cx, cy, coreRadius * 3.6, 0, TAU);
      ctx.fill();

      const orb = ctx.createRadialGradient(
        cx - coreRadius * 0.26,
        cy - coreRadius * 0.3,
        coreRadius * 0.04,
        cx,
        cy,
        coreRadius,
      );
      orb.addColorStop(0, "rgba(255,255,255,0.98)");
      orb.addColorStop(0.28, rgba(palette.bright, 0.95));
      orb.addColorStop(0.68, rgba(palette.main, 0.55));
      orb.addColorStop(1, rgba(palette.main, 0.06));
      ctx.fillStyle = orb;
      ctx.beginPath();
      ctx.arc(cx, cy, coreRadius, 0, TAU);
      ctx.fill();

      // Rotating core segments and tiny crosshair.
      ctx.beginPath();
      ctx.arc(cx, cy, coreRadius * 1.28, 0, TAU);
      ctx.setLineDash([2, 7]);
      ctx.strokeStyle = rgba(palette.bright, 0.35);
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.setLineDash([]);

      const coreSpin = activeState === "thinking" ? 2.4 : 1.2;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.arc(cx, cy, coreRadius * 1.52, time * coreSpin, time * coreSpin + 0.95);
      ctx.strokeStyle = rgba(palette.accent, 0.72);
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(cx, cy, coreRadius * 1.52, -time * coreSpin * 0.7 - 0.6, -time * coreSpin * 0.7 - 0.1);
      ctx.strokeStyle = rgba(palette.bright, 0.58);
      ctx.lineWidth = 1.4;
      ctx.stroke();
      ctx.lineCap = "butt";

      ctx.restore();
    };

    drawRef.current = (time: number) => {
      const live = liveRef.current;
      draw(time, live.state, live.level, live.palettes);
    };

    resize();
    const observer = new ResizeObserver(() => {
      resize();
      drawRef.current(1.1);
    });
    observer.observe(canvas);
    drawRef.current(1.1);

    return () => observer.disconnect();
  }, []);

  // Animation loop. With reduced motion the scene renders a single calm frame.
  useEffect(() => {
    if (reduceMotion) {
      drawRef.current(1.1);
      return;
    }
    let frame = 0;
    const loop = (now: number) => {
      drawRef.current(now / 1000);
      frame = window.requestAnimationFrame(loop);
    };
    frame = window.requestAnimationFrame(loop);
    return () => window.cancelAnimationFrame(frame);
  }, [reduceMotion]);

  // Redraw immediately when state or palette changes in reduced-motion mode (and cover resize-free static updates).
  useEffect(() => {
    if (reduceMotion) drawRef.current(1.1);
  }, [reduceMotion, state, level, themeKey]);

  const palette = palettes[state];
  const interactiveLabel = `${STATE_COPY[state]}. ${caption}. Activate to toggle voice input.`;

  return (
    <div className={`core-panel state-${state}`} style={{ "--core-color": `rgb(${palette.main.join(",")})` } as React.CSSProperties}>
      <div className="core-stage">
        <canvas ref={canvasRef} className="core-canvas" aria-hidden="true" />
        <div className="core-scanline" aria-hidden="true" />
        <span className="core-corner core-corner--tl" aria-hidden="true">
          ARC CORE // {coreLabel}
        </span>
        <span className="core-corner core-corner--tr" aria-hidden="true">
          NEURAL MESH // {PARTICLE_COUNT} NODES
        </span>
        <span className="core-side core-side--left" aria-hidden="true">
          LOCAL-FIRST
        </span>
        <span className="core-side core-side--right" aria-hidden="true">
          ZERO TELEMETRY
        </span>
        <span className="core-bracket core-bracket--tl" aria-hidden="true" />
        <span className="core-bracket core-bracket--tr" aria-hidden="true" />
        <span className="core-bracket core-bracket--bl" aria-hidden="true" />
        <span className="core-bracket core-bracket--br" aria-hidden="true" />
        <button type="button" className="core-hit" onClick={onToggle} aria-label={interactiveLabel} />
      </div>

      <div className="core-readout" aria-live="polite">
        <div className="core-state-line">
          <span className="core-state-dot" aria-hidden="true" />
          <span className="core-state-name">{STATE_COPY[state]}</span>
          <span className={`core-state-rule ${state === "thinking" || state === "error" ? "is-warm" : ""}`} aria-hidden="true" />
        </div>
        <p className={`core-caption-main ${interim ? "is-interim" : ""}`}>{interim || caption}</p>
      </div>
    </div>
  );
}
