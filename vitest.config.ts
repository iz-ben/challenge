import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [
    cloudflareTest({
      remoteBindings: false,
      wrangler: { configPath: "./wrangler.jsonc", environment: "local" },
    }),
  ],
  test: {
    include: ["tests/**/*.test.ts"],
  },
});
