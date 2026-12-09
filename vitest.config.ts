import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["packages/**/*.test.ts", "functions/src/**/*.test.ts"],
    environment: "node",
  },
});
