import { expect, test } from "vite-plus/test";
import { extractWakeCommand, isPersonaId, PERSONA_LIST, personaFor } from "./personas";
import { THEME_PRESETS } from "./theme";

test("the four personas are complete and distinct", () => {
  expect(PERSONA_LIST.map((persona) => persona.id)).toEqual(["jarvis", "friday", "ultron", "edith"]);
  expect(new Set(PERSONA_LIST.map((persona) => persona.wakeWord)).size).toBe(4);
  expect(new Set(PERSONA_LIST.map((persona) => persona.signatureTheme)).size).toBe(4);
  for (const persona of PERSONA_LIST) {
    expect(persona.displayName.length).toBeGreaterThan(2);
    expect(persona.systemPrompt).toContain(persona.shortName === "JARVIS" ? "J.A.R.V.I.S." : persona.displayName);
    expect(THEME_PRESETS.some((preset) => preset.id === persona.signatureTheme)).toBe(true);
    expect(persona.talk.identity.length).toBeGreaterThan(20);
  }
});

test("personaFor falls back to JARVIS for unknown or missing ids", () => {
  expect(personaFor("friday").shortName).toBe("FRIDAY");
  expect(personaFor("ultron").shortName).toBe("ULTRON");
  expect(personaFor("hal9000").id).toBe("jarvis");
  expect(personaFor(undefined).id).toBe("jarvis");
  expect(isPersonaId("edith")).toBe(true);
  expect(isPersonaId("hal9000")).toBe(false);
});

test("extractWakeCommand strips a leading wake word and keeps the request", () => {
  expect(extractWakeCommand("Jarvis, what's the weather in Tokyo?", "Jarvis", false)).toEqual({
    matched: true,
    command: "what's the weather in Tokyo?",
    wakeOnly: false,
  });
  expect(extractWakeCommand("hey jarvis set a timer for 5 minutes", "Jarvis", false)).toEqual({
    matched: true,
    command: "set a timer for 5 minutes",
    wakeOnly: false,
  });
  expect(extractWakeCommand("okay Jarvis — open GitHub", "Jarvis", false)).toEqual({
    matched: true,
    command: "open GitHub",
    wakeOnly: false,
  });
});

test("extractWakeCommand detects the wake word alone and ignores phrases without it", () => {
  expect(extractWakeCommand("Jarvis", "Jarvis", false)).toEqual({ matched: true, command: "", wakeOnly: true });
  expect(extractWakeCommand("Hey Jarvis.", "Jarvis", false)).toEqual({ matched: true, command: "", wakeOnly: true });
  expect(extractWakeCommand("what is 2 + 2", "Jarvis", false)).toEqual({ matched: false, command: "", wakeOnly: false });
});

test("the wake word follows the selected persona", () => {
  expect(extractWakeCommand("Friday, open GitHub", "Friday", false).command).toBe("open GitHub");
  expect(extractWakeCommand("Jarvis, open GitHub", "Friday", false).matched).toBe(false);
  expect(extractWakeCommand("Ultron, what can you do?", "Ultron", false).command).toBe("what can you do?");
  expect(extractWakeCommand("Edith what time is it", "Edith", false).command).toBe("what time is it");
});

test("inside the follow-up window the wake word is optional", () => {
  expect(extractWakeCommand("and what about Paris?", "Jarvis", true)).toEqual({
    matched: true,
    command: "and what about Paris?",
    wakeOnly: false,
  });
  expect(extractWakeCommand("Jarvis, and what about Paris?", "Jarvis", true)).toEqual({
    matched: true,
    command: "and what about Paris?",
    wakeOnly: false,
  });
});

test("wake word matching treats regex characters literally", () => {
  expect(extractWakeCommand("J.A.R.V.I.S., status", "J.A.R.V.I.S.", false).command).toBe("status");
  expect(extractWakeCommand("JAXXVIS status", "JA.VIS", false).matched).toBe(false);
});
