import { expect, test } from "vite-plus/test";
import { splitForSpeech, stripForSpeech } from "./speech";

test("stripForSpeech removes markup, links and code", () => {
  expect(stripForSpeech("**Hello** [world](https://example.com)")).toBe("Hello world");
  expect(stripForSpeech("Use `npm test` now.")).toBe("Use npm test now.");
  expect(stripForSpeech("See https://example.com/docs for details")).toBe("See a web link for details");
  expect(stripForSpeech("```js\nconsole.log(1)\n```")).toBe("Code block omitted.");
  expect(stripForSpeech("   ")).toBe("");
});

test("splitForSpeech returns nothing for empty text", () => {
  expect(splitForSpeech("")).toEqual([]);
  expect(splitForSpeech("```\nonly code\n```")).toEqual(["Code block omitted."]);
});

test("splitForSpeech keeps short replies in one chunk", () => {
  expect(splitForSpeech("Hello, sir. All systems are online.")).toEqual(["Hello, sir. All systems are online."]);
});

test("splitForSpeech breaks long text into bounded chunks without losing words", () => {
  const words = Array.from({ length: 160 }, (_, i) => `word${i}`);
  const chunks = splitForSpeech(words.join(" "), 80);
  expect(chunks.length).toBeGreaterThan(1);
  for (const chunk of chunks) expect(chunk.length).toBeLessThanOrEqual(80);
  expect(chunks.join(" ").split(/\s+/)).toEqual(words);
});

test("splitForSpeech groups sentences up to the limit", () => {
  const text = "First sentence here. Second sentence follows. Third one closes it.";
  expect(splitForSpeech(text, 45)).toEqual(["First sentence here. Second sentence follows.", "Third one closes it."]);
});
