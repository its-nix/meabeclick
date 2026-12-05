import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const fromRoot = (relative: string) => fileURLToPath(new URL(relative, import.meta.url));

// Build HTTP handlers without the retired UI or a web framework dependency.
export default defineConfig({
  tsconfig: fromRoot('./tsconfig.api.json'),
  resolve: { alias: {
    $lib: fromRoot('./src/lib'),
    $server: fromRoot('./src/lib/server'),
    '@sveltejs/kit': fromRoot('./src/lib/server/runtime-responses.ts'),
  } },
  build: {
    target: 'node22',
    ssr: fromRoot('./src/api-runtime.ts'),
    outDir: 'build-next-api',
    rolldownOptions: {
      output: { preserveModules: true, preserveModulesRoot: fromRoot('./src'), entryFileNames: '[name].mjs' },
    },
  },
});
