const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { all, applyMigrations, closeDatabase, exec, get, openDatabase, run } = require('../database');

// Migration 008 on a database that still has the old listing columns and
// one-way follows.

test('the listing and friends migration backfills existing data', async (t) => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'closet-circle-migration-'));
    const db = openDatabase(path.join(dataDir, 'legacy.db'));
    t.after(async () => {
        await closeDatabase(db);
        fs.rmSync(dataDir, { recursive: true, force: true });
    });

    await exec(db, 'PRAGMA foreign_keys = ON;');
    await applyMigrations(db, { upTo: '007_replace_broken_seed_images.sql' });

    await run(
        db,
        `INSERT INTO User (email, first_name, last_name) VALUES
         ('a@example.com', 'A', 'One'), ('b@example.com', 'B', 'Two'),
         ('c@example.com', 'C', 'Three'), ('d@example.com', 'D', 'Four')`,
    );
    await run(db, `INSERT INTO Closet (closet_id, name) VALUES (1, 'Legacy closet')`);
    const legacyPosts = [
        // title, price, bflag (rent), sflag (sell), status
        ['sale only', 30, 0, 1, 'published'],
        ['rent only', 12, 1, 0, 'published'],
        ['both', 50, 1, 1, 'published'],
        ['draft neither', 15, 0, 0, 'draft'],
        ['draft no price', null, 1, 0, 'draft'],
    ];
    for (const [title, price, bflag, sflag, status] of legacyPosts) {
        await run(
            db,
            `INSERT INTO Post (closet_id, owner_id, title, item_condition, size, price, bflag, sflag, listing_status)
             VALUES (1, 'a@example.com', ?, 'good', 'Medium', ?, ?, ?, ?)`,
            [title, price, bflag, sflag, status],
        );
    }
    // B follows A; C and A follow each other; D follows nobody.
    await run(
        db,
        `INSERT INTO Friend (email, friend_id) VALUES
         ('b@example.com', 'a@example.com'),
         ('c@example.com', 'a@example.com'),
         ('a@example.com', 'c@example.com')`,
    );
    // A legacy cart line without a price is filled in by the trigger.
    const cart = await get(db, `SELECT transaction_id FROM Transactions WHERE email = 'b@example.com' AND status = 'pending'`);
    const rentOnly = await get(db, `SELECT post_id FROM Post WHERE title = 'rent only'`);

    await applyMigrations(db);

    const posts = Object.fromEntries((await all(
        db,
        `SELECT title, sale_price, rent_price_per_day, sale_visibility, rent_visibility,
                min_rental_days, max_rental_days, buffer_days,
                sale_local_pickup, sale_ships, prohibited_items_confirmed_at
         FROM Post`,
    )).map((row) => [row.title, row]));

    assert.deepEqual(
        [posts['sale only'].sale_price, posts['sale only'].rent_price_per_day,
            posts['sale only'].sale_visibility, posts['sale only'].rent_visibility],
        [30, null, 'public', 'off'],
    );
    assert.deepEqual(
        [posts['rent only'].sale_price, posts['rent only'].rent_price_per_day,
            posts['rent only'].sale_visibility, posts['rent only'].rent_visibility],
        [null, 12, 'off', 'public'],
    );
    assert.deepEqual(
        [posts.both.sale_price, posts.both.rent_price_per_day, posts.both.sale_visibility, posts.both.rent_visibility],
        [50, 50, 'public', 'public'],
    );
    assert.deepEqual(
        [posts['draft neither'].sale_price, posts['draft neither'].sale_visibility, posts['draft neither'].rent_visibility],
        [15, 'off', 'off'],
    );
    assert.equal(posts['draft no price'].rent_price_per_day, null);
    assert.equal(posts['rent only'].min_rental_days, 2);
    assert.equal(posts['rent only'].max_rental_days, 14);
    assert.equal(posts['rent only'].buffer_days, 0);
    assert.equal(posts['sale only'].sale_local_pickup, 1);
    assert.ok(posts['sale only'].prohibited_items_confirmed_at, 'published listings are grandfathered in');
    assert.equal(posts['draft neither'].prohibited_items_confirmed_at, null);

    const columns = (await all(db, `PRAGMA table_info(Post)`)).map((column) => column.name);
    for (const removed of ['price', 'bflag', 'sflag']) {
        assert.equal(columns.includes(removed), false, `${removed} was dropped`);
    }
    assert.equal(await get(db, `SELECT name FROM sqlite_master WHERE name = 'Friend'`), undefined);

    // Follows became pending requests; none became a friendship.
    const requests = await all(
        db,
        `SELECT sender_email, recipient_email, status FROM Friend_Request ORDER BY sender_email`,
    );
    assert.deepEqual(requests, [
        { sender_email: 'a@example.com', recipient_email: 'c@example.com', status: 'pending' },
        { sender_email: 'b@example.com', recipient_email: 'a@example.com', status: 'pending' },
    ]);
    assert.equal((await get(db, `SELECT COUNT(*) AS count FROM Friendship`)).count, 0);

    // The recreated cart trigger reads the new columns.
    await run(db, `INSERT INTO Transaction_Listing (transaction_id, post_id) VALUES (?, ?)`, [cart.transaction_id, rentOnly.post_id]);
    const line = await get(
        db,
        `SELECT intent, unit_price FROM Transaction_Listing WHERE transaction_id = ? AND post_id = ?`,
        [cart.transaction_id, rentOnly.post_id],
    );
    assert.deepEqual(line, { intent: 'rental', unit_price: 12 });

    // Default visibility for new listings.
    const user = await get(db, `SELECT default_rent_visibility, default_sale_visibility FROM User WHERE email = 'd@example.com'`);
    assert.deepEqual(user, { default_rent_visibility: 'public', default_sale_visibility: 'public' });
});
