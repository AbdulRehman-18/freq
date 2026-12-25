import {defineConfig} from "@playwright/test";

// These tests create real synthetic station records on the fixture API.
// Never run them against the normal user preview or a hosted endpoint.
const origin = new URL(process.env.TEST_ORIGIN || "http://127.0.0.1:4187");
if (origin.protocol !== "http:" || !["127.0.0.1", "localhost"].includes(origin.hostname) ||
    !origin.port || origin.port === "8000" || origin.pathname !== "/" ||
    origin.username || origin.password || origin.search || origin.hash) {
  throw new Error("FREQ browser tests require a dedicated loopback fixture port, not 8000 or a hosted origin.");
}
export default defineConfig({
  testDir: "./tests/browser",
  workers: 1,
  fullyParallel: false,
  timeout: 60000,
  expect: {timeout: 25000},
  reporter: "line",
  outputDir: "test-results",
});
