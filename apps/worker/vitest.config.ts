import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig(async () => ({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: "./wrangler.jsonc" },
      miniflare: { bindings: { MASTER_KEY: "ab".repeat(32), PUBLIC_ORIGIN: "https://app.test", ADMIN_TOKEN: "admin", GITHUB_WEBHOOK_SECRET: "hook-secret", SLACK_SIGNING_SECRET: "slack-secret", MIGRATIONS: await readD1Migrations("./migrations") } },
    }),
  ],
  test: { setupFiles: ["./test/setup.ts"], testTimeout: 20_000 },
}));
