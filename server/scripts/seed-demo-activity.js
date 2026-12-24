// Usage: npm run db:seed:activity
//
// Local development only. Fills a seeded database with realistic activity so
// every page has something to show: full profiles, three extra members with
// their own closets, friends and friend requests, favorites, drafts and archived listings,
// completed purchases, carts with items, blocked-off dates, and rental
// requests in every state (pending, expired, approved and upcoming, active,
// return due, returned, declined, cancelled). Rental dates are relative to
// today in APP_TIMEZONE.
//
// Run it after `npm run db:setup` (or on a database the API seeded). It
// refuses to run in production and skips if it has already been applied.

const {
    all,
    closeDatabase,
    exec,
    get,
    initializeDatabase,
    openDatabase,
    resolveDatabasePath,
    run,
} = require('../database');
const { quoteRental } = require('../booking');
const { addDays, today } = require('../dates');

const DEMO_DOMAIN = 'demo.closetcircle.test';

const NEW_MEMBERS = [
    {
        key: 'maya', first: 'Maya', last: 'Chen',
        bio: 'Grad student in Oakland. Mostly vintage denim and going-out tops; I rent dresses for weddings instead of buying them.',
    },
    {
        key: 'jordan', first: 'Jordan', last: 'Park',
        bio: 'Outdoors on weekends, office Monday to Friday. Happy to lend ski gear and blazers to friends.',
    },
    {
        key: 'priya', first: 'Priya', last: 'Shah',
        bio: 'Clearing out my closet one listing at a time. Size small to medium, lots of formalwear worn once.',
    },
];

const SEED_BIOS = {
    'user1@email.com': 'Thrifter since high school. I list what I have outgrown and rent suits for interviews.',
    'user2@email.com': 'Always looking for statement pieces. Fast replies, easy pickup near campus.',
    'user3@email.com': 'Minimalist closet, rotating seasonally. Everything washed before pickup.',
    'user4@email.com': 'Lending my closet to friends and neighbors. Ski season is my favorite time to rent out gear.',
    'user5@email.com': 'Dad of two, so most of my listings are kids clothes they grew out of last month.',
    'user6@email.com': 'Formalwear collector. Rent a dress for the night, return it the next day.',
    'user7@email.com': 'Sneakers and streetwear. Open to offers on anything listed.',
};

function demoEmail(key) {
    return `${key}@${DEMO_DOMAIN}`;
}

// SQLite timestamp for a day relative to today, at a fixed time of day.
function timestamp(date, time = '15:30:00') {
    return `${date} ${time}`;
}

async function ensureCloset(db, email) {
    const existing = await get(db, `SELECT closet_id FROM Closet_Creation WHERE admin = ?`, [email]);
    if (existing) return existing.closet_id;
    const closet = await run(
        db,
        `INSERT INTO Closet (name, public, description) VALUES (?, 1, 'Personal marketplace listings')`,
        [`Personal closet: ${email}`],
    );
    await run(db, `INSERT INTO Closet_Creation (closet_id, admin) VALUES (?, ?)`, [closet.lastID, email]);
    await run(db, `INSERT INTO Closet_Membership (closet_id, email) VALUES (?, ?)`, [closet.lastID, email]);
    return closet.lastID;
}

async function main() {
    if (process.env.NODE_ENV === 'production') {
        throw new Error('seed-demo-activity is for local development only');
    }

    const databasePath = resolveDatabasePath();
    const db = openDatabase(databasePath);
    try {
        await initializeDatabase(db, { seed: true });
        if (await get(db, `SELECT email FROM User WHERE email = ?`, [demoEmail('maya')])) {
            console.log(`Demo activity already applied: ${databasePath}`);
            return;
        }

        const day = today();
        await exec(db, 'BEGIN IMMEDIATE;');
        try {
            const summary = await seedActivity(db, day);
            await exec(db, 'COMMIT;');
            console.log(`Demo activity added to ${databasePath} (today is ${day}):`);
            for (const [label, count] of Object.entries(summary)) console.log(`  ${label}: ${count}`);
        } catch (error) {
            await exec(db, 'ROLLBACK;');
            throw error;
        }
    } finally {
        await closeDatabase(db);
    }
}

async function seedActivity(db, day) {
    const summary = {};
    const count = (label) => { summary[label] = (summary[label] || 0) + 1; };

    // Profiles: better bios for seed users, and three new members.
    for (const [email, bio] of Object.entries(SEED_BIOS)) {
        await run(db, `UPDATE User SET bio = ? WHERE email = ?`, [bio, email]);
    }
    for (const [index, member] of NEW_MEMBERS.entries()) {
        await run(
            db,
            `INSERT INTO User (email, first_name, last_name, bio, join_date) VALUES (?, ?, ?, ?, ?)`,
            [demoEmail(member.key), member.first, member.last, member.bio, timestamp(addDays(day, -120 + index * 20))],
        );
        count('new members');
    }

    const seedUsers = (await all(db, `SELECT email FROM User WHERE email LIKE 'user%@email.com' ORDER BY email`))
        .map((user) => user.email);
    const members = [...seedUsers, ...NEW_MEMBERS.map((member) => demoEmail(member.key))];
    const [john, jane, mary, sally, joe, richard, robert] = seedUsers;
    const [maya, jordan, priya] = NEW_MEMBERS.map((member) => demoEmail(member.key));

    // Give each new member a closet of four listings taken from seed users who
    // have plenty, skipping anything that is already part of an order.
    const movable = await all(
        db,
        `SELECT post_id, owner_id FROM Post
         WHERE listing_status = 'published'
           AND owner_id IN (?, ?, ?, ?, ?, ?)
           AND post_id NOT IN (SELECT post_id FROM Transaction_Listing)
         ORDER BY owner_id, post_id DESC`,
        [john, jane, mary, joe, richard, robert],
    );
    const byOwner = new Map();
    for (const post of movable) {
        if (!byOwner.has(post.owner_id)) byOwner.set(post.owner_id, []);
        byOwner.get(post.owner_id).push(post.post_id);
    }
    const donors = [...byOwner.values()];
    for (const [member, closetSize] of [[maya, 6], [jordan, 5], [priya, 5]]) {
        const closetId = await ensureCloset(db, member);
        for (let taken = 0; taken < closetSize; taken += 1) {
            // Take from whichever seed user has the most listings left.
            const donor = donors.reduce((most, current) => (current.length > most.length ? current : most));
            const postId = donor.shift();
            if (!postId) continue;
            await run(
                db,
                `UPDATE Post SET owner_id = ?, closet_id = ?, updated_at = ? WHERE post_id = ?`,
                [member, closetId, timestamp(addDays(day, -60 + taken * 7)), postId],
            );
            count('listings moved to new members');
        }
    }

    // Every listing a member uses below. Each scenario takes a fresh post so
    // purchases and rentals never collide.
    const posts = await all(
        db,
        `SELECT post_id, owner_id, title, sale_price, rent_price_per_day, sale_visibility, rent_visibility
         FROM Post
         WHERE listing_status = 'published'
           AND post_id NOT IN (SELECT post_id FROM Transaction_Listing)
         ORDER BY post_id`,
    );
    const used = new Set();
    // The price for renting (per day) or buying a post.
    function priceFor(post, kind) {
        return kind === 'rent' ? post.rent_price_per_day : post.sale_price;
    }
    function takePost(owner, kind) {
        const visibility = kind === 'rent' ? 'rent_visibility' : 'sale_visibility';
        let post = posts.find((candidate) => candidate.owner_id === owner && !used.has(candidate.post_id) && candidate[visibility] === 'public');
        if (!post) {
            // Offer another of the owner's listings this way, publicly.
            post = posts.find((candidate) => candidate.owner_id === owner && !used.has(candidate.post_id));
            if (!post) throw new Error(`No listing left for ${owner}`);
            post[visibility] = 'public';
            const otherPrice = post.sale_price ?? post.rent_price_per_day;
            if (kind === 'rent' && !post.rent_price_per_day) post.rent_price_per_day = Math.max(5, Math.round(otherPrice / 5));
            if (kind === 'sell' && !post.sale_price) post.sale_price = Math.round(otherPrice * 4);
        }
        used.add(post.post_id);
        return post;
    }
    async function syncFlags(post) {
        await run(
            db,
            `UPDATE Post
             SET sale_price = ?, rent_price_per_day = ?, sale_visibility = ?, rent_visibility = ?
             WHERE post_id = ?`,
            [post.sale_price, post.rent_price_per_day, post.sale_visibility, post.rent_visibility, post.post_id],
        );
    }
    async function checkedOutTransaction(email, date) {
        const result = await run(
            db,
            `INSERT INTO Transactions (email, status, purchased_date) VALUES (?, 'purchased', ?)`,
            [email, timestamp(date)],
        );
        return result.lastID;
    }

    // Completed purchases, which archive the listing (as checkout does).
    const purchases = [
        [maya, sally, -40], [jordan, mary, -33], [priya, john, -26], [maya, richard, -19],
        [jane, maya, -15], [robert, jordan, -12], [sally, priya, -8], [joe, maya, -4],
    ];
    for (const [buyer, seller, offset] of purchases) {
        const post = takePost(seller, 'sell');
        await syncFlags(post);
        const transactionId = await checkedOutTransaction(buyer, addDays(day, offset));
        await run(
            db,
            `INSERT INTO Transaction_Listing (transaction_id, post_id, intent, unit_price) VALUES (?, ?, 'purchase', ?)`,
            [transactionId, post.post_id, priceFor(post, 'sell')],
        );
        await run(db, `UPDATE Post SET listing_status = 'archived', updated_at = ? WHERE post_id = ?`, [timestamp(addDays(day, offset)), post.post_id]);
        count('purchases');
    }

    // One rental request at the listing's current price. Pending requests
    // were sent a few hours ago, so they have not expired yet.
    const RENTAL_NOTES = [
        'Hi! This would be perfect for a wedding I am going to. I can pick up any time after work.',
        null,
        'Is it alright if I collect it the evening before?',
        null,
    ];
    let rentalCount = 0;
    async function insertRental({ post, renter, owner, status, start, length, requestedOffset = 0, cancelledBy = null, late = 0 }) {
        const end = addDays(start, length - 1);
        const listing = await get(db, `SELECT * FROM Post WHERE post_id = ?`, [post.post_id]);
        const quote = quoteRental(listing, start, end);
        const requested = timestamp(addDays(day, requestedOffset), '10:15:00');
        const decided = timestamp(addDays(day, Math.min(requestedOffset + 1, 0)), '08:45:00');
        const result = await run(
            db,
            `INSERT INTO Rental_Request (
                post_id, renter_email, seller_email, start_date, end_date,
                rental_days, daily_rate, cleaning_fee, deposit_amount, total_amount, message, status,
                expires_at, cancelled_by, late_cancellation, created_at, updated_at, decision_at, completed_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime(?, '+24 hours'), ?, ?, ?, ?, ?, ?)`,
            [
                post.post_id, renter, owner, start, end,
                quote.days, quote.daily_rate, quote.cleaning_fee, quote.deposit_amount, quote.total,
                RENTAL_NOTES[rentalCount % RENTAL_NOTES.length], status,
                requested, cancelledBy, late, requested,
                status === 'pending' ? requested : decided,
                ['approved', 'declined', 'completed'].includes(status) ? decided : null,
                status === 'completed' ? timestamp(addDays(end, 1), '12:00:00') : null,
            ],
        );
        if (status === 'pending') {
            const hoursAgo = 2 + (rentalCount % 5) * 4;
            await run(
                db,
                `UPDATE Rental_Request
                 SET created_at = datetime('now', ?), updated_at = datetime('now', ?), expires_at = datetime('now', ?, '+24 hours')
                 WHERE rental_id = ?`,
                [`-${hoursAgo} hours`, `-${hoursAgo} hours`, `-${hoursAgo} hours`, result.lastID],
            );
        }
        rentalCount += 1;
    }

    // Rental requests in every state. [renter, owner, status, start offset,
    // length in days, requested offset]
    const rentals = [
        [maya, sally, 'completed', -30, 3, -36],
        [maya, jordan, 'approved', -1, 4, -6],       // active now
        [maya, richard, 'approved', -5, 3, -12],     // return due
        [maya, priya, 'approved', 6, 3, -1],         // upcoming
        [maya, joe, 'pending', 12, 2, 0],
        [maya, john, 'declined', 9, 3, -3],
        [maya, robert, 'cancelled', 15, 2, -2],
        [maya, sally, 'expired', 24, 3, -2],
        [jordan, sally, 'approved', 3, 2, -2],
        [jordan, maya, 'pending', 8, 3, 0],
        [jordan, priya, 'completed', -21, 2, -25],
        [priya, maya, 'approved', 0, 3, -4],         // starts today
        [priya, jordan, 'pending', 20, 4, -1],
        [priya, sally, 'declined', 10, 2, -5],
        [priya, maya, 'cancelled', 1, 3, -6],        // late cancellation
        [jane, maya, 'expired', 26, 2, -3],
        [john, maya, 'completed', -14, 3, -18],
        [jane, priya, 'approved', 2, 2, -3],
        [mary, jordan, 'cancelled', 5, 2, -4],
        [robert, sally, 'completed', -9, 2, -13],
        [richard, maya, 'pending', 18, 3, -1],
    ];
    const rentalPosts = new Map();
    for (const [renter, owner, status, startOffset, length, requestedOffset] of rentals) {
        // Reuse one rental listing per owner where possible, so owners see
        // several requests for the same item; approved ranges never overlap.
        let post = rentalPosts.get(owner);
        if (!post) {
            post = takePost(owner, 'rent');
            await syncFlags(post);
            // Some owners charge a cleaning fee, take a deposit, or keep a
            // day free between rentals.
            if (rentalPosts.size % 2 === 0) {
                await run(
                    db,
                    `UPDATE Post SET cleaning_fee = 6, deposit_amount = 25, buffer_days = 1, retail_value = 180 WHERE post_id = ?`,
                    [post.post_id],
                );
            }
            rentalPosts.set(owner, post);
        }
        const start = addDays(day, startOffset);
        await insertRental({
            post, renter, owner, status, start, length, requestedOffset,
            cancelledBy: status === 'cancelled' ? 'renter' : null,
            late: status === 'cancelled' && startOffset <= 2 ? 1 : 0,
        });
        count(`rentals: ${status}`);
    }

    // Overlapping pending requests on one of Sally's listings, so approving
    // one shows the automatic decline of the others.
    const contested = takePost(sally, 'rent');
    await syncFlags(contested);
    for (const [renter, startOffset, length] of [[mary, 14, 3], [joe, 15, 3], [richard, 22, 2]]) {
        const start = addDays(day, startOffset);
        await insertRental({ post: contested, renter, owner: sally, status: 'pending', start, length });
        count('rentals: pending (overlapping, for auto-decline)');
    }

    // Dates the owner has blocked off on their calendar.
    for (const [owner, startOffset, length] of [[maya, 33, 4], [sally, 40, 3], [jordan, 28, 2]]) {
        const start = addDays(day, startOffset);
        await run(
            db,
            `INSERT INTO Owner_Blackout (post_id, start_date, end_date) VALUES (?, ?, ?)`,
            [rentalPosts.get(owner).post_id, start, addDays(start, length - 1)],
        );
        count('blocked-off dates');
    }

    // Items waiting in carts.
    const carts = [[maya, robert], [jordan, john], [priya, mary]];
    for (const [email, owner] of carts) {
        const post = takePost(owner, 'sell');
        await syncFlags(post);
        const cart = await get(db, `SELECT transaction_id FROM Transactions WHERE email = ? AND status = 'pending'`, [email]);
        await run(
            db,
            `INSERT INTO Transaction_Listing (transaction_id, post_id, intent, unit_price) VALUES (?, ?, 'purchase', ?)`,
            [cart.transaction_id, post.post_id, priceFor(post, 'sell')],
        );
        count('cart items');
    }

    // A draft and an archived listing for the new members and Sally.
    for (const owner of [maya, jordan, priya, sally]) {
        const remaining = posts.filter((post) => post.owner_id === owner && !used.has(post.post_id));
        if (remaining[0]) {
            await run(db, `UPDATE Post SET listing_status = 'draft', updated_at = ? WHERE post_id = ?`, [timestamp(addDays(day, -2)), remaining[0].post_id]);
            used.add(remaining[0].post_id);
            count('drafts');
        }
        // Only archive one if the owner still has published listings to show.
        if (remaining.length >= 3) {
            await run(db, `UPDATE Post SET listing_status = 'archived', updated_at = ? WHERE post_id = ?`, [timestamp(addDays(day, -10)), remaining[1].post_id]);
            used.add(remaining[1].post_id);
            count('archived listings');
        }
    }

    // Friends: Maya's circle is mutual friends, with a few requests still
    // waiting in each direction so the Friends page has every state.
    const friendships = [
        [maya, jordan], [maya, priya], [maya, sally], [john, maya],
        [jordan, priya], [sally, jane], [mary, joe],
    ];
    for (const [sender, recipient] of friendships) {
        const result = await run(
            db,
            `INSERT OR IGNORE INTO Friend_Request (sender_email, recipient_email, status, created_at, updated_at, responded_at)
             VALUES (?, ?, 'accepted', ?, ?, ?)`,
            [sender, recipient, timestamp(addDays(day, -50)), timestamp(addDays(day, -49)), timestamp(addDays(day, -49))],
        );
        if (result.changes) count('friendships');
    }
    const pendingRequests = [[richard, maya], [robert, maya], [maya, joe], [joe, jordan], [priya, mary]];
    for (const [sender, recipient] of pendingRequests) {
        const result = await run(
            db,
            `INSERT OR IGNORE INTO Friend_Request (sender_email, recipient_email, status, created_at, updated_at)
             VALUES (?, ?, 'pending', ?, ?)`,
            [sender, recipient, timestamp(addDays(day, -2)), timestamp(addDays(day, -2))],
        );
        if (result.changes) count('pending friend requests');
    }

    // Listings the new members show only to friends: one "rent to friends,
    // sell publicly" and one friends-only for both, with full details.
    for (const owner of [maya, jordan, priya]) {
        const remaining = posts.filter((post) => post.owner_id === owner && !used.has(post.post_id));
        const [rentToFriends, friendsOnly] = remaining;
        if (rentToFriends) {
            const salePrice = rentToFriends.sale_price ?? Math.round((rentToFriends.rent_price_per_day || 10) * 4);
            const dailyRate = rentToFriends.rent_price_per_day ?? Math.max(5, Math.round(salePrice / 6));
            await run(
                db,
                `UPDATE Post
                 SET rent_visibility = 'friends', sale_visibility = 'public',
                     rent_price_per_day = ?, sale_price = ?, retail_value = ?,
                     deposit_amount = 20, cleaning_fee = 5, min_rental_days = 2, max_rental_days = 7, buffer_days = 1,
                     measurements = '{"chest":38,"length":27}',
                     fit_notes = 'I am 5''6" and usually wear a medium. Fits true to size with a little room in the shoulders.'
                 WHERE post_id = ?`,
                [dailyRate, salePrice, Math.round(salePrice * 2.5), rentToFriends.post_id],
            );
            used.add(rentToFriends.post_id);
            count('rent-to-friends, sell-publicly listings');
        }
        if (friendsOnly) {
            await run(
                db,
                `UPDATE Post
                 SET rent_visibility = CASE WHEN rent_price_per_day IS NULL THEN 'off' ELSE 'friends' END,
                     sale_visibility = CASE WHEN sale_price IS NULL THEN 'off' ELSE 'friends' END
                 WHERE post_id = ?`,
                [friendsOnly.post_id],
            );
            used.add(friendsOnly.post_id);
            count('friends-only listings');
        }
    }

    // Favorites and likes on other members' published listings.
    const published = await all(db, `SELECT post_id, owner_id FROM Post WHERE listing_status = 'published' ORDER BY post_id`);
    for (const [index, email] of members.entries()) {
        const candidates = published.filter((post) => post.owner_id !== email);
        for (let pick = 0; pick < 6; pick += 1) {
            const post = candidates[(index * 7 + pick * 5) % candidates.length];
            const favorite = await run(db, `INSERT OR IGNORE INTO Wishlist (email, post_id) VALUES (?, ?)`, [email, post.post_id]);
            await run(db, `INSERT OR IGNORE INTO User_Like (post_id, email) VALUES (?, ?)`, [post.post_id, email]);
            if (favorite.changes) count('favorites');
        }
    }

    return summary;
}

main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
