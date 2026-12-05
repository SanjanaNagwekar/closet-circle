// Point-in-time snapshots of the SQLite database and listing images.
// Litestream (litestream.yml) is the continuous backup in production; these
// snapshots are for manual backups before risky changes, local copies, and
// moving data between machines. See documentation/backups.md.

const fs = require('node:fs');
const path = require('node:path');
const sqlite3 = require('sqlite3');

const DATABASE_FILE = 'closet-circle.db';
const UPLOADS_DIR = 'uploads';

function openReadOnly(databasePath) {
    return new Promise((resolve, reject) => {
        const db = new sqlite3.Database(databasePath, sqlite3.OPEN_READONLY, (error) => {
            if (error) reject(error);
            else resolve(db);
        });
    });
}

function queryOne(db, sql, parameters = []) {
    return new Promise((resolve, reject) => {
        db.get(sql, parameters, (error, row) => (error ? reject(error) : resolve(row)));
    });
}

function runSql(db, sql, parameters = []) {
    return new Promise((resolve, reject) => {
        db.run(sql, parameters, (error) => (error ? reject(error) : resolve()));
    });
}

function close(db) {
    return new Promise((resolve, reject) => db.close((error) => (error ? reject(error) : resolve())));
}

function timestamp(now = new Date()) {
    return now.toISOString().replace(/[:.]/g, '-');
}

async function verifyDatabase(databasePath) {
    const db = await openReadOnly(databasePath);
    try {
        const result = await queryOne(db, 'PRAGMA integrity_check');
        if (result?.integrity_check !== 'ok') {
            throw new Error(`Integrity check failed for ${databasePath}: ${JSON.stringify(result)}`);
        }
    } finally {
        await close(db);
    }
}

// Writes <outputDir>/closet-circle-<timestamp>/ containing a consistent copy
// of the database (VACUUM INTO is safe while the API is running) and a copy
// of the uploads folder. Returns the snapshot folder.
async function backupDatabase({ databasePath, uploadsPath, outputDir, now = new Date() }) {
    if (!fs.existsSync(databasePath)) throw new Error(`No database at ${databasePath}`);
    const snapshotDir = path.join(outputDir, `closet-circle-${timestamp(now)}`);
    fs.mkdirSync(snapshotDir, { recursive: true });

    const snapshotPath = path.join(snapshotDir, DATABASE_FILE);
    const db = await openReadOnly(databasePath);
    try {
        await runSql(db, 'VACUUM INTO ?', [snapshotPath]);
    } finally {
        await close(db);
    }
    await verifyDatabase(snapshotPath);

    if (uploadsPath && fs.existsSync(uploadsPath)) {
        fs.cpSync(uploadsPath, path.join(snapshotDir, UPLOADS_DIR), { recursive: true });
    }
    return snapshotDir;
}

function moveAside(filePath, suffix) {
    if (!fs.existsSync(filePath)) return null;
    const asidePath = `${filePath}.${suffix}`;
    fs.renameSync(filePath, asidePath);
    return asidePath;
}

// Replaces the live database (and uploads, if the snapshot has them) with a
// snapshot. The API must be stopped first. The current files are kept beside
// the originals with a `.before-restore-<timestamp>` suffix.
async function restoreDatabase({ snapshotDir, databasePath, uploadsPath, now = new Date() }) {
    const snapshotPath = path.join(snapshotDir, DATABASE_FILE);
    if (!fs.existsSync(snapshotPath)) throw new Error(`No ${DATABASE_FILE} in ${snapshotDir}`);
    await verifyDatabase(snapshotPath);

    const suffix = `before-restore-${timestamp(now)}`;
    fs.mkdirSync(path.dirname(databasePath), { recursive: true });
    const previous = moveAside(databasePath, suffix);
    moveAside(`${databasePath}-wal`, suffix);
    moveAside(`${databasePath}-shm`, suffix);
    fs.copyFileSync(snapshotPath, databasePath);

    const snapshotUploads = path.join(snapshotDir, UPLOADS_DIR);
    let previousUploads = null;
    if (uploadsPath && fs.existsSync(snapshotUploads)) {
        previousUploads = moveAside(uploadsPath, suffix);
        fs.cpSync(snapshotUploads, uploadsPath, { recursive: true });
    }
    await verifyDatabase(databasePath);
    return { previousDatabase: previous, previousUploads };
}

module.exports = { backupDatabase, restoreDatabase, verifyDatabase };
