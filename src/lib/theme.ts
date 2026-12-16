import type { ThemeId, ThemePresetId } from "../types";

export type Rgb = [number, number, number];

export interface ThemeAnchors {
  /** Deepest background tone. */
  bg: Rgb;
  /** Mid surface tone used for panels, bars and cards. */
  surface: Rgb;
  /** Primary glow. */
  accent: Rgb;
  /** Secondary glow used for telemetry, highlights and small accents. */
  accent2: Rgb;
}

export interface ThemePreset extends ThemeAnchors {
  id: ThemePresetId;
  label: string;
  hint: string;
  accentHex: string;
  accent2Hex: string;
}

export interface ResolvedTheme {
  id: ThemeId;
  label: string;
  hint: string;
  /** Active primary glow as #rrggbb. */
  accentHex: string;
  /** Active secondary glow as #rrggbb. */
  accent2Hex: string;
  /** CSS custom properties to apply on the document root. */
  tokens: Record<string, string>;
}

export const THEME_PRESETS: ThemePreset[] = [
  {
    id: "mark7",
    label: "Mark VII",
    hint: "Arc-reactor cyan with amber telemetry",
    accentHex: "#59e2ff",
    accent2Hex: "#ffbb5c",
    bg: [2, 6, 12],
    surface: [8, 23, 37],
    accent: [89, 226, 255],
    accent2: [255, 187, 92],
  },
  {
    id: "friday",
    label: "Rescue Gold",
    hint: "Warm amber glow with soft gold highlights",
    accentHex: "#ff9f43",
    accent2Hex: "#ffd76e",
    bg: [9, 5, 3],
    surface: [34, 21, 11],
    accent: [255, 159, 67],
    accent2: [255, 215, 110],
  },
  {
    id: "ultron",
    label: "Ultron Red",
    hint: "Crimson core with ember highlights",
    accentHex: "#ff3d55",
    accent2Hex: "#ff9a62",
    bg: [8, 3, 5],
    surface: [32, 10, 15],
    accent: [255, 61, 85],
    accent2: [255, 154, 98],
  },
  {
    id: "edith",
    label: "Edith Violet",
    hint: "Violet core with magenta highlights",
    accentHex: "#c874ff",
    accent2Hex: "#ff6fa5",
    bg: [6, 3, 12],
    surface: [21, 12, 36],
    accent: [200, 116, 255],
    accent2: [255, 111, 165],
  },
];

export const DEFAULT_CUSTOM_ACCENT = "#59e2ff";
export const DEFAULT_CUSTOM_ACCENT2 = "#ffbb5c";

const WHITE: Rgb = [255, 255, 255];
const BLACK: Rgb = [0, 0, 0];
const RED: Rgb = [255, 107, 125];
const GREEN: Rgb = [89, 240, 194];

function clampByte(value: number): number {
  return Math.max(0, Math.min(255, Math.round(value)));
}

export function hexToRgb(hex: string): Rgb | null {
  const value = hex.trim().replace(/^#/, "");
  const full =
    value.length === 3
      ? value
          .split("")
          .map((char) => char + char)
          .join("")
      : value;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) return null;
  return [parseInt(full.slice(0, 2), 16), parseInt(full.slice(2, 4), 16), parseInt(full.slice(4, 6), 16)];
}

/** Returns a lowercase #rrggbb string, or null when the input is not a hex colour. */
export function normalizeHexColor(input: string): string | null {
  const rgb = hexToRgb(input);
  return rgb ? rgbToHex(rgb) : null;
}

export function rgbToHex(color: Rgb): string {
  return `#${color.map((channel) => clampByte(channel).toString(16).padStart(2, "0")).join("")}`;
}

export function mixRgb(a: Rgb, b: Rgb, t: number): Rgb {
  return [
    clampByte(a[0] + (b[0] - a[0]) * t),
    clampByte(a[1] + (b[1] - a[1]) * t),
    clampByte(a[2] + (b[2] - a[2]) * t),
  ];
}

function scaleRgb(color: Rgb, factor: number): Rgb {
  return [clampByte(color[0] * factor), clampByte(color[1] * factor), clampByte(color[2] * factor)];
}

/** Space-separated channels for use inside `rgb(var(--token) / alpha)`. */
function channels(color: Rgb): string {
  return `${color[0]} ${color[1]} ${color[2]}`;
}

function rgba(color: Rgb, alpha: number): string {
  return `rgba(${color[0]}, ${color[1]}, ${color[2]}, ${alpha})`;
}

function relativeLuminance(color: Rgb): number {
  const channel = (value: number) => {
    const c = value / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(color[0]) + 0.7152 * channel(color[1]) + 0.0722 * channel(color[2]);
}

/**
 * Lightens a custom accent until it can be read against the dark HUD. Keeps picks like
 * #101010 or #002244 from turning the interface unreadable while leaving brighter colours alone.
 */
export function ensureReadableAccent(color: Rgb, minLuminance = 0.2): Rgb {
  let current = color;
  for (let step = 0; step < 12 && relativeLuminance(current) < minLuminance; step += 1) {
    current = mixRgb(current, WHITE, 0.12);
  }
  return current;
}

/** Builds every themed CSS custom property from four anchor colours. */
export function buildThemeTokens(anchors: ThemeAnchors): Record<string, string> {
  const { bg, surface, accent, accent2 } = anchors;

  const accentSoft = mixRgb(accent, WHITE, 0.28);
  const accentBright = mixRgb(accent, WHITE, 0.5);
  const accentDeep = scaleRgb(accent, 0.78);
  const accentPale = mixRgb(accent, WHITE, 0.72);
  const lineRgb = mixRgb(accent, WHITE, 0.1);
  const surfaceHover = mixRgb(surface, accent, 0.07);
  const surfaceDeep = mixRgb(surface, bg, 0.55);
  const bgDeep = mixRgb(bg, BLACK, 0.45);
  const bgTop = mixRgb(bg, accent, 0.13);
  const bgBoot = mixRgb(surface, accent, 0.2);
  const bgMid = mixRgb(surface, bg, 0.6);
  const bgLow = mixRgb(bg, BLACK, 0.35);
  const glowA = scaleRgb(mixRgb(accent, surface, 0.35), 0.9);
  const glowB = mixRgb(accent2, surface, 0.18);
  const ice = mixRgb(WHITE, accent, 0.1);
  const text = mixRgb([233, 245, 250], accent, 0.08);
  const muted = mixRgb([139, 168, 184], accent, 0.12);
  const faint = mixRgb([98, 124, 140], accent, 0.14);

  const accent2Bright = mixRgb(accent2, WHITE, 0.36);
  const accent2Deep = scaleRgb(accent2, 0.92);
  const accent2Pale = mixRgb(accent2, WHITE, 0.6);
  const onAccent2 = mixRgb(accent2, BLACK, 0.88);
  const onAccent = mixRgb(bg, BLACK, 0.25);

  return {
    "--bg": rgbToHex(bg),
    "--bg-deep": rgbToHex(bgDeep),
    "--bg-top": rgbToHex(bgTop),
    "--bg-boot": rgbToHex(bgBoot),
    "--bg-mid": rgbToHex(bgMid),
    "--bg-low": rgbToHex(bgLow),
    "--panel": rgba(surface, 0.78),
    "--panel-solid": rgbToHex(mixRgb(surface, bg, 0.2)),
    "--panel-raised": rgba(surfaceHover, 0.86),
    "--surface-rgb": channels(surface),
    "--surface-hover-rgb": channels(surfaceHover),
    "--surface-deep-rgb": channels(surfaceDeep),
    "--glow-a-rgb": channels(glowA),
    "--glow-b-rgb": channels(glowB),
    "--accent-rgb": channels(accent),
    "--accent-soft-rgb": channels(accentSoft),
    "--accent-bright-rgb": channels(accentBright),
    "--accent-deep-rgb": channels(accentDeep),
    "--line-rgb": channels(lineRgb),
    "--cyan": rgbToHex(accent),
    "--cyan-soft": rgbToHex(accentSoft),
    "--accent-pale": rgbToHex(accentPale),
    "--ice": rgbToHex(ice),
    "--on-accent": rgbToHex(onAccent),
    "--line": rgba(lineRgb, 0.16),
    "--line-strong": rgba(mixRgb(lineRgb, WHITE, 0.08), 0.34),
    "--amber": rgbToHex(accent2),
    "--amber-soft": rgba(accent2, 0.14),
    "--accent-2-rgb": channels(accent2),
    "--accent-2-bright": rgbToHex(accent2Bright),
    "--accent-2-deep": rgbToHex(accent2Deep),
    "--accent-2-pale": rgbToHex(accent2Pale),
    "--on-accent-2": rgbToHex(onAccent2),
    "--red": rgbToHex(RED),
    "--red-rgb": channels(RED),
    "--red-soft": rgbToHex(mixRgb(RED, WHITE, 0.55)),
    "--red-pale": rgbToHex(mixRgb(RED, WHITE, 0.74)),
    "--green": rgbToHex(GREEN),
    "--green-rgb": channels(GREEN),
    "--text": rgbToHex(text),
    "--muted": rgbToHex(muted),
    "--faint": rgbToHex(faint),
  };
}

export function isThemeId(value: unknown): value is ThemeId {
  return value === "custom" || THEME_PRESETS.some((preset) => preset.id === value);
}

export function themePreset(id: Exclude<ThemeId, "custom">): ThemePreset {
  return THEME_PRESETS.find((preset) => preset.id === id) ?? THEME_PRESETS[0];
}

/** Two-tone colour disc used for persona and palette swatches. */
export function swatchBackground(accentHex: string, accent2Hex: string, bgHex: string): string {
  return `radial-gradient(circle at 30% 30%, ${accentHex} 0 27%, transparent 31%), radial-gradient(circle at 72% 70%, ${accent2Hex} 0 27%, transparent 31%), ${bgHex}`;
}

/** Resolves the saved theme choice into concrete colours and CSS variables. */
export function resolveTheme(theme: ThemeId, customAccent: string, customAccent2: string): ResolvedTheme {
  if (theme !== "custom") {
    const preset = themePreset(theme);
    return {
      id: preset.id,
      label: preset.label,
      hint: preset.hint,
      accentHex: preset.accentHex,
      accent2Hex: preset.accent2Hex,
      tokens: buildThemeTokens(preset),
    };
  }

  const accent = ensureReadableAccent(hexToRgb(customAccent) ?? hexToRgb(DEFAULT_CUSTOM_ACCENT) ?? THEME_PRESETS[0].accent);
  const accent2 = ensureReadableAccent(
    hexToRgb(customAccent2) ?? hexToRgb(DEFAULT_CUSTOM_ACCENT2) ?? THEME_PRESETS[0].accent2,
  );
  const anchors: ThemeAnchors = {
    bg: mixRgb([3, 5, 10], accent, 0.035),
    surface: mixRgb([8, 13, 20], accent, 0.09),
    accent,
    accent2,
  };
  return {
    id: "custom",
    label: "Custom",
    hint: "Your own accent colours",
    accentHex: rgbToHex(accent),
    accent2Hex: rgbToHex(accent2),
    tokens: buildThemeTokens(anchors),
  };
}

/**
 * Applies the theme to the document root. Every HUD colour is a CSS variable, so the whole UI
 * (and the neural core canvas, which reads the accent channels back) follows immediately.
 */
export function applyTheme(theme: ThemeId, customAccent: string, customAccent2: string): ResolvedTheme {
  const resolved = resolveTheme(theme, customAccent, customAccent2);
  if (typeof document === "undefined") return resolved;
  const root = document.documentElement;
  for (const [name, value] of Object.entries(resolved.tokens)) {
    root.style.setProperty(name, value);
  }
  root.dataset.theme = resolved.id;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", resolved.tokens["--bg-mid"]);
  return resolved;
}
