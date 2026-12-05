#!/bin/sh
# Starts the API in the container. When LITESTREAM_BUCKET is set, the
# database is restored from the replica on a fresh volume, and the API runs
# under `litestream replicate` so every write is streamed to object storage.
# Without it, the API runs on its own (local Docker runs, or before backups
# are configured). See documentation/backups.md.
set -eu

: "${DATABASE_PATH:=/data/closet-circle.db}"
: "${LITESTREAM_PATH:=closet-circle}"
# Empty lets Litestream detect an AWS bucket's region; set "auto" for R2.
: "${LITESTREAM_REGION:=}"
: "${LITESTREAM_ENDPOINT:=}"
export DATABASE_PATH LITESTREAM_PATH LITESTREAM_REGION LITESTREAM_ENDPOINT

if [ -n "${LITESTREAM_BUCKET:-}" ]; then
    mkdir -p "$(dirname "$DATABASE_PATH")"
    # Restore only when the volume has no database yet and a replica exists,
    # so a normal redeploy never overwrites live data.
    litestream restore -config /app/litestream.yml \
        -if-db-not-exists -if-replica-exists "$DATABASE_PATH"
    # Litestream runs the API as a child process, forwards SIGTERM to it, and
    # exits once it stops.
    exec litestream replicate -config /app/litestream.yml -exec "node index.js"
fi

exec node index.js
