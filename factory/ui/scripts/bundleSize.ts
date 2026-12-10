// F6.5: the UI's JavaScript must total at most 300 KB gzipped. `npm run build` runs this last, so an
// over-budget build fails. Usage: node scripts/bundleSize.ts <dist>
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

export const BUDGET_BYTES = 300 * 1024;

/** Every .js and .mjs file under `dist`, each gzipped, summed. */
export function gzippedJsBytes(dist: string): number {
  return readdirSync(dist, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && /\.m?js$/.test(e.name))
    .reduce((sum, e) => sum + gzipSync(readFileSync(join(e.parentPath, e.name)), { level: 9 }).length, 0);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const dist = process.argv[2] ?? "dist";
  const bytes = gzippedJsBytes(dist);
  const kb = (bytes / 1024).toFixed(1);
  if (bytes > BUDGET_BYTES) {
    process.stderr.write(`UI JavaScript: ${kb} KB gzipped, over the ${BUDGET_BYTES / 1024} KB budget (F6.5)\n`);
    process.exit(1);
  }
  process.stdout.write(`UI JavaScript: ${kb} KB gzipped (budget ${BUDGET_BYTES / 1024} KB)\n`);
}
