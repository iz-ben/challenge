import { defineConfig } from "@playwright/test";

const url = "http://localhost:8791";

export default defineConfig({
  testDir: "./tests/browser",
  workers: 1,
  retries: 0,
  timeout: 30000,
  use: {
    baseURL: url,
    trace: "retain-on-failure",
  },
  webServer: {
    command: "npm run dev -- --ip 127.0.0.1 --port 8791",
    url: `${url}/api/health`,
    reuseExistingServer: false,
    timeout: 60000,
    env: {
      WRANGLER_SEND_METRICS: "false",
      CLOUDFLARE_ACCOUNT_ID: "",
      CLOUDFLARE_API_TOKEN: "",
      CLOUDFLARE_AI_TOKEN: "",
    },
  },
});
