import type { MemoryItem, Settings } from "../types";
import { personaFor, type PersonaProfile } from "./personas";

export interface SkillResult {
  text: string;
  usedNetwork?: boolean;
}

export interface SkillContext {
  settings: Settings;
  memories: MemoryItem[];
  now?: Date;
  addMemory: (text: string) => void;
  clearMemories: () => void;
  clearConversation: () => void;
  openUrl: (url: string, label: string) => void;
  schedule: (ms: number, label: string, at: number) => void;
}

/* ------------------------------------- Safe arithmetic ------------------------------------- */

type MathToken =
  | { type: "num"; value: number }
  | { type: "op"; value: string }
  | { type: "ident"; value: string }
  | { type: "lparen" }
  | { type: "rparen" }
  | { type: "comma" };

const MATH_FUNCTIONS: Record<string, (args: number[]) => number> = {
  sqrt: ([x]) => Math.sqrt(x),
  abs: ([x]) => Math.abs(x),
  sin: ([x]) => Math.sin(x),
  cos: ([x]) => Math.cos(x),
  tan: ([x]) => Math.tan(x),
  log: ([x]) => Math.log10(x),
  log10: ([x]) => Math.log10(x),
  ln: ([x]) => Math.log(x),
  round: ([x]) => Math.round(x),
  floor: ([x]) => Math.floor(x),
  ceil: ([x]) => Math.ceil(x),
  min: (args) => Math.min(...args),
  max: (args) => Math.max(...args),
};

const MATH_CONSTANTS: Record<string, number> = { pi: Math.PI, e: Math.E };

function tokenizeMath(expression: string): MathToken[] {
  const tokens: MathToken[] = [];
  let index = 0;

  while (index < expression.length) {
    const char = expression[index];
    if (/\s/.test(char)) {
      index += 1;
      continue;
    }
    if (/[0-9.]/.test(char)) {
      const match = /^\d*\.?\d+/.exec(expression.slice(index));
      if (!match) throw new Error("Invalid number");
      tokens.push({ type: "num", value: Number(match[0]) });
      index += match[0].length;
      continue;
    }
    if (/[a-z]/.test(char)) {
      const match = /^[a-z]+/.exec(expression.slice(index));
      if (!match) throw new Error("Invalid identifier");
      const ident = match[0];
      if (!(ident in MATH_FUNCTIONS) && !(ident in MATH_CONSTANTS)) throw new Error("Unknown identifier");
      tokens.push({ type: "ident", value: ident });
      index += ident.length;
      continue;
    }
    if ("+-*/^%".includes(char)) {
      tokens.push({ type: "op", value: char });
      index += 1;
      continue;
    }
    if (char === "(") tokens.push({ type: "lparen" });
    else if (char === ")") tokens.push({ type: "rparen" });
    else if (char === ",") tokens.push({ type: "comma" });
    else throw new Error("Unsupported character");
    index += 1;
  }
  return tokens;
}

/** Recursive-descent arithmetic parser. No eval(), no variable access, no property access. */
export function evaluateExpression(expression: string): number {
  const tokens = tokenizeMath(expression.toLowerCase());
  let position = 0;

  const peek = () => tokens[position];
  const isOp = (value: string) => {
    const token = peek();
    return token?.type === "op" && token.value === value;
  };

  function parsePrimary(): number {
    const token = peek();
    if (!token) throw new Error("Unexpected end of expression");
    if (token.type === "num") {
      position += 1;
      return token.value;
    }
    if (token.type === "ident") {
      position += 1;
      if (token.value in MATH_CONSTANTS) return MATH_CONSTANTS[token.value];
      const next = peek();
      if (next?.type !== "lparen") throw new Error("Expected function call");
      position += 1;
      const args: number[] = [];
      if (peek()?.type !== "rparen") {
        args.push(parseExpression());
        while (peek()?.type === "comma") {
          position += 1;
          args.push(parseExpression());
        }
      }
      if (peek()?.type !== "rparen") throw new Error("Expected closing parenthesis");
      position += 1;
      if (args.length === 0 || args.some((arg) => !Number.isFinite(arg))) throw new Error("Invalid arguments");
      return MATH_FUNCTIONS[token.value](args);
    }
    if (token.type === "lparen") {
      position += 1;
      const value = parseExpression();
      if (peek()?.type !== "rparen") throw new Error("Expected closing parenthesis");
      position += 1;
      return value;
    }
    throw new Error("Unexpected token");
  }

  function parsePower(): number {
    const base = parsePrimary();
    if (isOp("^")) {
      position += 1;
      return Math.pow(base, parseUnary());
    }
    return base;
  }

  function parseUnary(): number {
    if (isOp("-")) {
      position += 1;
      return -parseUnary();
    }
    if (isOp("+")) {
      position += 1;
      return parseUnary();
    }
    return parsePower();
  }

  function parseTerm(): number {
    let value = parseUnary();
    while (peek()?.type === "op" && ["*", "/", "%"].includes((peek() as { value: string }).value)) {
      const operator = (peek() as { value: string }).value;
      position += 1;
      const right = parseUnary();
      if ((operator === "/" || operator === "%") && right === 0) throw new Error("Division by zero");
      value = operator === "*" ? value * right : operator === "/" ? value / right : value % right;
    }
    return value;
  }

  function parseExpression(): number {
    let value = parseTerm();
    while (peek()?.type === "op" && ["+", "-"].includes((peek() as { value: string }).value)) {
      const operator = (peek() as { value: string }).value;
      position += 1;
      const right = parseTerm();
      value = operator === "+" ? value + right : value - right;
    }
    return value;
  }

  const result = parseExpression();
  if (position !== tokens.length) throw new Error("Unexpected trailing input");
  return result;
}

function formatNumber(value: number): string {
  const rounded = Number(value.toPrecision(12));
  return new Intl.NumberFormat("en-US", { maximumFractionDigits: 10 }).format(rounded);
}

function tryMath(raw: string): SkillResult | null {
  const match = raw.match(
    /^(?:hey\s+jarvis[,\s]+)?(?:what(?:'s| is| are|s)|calculate|compute|solve|evaluate|how much is)\s+(.+?)[?.!]*$/i,
  );
  if (!match) return null;

  let expression = match[1]
    .toLowerCase()
    .replace(/,/g, "")
    .replace(/\bpercent of\b/g, "% of")
    .replace(/\bmultiplied by\b/g, "*")
    .replace(/\bdivided by\b/g, "/")
    .replace(/\btimes\b/g, "*")
    .replace(/\bplus\b/g, "+")
    .replace(/\bminus\b/g, "-")
    .replace(/\bx\b/g, "*")
    .trim();

  // Percent-of phrases, then standalone percentages (modulo still works via %).
  expression = expression
    .replace(/(\d+(?:\.\d+)?)\s*%\s+of\s*\(([^()]+)\)/g, "($1/100*($2))")
    .replace(/(\d+(?:\.\d+)?)\s*%\s+of\s+(\d+(?:\.\d+)?)/g, "($1/100*$2)")
    .replace(/(\d+(?:\.\d+)?)\s*%/g, "($1/100)");

  if (expression.length === 0 || expression.length > 90) return null;
  if (!/^[0-9a-z+\-*/^%().,\s]+$/.test(expression) || !/\d/.test(expression)) return null;
  // Require an operator or function so "what is 2" is not treated as a calculation.
  if (!/[+\-*/^%]|sqrt|abs|sin|cos|tan|log|ln|round|floor|ceil|min|max/.test(expression)) return null;

  try {
    const value = evaluateExpression(expression);
    if (!Number.isFinite(value)) return null;
    return { text: `That comes to ${formatNumber(value)}.` };
  } catch {
    return null;
  }
}

/* ------------------------------------- Dates, small talk, help ------------------------------------- */

function greetingForHour(hour: number): string {
  if (hour >= 5 && hour < 12) return "Good morning";
  if (hour >= 12 && hour < 18) return "Good afternoon";
  return "Good evening";
}

function timeSkill(normalized: string, now: Date): SkillResult | null {
  if (
    /^(?:what(?:'s| is)?(?: the)? time|what time is it|tell me the time|current time|time now|got the time)(?:\s+now)?$/.test(
      normalized,
    ) ||
    /^what time is it(?: right now)?$/.test(normalized)
  ) {
    const time = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit" }).format(now);
    return { text: `It's ${time}.` };
  }
  if (
    /^(?:what(?:'s| is)?(?: today(?:'s)?)? date|what is today's date|what day is it(?: today)?|what(?:'s| is) the date today|today's date)$/.test(
      normalized,
    )
  ) {
    const date = new Intl.DateTimeFormat("en-US", {
      weekday: "long",
      year: "numeric",
      month: "long",
      day: "numeric",
    }).format(now);
    return { text: `Today is ${date}.` };
  }
  return null;
}

function smallTalkSkill(raw: string, now: Date, callSign: string, persona: PersonaProfile): SkillResult | null {
  const text = raw.toLowerCase().replace(/[?!.]+$/g, "").trim();
  const greeting = greetingForHour(now.getHours());
  const name = persona.wakeWord.toLowerCase();
  const withName = `(?: ${name})?`;

  if (new RegExp(`^(?:hi|hello|hey|yo|${name}|hey ${name}|hello ${name}|hi ${name})$`).test(text)) {
    return { text: persona.talk.greeting(greeting, callSign) };
  }
  if (new RegExp(`^(?:good morning|good afternoon|good evening)${withName}$`).test(text)) {
    return { text: persona.talk.dayGreeting(greeting, callSign) };
  }
  if (new RegExp(`^(?:thanks|thank you|thanks ${name}|thank you ${name}|cheers|much appreciated)$`).test(text)) {
    return { text: persona.talk.thanks(callSign) };
  }
  if (/^(?:how are you|how are you doing|how's it going|you okay|are you online)$/.test(text)) {
    return { text: persona.talk.status(callSign) };
  }
  if (/^(?:who are you|what are you|introduce yourself|tell me about yourself)$/.test(text)) {
    return { text: persona.talk.identity };
  }
  if (/^(?:who made you|who created you|who built you)$/.test(text)) {
    return {
      text: "I'm an open-source assistant running directly on your device. My online replies come from whichever free model route is active, and my offline replies come from the local model you've downloaded.",
    };
  }
  if (/^(?:help|what can you do|commands|what are your capabilities|how do you work|what can i ask)$/.test(text)) {
    return {
      text: [
        persona.talk.helpIntro(callSign),
        "• Answer questions using online models first, then switch to the offline brain when the internet is unavailable.",
        `• Voice: engage the mic and say “${persona.plainName}”, or use push-to-talk when running the offline voice pack.`,
        "• Live weather for any city, Wikipedia lookups, safe calculations, and opening websites.",
        "• In-session timers, reminders, and a memory core for facts you ask me to keep.",
        "• Read replies aloud and install as a standalone app on Windows, Android, and Ubuntu.",
        "I'm honest about my limits: this build doesn't launch local programs, control smart devices, or make calls.",
      ].join("\n"),
    };
  }
  return null;
}

/* ------------------------------------- Weather (Open-Meteo, no key) ------------------------------------- */

const WEATHER_CODES: Record<number, string> = {
  0: "clear skies",
  1: "mainly clear skies",
  2: "partly cloudy skies",
  3: "overcast skies",
  45: "fog",
  48: "freezing fog",
  51: "light drizzle",
  53: "drizzle",
  55: "heavy drizzle",
  56: "freezing drizzle",
  57: "heavy freezing drizzle",
  61: "light rain",
  63: "rain",
  65: "heavy rain",
  66: "freezing rain",
  67: "heavy freezing rain",
  71: "light snow",
  73: "snow",
  75: "heavy snow",
  77: "snow grains",
  80: "light rain showers",
  81: "rain showers",
  82: "violent rain showers",
  85: "light snow showers",
  86: "heavy snow showers",
  95: "a thunderstorm",
  96: "a thunderstorm with hail",
  99: "a severe thunderstorm with hail",
};

async function fetchJson<T>(url: string, timeoutMs = 9000): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { headers: { Accept: "application/json" }, signal: controller.signal });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return (await response.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

interface GeocodeResponse {
  results?: Array<{ name: string; latitude: number; longitude: number; country_code?: string }>;
}

interface ForecastResponse {
  timezone?: string;
  current?: {
    temperature_2m?: number;
    apparent_temperature?: number;
    relative_humidity_2m?: number;
    weather_code?: number;
    wind_speed_10m?: number;
  };
  daily?: {
    time?: string[];
    weather_code?: number[];
    temperature_2m_max?: number[];
    temperature_2m_min?: number[];
    precipitation_probability_max?: Array<number | null>;
  };
}

async function weatherSkill(raw: string): Promise<SkillResult | null> {
  if (!/\b(?:weather|forecast|temperature)\b/i.test(raw)) return null;
  if (/\b(?:dark|light)\s+(?:mode|theme)\b/i.test(raw)) return null;

  const match = raw.match(
    /\b(?:what(?:'s| is)?\s+)?(?:the\s+)?(?:weather|forecast|temperature)(?:\s+like)?(?:\s+(?:in|for|at|of))?\s+([^?!.]+)/i,
  );
  if (!match) return null;

  let place = match[1].trim();
  const tomorrow = /\btomorrow\b/i.test(place);
  const wantsFahrenheit = /\bfahrenheit\b/i.test(place) || /°\s*f\b/i.test(place);
  place = place
    .replace(
      /\b(?:today|now|right now|tomorrow|tonight|this week|please|in celsius|in fahrenheit|fahrenheit|celsius)\b/gi,
      "",
    )
    .replace(/[?!.]+$/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^(?:the|a|an)\s+/i, "");
  if (!place || place.length > 80) return null;

  try {
    const geo = await fetchJson<GeocodeResponse>(
      `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(place)}&count=1&language=en&format=json`,
    );
    const location = geo.results?.[0];
    if (!location) {
      return { text: `I couldn't find a place called “${place}”. Try a nearby larger city.`, usedNetwork: true };
    }

    const units = wantsFahrenheit
      ? { temp: "fahrenheit", wind: "mph", symbol: "°F", windLabel: "mph" }
      : { temp: "celsius", wind: "kmh", symbol: "°C", windLabel: "km/h" };
    const forecast = await fetchJson<ForecastResponse>(
      `https://api.open-meteo.com/v1/forecast?latitude=${location.latitude}&longitude=${location.longitude}` +
        "&current=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m" +
        "&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max" +
        `&timezone=auto&forecast_days=3&temperature_unit=${units.temp}&wind_speed_unit=${units.wind}`,
    );

    const label = `${location.name}${location.country_code ? `, ${location.country_code}` : ""}`;
    const dayIndex = tomorrow ? 1 : 0;
    const daily = forecast.daily;
    const dailyCode = daily?.weather_code?.[dayIndex];
    const high = daily?.temperature_2m_max?.[dayIndex];
    const low = daily?.temperature_2m_min?.[dayIndex];
    const rain = daily?.precipitation_probability_max?.[dayIndex];

    if (tomorrow) {
      if (dailyCode === undefined || high === undefined || low === undefined) {
        return { text: `The forecast service didn't return tomorrow's outlook for ${label}.`, usedNetwork: true };
      }
      const day = daily?.time?.[dayIndex]
        ? new Intl.DateTimeFormat("en-US", { weekday: "long", timeZone: forecast.timezone }).format(
            new Date(`${daily.time[dayIndex]}T12:00:00`),
          )
        : "Tomorrow";
      const rainPart = typeof rain === "number" ? `, with a ${Math.round(rain)}% chance of precipitation` : "";
      return {
        text: `${day} in ${label}: ${WEATHER_CODES[dailyCode] ?? "mixed conditions"}, between ${Math.round(low)}${units.symbol} and ${Math.round(high)}${units.symbol}${rainPart}.`,
        usedNetwork: true,
      };
    }

    const current = forecast.current;
    if (!current || current.temperature_2m === undefined) {
      return { text: `The weather service didn't return current conditions for ${label}.`, usedNetwork: true };
    }
    const conditions = WEATHER_CODES[current.weather_code ?? -1] ?? "unsettled conditions";
    let text = `It's ${Math.round(current.temperature_2m)}${units.symbol} with ${conditions} in ${label} right now.`;
    if (
      current.apparent_temperature !== undefined &&
      Math.abs(current.apparent_temperature - current.temperature_2m) >= 1.5
    ) {
      text += ` It feels like ${Math.round(current.apparent_temperature)}${units.symbol}.`;
    }
    if (high !== undefined && low !== undefined) {
      text += ` Today's range is ${Math.round(low)}–${Math.round(high)}${units.symbol}`;
      if (typeof rain === "number") text += `, with a ${Math.round(rain)}% chance of precipitation`;
      text += ".";
    }
    if (current.wind_speed_10m !== undefined) {
      text += ` Winds are around ${Math.round(current.wind_speed_10m)} ${units.windLabel}.`;
    }
    return { text, usedNetwork: true };
  } catch {
    return null;
  }
}

/* ------------------------------------- Timers & reminders ------------------------------------- */

const NUMBER_WORDS: Record<string, number> = {
  a: 1,
  an: 1,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  twelve: 12,
  fifteen: 15,
  twenty: 20,
  thirty: 30,
  half: 0.5,
};

export function parseDuration(input: string): number | null {
  const text = input.toLowerCase().replace(/,/g, " ");
  const pattern = /(\d+(?:\.\d+)?|[a-z]+)\s*(hours?|hrs?|h|minutes?|mins?|m|seconds?|secs?|s)\b/g;
  let totalMs = 0;
  let found = false;
  let match: RegExpExecArray | null;

  while ((match = pattern.exec(text)) !== null) {
    const rawAmount = match[1];
    const amount = /^\d/.test(rawAmount) ? Number(rawAmount) : NUMBER_WORDS[rawAmount];
    if (amount === undefined || !Number.isFinite(amount)) continue;
    const unit = match[2];
    const factor = unit.startsWith("h") ? 3_600_000 : unit.startsWith("m") ? 60_000 : 1000;
    totalMs += amount * factor;
    found = true;
  }

  return found && totalMs > 0 ? Math.round(totalMs) : null;
}

export function formatDuration(ms: number): string {
  const totalSeconds = Math.max(1, Math.round(ms / 1000));
  if (totalSeconds < 60) return `${totalSeconds} second${totalSeconds === 1 ? "" : "s"}`;
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (minutes < 60) {
    return `${minutes} minute${minutes === 1 ? "" : "s"}${seconds ? ` ${seconds} second${seconds === 1 ? "" : "s"}` : ""}`;
  }
  const hours = Math.floor(minutes / 60);
  const remainingMinutes = minutes % 60;
  return `${hours} hour${hours === 1 ? "" : "s"}${remainingMinutes ? ` ${remainingMinutes} minute${remainingMinutes === 1 ? "" : "s"}` : ""}`;
}

function scheduleSkill(raw: string, ctx: SkillContext, now: Date): SkillResult | null {
  const callSign = ctx.settings.callSign.trim() || "sir";
  const atMatch = raw.match(/^remind me at\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)?(?:\s+to\s+(.+?))?[?.!]*$/i);
  if (atMatch) {
    const hour = Number(atMatch[1]);
    const minute = Number(atMatch[2] ?? "0");
    const meridiem = atMatch[3]?.toLowerCase();
    const label = atMatch[4]?.trim() || "Reminder";
    if (hour > 23 || minute > 59) return null;

    let targetHour = hour;
    if (meridiem) {
      if (hour < 1 || hour > 12) return null;
      targetHour = (hour % 12) + (meridiem === "pm" ? 12 : 0);
    }
    const target = new Date(now);
    target.setHours(targetHour, minute, 0, 0);
    if (target.getTime() <= now.getTime()) target.setDate(target.getDate() + 1);
    const ms = target.getTime() - now.getTime();
    ctx.schedule(ms, label, target.getTime());
    const when = new Intl.DateTimeFormat("en-US", { weekday: target.getDate() === now.getDate() ? undefined : "short", hour: "numeric", minute: "2-digit" }).format(target);
    return { text: `I'll remind you at ${when}: ${label}.` };
  }

  const remindMatch = raw.match(/^remind me\s+(?:in|after)\s+(.+?)(?:\s+to\s+(.+?))?[?.!]*$/i);
  if (remindMatch) {
    const ms = parseDuration(remindMatch[1]);
    if (!ms) return null;
    if (ms > 2_073_600_000) return { text: "I can schedule reminders up to 24 days ahead while the app is open." };
    const label = remindMatch[2]?.trim() || "Reminder";
    ctx.schedule(ms, label, now.getTime() + ms);
    return { text: `I'll remind you in ${formatDuration(ms)}: ${label}.` };
  }

  const timerMatch = raw.match(/^(?:set|start|create|make)?\s*(?:a|an)?\s*timer(?:\s+for|\s+of)?\s+(.+?)[?.!]*$/i);
  if (timerMatch) {
    const parts = timerMatch[1].split(/\s+(?:to|called|named|for)\s+/i);
    const ms = parseDuration(parts[0]);
    if (!ms) return null;
    if (ms > 2_073_600_000) return { text: "I can run timers up to 24 days long while the app is open." };
    const label = parts[1]?.trim() || "Timer";
    ctx.schedule(ms, label, now.getTime() + ms);
    return {
      text:
        label === "Timer"
          ? `Timer set for ${formatDuration(ms)}, ${callSign}. I'll let you know when it's done.`
          : `Timer set for ${formatDuration(ms)} for “${label}”. I'll let you know when it's done.`,
    };
  }
  return null;
}

/* ------------------------------------- Websites, memory, Wikipedia ------------------------------------- */

const KNOWN_SITES: Record<string, { url: string; label: string }> = {
  youtube: { url: "https://www.youtube.com", label: "YouTube" },
  github: { url: "https://github.com", label: "GitHub" },
  gmail: { url: "https://mail.google.com", label: "Gmail" },
  google: { url: "https://www.google.com", label: "Google" },
  wikipedia: { url: "https://www.wikipedia.org", label: "Wikipedia" },
  maps: { url: "https://www.google.com/maps", label: "Google Maps" },
  "google maps": { url: "https://www.google.com/maps", label: "Google Maps" },
  reddit: { url: "https://www.reddit.com", label: "Reddit" },
  x: { url: "https://x.com", label: "X" },
  twitter: { url: "https://x.com", label: "X" },
  spotify: { url: "https://open.spotify.com", label: "Spotify" },
  netflix: { url: "https://www.netflix.com", label: "Netflix" },
  huggingface: { url: "https://huggingface.co", label: "Hugging Face" },
  openrouter: { url: "https://openrouter.ai", label: "OpenRouter" },
};

function openSiteSkill(raw: string, ctx: SkillContext): SkillResult | null {
  const match = raw.match(/^(?:open|launch|go to)\s+(.+?)[?.!]*$/i);
  if (!match) return null;
  const target = match[1].trim().replace(/^(?:the\s+)?(?:website|site|app)\s+/i, "").replace(/^(?:the\s+)?/i, "");
  const key = target.toLowerCase();
  const known = KNOWN_SITES[key];
  if (known) {
    ctx.openUrl(known.url, known.label);
    return { text: `Opening ${known.label}.` };
  }
  if (/^https?:\/\/\S+$/i.test(target) || /^[\w-]+(\.[\w-]+)+(\/\S*)?$/.test(target)) {
    const url = /^https?:\/\//i.test(target) ? target : `https://${target}`;
    ctx.openUrl(url, target.replace(/^https?:\/\/(www\.)?/i, ""));
    return { text: `Opening ${target.replace(/^https?:\/\/(www\.)?/i, "")}.` };
  }
  return null;
}

function memorySkill(raw: string, ctx: SkillContext): SkillResult | null {
  const callSign = ctx.settings.callSign.trim() || "sir";
  const rememberMatch = raw.match(/^(?:remember|note|keep in mind)(?:\s+that|\s+this)?[:,]?\s+(.+?)[.?!]*$/i);
  if (rememberMatch) {
    const fact = rememberMatch[1].trim();
    if (fact.length < 2) return null;
    ctx.addMemory(fact);
    return { text: `Noted, ${callSign}. I'll remember that.` };
  }
  if (/^(?:what do you (?:remember|know about me)|show (?:me )?(?:your )?memor(?:y|ies)|list (?:your )?memories)[?.!]*$/i.test(raw)) {
    if (ctx.memories.length === 0) return { text: "My memory core is empty. Tell me “remember that…” and I'll keep it on this device." };
    return { text: `Here's what I remember:\n${ctx.memories.map((item) => `• ${item.text}`).join("\n")}` };
  }
  if (/^(?:forget (?:everything|all memories|what you remember)|clear (?:your )?memory)[?.!]*$/i.test(raw)) {
    ctx.clearMemories();
    return { text: "Done. My memory core is clear." };
  }
  if (/^(?:clear|reset|new) (?:the )?(?:conversation|chat|screen|log)[?.!]*$/i.test(raw)) {
    ctx.clearConversation();
    return { text: "Conversation cleared. Ready when you are." };
  }
  return null;
}

function truncateAtSentence(text: string, maxLength: number): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= maxLength) return clean;
  const slice = clean.slice(0, maxLength);
  const lastStop = Math.max(slice.lastIndexOf(". "), slice.lastIndexOf("! "), slice.lastIndexOf("? "));
  return `${slice.slice(0, lastStop > 180 ? lastStop + 1 : maxLength).trim()}…`;
}

async function wikipediaSkill(raw: string): Promise<SkillResult | null> {
  const match =
    raw.match(/^(?:wikipedia|search wikipedia for|look up|tell me about)\s+(.+?)[?.!]*$/i) ??
    raw.match(/^who\s+(?:is|was|are|were)\s+(.+?)[?.!]*$/i);
  if (!match) return null;
  const query = match[1].trim().replace(/^(?:the|a|an)\s+/i, "");
  if (!query || query.length > 100) return null;
  if (/\b(?:going to|gonna|will win|should i|do you think|are you)\b/i.test(query)) return null;

  try {
    const search = await fetchJson<{ query?: { search?: Array<{ title: string }> } }>(
      `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(query)}&srlimit=1&format=json&origin=*`,
    );
    const title = search.query?.search?.[0]?.title;
    if (!title) return null;
    const summary = await fetchJson<{ extract?: string; type?: string }>(
      `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title.replace(/ /g, "_"))}`,
    );
    if (!summary.extract || summary.type === "disambiguation" || summary.extract.length < 40) return null;
    return { text: `${truncateAtSentence(summary.extract, 560)}\n\nSource: Wikipedia`, usedNetwork: true };
  } catch {
    // Offline or Wikipedia unreachable: let the AI model handle it from its own knowledge.
    return null;
  }
}

/* ------------------------------------- Entry point ------------------------------------- */

export async function runLocalSkill(input: string, ctx: SkillContext): Promise<SkillResult | null> {
  const raw = input.trim().replace(/\s+/g, " ");
  const normalized = raw.toLowerCase().replace(/[?!.]+$/g, "").trim();
  if (!normalized) return null;
  const now = ctx.now ?? new Date();
  const callSign = ctx.settings.callSign.trim() || "sir";

  const smallTalk = smallTalkSkill(raw, now, callSign, personaFor(ctx.settings.persona));
  if (smallTalk) return smallTalk;

  const weather = await weatherSkill(raw);
  if (weather) return weather;

  const scheduled = scheduleSkill(raw, ctx, now);
  if (scheduled) return scheduled;

  const math = tryMath(raw);
  if (math) return math;

  const site = openSiteSkill(raw, ctx);
  if (site) return site;

  const memory = memorySkill(raw, ctx);
  if (memory) return memory;

  const wiki = await wikipediaSkill(raw);
  if (wiki) return wiki;

  const clock = timeSkill(normalized, now);
  if (clock) return clock;

  return null;
}
