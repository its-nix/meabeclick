// Route selected page reads and Next assets to a local frontend while
// retaining the disposable backend's cookie and browser origin.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';

export async function startNextBrowserFrontend(backend) {
  const probe = createServer();
  await new Promise((resolve, reject) => probe.once('error', reject).listen(0, '127.0.0.1', resolve));
  const { port } = probe.address();
  await new Promise(resolve => probe.close(resolve));
  const base = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, [
    'node_modules/next/dist/bin/next', 'start',
    '--hostname', '127.0.0.1', '--port', String(port),
  ], {
    cwd: process.env.NEXT_BROWSER_PROJECT ?? new URL('../../frontend/', import.meta.url),
    env: { ...process.env, MEABECLICK_BACKEND_URL: backend, NEXT_TELEMETRY_DISABLED: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const done = once(child, 'exit').catch(() => {});
  let output = '';
  child.stdout.on('data', chunk => { output += chunk; });
  child.stderr.on('data', chunk => { output += chunk; });
  async function stop() {
    child.kill();
    await done;
  }
  for (let attempt = 0; attempt < 120 && child.exitCode === null; attempt += 1) {
    if (/Ready in/.test(output)) {
      return {
        base,
        stop,
        async handle(route, ownsPath) {
          const url = new URL(route.request().url());
          if (url.origin !== backend) return route.fallback();
          if (!(ownsPath(url.pathname) || url.pathname.startsWith('/_next/'))) return route.fallback();
          const response = await route.fetch({ url: base + url.pathname + url.search, maxRedirects: 0 });
          return route.fulfill({ response });
        },
      };
    }
    await delay(250);
  }
  await stop();
  throw new Error(`Next.js frontend failed to start:\n${output}`);
}
