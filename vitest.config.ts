import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/engine/**/*.test.ts", "tests/replay/**/*.test.ts", "tests/ui/**/*.test.ts"],
    environment: "node",
  },
});
