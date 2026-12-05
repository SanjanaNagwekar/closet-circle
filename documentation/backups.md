# Backups and restore

Closet Circle keeps its data in one SQLite file (`DATABASE_PATH`) and listing photos in an uploads folder (`UPLOADS_PATH`), both on the Railway volume. If that volume is lost, so is everything else. There are two layers of protection:

| Layer | What it covers | When it runs | Restore point |
| --- | --- | --- | --- |
| **Litestream** (continuous) | The database | Every write, streamed within about a second | Any moment in the last 7 days |
| **Snapshots** (`npm run db:backup`) | The database **and** uploaded photos | When you run it (before risky changes, or on a schedule) | The moment it ran |

Litestream does not copy uploaded photos. Until photos move to object storage (planned for later), take a snapshot regularly so that photos are backed up too.

## Litestream: continuous database backups

[Litestream](https://litestream.io) runs alongside the API in the same container. It watches SQLite's write-ahead log and copies each change to an S3-compatible bucket. The pieces are already in the repository:

- `server/litestream.yml`: the replication settings (sync every second, daily snapshot, 7-day retention).
- `server/Dockerfile`: copies the Litestream binary (pinned to 0.3.13) into the image.
- `server/scripts/docker-entrypoint.sh`: when `LITESTREAM_BUCKET` is set, restores the database if the volume is empty, then runs the API under `litestream replicate`. When it is not set, the API runs on its own exactly as before.

### One-time setup (you need to do this)

Cloudflare R2 is recommended: the free tier covers this app's size and there are no download fees for restores. AWS S3 works the same way.

1. **Create a bucket.** In the Cloudflare dashboard, go to R2 → Create bucket, and name it something like `closet-circle-backups`. Keep it private.
2. **Create an API token.** R2 → Manage R2 API Tokens → Create API token. Choose **Object Read & Write**, limited to that one bucket. Copy the Access Key ID, the Secret Access Key, and the account's S3 endpoint (`https://<account-id>.r2.cloudflarestorage.com`).
3. **Add variables to the Railway API service** (Variables tab):

   | Variable | Value |
   | --- | --- |
   | `LITESTREAM_BUCKET` | `closet-circle-backups` |
   | `LITESTREAM_ENDPOINT` | `https://<account-id>.r2.cloudflarestorage.com` (leave unset for AWS S3) |
   | `LITESTREAM_REGION` | `auto` for R2, or the bucket's region for S3 (for example `us-west-2`) |
   | `LITESTREAM_ACCESS_KEY_ID` | from step 2 |
   | `LITESTREAM_SECRET_ACCESS_KEY` | from step 2 |
   | `LITESTREAM_PATH` | optional; folder inside the bucket, default `closet-circle` |

4. **Redeploy.** The deploy logs should show Litestream starting (`litestream ... replicating to: name="primary" type="s3"`) followed by the API's usual startup lines. Within a minute, the bucket should contain `closet-circle/generations/...`.

Never commit these keys. Railway stores them as service variables.

### Restore from Litestream

**Test this once after setup**, so you know it works before you need it. You can test on your own computer without touching production:

1. Install the **same Litestream version as the Docker image (0.3.13)** from the [Litestream releases page](https://github.com/benbjohnson/litestream/releases/tag/v0.3.13). Newer major releases may use a different backup format, so don't rely on whatever `brew install` gives you.
2. From the repository root, point the same config at the bucket and restore into a new file. `DATABASE_PATH` must match production's value, because Litestream uses it to find the right replica.

```bash
export DATABASE_PATH=/data/closet-circle.db \
  LITESTREAM_BUCKET=closet-circle-backups \
  LITESTREAM_PATH=closet-circle \
  LITESTREAM_ENDPOINT=https://<account-id>.r2.cloudflarestorage.com \
  LITESTREAM_REGION=auto \
  LITESTREAM_ACCESS_KEY_ID=... \
  LITESTREAM_SECRET_ACCESS_KEY=...
litestream restore -config server/litestream.yml -o ./restored.db /data/closet-circle.db
sqlite3 ./restored.db "PRAGMA integrity_check; SELECT COUNT(*) FROM User;"
```

`integrity_check` should print `ok`, and the user count should match production. Add `-timestamp 2026-12-03T18:00:00Z` to restore to a specific moment instead of the latest state.

**Restoring production:**

- **The volume was lost or replaced.** Redeploy with the Litestream variables set. The entrypoint sees there is no database and restores the latest copy before the API starts.
- **The data is bad but the volume is fine** (for example, a bad migration or accidental deletes). Restore to a moment before the problem into a local file (as above, with `-timestamp`), check it, then take a snapshot of the current volume for safety and replace the volume's database with the restored file. With Railway's volume, the simplest route is to stop the service, attach the volume to a temporary shell service or use `railway ssh`, move the old `closet-circle.db`, `-wal`, and `-shm` files aside, copy the restored file in, and start the API again.

After a restore from an older point, Litestream starts a new "generation" in the bucket. Older generations remain until retention removes them.

## Snapshots: database and photos

Snapshots use SQLite's `VACUUM INTO`, which writes a consistent copy even while the API is running, and copy the uploads folder next to it.

```bash
cd server
npm run db:backup                    # writes ./backups/closet-circle-<timestamp>/
npm run db:backup -- /path/to/folder # or choose where it goes
```

Each snapshot folder contains `closet-circle.db` (integrity-checked after writing) and `uploads/`.

To restore a snapshot, **stop the API first**, then:

```bash
npm run db:restore -- ./backups/closet-circle-<timestamp> --yes
```

The current database, its `-wal` and `-shm` files, and the uploads folder are kept beside the originals with a `.before-restore-<timestamp>` suffix, so a restore can be undone by moving them back.

On Railway, run these through `railway ssh` (or `railway run` against the volume) and download the folder, or schedule a snapshot with a Railway cron service that shares the volume. The automated test `server/test/backup.test.js` backs up a live database, deletes data, restores, and checks that the data and photos came back.

## Checklist

- [x] Litestream config, Docker image, and entrypoint are in the repository.
- [x] Snapshot backup and restore scripts, with an automated restore test.
- [ ] Bucket and Railway variables configured (see "One-time setup").
- [ ] A Litestream restore has been tested once against the real bucket.
