import { expect, test } from "vite-plus/test";
import {
  buildThemeTokens,
  ensureReadableAccent,
  isThemeId,
  normalizeHexColor,
  resolveTheme,
  rgbToHex,
  swatchBackground,
  THEME_PRESETS,
} from "./theme";

test("the Mark VII preset matches the original HUD palette", () => {
  const theme = resolveTheme("mark7", "#000000", "#000000");
  expect(theme.id).toBe("mark7");
  expect(theme.label).toBe("Mark VII");
  expect(theme.tokens["--cyan"]).toBe("#59e2ff");
  expect(theme.tokens["--amber"]).toBe("#ffbb5c");
  expect(theme.tokens["--accent-rgb"]).toBe("89 226 255");
  expect(theme.tokens["--accent-2-rgb"]).toBe("255 187 92");
  expect(theme.tokens["--bg"]).toBe("#02060c");
  expect(theme.tokens["--line"]).toMatch(/^rgba\(/);
});

test("every preset declares the full token set and a distinct primary glow", () => {
  const cyan = new Set<string>();
  const amber = new Set<string>();
  const backgrounds = new Set<string>();

  for (const preset of THEME_PRESETS) {
    const theme = resolveTheme(preset.id, "#000000", "#000000");
    expect(theme.accentHex).toBe(preset.accentHex);
    expect(theme.accent2Hex).toBe(preset.accent2Hex);
    for (const token of [
      "--bg",
      "--bg-deep",
      "--bg-top",
      "--bg-mid",
      "--bg-low",
      "--surface-rgb",
      "--surface-deep-rgb",
      "--line",
      "--line-strong",
      "--cyan",
      "--cyan-soft",
      "--ice",
      "--on-accent",
      "--amber",
      "--accent-2-bright",
      "--accent-2-deep",
      "--on-accent-2",
      "--red",
      "--green",
      "--text",
      "--muted",
      "--faint",
    ]) {
      expect(theme.tokens[token], `${preset.id} ${token}`).toBeTruthy();
    }
    cyan.add(theme.tokens["--cyan"]);
    amber.add(theme.tokens["--accent-2-rgb"]);
    backgrounds.add(theme.tokens["--bg"]);
  }

  expect(cyan.size).toBe(THEME_PRESETS.length);
  expect(amber.size).toBe(THEME_PRESETS.length);
  expect(backgrounds.size).toBe(THEME_PRESETS.length);
});

test("custom colours drive the accent tokens and keep a dark tinted surface", () => {
  const theme = resolveTheme("custom", "#12AB34", "#FF0088");
  expect(theme.id).toBe("custom");
  expect(theme.accentHex).toBe("#12ab34");
  expect(theme.accent2Hex).toBe("#ff0088");
  expect(theme.tokens["--accent-rgb"]).toBe("18 171 52");
  expect(theme.tokens["--accent-2-rgb"]).toBe("255 0 136");
  expect(theme.tokens["--cyan"]).toBe("#12ab34");
  expect(theme.tokens["--amber"]).toBe("#ff0088");

  // The derived background stays dark enough for the HUD.
  const bg = theme.tokens["--bg"];
  const channels = [1, 3, 5].map((index) => parseInt(bg.slice(index, index + 2), 16));
  expect(Math.max(...channels)).toBeLessThan(40);
});

test("invalid custom colours fall back to the default accents", () => {
  const theme = resolveTheme("custom", "nope", "#12345");
  expect(theme.accentHex).toBe("#59e2ff");
  expect(theme.accent2Hex).toBe("#ffbb5c");
});

test("an unknown preset id falls back to Mark VII", () => {
  const theme = resolveTheme("neon" as never, "#000000", "#000000");
  expect(theme.id).toBe("mark7");
});

test("hex helpers normalize input and reject junk", () => {
  expect(normalizeHexColor("#ABC")).toBe("#aabbcc");
  expect(normalizeHexColor("ff8800")).toBe("#ff8800");
  expect(normalizeHexColor("  #FF8800 ")).toBe("#ff8800");
  expect(normalizeHexColor("#12345")).toBeNull();
  expect(normalizeHexColor("rgb(1,2,3)")).toBeNull();
  expect(rgbToHex([0, 128, 255])).toBe("#0080ff");
  expect(rgbToHex([300, -4, 12.6])).toBe("#ff000d");
});

test("isThemeId accepts presets and custom only", () => {
  expect(isThemeId("custom")).toBe(true);
  for (const preset of THEME_PRESETS) expect(isThemeId(preset.id)).toBe(true);
  expect(isThemeId("neon")).toBe(false);
  expect(isThemeId(undefined)).toBe(false);
});

test("buildThemeTokens derives light and dark variants from the accent", () => {
  const light = buildThemeTokens({ bg: [0, 0, 0], surface: [20, 20, 20], accent: [200, 200, 200], accent2: [100, 100, 100] });
  const dark = buildThemeTokens({ bg: [0, 0, 0], surface: [20, 20, 20], accent: [20, 20, 20], accent2: [100, 100, 100] });
  expect(light["--cyan-soft"]).not.toBe(light["--cyan"]);
  expect(dark["--cyan-soft"]).not.toBe(dark["--cyan"]);
  expect(swatchBackground("#111111", "#222222", "#000000")).toContain("#111111");
});

test("very dark custom accents are lightened so the HUD stays readable", () => {
  expect(ensureReadableAccent([5, 5, 5])).not.toEqual([5, 5, 5]);
  expect(ensureReadableAccent([89, 226, 255])).toEqual([89, 226, 255]);

  const dark = resolveTheme("custom", "#050505", "#101010");
  expect(dark.accentHex).not.toBe("#050505");
  expect(dark.accent2Hex).not.toBe("#101010");
  const bright = resolveTheme("custom", "#59e2ff", "#ffbb5c");
  expect(bright.accentHex).toBe("#59e2ff");
  expect(bright.accent2Hex).toBe("#ffbb5c");
});
