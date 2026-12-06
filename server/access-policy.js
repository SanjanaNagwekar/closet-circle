const { all, get, run } = require('./database');

// Who may see and act on a listing. Every route that reads or changes a
// listing goes through this module (roadmap rule 1; policies.md, "Who can
// see your listing").
//
// A viewer's relation to a listing is one of:
//   signed_out  no account
//   stranger    signed in, not the owner's friend
//   friend      an accepted, mutual friend of the owner
//   owner       the person who listed it
//
// Rent and sale each have a visibility: `public`, `friends`, or `off`.
// Public rentals will also require the viewer to be within the owner's
// pickup radius (Phase 5); until then public means everyone.
//
// The same rules exist twice: as JavaScript for one listing at a time, and
// as SQL for lists that must be filtered and paginated in the database.
// test/access-policy.test.js checks that the two always agree.

const VISIBILITIES = Object.freeze(['public', 'friends', 'off']);
const RELATIONS = Object.freeze(['signed_out', 'stranger', 'friend', 'owner']);

// Does an option with this visibility reach this viewer?
function audienceIncludes(visibility, relation) {
    if (visibility === 'off') return false;
    if (relation === 'owner' || visibility === 'public') return true;
    return visibility === 'friends' && relation === 'friend';
}

function isOnTheMarket(listing) {
    return listing.listing_status === 'published' && !listing.sold;
}

function hasPrice(value) {
    return typeof value === 'number' && value > 0;
}

// Owners always see the options they turned on, even on drafts. Everyone
// else sees an option only on a published, unsold listing with a price.
function canSeeRent(listing, relation) {
    if (!audienceIncludes(listing.rent_visibility, relation)) return false;
    if (relation === 'owner') return true;
    return isOnTheMarket(listing) && hasPrice(listing.rent_price_per_day);
}

function canSeeSale(listing, relation) {
    if (!audienceIncludes(listing.sale_visibility, relation)) return false;
    if (relation === 'owner') return true;
    return isOnTheMarket(listing) && hasPrice(listing.sale_price);
}

// A listing with no option visible to the viewer does not exist for them:
// not in search, on a profile, in an item count, or through a link.
function canViewListing(listing, relation) {
    if (!listing) return false;
    if (relation === 'owner') return true;
    return canSeeRent(listing, relation) || canSeeSale(listing, relation);
}

// Acting needs an account, and owners cannot rent or buy their own items.
function canRent(listing, relation) {
    return (relation === 'stranger' || relation === 'friend') && canSeeRent(listing, relation);
}

function canBuy(listing, relation) {
    return (relation === 'stranger' || relation === 'friend') && canSeeSale(listing, relation);
}

function visibleOptions(listing, relation) {
    return {
        rent: canSeeRent(listing, relation),
        sale: canSeeSale(listing, relation),
    };
}

// ---------------------------------------------------------------------------
// SQL. Listing queries start with `withViewer()`, which works out the
// viewer's relation, whether each listing is sold, and which options the
// viewer can see, using the same rules as the functions above.

const SOLD_SQL = (alias = 'Post') => `EXISTS (
    SELECT 1
    FROM Transaction_Listing SoldListing
    JOIN Transactions SoldTransaction ON SoldTransaction.transaction_id = SoldListing.transaction_id
    WHERE SoldListing.post_id = ${alias}.post_id
      AND SoldListing.intent = 'purchase'
      AND SoldTransaction.status = 'purchased'
)`;

const RELATION_SQL = (alias = 'Post') => `CASE
    WHEN (SELECT email FROM Viewer) IS NULL THEN 'signed_out'
    WHEN ${alias}.owner_id = (SELECT email FROM Viewer) THEN 'owner'
    WHEN EXISTS (
        SELECT 1 FROM Friendship
        WHERE Friendship.email = (SELECT email FROM Viewer)
          AND Friendship.friend_email = ${alias}.owner_id
    ) THEN 'friend'
    ELSE 'stranger'
END`;

// `row` has the Post columns plus `viewer_relation` and `sold`.
function optionVisibleSql(row, option) {
    const visibility = `${row}.${option}_visibility`;
    const price = option === 'rent' ? `${row}.rent_price_per_day` : `${row}.sale_price`;
    return `(${visibility} <> 'off' AND (
        ${row}.viewer_relation = 'owner'
        OR (
            ${row}.listing_status = 'published'
            AND ${row}.sold = 0
            AND ${price} > 0
            AND (${visibility} = 'public' OR ${row}.viewer_relation = 'friend')
        )
    ))`;
}

const RENT_VISIBLE_SQL = (row) => optionVisibleSql(row, 'rent');
const SALE_VISIBLE_SQL = (row) => optionVisibleSql(row, 'sale');

// Post rows with the viewer's relation and sold status.
const ACCESSIBLE_POST_SQL = `
    SELECT Post.*,
           ${RELATION_SQL('Post')} AS viewer_relation,
           ${SOLD_SQL('Post')} AS sold
    FROM Post`;

// Prefix for every listing query, with the viewer's email (or null) as its
// first parameter:
//
//   ${withViewer()} SELECT ... FROM VisibleListing WHERE ${LISTED_FOR_VIEWER}
//
// `VisibleListing` is Post plus `viewer_relation`, `sold`, `rent_visible`,
// and `sale_visible` (1 or 0) for that viewer.
function withViewer() {
    return `WITH Viewer(email) AS (SELECT ?),
        AccessiblePost AS (${ACCESSIBLE_POST_SQL}),
        VisibleListing AS (
            SELECT AccessiblePost.*,
                   ${RENT_VISIBLE_SQL('AccessiblePost')} AS rent_visible,
                   ${SALE_VISIBLE_SQL('AccessiblePost')} AS sale_visible
            FROM AccessiblePost
        )`;
}

// Lists (Explore, profiles, favorites, item counts) show published, unsold
// listings with at least one option the viewer can see. Owners see their
// own listings on these pages only while they are on the market.
const LISTED_FOR_VIEWER = `(VisibleListing.listing_status = 'published'
    AND VisibleListing.sold = 0
    AND (VisibleListing.rent_visible OR VisibleListing.sale_visible))`;

// ---------------------------------------------------------------------------
// Database helpers.

async function areFriends(db, email, otherEmail) {
    if (!email || !otherEmail || email === otherEmail) return false;
    const row = await get(
        db,
        `SELECT 1 AS friends FROM Friendship WHERE email = ? AND friend_email = ? LIMIT 1`,
        [email, otherEmail],
    );
    return Boolean(row);
}

async function relationTo(db, ownerEmail, viewerEmail) {
    if (!viewerEmail) return 'signed_out';
    if (viewerEmail === ownerEmail) return 'owner';
    return (await areFriends(db, viewerEmail, ownerEmail)) ? 'friend' : 'stranger';
}

// One listing with `viewer_relation` and `sold`, or undefined.
async function loadListingForViewer(db, postId, viewerEmail) {
    return get(
        db,
        `${withViewer()}
         SELECT * FROM VisibleListing WHERE post_id = ?`,
        [viewerEmail ?? null, postId],
    );
}

// Pending rental requests from people the listing no longer reaches are
// declined: after the owner changes visibility, or after an unfriend.
// Accepted rentals are never touched (policies.md: changing visibility never
// cancels an accepted rental; removing a friend keeps accepted rentals).
async function declineUnreachableRentalRequests(db, { postId, ownerEmail, renterEmail } = {}) {
    const conditions = [`Rental_Request.status = 'pending'`];
    const parameters = [];
    if (postId !== undefined) {
        conditions.push('Rental_Request.post_id = ?');
        parameters.push(postId);
    }
    if (ownerEmail !== undefined) {
        conditions.push('Post.owner_id = ?');
        parameters.push(ownerEmail);
    }
    if (renterEmail !== undefined) {
        conditions.push('Rental_Request.renter_email = ?');
        parameters.push(renterEmail);
    }

    const pending = await all(
        db,
        `SELECT Rental_Request.rental_id, Rental_Request.renter_email,
                Post.owner_id, Post.rent_visibility
         FROM Rental_Request
         JOIN Post ON Post.post_id = Rental_Request.post_id
         WHERE ${conditions.join(' AND ')}`,
        parameters,
    );

    let declined = 0;
    for (const request of pending) {
        const relation = await relationTo(db, request.owner_id, request.renter_email);
        if (audienceIncludes(request.rent_visibility, relation)) continue;
        const result = await run(
            db,
            `UPDATE Rental_Request
             SET status = 'declined', decision_at = CURRENT_TIMESTAMP,
                 updated_at = CURRENT_TIMESTAMP
             WHERE rental_id = ? AND status = 'pending'`,
            [request.rental_id],
        );
        declined += result.changes;
    }
    return declined;
}

// Items in open carts that their shopper can no longer rent or buy are
// removed, so a cart never holds a listing that is hidden from its owner.
async function removeUnreachableCartItems(db, { postId, ownerEmail, shopperEmail } = {}) {
    const conditions = [`Transactions.status = 'pending'`];
    const parameters = [];
    if (postId !== undefined) {
        conditions.push('Transaction_Listing.post_id = ?');
        parameters.push(postId);
    }
    if (ownerEmail !== undefined) {
        conditions.push('Post.owner_id = ?');
        parameters.push(ownerEmail);
    }
    if (shopperEmail !== undefined) {
        conditions.push('Transactions.email = ?');
        parameters.push(shopperEmail);
    }

    const items = await all(
        db,
        `SELECT Transaction_Listing.transaction_id, Transaction_Listing.post_id,
                Transaction_Listing.intent, Transactions.email AS shopper_email
         FROM Transaction_Listing
         JOIN Transactions ON Transactions.transaction_id = Transaction_Listing.transaction_id
         JOIN Post ON Post.post_id = Transaction_Listing.post_id
         WHERE ${conditions.join(' AND ')}`,
        parameters,
    );

    let removed = 0;
    for (const item of items) {
        const listing = await loadListingForViewer(db, item.post_id, item.shopper_email);
        const allowed = item.intent === 'rental'
            ? canRent(listing, listing?.viewer_relation)
            : canBuy(listing, listing?.viewer_relation);
        if (allowed) continue;
        const result = await run(
            db,
            `DELETE FROM Transaction_Listing WHERE transaction_id = ? AND post_id = ?`,
            [item.transaction_id, item.post_id],
        );
        removed += result.changes;
    }
    return removed;
}

module.exports = {
    LISTED_FOR_VIEWER,
    RELATIONS,
    RELATION_SQL,
    RENT_VISIBLE_SQL,
    SALE_VISIBLE_SQL,
    SOLD_SQL,
    VISIBILITIES,
    areFriends,
    audienceIncludes,
    canBuy,
    canRent,
    canSeeRent,
    canSeeSale,
    canViewListing,
    declineUnreachableRentalRequests,
    loadListingForViewer,
    relationTo,
    removeUnreachableCartItems,
    visibleOptions,
    withViewer,
};
