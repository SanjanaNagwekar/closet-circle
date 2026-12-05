const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { backupDatabase, restoreDatabase } = require('../backup');
const { closeDatabase, get, initializeDatabase, openDatabase, run } = require('../database');

test('a snapshot backup can be restored after data is lost', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'closet-circle-backup-'));
    const databasePath = path.join(root, 'data', 'closet-circle.db');
    const uploadsPath = path.join(root, 'data', 'uploads');
    const backupsPath = path.join(root, 'backups');
    try {
        // A live database (WAL mode, as in production) with one user and image.
        let db = openDatabase(databasePath);
        await initializeDatabase(db);
        await run(db, `INSERT INTO User (email, first_name) VALUES ('keep@example.com', 'Keep')`);
        fs.mkdirSync(uploadsPath, { recursive: true });
        fs.writeFileSync(path.join(uploadsPath, 'photo.jpg'), 'image-bytes');

        // Back up while the database is still open.
        const snapshotDir = await backupDatabase({ databasePath, uploadsPath, outputDir: backupsPath });
        assert.ok(fs.existsSync(path.join(snapshotDir, 'closet-circle.db')));
        assert.ok(fs.existsSync(path.join(snapshotDir, 'uploads', 'photo.jpg')));

        // Lose data, then stop the API.
        await run(db, `DELETE FROM User WHERE email = 'keep@example.com'`);
        fs.rmSync(path.join(uploadsPath, 'photo.jpg'));
        await closeDatabase(db);

        const result = await restoreDatabase({ snapshotDir, databasePath, uploadsPath });
        assert.ok(result.previousDatabase && fs.existsSync(result.previousDatabase));

        db = openDatabase(databasePath);
        try {
            const user = await get(db, `SELECT first_name FROM User WHERE email = 'keep@example.com'`);
            assert.equal(user?.first_name, 'Keep');
        } finally {
            await closeDatabase(db);
        }
        assert.equal(fs.readFileSync(path.join(uploadsPath, 'photo.jpg'), 'utf8'), 'image-bytes');
    } finally {
        fs.rmSync(root, { recursive: true, force: true });
    }
});

test('restore refuses a folder without a database snapshot', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'closet-circle-backup-'));
    try {
        await assert.rejects(
            restoreDatabase({
                snapshotDir: root,
                databasePath: path.join(root, 'closet-circle.db'),
                uploadsPath: path.join(root, 'uploads'),
            }),
            /No closet-circle\.db/,
        );
    } finally {
        fs.rmSync(root, { recursive: true, force: true });
    }
});
