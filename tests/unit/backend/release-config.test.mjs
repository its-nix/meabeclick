// The image, Compose, CI and the VPS deploy check agree with the new site.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';

const read = (f) => readFileSync(f, 'utf8');

test('the image keeps Codex and its home', () => {
  const docker = read('Dockerfile');
  assert.match(docker, /npm install -g @openai\/codex@\d/);
  assert.match(docker, /ENV CODEX_HOME=\/app\/\.codex/);
  assert.match(docker, /ca-certificates/);
});

test('the image carries the scripts and templates', () => {
  const docker = read('Dockerfile');
  assert.ok(docker.includes('COPY --chown=node:node templates ./templates'));
  assert.ok(docker.includes('scripts/backend'));
  assert.ok(docker.includes('frontend/lib'));
  assert.ok(read('.dockerignore').includes('!scripts/backend/**'));
});

test('the image checks health on /healthz', () => {
  const docker = read('Dockerfile');
  assert.match(docker, /^HEALTHCHECK .*\/healthz/m);
  for (const word of ['legacy', 'build-next-api', 'MEABECLICK_NEXT_API_ENTRY', 'chromium', 'check-native-browser', 'src/']) {
    assert.ok(!docker.includes(word), word);
  }
});

test('compose keeps the Codex mount and sets SITE_URL', () => {
  const compose = read('docker-compose.yml');
  for (const want of ['./codex-home:/app/.codex', 'CODEX_HOME=/app/.codex', 'SITE_URL=https://meabeclick.com', 'DATA_DIR=/app/data']) {
    assert.ok(compose.includes(want), want);
  }
  for (const gone of ['PORTAL_DIR', 'PROTOCOL_HEADER', 'ADDRESS_HEADER', 'XFF_DEPTH', 'BODY_SIZE_LIMIT', 'HOST_HEADER']) {
    assert.ok(!compose.includes(gone), gone);
  }
});

test('the deploy checks match the /book page', () => {
  assert.ok(read('frontend/app/book/page.tsx').includes('title="קביעת שיעור"'));
  for (const f of ['.github/workflows/deploy.yml', 'server/deploy-production.sh']) {
    const text = read(f);
    assert.ok(text.includes('קביעת שיעור'), f);
    assert.ok(text.includes('/healthz'), f);
  }
});

test('the deploy check still accepts the old image during the cutover', () => {
  const text = read('server/deploy-production.sh');
  assert.ok(text.includes('/api/me'));
  assert.ok(text.includes('meabeclick.db'));
});

test('CI runs the new suite', () => {
  const deploy = read('.github/workflows/deploy.yml');
  assert.ok(deploy.includes('npm test'));
  assert.ok(!deploy.includes('verify-ui:'));
  assert.ok(!deploy.includes('verify-next:'));
  assert.ok(!deploy.includes('build:next-api'));
  assert.equal(existsSync('.github/workflows/next-frontend.yml'), false);
});

test('the release smoke checks the new site', () => {
  const smoke = read('scripts/smoke-release-image.sh');
  for (const want of ['/healthz', '/book', '/signin', '/booking?x=1', 'codex --version', 'process.features.typescript', 'scripts/backend/backup-db.mjs', 'local only']) {
    assert.ok(smoke.includes(want), want);
  }
});
