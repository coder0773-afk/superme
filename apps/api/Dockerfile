# API, worker and migrations share one image; the ECS task picks the command:
#   node dist/main.js | node dist/worker.js | node node_modules/@superme/db/dist/migrate.js
# Build from the repo root: docker build -f apps/api/Dockerfile -t superme-api .
FROM node:22-bookworm-slim AS build
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=true
RUN corepack enable
WORKDIR /repo
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json .npmrc tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY packages/db/package.json packages/db/
COPY apps/api/package.json apps/api/
RUN pnpm install --frozen-lockfile --filter @superme/api...
COPY packages packages
COPY apps/api apps/api
RUN pnpm --filter @superme/api... build \
 && pnpm --filter @superme/api deploy --prod --legacy /out

FROM node:22-bookworm-slim
ENV NODE_ENV=production NODE_EXTRA_CA_CERTS=/app/rds-ca.pem
# Runtime hardening: apply Debian security updates published after the base image was built, and remove npm and
# corepack. The app runs with plain `node`; the bundled npm only adds packages for the image scan to flag.
RUN apt-get update && apt-get upgrade -y --no-install-recommends && rm -rf /var/lib/apt/lists/* \
 && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
           /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack
WORKDIR /app
# Amazon RDS certificate bundle, so DATABASE_SSL=true verifies the database certificate. Vendored, not downloaded at
# build time (SM-024): see apps/api/certs/README.md for its source, checksum and how to refresh it.
COPY --chmod=644 apps/api/certs/rds-global-bundle.pem /app/rds-ca.pem
COPY --from=build --chown=node:node /out ./
USER node
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --retries=3 CMD node -e "fetch('http://127.0.0.1:4000/health/live').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/main.js"]
