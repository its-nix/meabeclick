import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: '.',
  testMatch: 'public.pw.ts',
  outputDir: '../../.qa-results/public',
  timeout: 40_000,
  retries: 0,
});
