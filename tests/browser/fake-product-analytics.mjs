import { createServer } from 'node:http';
import { once } from 'node:events';

const tracker = `(() => {
  const website = document.currentScript.dataset.websiteId;
  let cache;
  async function track(name, error) {
    const type = error ? 'error' : 'event';
    const payload = window.umamiConfig.beforeSend(type, {
      website, name, url: location.href, message: error?.message, stack: error?.stack,
    });
    if (!payload) return;
    if (error) payload.eventId = crypto.randomUUID();
    const reply = await fetch('/product-analytics/api/send', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ type, payload }),
    });
    if (reply.ok) cache = (await reply.json()).cache;
  }
  window.umami = { track, getSession: () => ({ cache }) };
  window.addEventListener('error', event => track(event.error?.name, event.error));
})();`;

const recorder = `(() => {
  const website = document.currentScript.dataset.websiteId;
  const send = (type, events) => fetch('/product-analytics/api/record', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ type, payload: { website, events } }),
  });
  setTimeout(() => send('record', [{ type: 4, data: { href: location.href } }]), 250);
  addEventListener('wheel', () => send('heatmap', [{ url: location.href }]), { once: true });
})();`;

export async function startFakeProductAnalytics() {
  const server = createServer((request, response) => {
    if (request.method === 'GET' && (request.url === '/script.js' || request.url === '/recorder.js')) {
      response.writeHead(200, { 'content-type': 'application/javascript' });
      response.end(request.url === '/script.js' ? tracker : recorder);
      return;
    }
    request.resume();
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ cache: 'synthetic-cache' }));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return { url: `http://127.0.0.1:${server.address().port}`, stop: () => new Promise(resolve => server.close(resolve)) };
}
