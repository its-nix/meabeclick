# Base image pinned by digest (resolved 2026-12-17 from node:22-slim) so a
# rebuild cannot silently pull a different image. To take security updates,
# re-resolve with `docker buildx imagetools inspect node:22-slim` and bump the
# digest in every FROM line of this file.
FROM node:22-slim@sha256:bb1bfa8eeb0ecbb463fc52f1b689d147b73f53cc57ab6cf0d22eb27504e27070 AS next-builder
WORKDIR /app
COPY frontend/package.json frontend/package-lock.json ./frontend/
RUN npm ci --prefix frontend
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm --prefix frontend run build

FROM node:22-slim@sha256:bb1bfa8eeb0ecbb463fc52f1b689d147b73f53cc57ab6cf0d22eb27504e27070 AS runtime
WORKDIR /app

# Practice generation (games and homework, frontend/lib/server/ai/) spawns
# the Codex CLI as a subprocess. This MUST be installed in the RUNTIME stage,
# not just the builder — a multi-stage image that copies only the build
# output silently drops a builder-only global install, and generation then
# fails at the first real report. Do NOT "optimize" this line away or move
# it to the builder stage.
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
 && apt-get install -y --no-install-recommends ca-certificates \
 && rm -rf /var/lib/apt/lists/*

RUN npm install -g @openai/codex@0.149.0

# The Next bundle inlines what pages import, but the server scripts
# (backup, import, smoke) run from source under Node's type stripping: they
# read templates/ and the .ts modules under frontend/lib at run time. The
# root package.json gives them "type": "module".
COPY --chown=node:node package.json ./package.json
COPY --chown=node:node templates ./templates
COPY --chown=node:node scripts/backend ./scripts/backend
COPY --chown=node:node frontend/lib ./frontend/lib

# Codex authenticates from $CODEX_HOME/auth.json and REFRESHES IT IN PLACE,
# so this must point at a writable mount (see docker-compose.yml) rather than
# the image's own filesystem — a token that cannot be rewritten works until
# the first refresh and then fails as an auth error. Set here so the app and
# any `docker compose exec` agree on one location.
ENV NODE_ENV=production
ENV CODEX_HOME=/app/.codex

USER node
ARG BUILD_SHA=unknown
ENV BUILD_SHA=$BUILD_SHA
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"

FROM runtime AS next-app
COPY --from=next-builder --chown=node:node /app/frontend/.next/standalone ./next
COPY --from=next-builder --chown=node:node /app/frontend/.next/static ./next/frontend/.next/static
COPY --from=next-builder --chown=node:node /app/static ./next/frontend/public
ENV NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0
CMD ["node", "next/frontend/server.js"]
