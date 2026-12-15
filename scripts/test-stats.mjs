#!/usr/bin/env node
// Runs `npm test` (vitest) once and writes the real count to retest/tests.json, then rewrites every
// <!--tests-->passed/total<!--/tests--> marker in README.md. The page reads the same file through
// scripts/precompute.mjs (boot.trust.tests), so the site and the README always show the count the suite prints.
// Run after adding or removing tests: npm run stats (then npm run build).
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const tmp = mkdtempSync(join(tmpdir(), "graveyard-stats-"));
const out = join(tmp, "vitest.json");
let failed = false;
try {
  execFileSync(join(root, "node_modules/.bin/vitest"), ["run", "--reporter=json", `--outputFile=${out}`], { cwd: root, stdio: ["ignore", "ignore", "inherit"] });
} catch {
  failed = true;
}
const r = JSON.parse(readFileSync(out, "utf8"));
rmSync(tmp, { recursive: true, force: true });
const stats = { passed: r.numPassedTests, total: r.numTotalTests, command: "npm test" };
if (failed || !r.success || stats.passed !== stats.total) {
  console.error(`test-stats: ${stats.passed}/${stats.total} passed; fix the failing tests first (nothing written)`);
  process.exit(1);
}
writeFileSync(join(root, "retest/tests.json"), JSON.stringify(stats, null, 2) + "\n");
const readme = join(root, "README.md");
const txt = readFileSync(readme, "utf8");
const next = txt.replace(/<!--tests-->\d+\/\d+<!--\/tests-->/g, `<!--tests-->${stats.passed}/${stats.total}<!--/tests-->`);
writeFileSync(readme, next);
console.log(`test-stats: ${stats.passed}/${stats.total} tests pass; wrote retest/tests.json and README.md`);
