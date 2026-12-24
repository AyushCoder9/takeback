import { defineConfig } from "vitest/config";

// Mutation testing runs the engine's own tests and the twin-app stories together, because both check undo.
export default defineConfig({ test: { include: ["packages/core/test/**/*.test.ts", "packages/twins/test/**/*.test.ts"], testTimeout: 120_000 } });
