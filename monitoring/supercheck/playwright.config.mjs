import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: '.',
  testMatch: 'public.pw.ts',
  outputDir: '../../.qa-results/public',
  timeout: 40_000,
  retries: 0,
  // GitHub's runners already have Chrome. The server's image names its own browser (Dockerfile).
  use: { channel: process.env.PUBLIC_CHECK_CHANNEL ?? 'chrome' },
});
