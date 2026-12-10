import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  resolve: { alias: { "@": path.resolve(import.meta.dirname, "src") } },
  // scrypt is slow on purpose; allow for busy CI machines.
  test: { testTimeout: 30_000, environment: "node", include: ["src/**/*.test.ts", "tests/**/*.test.ts"] },
});
