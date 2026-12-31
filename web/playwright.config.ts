import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e",
  // The limit covers a test's set-up too. On a slow CI runner, opening the browser context alone has passed 30 s
  // ("Test timeout of 30000ms exceeded while setting up context", PR #1101; the same on #1025), so CI gets 60 s.
  timeout: process.env.CI ? 60_000 : 30_000,
  // Tests are independent, so CI shards split them one by one rather than file by file, and the shards finish
  // together. Workers stay at Playwright's default (half the cores): four on a 4-core runner starved the software
  // WebGL renderer, and a save's thumbnail outran its 5 s wait.
  fullyParallel: true,
  // No retries (#107): a flaky test is fixed, or tagged @quarantine so it runs in its own job that can't block a merge.
  retries: 0,
  reporter: process.env.CI ? "github" : "list",
  // Most tests run without the service worker (#94), so each new context doesn't download and cache the 25 MB app;
  // pwa.spec.ts turns it on.
  // The first-run tour (#98) is marked done and the welcome card turned off, so they stay out of the way; tour.spec.ts
  // and welcome.spec.ts run them. Tests drive the compact tool bar, which every window size can show; ribbon.spec.ts
  // turns the desktop ribbon back on.
  use: {
    baseURL: "http://127.0.0.1:4173",
    trace: "off",
    // In CI every test ends with a screenshot kept as an artifact (#107), not compared, so a failed run is easy to read.
    screenshot: process.env.CI ? "on" : "only-on-failure",
    serviceWorkers: "block",
    storageState: {
      cookies: [],
      origins: [
        {
          origin: "http://127.0.0.1:4173",
          localStorage: [
            { name: "bettercad.tourDone", value: "1" },
            { name: "bettercad.tips.hidden", value: "1" },
            { name: "bettercad.stage.seen", value: "alpha" },
            { name: "bettercad.welcome.off", value: "1" },
            { name: "bettercad.toolbar", value: "compact" },
          ],
        },
      ],
    },
  },
  // SwiftShader gives headless Chromium WebGL 2 without a GPU, so the 3D view draws in CI.
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"], launchOptions: { args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] } },
    },
    // The nightly (#106) also runs the end-to-end journeys (tagged @journey) in WebKit.
    ...(process.env.PW_WEBKIT ? [{ name: "webkit", use: { ...devices["Desktop Safari"] }, grep: /@journey/ }] : []),
  ],
  webServer: {
    command: "VITE_GALLERY=1 npm run build && npm run preview -- --host 127.0.0.1 --strictPort",
    url: "http://127.0.0.1:4173",
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
