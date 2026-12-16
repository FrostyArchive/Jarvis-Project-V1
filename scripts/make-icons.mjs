// Renders the arc-reactor SVG into PNG app icons (PWA, Tauri, Capacitor).
import { readFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const svgPath = resolve(root, "public/icon.svg");
const outDir = resolve(root, "public/icons");
const source = readFileSync(svgPath);
mkdirSync(outDir, { recursive: true });

const solid = (size, file) =>
  sharp(source, { density: 384 }).resize(size, size).png().toFile(resolve(outDir, file));

await Promise.all([solid(32, "favicon-32.png"), solid(180, "icon-180.png"), solid(192, "icon-192.png"), solid(512, "icon-512.png")]);

// Maskable icon: the glyph stays inside the safe zone on a matching dark field.
const inner = await sharp(source, { density: 384 }).resize(400, 400).png().toBuffer();
await sharp({ create: { width: 512, height: 512, channels: 4, background: "#030c16" } })
  .composite([{ input: inner, left: 56, top: 56 }])
  .png()
  .toFile(resolve(outDir, "icon-maskable-512.png"));

console.log("[make-icons] icons written to public/icons");
