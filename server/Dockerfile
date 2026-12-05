# Litestream streams SQLite changes to object storage (documentation/backups.md).
FROM litestream/litestream:0.3.13 AS litestream

FROM node:22-trixie-slim

COPY --from=litestream /usr/local/bin/litestream /usr/local/bin/litestream

# The slim image has no system certificate bundle. Node ships its own, but
# Litestream (a Go binary) needs the system one to reach S3/R2 over HTTPS.
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY . .
RUN chmod +x scripts/docker-entrypoint.sh

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=8800
ENV DATABASE_PATH=/data/closet-circle.db
ENV UPLOADS_PATH=/data/uploads
ENV IMAGE_URL_PREFIX=/backend-api/uploads
ENV SEED_DATABASE_ON_START=true
ENV APP_TIMEZONE=America/Los_Angeles
# Railway puts one proxy in front of the container.
ENV TRUST_PROXY_HOPS=1

EXPOSE 8800

# The entrypoint execs node directly (or under `litestream replicate` when
# backups are configured) so it receives SIGTERM and shuts down cleanly.
# Under `npm start`, npm reports the stop signal as a failure (exit code
# 143), which the host records as a crash on every redeploy.
CMD ["/app/scripts/docker-entrypoint.sh"]
