# Next.js frontend preview

Next.js owns the page UI in the opt-in preview. The existing Node process owns
SQLite, authentication, Google integrations, lesson generation, hosted
activities, background workers, webhooks, analytics and business rules.
Same-origin Caddy routing preserves the current URLs, cookies and callback
contracts. The main Compose file continues to serve the current app by default.

## Local verification

Run from the repository root with Node 22.18 or later.

```sh
npm ci
npm ci --prefix frontend
npm run build
npm run build --prefix frontend
npx playwright install chromium
node tests/browser/next-ingress.mjs
node tests/browser/next-family.mjs
NEXT_BOOKING=1 npm run test:booking:browser
NEXT_REPORT=1 npm run test:report:browser
```

The ingress test needs a local Caddy binary. Set `CADDY_BIN` if it is outside
`PATH`. Journey fixtures use disposable SQLite data and local credentials.
The public journey can also run against an isolated preview ingress using
`NEXT_PREVIEW_URL`. Set `LEGACY_PUBLIC_URL` to compare legal copy, and set
`NEXT_PUBLIC_EVIDENCE_DIR` or `NEXT_FAMILY_EVIDENCE_DIR` to retain screenshots.

## VPS preview and rollback

Use a separate staging Compose project with its own app container and
disposable data. Apply the overlay and import the preview matcher in that
project's Caddy site. The root service cannot bind the existing production
host ports a second time. Use the staging project's existing port and
volume overrides before bringing up the preview.

```sh
APP_TAG=<verified-backend-sha> docker compose \
  -f docker-compose.yml -f docker-compose.frontend.yml \
  config
APP_TAG=<verified-backend-sha> docker compose \
  -f docker-compose.yml -f docker-compose.frontend.yml \
  build frontend
```

The backend image must include the typed read endpoints from the same release.
Next runs as an unprivileged user on the internal Compose network. It needs no
data volume, Google credentials, or session-signing key. Set
`MEABECLICK_BACKEND_URL` to the staging backend service address if its name
differs from `app`.

The overlay mounts `server/next-frontend.caddy`. The matcher sends Next assets
and listed GET and HEAD page requests to the frontend. Browser API calls,
forms, OAuth callbacks, cron endpoints and the hosted activity players go to
the original backend. Add `legacy=1` to a preview page URL to compare its
Svelte view. Remove the overlay and recreate Caddy to restore the original
routing. The frontend does not change data schemas or require any restoration
on rollback.

## Frontend conventions

- Use Hebrew at the document root, CSS logical properties and `bdi` or
  `dir="ltr"` for technical identifiers. Use plain links for navigation
  across the two runtimes.
- Share serializable TypeScript contracts in `src/lib`. New frontend reads go
  through `/api/frontend` and invoke the same authorization and data logic as
  the existing page. Keep the TypeScript contract independent of Next,
  SvelteKit and the database so a future React Native or Capacitor client can
  reuse it.
- Continue sending marketing events via the shared attribution code and
  `POST /api/events`. The React UI does not create its own visitor IDs or
  alter the analytics schema.
- Use Tailwind and shadcn/ui for shared styling and Radix for accessible
  primitives. Recharts renders marketing trends with an adjacent data table.
  Reuse the Assistant UI ecosystem for learning chat where practical.
  React Aria is an option for complex controls if Radix and native HTML cannot
  meet their keyboard and interaction requirements. Magic UI and Aceternity
  UI are suited to decorative marketing surfaces. Existing media already
  meets that need here. Native CSS transitions cover the interactions in
  this preview, so Motion is unnecessary.

## Cutover evidence

Verify real Google OAuth, calendar and Drive setup, invoice and payment
provider callbacks, Playwright journeys on the staging hostname, and the
production-size Docker build before changing production routing. Tests
against disposable fixtures exercise the application contracts and mutations.
The staging run covers provider credentials and the deployed environment.
