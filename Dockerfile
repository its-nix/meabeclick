# Base image pinned by digest (resolved 2026-12-17 from node:22-slim) so a
# rebuild cannot silently pull a different image. To take security updates,
# re-resolve with `docker buildx imagetools inspect node:22-slim` and bump the
# digest in every FROM line of this file and frontend/Dockerfile.
FROM node:22-slim@sha256:bb1bfa8eeb0ecbb463fc52f1b689d147b73f53cc57ab6cf0d22eb27504e27070 AS legacy-builder
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:22-slim@sha256:bb1bfa8eeb0ecbb463fc52f1b689d147b73f53cc57ab6cf0d22eb27504e27070 AS next-builder
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY frontend/package.json frontend/package-lock.json ./frontend/
RUN npm ci --prefix frontend
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
RUN node scripts/vendor-learning.mjs && npm run build:next-api && npm --prefix frontend run build

FROM node:22-slim@sha256:bb1bfa8eeb0ecbb463fc52f1b689d147b73f53cc57ab6cf0d22eb27504e27070 AS runtime
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

# Lesson generation spawns a coding-agent CLI as a subprocess (see
# src/lib/server/lesson/*). This MUST be installed in the RUNTIME stage, not
# just the builder — a multi-stage image that copies only build/ and
# production node_modules silently drops a builder-only global install, and
# generation then fails at the FIRST REAL BOOKING. The characterization suite
# deliberately disables generation, so nothing in CI catches this — only a
# real booking does. Do NOT "optimize" this line away or move it to the
# builder stage.
#
# Codex replaced Claude Code here when the Claude subscription's Claude Code
# entitlement was revoked. Nothing in the codebase can run Claude Code any
# more — that path was removed rather than left as a rollback to a cancelled
# subscription.

# ca-certificates, and it is NOT optional. node:22-slim ships without it.
# Node carries its own bundled CA store, so every HTTPS call the app itself
# makes works fine and this looks unnecessary — which is exactly how it stays
# missing. Codex is a Rust binary and reads the SYSTEM trust store, so
# without this every request it makes dies at the TLS handshake, surfacing as
#
#     Error logging in with device code: error sending request for url
#     (https://auth.openai.com/api/accounts/deviceauth/usercode)
#
# a transport error with no mention of certificates, on a container whose DNS
# and egress are provably fine (a Node fetch to that same URL returns 200).
# It breaks `codex login` and every subsequent generation alike. This was
# invisible while the engine was Claude Code, which is Node-based and used
# Node's bundled roots.
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates fontconfig poppler-utils chromium \
 && rm -rf /var/lib/apt/lists/*

# Native diagram SVG labels use the same Heebo font as the site, including Hebrew.
COPY static/learning-assets/native-fonts/Heebo.ttf /usr/share/fonts/truetype/heebo/Heebo.ttf
RUN fc-cache -f

RUN npm install -g @openai/codex@0.149.0

# templates/plans/*.json are read at runtime off process.cwd() (see
# src/lib/server/plans/templates.ts) — WORKDIR /app plus this COPY is what
# keeps that resolution working inside the image.
COPY --chown=node:node templates ./templates
COPY --chown=node:node src/lib/server/quiz-trees ./src/lib/server/quiz-trees

COPY --chown=node:node static ./static

# Codex authenticates from $CODEX_HOME/auth.json and REFRESHES IT IN PLACE,
# so this must point at a writable mount (see docker-compose.yml) rather than
# the image's own filesystem — a token that cannot be rewritten works until
# the first refresh and then fails as an auth error. Set here so the app and
# any `docker compose exec` agree on one location.
ENV NODE_ENV=production
ENV CODEX_HOME=/app/.codex
ENV CHROME_BIN=/usr/bin/chromium

COPY --chown=node:node scripts/check-native-browser.mjs ./scripts/check-native-browser.mjs
USER node
# Prove the production browser can launch as the actual runtime user before publishing.
RUN node scripts/check-native-browser.mjs
ARG BUILD_SHA=unknown
ENV BUILD_SHA=$BUILD_SHA
EXPOSE 3000

FROM runtime AS next-app
COPY --from=next-builder --chown=node:node /app/build-next-api ./build-next-api
COPY --from=next-builder --chown=node:node /app/frontend/.next/standalone ./next
COPY --from=next-builder --chown=node:node /app/frontend/.next/static ./next/frontend/.next/static
COPY --from=next-builder --chown=node:node /app/static ./next/frontend/public
# Next standalone changes cwd to /app/next/frontend. Keep the existing
# plan template and native asset paths available to that process.
USER root
RUN ln -s /app/templates /app/next/frontend/templates \
 && ln -s /app/src /app/next/frontend/src \
 && ln -s /app/next/frontend/public /app/next/frontend/static
USER node
ENV NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 MEABECLICK_NEXT_API_ENTRY=/app/build-next-api/api-runtime.mjs
CMD ["node", "next/frontend/server.js"]

FROM runtime AS legacy-app
COPY --from=legacy-builder --chown=node:node /app/build ./build
# /api/me is unauthenticated and always answers 200 (src/routes/api/me); it is
# the same route the deploy's own health wait and the characterization harness
# poll. Node's fetch because the slim image carries no curl.
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/me').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "build/index.js"]
