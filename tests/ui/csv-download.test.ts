// The graveyard.csv links name their file (a bare download attribute saved it as "true.csv").
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

describe("csv download", () => {
  it("graveyard.csv links carry download=\"graveyard.csv\"", () => {
    for (const f of ["src/app.tsx", "src/graveyard.tsx"]) {
      const src = readFileSync(join(import.meta.dirname, "../..", f), "utf8");
      expect(src).toContain('href="/data/graveyard.csv" download="graveyard.csv"');
      expect(src).not.toMatch(/graveyard\.csv" download>/);
    }
  });
});
