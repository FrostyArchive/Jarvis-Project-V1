// Copies the ONNX Runtime WebAssembly runtime into public/ort so offline inference
// never depends on a CDN. Run automatically before dev and build.
import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const sourceDir = resolve(root, "node_modules/onnxruntime-web/dist");
const targetDir = resolve(root, "public/ort");
const files = ["ort-wasm-simd-threaded.asyncify.wasm", "ort-wasm-simd-threaded.asyncify.mjs"];

mkdirSync(targetDir, { recursive: true });
for (const file of files) {
  const source = resolve(sourceDir, file);
  const target = resolve(targetDir, file);
  if (!existsSync(source)) {
    console.warn(`[copy-ort] Missing ${file}; offline inference may not work.`);
    continue;
  }
  copyFileSync(source, target);
}
console.log("[copy-ort] Runtime assets ready in public/ort");
