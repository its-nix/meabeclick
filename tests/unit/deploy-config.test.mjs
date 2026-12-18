// The deploy pipeline's two halves have to agree, and nothing else checks it.
//
// CI builds an image and tags it; the VPS pulls a tag and runs it. Those are
// written in different files, in different languages, and neither is
// exercised by any test — the whole pipeline is only ever tried in
// production. Two faults this pins:
//
//   1. compose pinned a bare `:latest` while `git pull` fetched a specific
//      commit. Two merges landing close together could leave the running
//      image AHEAD of the checkout, with nothing failing to say so.
//   2. the workflow ran only on pushes to main, so pull requests reported
//      "no checks reported" — CI could not gate a PR it never ran on, and
//      every PR had to be verified by hand.
//   3. APP_TAG had a `:-latest` default, so a hand-run `docker compose up -d`
//      started the LOCALLY CACHED :latest without pulling. On 2026-09-18
//      that rolled production back to an image predating both the
//      /api/reports/prompt route and the cron-key guard on /api/remind,
//      silently, for six minutes. A default is the whole hazard: it makes
//      the unsafe command look like the normal one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const compose = readFileSync(join(root, 'docker-compose.yml'), 'utf8');
const workflow = readFileSync(join(root, '.github/workflows/deploy.yml'), 'utf8');
const nextWorkflow = readFileSync(join(root, '.github/workflows/next-frontend.yml'), 'utf8');
const productionJob = workflow.slice(workflow.indexOf('\n  deploy:'));
const runbook = readFileSync(join(root, 'server', 'README.md'), 'utf8');
const restoreScript = readFileSync(join(root, 'server', 'restore-db.sh'), 'utf8');

test('the app image is pinned to the commit being deployed, not a moving tag', () => {
  // The line may carry a `:?` message containing spaces, so match to EOL
  // rather than to the first whitespace.
  const image = compose.match(/^\s*image:\s*(ghcr\.io\/.+)$/m)?.[1];
  assert.ok(image, 'the app service should still name a ghcr.io image');
  assert.match(image, /\$\{APP_TAG[:?}]/,
    'the tag must come from APP_TAG — a bare :latest races the git checkout');
});

test('APP_TAG has no default, so a bare `docker compose up` cannot deploy', () => {
  // Fault 3 in this file's header. `${APP_TAG:-latest}` reads as a harmless
  // convenience and is not: compose starts the locally cached :latest
  // without pulling, so the safest-looking command ships the oldest code on
  // the box. Without a default, compose refuses and says what to pass.
  const image = compose.match(/^\s*image:\s*(ghcr\.io\/.+)$/m)?.[1] ?? '';
  assert.doesNotMatch(image, /\$\{APP_TAG:-/,
    'APP_TAG must not have a default — that default is how production got rolled back');
});

test('CI publishes the tag the deploy asks for', () => {
  // APP_TAG is `git rev-parse HEAD`, the full 40-char SHA, so CI must tag
  // with the full github.sha. A short-sha tag (type=sha) would pull nothing.
  assert.match(workflow, /:\$\{\{\s*github\.sha\s*\}\}/,
    'the image must be tagged with the full github.sha for APP_TAG to resolve');
});

test('pull requests run the gates', () => {
  assert.match(workflow, /^\s*pull_request:/m, 'PRs must trigger the workflow');
  assert.match(workflow, /npm test/, 'the suite must run');
  assert.match(workflow, /npm run check/, 'the type-check must run');
});

test('only main pushes publish and deploy, and there is no staging', () => {
  const publishJob = workflow.slice(workflow.indexOf('\n  publish:'), workflow.indexOf('\n  deploy:'));
  for (const gated of [publishJob, productionJob]) {
    assert.match(gated, /if: github\.event_name == 'push' && github\.ref == 'refs\/heads\/main'/);
  }
  assert.match(productionJob, /needs: publish/);
  assert.doesNotMatch(workflow, /workflow_dispatch|resolve-release|staging/i,
    'production deploys straight from a verified main build; nothing else may gate or feed it');
});

test('the job that runs tests and scripts cannot write to GHCR; only the publish job can', () => {
  const buildJob = workflow.slice(workflow.indexOf('\n  build:'), workflow.indexOf('\n  publish:'));
  const publishJob = workflow.slice(workflow.indexOf('\n  publish:'), workflow.indexOf('\n  deploy:'));
  assert.doesNotMatch(buildJob, /packages:\s*write|docker\/login-action|docker push/);
  assert.match(buildJob, /permissions:\n      contents: read\n/);
  assert.match(publishJob, /permissions:\n      contents: read\n      packages: write\n/);
  assert.doesNotMatch(publishJob, /actions\/checkout/, 'the job holding the write token runs no repository code');
  assert.doesNotMatch(productionJob, /packages:\s*write/);
});

test('every workflow step pins its action by full commit SHA and checkout drops its token', () => {
  for (const [name, text] of [['deploy', workflow], ['next-frontend', nextWorkflow],
    ['reliability', readFileSync(join(root, '.github/workflows/reliability.yml'), 'utf8')]]) {
    for (const m of text.matchAll(/^\s*(?:- )?uses: (\S+)(.*)$/gm)) {
      if (m[1].startsWith('./')) continue;
      assert.match(m[1], /@[0-9a-f]{40}$/, `${name}: ${m[1]} must be pinned by commit SHA`);
      assert.match(m[2], /^\s+# v\d/, `${name}: ${m[1]} needs a version comment`);
    }
    const checkouts = [...text.matchAll(/uses: actions\/checkout@[^\n]*\n((?:\s+[^\n-][^\n]*\n)*)/g)];
    for (const c of checkouts) assert.match(c[1], /persist-credentials: false/, `${name}: checkout must not persist its token`);
  }
});

function step(name) {
  const start = workflow.indexOf(`      - name: ${name}\n`);
  assert.notEqual(start, -1, `missing workflow step: ${name}`);
  return workflow.slice(start).split(/\n      - |\n  [a-z][\w-]*:\n/, 1)[0];
}

test('the required build boots the same image that it publishes', () => {
  const build = step('Build release image');
  const smoke = step('Verify release image');
  const publish = step('Publish verified image');
  assert.match(build, /load: true/);
  assert.match(build, /target: next-app/);
  assert.doesNotMatch(build, /if:|push:|continue-on-error:/);
  assert.doesNotMatch(smoke, /if:|continue-on-error:/);
  const tag = '${{ steps.image.outputs.name }}:${{ github.sha }}';
  for (const imageStep of [build, smoke]) assert.ok(imageStep.includes(tag));
  // The publish job pushes the very image the build job tested, handed over as an artifact.
  assert.ok(publish.includes('${{ needs.build.outputs.image }}:${{ github.sha }}'));
  assert.match(step('Export verified image'), /docker save "\$IMAGE"/);
  assert.match(step('Load verified image'), /docker load/);
  assert.match(smoke, /bash scripts\/smoke-release-image\.sh "\$IMAGE"/);
  assert.match(publish, /docker push "\$IMAGE"/);
  assert.ok(workflow.indexOf(build) < workflow.indexOf(smoke));
  assert.ok(workflow.indexOf(smoke) < workflow.indexOf(publish));
});

test('only one deploy touches the box at a time', () => {
  // The forced command reads state the box already has — `git pull` then
  // `APP_TAG=$(git rev-parse HEAD)`. Two of those interleaving means one
  // deploy resolves APP_TAG from the other's commit and ships an image that
  // does not match its own checkout. It is also the only thing that
  // distinguished the deploys that failed (#27 and #28, overlapping) from
  // every one that succeeded.
  const deployJob = workflow.slice(workflow.indexOf('\n  deploy:'));
  assert.match(deployJob, /concurrency:/, 'the deploy job must be serialized');
  assert.match(deployJob, /cancel-in-progress:\s*false/,
    'a queued deploy should wait, not be dropped');
});

test('the SSH retry window is wide enough for a transient blip', () => {
  // The observed failures were TCP connect timeouts with nothing reaching
  // sshd, over a ~70s window. A wider window is the fix for a transient one;
  // a shorter timeout is not.
  const attempts = Number(productionJob.match(/attempt"?\s*-ge\s*(\d+)/)?.[1] ?? 0);
  const backoff = Number(productionJob.match(/sleep\s+(\d+)/)?.[1] ?? 0);
  assert.ok(attempts >= 5, `expected at least 5 attempts, found ${attempts}`);
  assert.ok(attempts * backoff >= 120, `retry window is ${attempts * backoff}s, want >= 120s`);
});

/* The two systemd --user timers curl http://127.0.0.1:3000 so the CRON_KEY
   never leaves the box. Their comments claimed compose published that port;
   it did not, so every run died with `curl: (7) Failed to connect`. The
   units predate the move into a container and nobody re-read them. */
test('the app is reachable on loopback, which is the only way the cron timers can call it', () => {
  const appBlock = compose.slice(compose.indexOf('\n  app:'), compose.indexOf('\n  caddy:'));
  assert.match(appBlock, /ports:\s*\n\s*-\s*["']127\.0\.0\.1:3000:3000["']/,
    'the timers curl 127.0.0.1:3000 — without this mapping they cannot reach the app at all');
});

test('the app is not published on every interface', () => {
  const appBlock = compose.slice(compose.indexOf('\n  app:'), compose.indexOf('\n  caddy:'));
  // "3000:3000" without a host would bind 0.0.0.0 and put the app in front
  // of the internet beside Caddy, unfronted.
  assert.doesNotMatch(appBlock, /-\s*["']3000:3000["']/,
    'bind the app to loopback only; Caddy is what faces the public');
});

/* The deploy is for a commit; the box deploys whatever main points at.
 *
 * The forced command derives APP_TAG from the box's own HEAD after
 * `git pull`, not from the commit the workflow run is for. When two PRs
 * merge moments apart, the earlier run pulls the later commit and asks
 * GHCR for an image that is still being built.
 *
 * Observed 2026-09-18: #71 and #72 merged moments apart and #71's deploy
 * failed five times over three minutes on `failed to resolve reference
 * ...:de1fff95...` — #72's image, unpublished at that point. Production
 * was never affected; #72's own run deployed. What it cost was the error
 * message, which blamed the VPS firewall.
 */
test('a superseded run skips rather than deploying a commit it is not for', () => {
  const deployJob = workflow.slice(workflow.indexOf('\n  deploy:'));
  assert.match(deployJob, /commits\/main/,
    'the deploy must learn what main actually points at before shipping');
  assert.match(deployJob, /!=\s*"\$\{\{\s*github\.sha\s*\}\}"/,
    'compare that tip against this run\'s own commit');
  // The newer main commit's own run deploys it.
  assert.match(deployJob, /Superseded[\s\S]{0,300}?exit 0/,
    'a superseded deploy should exit 0, not fail the run');
});

test('an unresolvable image is not reported as a firewall problem', () => {
  const deployJob = workflow.slice(workflow.indexOf('\n  deploy:'));
  // Anchor on the grep itself, not on the comment that explains it.
  const guard = /grep -q 'failed to resolve reference'/.exec(deployJob);
  assert.ok(guard, 'the image-missing failure must be told apart from a connectivity one');
  // The retry loop existed for TCP timeouts. An image GHCR does not have
  // will not appear because we asked again, and five 30s retries in front
  // of the wrong error message is how an afternoon gets spent on ufw.
  const branch = deployJob.slice(guard.index, guard.index + 600);
  assert.match(branch, /exit 1/, 'fail fast on a non-transient failure');
  assert.doesNotMatch(branch.slice(0, branch.indexOf('exit 1')), /firewall/,
    'this branch must not send anyone to the firewall');
});

/* The same mistake, a second time, from a different cause.
 *
 * On 2026-09-22 `main` was rewritten by `git filter-repo` to purge student
 * records from history. Every commit hash changed, so the box's
 * `git pull --ff-only` aborted with `Not possible to fast-forward` — which
 * is `--ff-only` working exactly as intended. The retry loop tried it five
 * times over three minutes and then blamed the VPS firewall, which was
 * reachable throughout and had nothing to do with it.
 *
 * A rewritten history is a fact, not a flake. Retrying a fact wastes the
 * window in which someone is still looking at the run.
 */
test('a diverged checkout is not reported as a firewall problem', () => {
  const deployJob = workflow.slice(workflow.indexOf('\n  deploy:'));
  const guard = /grep -q 'Not possible to fast-forward'/.exec(deployJob);
  assert.ok(guard, 'a rewritten history must be told apart from a connectivity failure');

  const branch = deployJob.slice(guard.index, guard.index + 900);
  assert.match(branch, /exit 1/, 'fail fast: no retry can undo a rewrite');
  assert.doesNotMatch(branch.slice(0, branch.indexOf('exit 1')), /firewall/,
    'this branch must not send anyone to the firewall');

  // The person reading this is looking for something to run, not for a
  // description of what went wrong. Give them the command.
  assert.match(branch, /git fetch origin && git reset --hard origin\/main/,
    'print the one-time fix, not just the diagnosis');
});

test('the catch-all failure admits the firewall is a guess', () => {
  const deployJob = workflow.slice(workflow.indexOf('\n  deploy:'));
  const tail = deployJob.slice(deployJob.indexOf('attempt" -ge 5'));
  // Two non-transient causes are classified before this point. What lands
  // here is genuinely unexplained, and saying "check the firewall" flatly
  // is what sent someone there twice. Hedge the guess, keep the hint.
  assert.match(tail.slice(0, 700), /no recognised cause/,
    'the exhausted-retries error must say the cause was not recognised');
});

test('Compose pulls from the same repository namespace that CI publishes', () => {
  // A repository transfer changes github.repository automatically, but not
  // Compose's image path. Catch that mismatch before a production deploy.
  const repository = (process.env.GITHUB_REPOSITORY || 'its-nix/meabeclick').toLowerCase();
  const image = compose.match(/^\s*image:\s*(ghcr\.io\/[^:\s]+):/m)?.[1];
  assert.equal(image, `ghcr.io/${repository}`,
    'Compose must use the namespace published from github.repository');
});

test('current clone, rollback, and restore-smoke instructions use the current repository', () => {
  assert.match(runbook, /git clone https:\/\/github\.com\/its-nix\/meabeclick\.git/,
    'a fresh box must clone the current repository');

  const rollback = runbook.slice(runbook.indexOf('### Rollback'), runbook.indexOf('## Backups'));
  assert.match(rollback, /ghcr\.io\/its-nix\/meabeclick:\$APP_TAG/,
    'rollback must pull the image CI currently publishes');
  assert.doesNotMatch(rollback, /ghcr\.io\/lior-nis\/meabeclick/i,
    'rollback must not use the repository namespace from before the transfer');

  assert.match(restoreScript, /ghcr\.io\/its-nix\/meabeclick:/,
    'the isolated restore smoke test must use the current image repository');
});

test('fresh-clone bootstrap commands pass APP_TAG explicitly', () => {
  const install = runbook.slice(0, runbook.indexOf('## Cutover from the Express deployment'));
  assert.match(install, /APP_TAG=latest docker compose pull app/,
    'a fresh box must explicitly request the bootstrap tag when pulling');
  assert.match(install, /APP_TAG=latest docker compose up -d --no-build/,
    'a fresh box must explicitly request the bootstrap tag when starting');
});

test('rollback and restore smoke tests name APP_TAG explicitly', () => {
  const rollback = runbook.slice(runbook.indexOf('### Rollback'), runbook.indexOf('## Backups'));
  assert.match(rollback, /export APP_TAG=<previous-sha>/,
    'rollback must select the immutable previous image tag explicitly');
  assert.match(rollback, /docker pull ghcr\.io\/its-nix\/meabeclick:\$APP_TAG[\s\S]*docker compose up -d --no-build/,
    'rollback must pull and start the image selected by APP_TAG');
  assert.doesNotMatch(rollback, /docker tag[\s\S]*:latest/,
    'rollback must not mutate latest or depend on a moving tag');

  assert.match(restoreScript, /APP_TAG=.*docker inspect/,
    'the restore smoke command must name the running image tag');
  assert.match(restoreScript, /ghcr\.io\/its-nix\/meabeclick:\$APP_TAG/,
    'the restore smoke image must consume that explicit APP_TAG');
});

test('the documented forced command satisfies Compose\'s APP_TAG contract', () => {
  const forcedCommand = runbook.match(/^restrict,command="([^"]+)" ssh-ed25519 <production-public-key>$/m)?.[1] ?? '';
  assert.equal(forcedCommand, '/usr/local/sbin/meabeclick-production-deploy',
    'the production forced command must invoke the pinned production deploy script with restrict');
  assert.match(runbook, /PRODUCTION_DEPLOY_SSH_KEY/,
    'the runbook must document the dedicated PRODUCTION_DEPLOY_SSH_KEY secret');
  const prodScript = readFileSync(join(root, 'server', 'deploy-production.sh'), 'utf8');
  assert.match(prodScript, /git merge --ff-only "\$commit"/,
    'production deploy must fast-forward strictly to the verified commit');
  assert.match(prodScript, /export APP_TAG="\$commit"/,
    'production deploy must set APP_TAG to the verified commit');
  assert.match(prodScript, /pin_compose="\$work_dir\/pin-image\.compose\.yml"/,
    'production deploy must pin the effective Compose app image to the verified digest');
  assert.match(prodScript, /"\$\{compose\[@\]\}" config --format json/,
    'production deploy must verify the effective Compose app image before starting Compose');
  assert.match(prodScript, /"\$\{compose\[@\]\}" up -d --no-build --pull never/,
    'production deploy must start Compose with --pull never after verifying the digest');
});

test('a GitHub API error cannot masquerade as a superseding commit',()=>{
 const guard=productionJob.split('tip=$(gh api')[1]?.split('attempt=0')[0]??'';
 assert.match(guard,/\[\[ "\$tip" =~ \^\[0-9a-f\]\{40\}\$ \]\]/);
 for(const tip of ['', '{"message":"Server Error"}', 'null'])assert.equal(/^[0-9a-f]{40}$/.test(tip),false);
});


test('build exposes the image name, publish exposes the published digest', () => {
  const buildJob = workflow.slice(workflow.indexOf('\n  build:'), workflow.indexOf('\n  publish:'));
  const publishJob = workflow.slice(workflow.indexOf('\n  publish:'), workflow.indexOf('\n  deploy:'));
  assert.match(buildJob, /outputs:\n      image: \$\{\{ steps\.image\.outputs\.name \}\}\n    steps:/);
  assert.match(publishJob, /outputs:\n      digest: \$\{\{ steps\.publish\.outputs\.digest \}\}/);
  assert.match(productionJob, /IMAGE_DIGEST: \$\{\{ needs\.publish\.outputs\.digest \}\}/);
});

test('the production browser smoke script is included in the Docker build context',()=>{
 const ignore=readFileSync(join(root,'.dockerignore'),'utf8');
 assert.match(ignore,/^!scripts\/check-native-browser\.mjs$/m);
 const docker=readFileSync(join(root,'Dockerfile'),'utf8');
 assert.match(docker,/COPY --chown=node:node scripts\/check-native-browser\.mjs/);
 assert.match(docker,/USER node[\s\S]*RUN node scripts\/check-native-browser\.mjs/);
});

test('code, UI and Next verification gate the required build and the deploy does not rebuild', () => {
  const buildJob = workflow.slice(workflow.indexOf('\n  build:'), workflow.indexOf('\n  publish:'));
  assert.match(workflow, /^\s{2}verify-code:/m);
  assert.match(workflow, /^\s{2}verify-ui:/m);
  assert.match(workflow, /^  verify-next:\n(?:[\s\S]*?\n)?    uses: \.\/\.github\/workflows\/next-frontend\.yml$/m);
  assert.match(nextWorkflow, /^  workflow_call:$/m);
  assert.match(buildJob, /needs:\s*\[verify-code,\s*verify-ui,\s*verify-next\]/);
  assert.match(buildJob, /if:\s*\$\{\{\s*!cancelled\(\)\s*\}\}/,
    'required build must not be skipped when a verification dependency fails');
  const gateStep = step('Require code and UI verification');
  assert.match(gateStep, /needs\.verify-code\.result != 'success' \|\| needs\.verify-ui\.result != 'success' \|\| needs\.verify-next\.result != 'success'/);
  assert.match(gateStep, /exit 1/);
});

test('PR runs cancel superseded runs without cancelling or queuing main runs', () => {
  const top = workflow.slice(0, workflow.indexOf('\njobs:'));
  assert.match(top, /concurrency:/);
  assert.match(top, /cancel-in-progress:\s*\$\{\{\s*github\.event_name == 'pull_request'\s*\}\}/);
  assert.match(top, /github\.run_id/);
});

test('production deploy pins the VPS to the CI-verified SHA and digest and fails closed with a dedicated key', () => {
  assert.match(productionJob, /IMAGE_DIGEST: \$\{\{ needs\.publish\.outputs\.digest \}\}/);
  assert.match(productionJob, /PRODUCTION_DEPLOY_SSH_KEY: \$\{\{ secrets\.PRODUCTION_DEPLOY_SSH_KEY \}\}/);
  assert.doesNotMatch(productionJob, /secrets\.DEPLOY_SSH_KEY/,
    'production deploy must not reuse the legacy DEPLOY_SSH_KEY that could trigger an unpinned forced command');
  assert.match(productionJob, /if \[\[ -z "\$\{PRODUCTION_DEPLOY_SSH_KEY:-\}" \]\]; then[\s\S]*?exit 1/);
  assert.match(productionJob, /"\$GITHUB_SHA" "\$IMAGE_DIGEST" \| ssh/);
  assert.match(productionJob, /Deployed and verified production commit \$\{GITHUB_SHA\} \(\$\{IMAGE_DIGEST\}\)/);
});

test('release builds bake BUILD_SHA into the image', () => {
  const buildStep = step('Build release image');
  assert.match(buildStep, /BUILD_SHA=\$\{\{\s*github\.sha\s*\}\}/);
  const docker = readFileSync(join(root, 'Dockerfile'), 'utf8');
  assert.match(docker, /^ARG BUILD_SHA=unknown$/m);
  assert.match(docker, /^ENV BUILD_SHA=\$BUILD_SHA$/m);
});

test('a dirty VPS checkout fails fast instead of blaming the firewall', () => {
  const guard = /grep -q 'Your local changes to the following files would be overwritten'/.exec(productionJob);
  assert.ok(guard, 'dirty checkout must be classified separately from connectivity failures');
  const branch = productionJob.slice(guard.index, guard.index + 700);
  assert.match(branch, /exit 1/);
  assert.doesNotMatch(branch.slice(0, branch.indexOf('exit 1')), /firewall/);
});

test('production deploy verifies the live site after SSH rollout succeeds', () => {
  const verify = step('Verify production after deploy');
  assert.match(verify, /if: steps\.ssh_deploy\.outputs\.deployed == 'true'/);
  assert.match(verify, /https:\/\/meabeclick\.com\/api\/me/);
  assert.match(verify, /https:\/\/meabeclick\.com\/booking/);
  assert.match(verify, /הזמנת שיעור/);
  assert.match(verify, /\/_next\/static\//);
  assert.match(verify, /next_asset_healthy js && next_asset_healthy css/);
  assert.match(verify, /"https:\/\/meabeclick\.com\$asset"/);
  assert.match(verify, /\[\[ "\$asset_code" == 200 \]\]/);
});

test('the app container keeps its hardening and its trust in one proxy hop', () => {
  const appBlock = compose.slice(compose.indexOf('\n  app:'), compose.indexOf('\n  caddy:'));
  assert.match(appBlock, /cap_drop:\s*\n\s*-\s*ALL\b/, 'no Linux capabilities');
  assert.match(appBlock, /security_opt:\s*\n(?:\s*#.*\n)*\s*-\s*no-new-privileges:true/, 'no gaining privileges');
  assert.match(appBlock, /^\s*mem_limit:\s*\S+/m, 'a memory limit');
  assert.match(appBlock, /^\s*pids_limit:\s*\d+/m, 'a process limit');
  assert.match(appBlock, /-\s*BODY_SIZE_LIMIT=11M\b/, 'a request body limit');
  // The per-address rate limits read the client address from what Caddy appends.
  assert.match(appBlock, /-\s*ADDRESS_HEADER=x-forwarded-for\b/);
  assert.match(appBlock, /-\s*XFF_DEPTH=1\b/);
});

test('the Caddy log drops query strings and setup codes from the URI, and never logs the Referer', () => {
  const caddyfile = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../../server/Caddyfile'), 'utf8');
  const rules = [...caddyfile.matchAll(/request>uri regexp (\S+) (\S+)/g)];
  const rule = rules[0];
  assert.ok(rule, 'the URI filter is configured');
  assert.equal(rules.length, 2, 'once for Caddy\'s own messages (global options) and once for the access log');
  assert.ok(rules.every(r => r[1] === rule[1] && r[2] === rule[2]), 'both use the same rule');
  assert.equal(caddyfile.match(/request>headers>Referer delete/g)?.length, 2);
  assert.ok(caddyfile.trimStart().startsWith('# ') && caddyfile.indexOf('\n{\n\tlog {') < caddyfile.indexOf('(analyticsUpstream)'),
    'the global options block comes first, as Caddy requires');
  assert.match(caddyfile, /resp_headers>Location delete/, 'a redirect to the setup page is not logged');
  // Caddy fills $1 $2 $3 like Go's Expand; JS spells the same replacement the same way.
  const logged = uri => uri.replace(new RegExp(rule[1]), rule[2]);

  assert.equal(logged('/app/tutor-setup/ABCD-1234?utm=x'), '/app/tutor-setup/');
  assert.equal(logged('/api/frontend/tutor-setup/ABCD-1234/done?code=zzz'), '/api/frontend/tutor-setup//done');
  assert.equal(logged('/api/tutor-setup/start?code=SECRET&state=s'), '/api/tutor-setup/');
  assert.equal(logged('/auth/google/callback?code=a&state=b'), '/auth/google/callback');
  assert.equal(logged('/booking'), '/booking');
  for (const uri of ['/app/tutor-setup/ABCD-1234?utm=x', '/api/tutor-setup/start?code=SECRET&state=s']) {
    assert.doesNotMatch(logged(uri), /ABCD|SECRET|state|\?/);
  }
});

test('the pinned Caddy digest is the one the README tells the operator to pre-pull before merging', () => {
  const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
  const compose = readFileSync(join(root, 'docker-compose.yml'), 'utf8');
  const readme = readFileSync(join(root, 'server/README.md'), 'utf8');
  const script = readFileSync(join(root, 'server/deploy-production.sh'), 'utf8');
  const pinned = compose.match(/image: (caddy:2-alpine@sha256:[0-9a-f]{64})/)?.[1];
  assert.ok(pinned, 'Caddy is pinned by digest');
  const section = readme.slice(readme.indexOf('### Before merging a change that pins a new Caddy image'));
  assert.ok(section.slice(0, section.indexOf('### Rollback')).includes(`docker pull ${pinned}`), 'the README pulls exactly that digest');
  assert.match(script, /docker pull "\$image"/, 'and the script itself pulls any image that is missing, before up');
  assert.ok(script.indexOf('docker pull "$image"') < script.indexOf('up -d --no-build --pull never'));
});
