const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { all, closeDatabase, exec, get, initializeDatabase, openDatabase, run } = require('../database');

const BROKEN_HOSTS = ['cdn11.bigcommerce.com', 'www.spierandmackay.com', 'int.cartier.com'];
const MIGRATION = path.join(__dirname, '..', 'database', 'migrations', '007_replace_broken_seed_images.sql');

test('seed images no longer point at retailer links that stopped loading', async (t) => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'closet-circle-images-'));
    const db = openDatabase(path.join(dataDir, 'closet-circle.db'));
    t.after(async () => {
        await closeDatabase(db);
        fs.rmSync(dataDir, { recursive: true, force: true });
    });
    await initializeDatabase(db, { seed: true });

    const images = await all(db, `SELECT image_url FROM Post_Image`);
    for (const { image_url: url } of images) {
        assert.equal(BROKEN_HOSTS.some((host) => url.includes(host)), false, url);
    }

    // An existing database that still has an old link is repaired by the
    // migration, and a link the owner has changed is left alone.
    const oldGoggles = 'https://cdn11.bigcommerce.com/s-6ravsmq/images/stencil/1500x1500/products/2349/13232/0A4A0141_OK__08077.1679084732.jpg?c=2';
    await run(db, `UPDATE Post_Image SET image_url = ? WHERE post_id = 30`, [oldGoggles]);
    await run(db, `UPDATE Post_Image SET image_url = 'https://example.test/owner-photo.jpg' WHERE post_id = 31`);
    await exec(db, fs.readFileSync(MIGRATION, 'utf8'));

    assert.match((await get(db, `SELECT image_url FROM Post_Image WHERE post_id = 30`)).image_url, /images\.unsplash\.com/);
    assert.equal((await get(db, `SELECT image_url FROM Post_Image WHERE post_id = 31`)).image_url, 'https://example.test/owner-photo.jpg');
});
