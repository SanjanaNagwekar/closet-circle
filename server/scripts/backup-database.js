// Usage: npm run db:backup [-- <output-folder>]
// Writes a consistent snapshot of the database and uploads. Safe to run while
// the API is running. The default output folder is ./backups.
const path = require('node:path');
const { backupDatabase } = require('../backup');
const { resolveDatabasePath } = require('../database');
const { resolveUploadsPath } = require('../listing-storage');

async function main() {
    const databasePath = resolveDatabasePath();
    const outputDir = path.resolve(process.argv[2] || path.join(__dirname, '..', 'backups'));
    const snapshotDir = await backupDatabase({
        databasePath,
        uploadsPath: resolveUploadsPath(databasePath),
        outputDir,
    });
    console.log(`Backup written to ${snapshotDir}`);
}

main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
