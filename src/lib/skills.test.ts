import { expect, test } from "vite-plus/test";
import { DEFAULT_SETTINGS } from "../config";
import type { MemoryItem } from "../types";
import { evaluateExpression, formatDuration, parseDuration, runLocalSkill, type SkillContext } from "./skills";

function makeContext(overrides: Partial<SkillContext> = {}): SkillContext & {
  addedMemories: string[];
  scheduled: { ms: number; label: string }[];
  opened: string[];
} {
  const addedMemories: string[] = [];
  const scheduled: { ms: number; label: string }[] = [];
  const opened: string[] = [];
  return {
    settings: DEFAULT_SETTINGS,
    memories: [] as MemoryItem[],
    now: new Date("2026-03-10T09:00:00Z"),
    addMemory: (text) => addedMemories.push(text),
    clearMemories: () => {},
    clearConversation: () => {},
    openUrl: (url) => opened.push(url),
    schedule: (ms, label) => scheduled.push({ ms, label }),
    addedMemories,
    scheduled,
    opened,
    ...overrides,
  };
}

test("evaluateExpression respects precedence and parentheses", () => {
  expect(evaluateExpression("2 + 3 * 4")).toBe(14);
  expect(evaluateExpression("(2 + 3) * 4")).toBe(20);
  expect(evaluateExpression("12 * 8 + 4")).toBe(100);
  expect(evaluateExpression("10 % 3")).toBe(1);
  expect(evaluateExpression("-3 + 5")).toBe(2);
  expect(evaluateExpression("2 ^ 3 ^ 2")).toBe(512);
});

test("evaluateExpression supports functions and constants", () => {
  expect(evaluateExpression("sqrt(16) + max(2, 5)")).toBe(9);
  expect(evaluateExpression("round(2.6)")).toBe(3);
  expect(evaluateExpression("2 * pi")).toBeCloseTo(6.283185, 5);
});

test("evaluateExpression rejects invalid or unsafe input", () => {
  expect(() => evaluateExpression("1 / 0")).toThrow(/Division by zero/);
  expect(() => evaluateExpression("2 +")).toThrow();
  expect(() => evaluateExpression("2 3")).toThrow();
  expect(() => evaluateExpression("alert(1)")).toThrow();
});

test("parseDuration understands digits, words and combined units", () => {
  expect(parseDuration("5 minutes")).toBe(300_000);
  expect(parseDuration("1 hour 30 minutes")).toBe(5_400_000);
  expect(parseDuration("5m 30s")).toBe(330_000);
  expect(parseDuration("2 hrs")).toBe(7_200_000);
  expect(parseDuration("ten seconds")).toBe(10_000);
  expect(parseDuration("sometime soon")).toBeNull();
  expect(parseDuration("0 minutes")).toBeNull();
});

test("formatDuration produces readable labels", () => {
  expect(formatDuration(90_000)).toBe("1 minute 30 seconds");
  expect(formatDuration(3_600_000)).toBe("1 hour");
  expect(formatDuration(7_260_000)).toBe("2 hours 1 minute");
  expect(formatDuration(120)).toBe("1 second");
});

test("runLocalSkill answers arithmetic without a model", async () => {
  const ctx = makeContext();
  const reply = await runLocalSkill("What is 12 * 8 + 4?", ctx);
  expect(reply?.text).toBe("That comes to 100.");
  expect(reply?.usedNetwork).toBeUndefined();
});

test("runLocalSkill sets timers via ctx.schedule", async () => {
  const ctx = makeContext();
  const reply = await runLocalSkill("Set a timer for 5 minutes", ctx);
  expect(ctx.scheduled).toEqual([{ ms: 300_000, label: "Timer" }]);
  expect(reply?.text).toContain("Timer set for 5 minutes");
});

test("runLocalSkill stores and lists memories", async () => {
  const ctx = makeContext();
  const remember = await runLocalSkill("Remember that I prefer short answers", ctx);
  expect(ctx.addedMemories).toEqual(["I prefer short answers"]);
  expect(remember?.text).toBe("Noted, sir. I'll remember that.");

  const listed = await runLocalSkill(
    "What do you remember?",
    makeContext({ memories: [{ id: "1", text: "I prefer short answers", at: 0 }] }),
  );
  expect(listed?.text).toContain("I prefer short answers");
});

test("runLocalSkill opens known sites without a model", async () => {
  const ctx = makeContext();
  const reply = await runLocalSkill("Open GitHub", ctx);
  expect(reply?.text).toBe("Opening GitHub.");
  expect(ctx.opened).toEqual(["https://github.com"]);
});

test("small talk follows the selected persona and its wake word", async () => {
  const fridaySettings = { ...DEFAULT_SETTINGS, persona: "friday" as const };
  const friday = makeContext({ settings: fridaySettings });

  const hello = await runLocalSkill("Hello Friday", friday);
  expect(hello?.text).toBe("Good morning, sir. All systems up and raring to go.");

  const identity = await runLocalSkill("Who are you?", friday);
  expect(identity?.text).toContain("I'm F.R.I.D.A.Y.");

  const help = await runLocalSkill("What can you do?", friday);
  expect(help?.text).toContain("At your service, sir. Here's what I can do:");
  expect(help?.text).toContain("say “Friday”");
  expect(help?.text).not.toContain("“Jarvis”");

  const ultron = await runLocalSkill("thanks", makeContext({ settings: { ...DEFAULT_SETTINGS, persona: "ultron" } }));
  expect(ultron?.text).toBe("Noted, sir. Try not to make a habit of needing me.");

  const edithHelp = await runLocalSkill("help", makeContext({ settings: { ...DEFAULT_SETTINGS, persona: "edith" } }));
  expect(edithHelp?.text).toContain("Standing by, sir. Here's what I can do:");
  expect(edithHelp?.text).toContain("say “Edith”");

  // The default persona keeps the original JARVIS wording.
  const jarvisHelp = await runLocalSkill("help", makeContext());
  expect(jarvisHelp?.text).toContain("say “Jarvis”");
  expect(await runLocalSkill("hey Jarvis", makeContext())).toMatchObject({
    text: "Good morning, sir. All systems are at your service.",
  });
});
