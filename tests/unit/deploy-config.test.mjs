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
const stagingJob = workflow.slice(workflow.indexOf('\n  staging:'), workflow.indexOf('\n  resolve-release:'));
const releaseJob = workflow.slice(workflow.indexOf('\n  resolve-release:'), workflow.indexOf('\n  deploy:'));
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

test('only main pushes publish and stage, and only manual main runs promote', () => {
  for (const gated of [step('Publish verified image'), stagingJob]) {
    assert.match(gated, /if: github\.event_name == 'push' && github\.ref == 'refs\/heads\/main'/);
  }
  for (const gated of [releaseJob, productionJob]) {
    assert.match(gated, /if: github\.event_name == 'workflow_dispatch' && github\.ref == 'refs\/heads\/main'/);
  }
  assert.match(productionJob, /needs: resolve-release/);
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
  for (const imageStep of [build, smoke, publish]) assert.ok(imageStep.includes(tag));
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
  // A superseded release requires a fresh staging acceptance.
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


test('build exposes both the image name and the published digest', () => {
  const buildJob = workflow.slice(workflow.indexOf('\n  build:'), workflow.indexOf('\n  staging:'));
  assert.match(buildJob, /outputs:\n      image: \$\{\{ steps\.image\.outputs\.name \}\}\n      digest: \$\{\{ steps\.publish\.outputs\.digest \}\}/);
  assert.match(stagingJob, /IMAGE_DIGEST: \$\{\{ needs\.build\.outputs\.digest \}\}/);
});

test('staging sends every built release to the VPS without a shared Actions queue', () => {
  assert.doesNotMatch(stagingJob, /^\s*concurrency:/m,
    'leave staging requests eligible to reach the VPS even when builds finish out of order');
  assert.match(stagingJob, /"\$GITHUB_SHA" "\$IMAGE_DIGEST" "\$GITHUB_ACTOR" "\$GH_TOKEN" \| ssh/);
});

test('the production browser smoke script is included in the Docker build context',()=>{
 const ignore=readFileSync(join(root,'.dockerignore'),'utf8');
 assert.match(ignore,/^!scripts\/check-native-browser\.mjs$/m);
 const docker=readFileSync(join(root,'Dockerfile'),'utf8');
 assert.match(docker,/COPY --chown=node:node scripts\/check-native-browser\.mjs/);
 assert.match(docker,/USER node[\s\S]*RUN node scripts\/check-native-browser\.mjs/);
});

test('code, UI and Next verification gate the required build and manual promotion does not rebuild', () => {
  const buildJob = workflow.slice(workflow.indexOf('\n  build:'), workflow.indexOf('\n  staging:'));
  assert.match(workflow, /^\s{2}verify-code:/m);
  assert.match(workflow, /^\s{2}verify-ui:/m);
  assert.match(workflow, /^  verify-next:\n[\s\S]*?\n    uses: \.\/\.github\/workflows\/next-frontend\.yml$/m);
  assert.match(nextWorkflow, /^  workflow_call:$/m);
  assert.match(buildJob, /needs:\s*\[verify-code,\s*verify-ui,\s*verify-next\]/);
  assert.match(buildJob, /if:\s*\$\{\{\s*!cancelled\(\) && github\.event_name != 'workflow_dispatch'\s*\}\}/,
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

test('production deploy pins the VPS to the staging-verified SHA and digest and fails closed with a dedicated key', () => {
  assert.match(productionJob, /IMAGE_DIGEST: \$\{\{ needs\.resolve-release\.outputs\.digest \}\}/);
  assert.match(productionJob, /PRODUCTION_DEPLOY_SSH_KEY: \$\{\{ secrets\.PRODUCTION_DEPLOY_SSH_KEY \}\}/);
  assert.doesNotMatch(productionJob, /secrets\.DEPLOY_SSH_KEY/,
    'production deploy must not reuse the legacy DEPLOY_SSH_KEY that could trigger an unpinned forced command');
  assert.match(productionJob, /if \[\[ -z "\$\{PRODUCTION_DEPLOY_SSH_KEY:-\}" \]\]; then[\s\S]*?exit 1/);
  assert.match(productionJob, /"\$GITHUB_SHA" "\$IMAGE_DIGEST" \| ssh/);
  assert.match(productionJob, /Deployed and verified production commit \$\{GITHUB_SHA\} \(\$\{IMAGE_DIGEST\}\)/);
});

test('release builds bake BUILD_SHA and staging Compose passes STAGING_IMAGE for live HTTPS verification', () => {
  const buildStep = step('Build release image');
  assert.match(buildStep, /BUILD_SHA=\$\{\{\s*github\.sha\s*\}\}/);
  const docker = readFileSync(join(root, 'Dockerfile'), 'utf8');
  assert.match(docker, /^ARG BUILD_SHA=unknown$/m);
  assert.match(docker, /^ENV BUILD_SHA=\$BUILD_SHA$/m);
  const stagingCompose = readFileSync(join(root, 'server', 'staging', 'compose.yml'), 'utf8');
  assert.match(stagingCompose, /^\s*STAGING_IMAGE:\s*\$\{STAGING_IMAGE\}$/m);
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

test('staging requires exact HTTPS ingress verification for the digest before authorizing promotion', () => {
  const match = stagingJob.match(/expected_confirm="([^"]+)"/);
  assert.ok(match, 'staging job must pin the exact confirmation line');
  const template = match[1];
  assert.equal(template, 'Verified staging startup, booking page, tutor session, and HTTPS ingress for ${IMAGE_DIGEST}');
  assert.match(stagingJob, /grep -Fqx "\$expected_confirm" "\$out_file"/,
    'staging must match the exact HTTPS confirmation line, not a broad prefix');
  const sampleDigest = 'sha256:' + 'a'.repeat(64);
  const expected = template.replace('${IMAGE_DIGEST}', sampleDigest);
  const containerOnly = `Verified staging startup, booking page, and tutor session for ${sampleDigest}`;
  assert.notEqual(containerOnly, expected,
    'container-only staging output must never authorize production promotion');
  assert.match(stagingJob, /grep -Fqx "\$expected_confirm" "\$out_file"; then\n +printf '%s\\n' "\$GITHUB_SHA \$IMAGE_DIGEST" > "\$RUNNER_TEMP\/staging-release\.txt"/);
  assert.match(step('Retain the exact staging release'), /if: steps\.deploy_staging\.outputs\.deployed == 'true'[\s\S]*name: staging-release-\$\{\{ github\.run_attempt \}\}/);
});

test('promotion only accepts a receipt from the latest successful main staging attempt for the same SHA and digest', () => {
  const validate = step('Validate the accepted staging release');
  assert.match(validate, /\.path == "\.github\/workflows\/deploy\.yml" and \.event == "push"/);
  assert.match(validate, /\.head_branch == "main" and \.head_sha == \$sha/);
  assert.match(validate, /\.head_repository\.full_name == \$repo/);
  assert.match(validate, /\.status == "completed" and \.conclusion == "success"/);
  assert.match(validate, /\.run_attempt[\s\S]*--name "staging-release-\$attempt"/);
  assert.match(validate, /if \[\[ "\$receipt" != "\$GITHUB_SHA \$STAGING_DIGEST" \]\]; then[\s\S]*exit 1\n +fi\n +echo "digest=\$STAGING_DIGEST"/);
});

test('the staging step timeout covers the deploy wait for a native lesson in flight', () => {
  const stagingScript = readFileSync(join(root, 'server', 'staging', 'deploy.sh'), 'utf8');
  const capSeconds = Number(stagingScript.match(/^lesson_wait_cap=(\d+)$/m)?.[1]);
  const pollSeconds = Number(stagingScript.match(/^lesson_poll=(\d+)$/m)?.[1]);
  const stepMinutes = Number(stagingJob.match(/id: deploy_staging[\s\S]*?timeout-minutes: (\d+)/)?.[1]);
  assert.ok(capSeconds > 0 && pollSeconds > 0 && stepMinutes > 0);
  // 24 minutes covered the deploy deadlines before the lesson wait existed.
  // The cap is tested before each sleep, so the wait can overshoot it by one poll plus two bounded docker
  // checks (ps: 10+5 s, exec: 15+5 s).
  assert.ok(stepMinutes * 60 >= 24 * 60 + capSeconds + pollSeconds + 35,
    `staging step timeout ${stepMinutes}m must leave the deploy room after a ${capSeconds}s lesson wait`);
  assert.ok(stagingScript.indexOf('lease_check=') < stagingScript.indexOf('exec 9>.deploy.lock'),
    'wait outside the deploy lock so newer requests keep their lock deadline');
});
