// Usage: npm run db:restore -- <snapshot-folder> --yes
// Replaces the database and uploads with a snapshot from `npm run db:backup`.
// Stop the API first. The current files are kept with a
// `.before-restore-<timestamp>` suffix.
const path = require('node:path');
const { restoreDatabase } = require('../backup');
const { resolveDatabasePath } = require('../database');
const { resolveUploadsPath } = require('../listing-storage');

async function main() {
    const args = process.argv.slice(2);
    const snapshotArg = args.find((arg) => !arg.startsWith('--'));
    if (!snapshotArg || !args.includes('--yes')) {
        console.error('Usage: npm run db:restore -- <snapshot-folder> --yes  (stop the API first)');
        process.exitCode = 1;
        return;
    }

    const databasePath = resolveDatabasePath();
    const result = await restoreDatabase({
        snapshotDir: path.resolve(snapshotArg),
        databasePath,
        uploadsPath: resolveUploadsPath(databasePath),
    });
    console.log(`Restored ${databasePath}`);
    if (result.previousDatabase) console.log(`Previous database kept at ${result.previousDatabase}`);
    if (result.previousUploads) console.log(`Previous uploads kept at ${result.previousUploads}`);
}

main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
