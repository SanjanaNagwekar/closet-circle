const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { all, closeDatabase, initializeDatabase, openDatabase, run } = require('../database');
const policy = require('../access-policy');
const { insertListing, makeFriends } = require('./helpers');

const VISIBILITIES = ['public', 'friends', 'off'];

function listing(overrides = {}) {
    return {
        listing_status: 'published',
        sold: 0,
        rent_visibility: 'off',
        sale_visibility: 'off',
        rent_price_per_day: 8,
        sale_price: 40,
        ...overrides,
    };
}

test('each viewer sees exactly the options their relation allows', () => {
    const expectations = {
        signed_out: { public: true, friends: false, off: false },
        stranger: { public: true, friends: false, off: false },
        friend: { public: true, friends: true, off: false },
        owner: { public: true, friends: true, off: false },
    };
    for (const [relation, byVisibility] of Object.entries(expectations)) {
        for (const visibility of VISIBILITIES) {
            const rentOnly = listing({ rent_visibility: visibility });
            const saleOnly = listing({ sale_visibility: visibility });
            assert.equal(policy.canSeeRent(rentOnly, relation), byVisibility[visibility], `${relation} rent ${visibility}`);
            assert.equal(policy.canSeeSale(saleOnly, relation), byVisibility[visibility], `${relation} sale ${visibility}`);
        }
    }
});

test('rent to friends only and sell publicly: friends see both, everyone else only the sale', () => {
    const item = listing({ rent_visibility: 'friends', sale_visibility: 'public' });
    assert.deepEqual(policy.visibleOptions(item, 'friend'), { rent: true, sale: true });
    assert.deepEqual(policy.visibleOptions(item, 'stranger'), { rent: false, sale: true });
    assert.deepEqual(policy.visibleOptions(item, 'signed_out'), { rent: false, sale: true });
    assert.equal(policy.canRent(item, 'friend'), true);
    assert.equal(policy.canRent(item, 'stranger'), false);
    assert.equal(policy.canBuy(item, 'stranger'), true);
});

test('a listing with nothing visible to the viewer does not exist for them', () => {
    const friendsOnly = listing({ rent_visibility: 'friends', sale_visibility: 'friends' });
    assert.equal(policy.canViewListing(friendsOnly, 'stranger'), false);
    assert.equal(policy.canViewListing(friendsOnly, 'signed_out'), false);
    assert.equal(policy.canViewListing(friendsOnly, 'friend'), true);
    assert.equal(policy.canViewListing(friendsOnly, 'owner'), true);
    assert.equal(policy.canViewListing(undefined, 'friend'), false);
});

test('only signed-in people other than the owner can rent or buy', () => {
    const item = listing({ rent_visibility: 'public', sale_visibility: 'public' });
    assert.equal(policy.canBuy(item, 'signed_out'), false);
    assert.equal(policy.canRent(item, 'signed_out'), false);
    assert.equal(policy.canBuy(item, 'owner'), false);
    assert.equal(policy.canRent(item, 'owner'), false);
    assert.equal(policy.canBuy(item, 'stranger'), true);
    assert.equal(policy.canRent(item, 'stranger'), true);
});

test('drafts, archived, sold, and unpriced options are hidden from everyone but the owner', () => {
    const variants = [
        listing({ sale_visibility: 'public', listing_status: 'draft' }),
        listing({ sale_visibility: 'public', listing_status: 'archived' }),
        listing({ sale_visibility: 'public', sold: 1 }),
        listing({ sale_visibility: 'public', sale_price: null }),
    ];
    for (const item of variants) {
        assert.equal(policy.canViewListing(item, 'friend'), false);
        assert.equal(policy.canViewListing(item, 'stranger'), false);
        assert.equal(policy.canViewListing(item, 'owner'), true);
    }
});

test('the SQL used for lists agrees with the JavaScript policy', async (t) => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'closet-circle-policy-'));
    const db = openDatabase(path.join(dataDir, 'policy.db'));
    t.after(async () => {
        await closeDatabase(db);
        fs.rmSync(dataDir, { recursive: true, force: true });
    });
    await initializeDatabase(db);
    await run(
        db,
        `INSERT INTO User (email, first_name, last_name) VALUES
         ('owner@example.com', 'Olive', 'Owner'),
         ('friend@example.com', 'Fran', 'Friend'),
         ('stranger@example.com', 'Sam', 'Stranger'),
         ('follower@example.com', 'Flo', 'Follower')`,
    );
    await run(db, `INSERT INTO Closet (closet_id, name) VALUES (1, 'Test closet')`);
    await makeFriends(db, 'owner@example.com', 'friend@example.com');
    // A pending request is not a friendship.
    await run(
        db,
        `INSERT INTO Friend_Request (sender_email, recipient_email) VALUES ('follower@example.com', 'owner@example.com')`,
    );

    for (const rent of VISIBILITIES) {
        for (const sale of VISIBILITIES) {
            for (const status of ['published', 'draft']) {
                await insertListing(db, { owner: 'owner@example.com', title: `${rent}/${sale}/${status}`, rent, sale, status });
            }
        }
    }
    const unpriced = await insertListing(db, {
        owner: 'owner@example.com', title: 'unpriced', rent: 'public', sale: 'public', rentPrice: null, salePrice: null,
    });
    assert.ok(unpriced);

    const viewers = [null, 'owner@example.com', 'friend@example.com', 'stranger@example.com', 'follower@example.com'];
    for (const viewer of viewers) {
        const rows = await all(
            db,
            `${policy.withViewer()}
             SELECT *, ${policy.LISTED_FOR_VIEWER} AS listed FROM VisibleListing`,
            [viewer],
        );
        for (const row of rows) {
            const relation = row.viewer_relation;
            const label = `${viewer ?? 'signed out'} / ${row.title}`;
            assert.equal(Boolean(row.rent_visible), policy.canSeeRent(row, relation), `rent: ${label}`);
            assert.equal(Boolean(row.sale_visible), policy.canSeeSale(row, relation), `sale: ${label}`);
            assert.equal(
                Boolean(row.listed),
                row.listing_status === 'published' && !row.sold
                    && (policy.canSeeRent(row, relation) || policy.canSeeSale(row, relation)),
                `listed: ${label}`,
            );
            assert.equal(relation, await policy.relationTo(db, row.owner_id, viewer), `relation: ${label}`);
        }
    }
    const followerRelation = await policy.relationTo(db, 'owner@example.com', 'follower@example.com');
    assert.equal(followerRelation, 'stranger');
});
