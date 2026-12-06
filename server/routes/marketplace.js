const express = require('express');
const { all } = require('../database');
const { canViewListing, loadListingForViewer } = require('../access-policy');
const {
    attachImagesAndCategories,
    countListingsFor,
    searchListings,
    toListingDetail,
} = require('../listing-data');
const { findUserByPublicId, toLister } = require('../public-data');
const { idSchema, validate, z } = require('../validation');

// Public marketplace reads: Explore, the item page, trending items, and a
// member's closet. Signed-in viewers send a token so friends-only options
// can be shown to them; everyone else is treated as signed out.

const NOT_FOUND = 'Listing not found';
const SIZES = [
    'XX-Small', 'X-Small', 'Small', 'Medium', 'Large', 'X-Large',
    'XX-Large', '3X-Large', '4X-Large',
];
const CONDITIONS = ['new', 'excellent', 'good', 'worn'];

function asyncRoute(handler) {
    return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
}

// "1,2,3" -> [1, 2, 3], keeping only allowed values.
const listOf = (allowed, parse = (value) => value) => z
    .string()
    .max(400)
    .optional()
    .transform((value) => [...new Set(
        (value ? value.split(',') : [])
            .map((item) => parse(item.trim()))
            .filter((item) => allowed.includes(item)),
    )]);

const priceSchema = z.coerce.number().min(0).max(100000).optional();

const searchQuery = z.object({
    q: z.string().trim().max(80).optional(),
    option: z.enum(['rent', 'sale']).optional(),
    audience: listOf([1, 2, 3], Number),
    types: listOf([4, 5, 6, 7, 8, 9], Number),
    colors: listOf([10, 11, 12, 13, 14, 15], Number),
    sizes: listOf(SIZES),
    conditions: listOf(CONDITIONS),
    minPrice: priceSchema,
    maxPrice: priceSchema,
    sort: z.enum(['newest', 'popular', 'price_asc', 'price_desc']).default('newest'),
    page: z.coerce.number().int().min(1).max(10000).default(1),
    pageSize: z.coerce.number().int().min(1).max(48).default(12),
}, { error: 'Invalid search' });

const listingParams = z.object({ postId: idSchema(NOT_FOUND) });

function viewerEmail(req) {
    return req.currentUser?.email ?? null;
}

module.exports = (db, { optionalUser }) => {
    const router = express.Router();
    const maybeUser = optionalUser ?? [];

    // Explore: server-side filtering, search, and pagination, with
    // visibility applied before anything is counted or paged.
    router.get('/listings', ...maybeUser, validate({ query: searchQuery }), asyncRoute(async (req, res) => {
        const { sort, page, pageSize, ...filters } = req.query;
        const { listings, total } = await searchListings(db, viewerEmail(req), {
            filters,
            sort,
            page,
            pageSize,
        });
        res.json({
            listings,
            page,
            pageSize,
            total,
            totalPages: Math.max(1, Math.ceil(total / pageSize)),
        });
    }));

    // The item page. A listing the viewer may not see returns the same
    // generic 404 as one that does not exist.
    router.get('/listings/:postId', ...maybeUser, validate({ params: listingParams }), asyncRoute(async (req, res) => {
        const listing = await loadListingForViewer(db, req.params.postId, viewerEmail(req));
        if (!canViewListing(listing, listing?.viewer_relation)) {
            res.status(404).json({ error: NOT_FOUND });
            return;
        }

        await attachImagesAndCategories(db, [listing]);
        const [owner] = await all(
            db,
            `SELECT public_id, first_name, last_name, join_date FROM User WHERE email = ?`,
            [listing.owner_id],
        );
        const counts = owner
            ? await countListingsFor(db, viewerEmail(req), listing.owner_id)
            : { total: 0 };
        const lister = {
            ...toLister(owner?.public_id, owner?.first_name, owner?.last_name),
            join_date: owner?.join_date ?? null,
            listing_count: counts.total,
        };
        res.json({ listing: toListingDetail(listing, lister) });
    }));

    router.get('/posts/trending', ...maybeUser, asyncRoute(async (req, res) => {
        const { listings } = await searchListings(db, viewerEmail(req), { sort: 'popular', limit: 8 });
        res.json({ trending: listings });
    }));

    // A member's closet as the viewer sees it, with matching counts.
    router.get('/users/:publicId/listings', ...maybeUser, asyncRoute(async (req, res) => {
        const owner = await findUserByPublicId(db, req.params.publicId);
        if (!owner) {
            res.status(404).json({ error: 'User not found' });
            return;
        }
        const viewer = viewerEmail(req);
        const [{ listings }, counts] = await Promise.all([
            searchListings(db, viewer, { filters: { ownerEmail: owner.email }, limit: 500 }),
            countListingsFor(db, viewer, owner.email),
        ]);
        res.json({ listings, counts });
    }));

    return router;
};
