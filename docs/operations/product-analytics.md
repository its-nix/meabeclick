# Product analytics and the weekly UX review

The current Next.js release keeps first-party landing and booking attribution through `/api/events`. It omits the optional measurement controls and does not start Umami events, error capture, replay or heatmaps, even if a browser has a saved preference from an earlier release. The following describes the retained Umami infrastructure, the previous opt-in client and the available historical data.

## Selection

| Tool | Self-hosted UX and agent access | Infrastructure |
| --- | --- | --- |
| [Umami 3.5](https://umami.is/blog/umami-v3.5) | Funnels, journeys, replay, heatmaps, error issues, read-only MCP and first-party REST. Fixed-choice feedback and a narrowly scoped rapid-click signal use native custom events. | One application and one PostgreSQL database. Reuses Hostinger, Docker Compose and Caddy. |
| [Rybbit](https://rybbit.com/docs) | Replay, error tracking, funnels and a scoped API. Its [self-host options](https://rybbit.com/docs/self-hosting-guides/self-hosting-advanced) also describe an MCP SQL tool. That additional query flexibility does not justify the database footprint for the current review. | ClickHouse, PostgreSQL and Redis in the documented stack. |
| [OpenReplay](https://docs.openreplay.com/en/v1.25.0/deployment/deploy-source/) | Replay-first debugging with richer inspection. A larger install and a broader instrumentation surface for family data. | The documented source deployment calls for 8 GB RAM and 50 GB storage. |

## Deployment

The analytics service lives in `/srv/meabeclick-analytics` on Hostinger. It runs Umami 3.5.1 and a separate PostgreSQL 16 database in Docker Compose. The product's SQLite and backup jobs do not have access to the analytics datastore. Umami's dashboard, REST and MCP bind to `127.0.0.1:3481`. Caddy publishes tracker scripts, recorder configuration and same-origin collection, and skips their access-log entries. The application checks the consent cookie, student session, website ID and event schema before forwarding. It forwards the Umami visit token and client network/browser information without application cookies, credentials or referrer values. Caddy and Umami keep their existing ordinary application logging.

On a new installation:

1. Copy [the Compose file](../../server/analytics/compose.yml) into a private installation directory. Set the external network to the existing Caddy network. Generate three unique 32-byte hex secrets in a mode-0600 `.env` named `APP_SECRET`, `TWO_FACTOR_ENCRYPTION_KEY` and `POSTGRES_PASSWORD`. Run `docker compose config --quiet`, then `docker compose up -d --wait`.
2. Open the dashboard through `ssh -N -L 3481:127.0.0.1:3481 mea`. Change the bootstrap administrator password before enabling ingress. Create separate production and synthetic teams and websites. In production use replay and heatmap sampling of 10%, strict masking, 120-second replay duration and the block selector `[data-analytics-block], form, iframe`. Use 100% sampling for the synthetic website.
3. Install the retention SQL and systemd unit/timer from [server/analytics](../../server/analytics). Run both the retention and storage units once and verify their exit statuses, then enable both timers. The daily job removes replay and heatmap rows older than 14 days and event and error rows older than 90 days. PostgreSQL reuses deleted space through autovacuum. Analytics are reconstructible and excluded from the app's backups so backup copies cannot outlive these windows.
4. Load the [collector routes](../../server/Caddyfile) and confirm the site and scripts return 200 and the dashboard, website API and MCP are unreachable via the public collector prefix. The synthetic browser test uses the app’s real collector endpoint and a private Umami test site. Provide the production UUID as `PRODUCT_ANALYTICS_WEBSITE_ID` in the application's runtime env and deploy through the regular staging and production flow. Leaving the UUID unset disables the controls and scripts.
5. Preflight an upgrade against a separate test database. Verify collection, retention SQL, viewer permissions and replays on the exact new release before promoting it.

Hostinger snapshot during installation on 2026-12-04. Available RAM before install was about 6.1 GiB. Free root disk moved from 5.4 GiB to 3.7 GiB. Docker reported 1.37 GB for the Umami image and 420 MB for PostgreSQL. After startup Umami used 233 MiB RAM and PostgreSQL used 62 MiB RAM, with a 9.3 MiB initialized database. Compose limits are 768 MiB and 384 MiB. Treat these as idle measurements. The application admits up to 90 collector requests per client per minute, 600 across the process, and 16 MB of replay/heatmap requests per minute. The storage timer checks free space every minute and stops Umami below 3 GiB. Check disk during the weekly review and restart Umami after reclaiming headroom. Leave database state intact. To disable the app controls, unset the runtime UUID and redeploy.

## Consent and data

- Consent defaults to off. The adult can choose event measurement alone or add public-homepage replay and heatmaps. A first-party preference cookie and browser storage hold the choice for 90 days and exposes withdrawal on supported routes. The client honors Do Not Track and Global Privacy Control.
- A recorder runs only on the public homepage URL without a query or fragment. Homepage links to other Next.js pages use full-document navigation, and the transport rejects queued URL metadata from outside the public homepage. Registration, booking, account, student, tutor, receipt and payment screens never start the recorder. Replay is masked before collection. Public heatmaps still reveal click positions and scroll depth.
- The app sends recognized static route labels and allowlisted event names. It omits queries, fragments, referrers, typed text, account and booking identifiers, and payment amounts and references. Errors contain only an allowlisted exception type and route, with no raw message, stack or tags. Umami derives visit/session IDs from network and browser attributes. Known student sessions are excluded, including on public routes. Use counts as observations of opted-in visits, with cross-browser/device joins unavailable.
- Treat replay data as sensitive even when masked. Keep it in Umami. Give the agent only the project viewer account, never the operator credentials or database. In Todoist, Kanban, reports and PRs use aggregate counts, synthetic reproductions and report links, without replay contents or personal data. Use the privacy contact on the website for deletion requests.

## Event and funnel definitions

| Question | Native Umami steps and recovery signals |
| --- | --- |
| Can adults finish Google registration? | `registration_started → registration_submitted → registration_completed`. An account created on the first booking also produces the completion event. Use the `/onboarding` path filter for the Google funnel. |
| Where does booking stall? | `booking_started → booking_slot_selected → booking_submitted → booking_completed`. Use `booking_time_unavailable`, `booking_form_back`, `booking_failed` and `booking_awaiting_confirmation` to narrow investigation. Email confirmations on another browser can fall outside the original booking session. |
| Do parents report payment? | `payment_viewed → payment_claim_started → payment_claim_submitted`. `payment_claim_failed` indicates submission trouble. `payment_receipt_opened` indicates that someone opened the receipt of an already settled charge. The student shell, including adult self-payers routed there, is outside this funnel. Actual settlement remains in the existing payment ledger and operational reporting. |
| Do learners return? | `repeat_booking_completed` marks a new booking if the same learner already had a confirmed booking. Compare it with completed bookings over equal windows. This is a share of bookings, rather than a longitudinal user retention rate. |
| What felt difficult? | `feedback_booking_easy` and `feedback_booking_difficult` are optional fixed-choice answers on the successful booking screen. `rage_click` means three user clicks on the same marked control within 900 ms. Neither establishes a defect by itself. |

## Hermes and Nix review

Use a `team-view-only` user on the relevant Umami team. Generate a key for that user and configure the profile's native Streamable HTTP MCP client with `Authorization: Bearer …` and the private `/mcp` URL. Use a persistent private transport from the canonical runtime (an SSH tunnel or an existing private network). Store the key in the runtime's secret mechanism. Keep test and production teams and credentials distinct. Smoke-test `list_websites`, `get_website_metrics` with type `event`, and `run_funnel`. Check that the same viewer gets denied on an unrelated test/production site and on a website-update request. MCP covers aggregate metrics, journeys and funnels. Use the native GET APIs for heatmap and error summaries if their MCP tools are unavailable. Use the private dashboard for masked replay review.

Install one recurring weekly job in the canonical MeABeClick Lead profile with native Hermes cron, at Monday 09:30 Asia/Jerusalem with local delivery. Use [the review prompt](product-analytics-review.md) as the job input. Reuse existing execution and review roles. The archived design describes project Kanban, while the currently running Nix OS stack inspected on December 4 has generic `engineer` and `reviewer` profiles and no MeABeClick board or Lead profile. Confirm the active project mapping before registering the schedule. The existing company jobs stay in place.

For another Nix venture, reuse the collector/deployment pattern and the review prompt. Configure its own website, team, viewer key, adult consent boundary, retention requirements and flow events. No installation of a second analytics connector or agent workflow engine is needed.

### Acceptance evidence

- The private viewer discovered 23 read-only MCP tools. Website access across the test and production teams and a website-update request were denied.
- The browser rehearsal uses a disposable app database, fake Google and email, and the real VPS analytics service. It checks no pre-consent requests, withdrawal, student exclusion, strict replay and heatmaps on home, safe error payloads, bookings, repeat booking, payment claim and fixed-choice feedback.
- On December 4, a one-off Hermes run used the synthetic viewer and read the Umami event breakdown and booking funnel. It reported the registration, booking, repeat-booking, claim and difficulty-feedback events and correctly left production work untouched.
- The canonical MeABeClick Lead runtime onboarding is pending with Lior. The recurring workflow attaches to that profile after onboarding. The one-off Hermes rehearsal does not establish production agent access or a recurring implementation and review cycle.
