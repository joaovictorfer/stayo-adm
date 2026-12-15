import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: ".",
  testMatch: "portfolio.spec.ts",
  workers: 1,
  timeout: 15000,
  use: {
    offline: true,
    serviceWorkers: "block",
    actionTimeout: 2400,
    contextOptions: { reducedMotion: "reduce" },
    locale: "pt-BR",
    timezoneId: "America/Sao_Paulo",
  },
});
