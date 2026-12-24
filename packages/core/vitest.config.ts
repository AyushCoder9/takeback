import { defineConfig } from "vitest/config";

// The property tests grow with HISTORIES; the nightly run sets it to a million.
export default defineConfig({ test: { testTimeout: 1_800_000 } });
