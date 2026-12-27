import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "tests/browser",
  workers: 1,
  timeout: 120000,
  use: {
    baseURL: "http://127.0.0.1:4391",
    channel: process.env.MIRRO_CHROME || undefined,
    launchOptions: {
      args: [
        "--use-fake-device-for-media-stream",
        "--use-fake-ui-for-media-stream",
      ],
    },
    viewport: { width: 1280, height: 800 },
  },
  webServer: {
    command: "node apps/api/server.mjs",
    url: "http://127.0.0.1:4391/api/health",
    reuseExistingServer: false,
    env: {
      PORT: "4391",
      HOST: "127.0.0.1",
      ENABLE_EVAL: "true",
      DB_FILE: ":memory:",
      DATABASE_URL: "",
      REDIS_URL: "",
      OPENAI_API_KEY: "",
      MULTI_INSTANCE: "false",
    },
  },
});
