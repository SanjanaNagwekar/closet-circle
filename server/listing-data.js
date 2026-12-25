const { all, get } = require('./database');
const {
    LISTED_FOR_VIEWER,
    canBuy,
    canRent,
    canSeeRent,
    canSeeSale,
    withViewer,
} = require('./access-policy');
const { toLister } = require('./public-data');

// Listing reads for Explore, profiles, favorites, and the item page. Every
// query here goes through the access policy, and every response includes
// only the options the viewer is allowed to see.

const SIZES = [
    'XX-Small', 'X-Small', 'Small', 'Medium', 'Large', 'X-Large',
    'XX-Large', '3X-Large', '4X-Large',
];
const CONDITIONS = ['new', 'excellent', 'good', 'worn'];

const SORTS = Object.freeze({
    newest: 'VisibleListing.date_posted DESC, VisibleListing.post_id DESC',
    popular: 'like_count DESC, VisibleListing.post_id DESC',
    price_asc: 'display_price ASC, VisibleListing.post_id DESC',
    price_desc: 'display_price DESC, VisibleListing.post_id DESC',
});

function groupValues(rows, valueKey) {
    const grouped = new Map();
    for (const row of rows) {
        if (!grouped.has(row.post_id)) grouped.set(row.post_id, []);
        grouped.get(row.post_id).push(row[valueKey]);
    }
    return grouped;
}

async function attachImagesAndCategories(db, listings) {
    if (listings.length === 0) return listings;

    const postIds = listings.map((listing) => listing.post_id);
    const placeholders = postIds.map(() => '?').join(', ');
    const [images, categories] = await Promise.all([
        all(
            db,
            `SELECT post_id, image_url FROM Post_Image
             WHERE post_id IN (${placeholders})
             ORDER BY image_id`,
            postIds,
        ),
        all(
            db,
            `SELECT post_id, category_id FROM Post_Category
             WHERE post_id IN (${placeholders})
             ORDER BY category_id`,
            postIds,
        ),
    ]);

    const imagesByPost = groupValues(images, 'image_url');
    const categoriesByPost = groupValues(categories, 'category_id');
    for (const listing of listings) {
        listing.images = imagesByPost.get(listing.post_id) || [];
        listing.categories = categoriesByPost.get(listing.post_id) || [];
    }
    return listings;
}

function parseMeasurements(value) {
    if (!value) return {};
    try {
        const parsed = JSON.parse(value);
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
        return {};
    }
}

// The rent and sale summaries a viewer may see. `null` means the option is
// hidden from them (or off).
function rentSummary(row, relation) {
    if (!canSeeRent(row, relation)) return null;
    return {
        price_per_day: row.rent_price_per_day,
        visibility: row.rent_visibility,
        min_rental_days: row.min_rental_days,
        max_rental_days: row.max_rental_days,
    };
}

function saleSummary(row, relation) {
    if (!canSeeSale(row, relation)) return null;
    return {
        price: row.sale_price,
        visibility: row.sale_visibility,
    };
}

// A listing card for grids: title, photos, size, condition, the seller, and
// what the viewer can do ("Rent $8/day · Buy $45").
function toListingCard(row) {
    const relation = row.viewer_relation;
    return {
        post_id: row.post_id,
        title: row.title,
        description: row.description,
        size: row.size,
        item_condition: row.item_condition,
        date_posted: row.date_posted,
        like_count: row.like_count ?? 0,
        categories: row.categories ?? [],
        images: row.images ?? [],
        lister: toLister(row.lister_public_id, row.lister_first_name, row.lister_last_name),
        is_owner: relation === 'owner',
        rent: rentSummary(row, relation),
        sale: saleSummary(row, relation),
    };
}

// Everything the item page needs, limited to what the viewer may see.
function toListingDetail(row, lister) {
    const relation = row.viewer_relation;
    const rent = rentSummary(row, relation);
    const sale = saleSummary(row, relation);
    const detail = {
        post_id: row.post_id,
        title: row.title,
        description: row.description,
        size: row.size,
        item_condition: row.item_condition,
        date_posted: row.date_posted,
        retail_value: row.retail_value,
        measurements: parseMeasurements(row.measurements),
        fit_notes: row.fit_notes || '',
        categories: row.categories ?? [],
        images: row.images ?? [],
        lister,
        viewer: {
            relation,
            can_rent: canRent(row, relation),
            can_buy: canBuy(row, relation),
        },
        rent: rent && {
            ...rent,
            deposit_amount: row.deposit_amount,
            cleaning_fee: row.cleaning_fee,
            buffer_days: row.buffer_days,
        },
        sale: sale && {
            ...sale,
            local_pickup: row.sale_local_pickup === 1,
            ships: row.sale_ships === 1,
        },
    };
    if (relation === 'owner') {
        detail.listing_status = row.listing_status;
        detail.sold = row.sold === 1;
    }
    return detail;
}

const CARD_COLUMNS = `
    VisibleListing.*,
    Lister.public_id AS lister_public_id,
    Lister.first_name AS lister_first_name,
    Lister.last_name AS lister_last_name,
    (SELECT COUNT(*) FROM User_Like WHERE User_Like.post_id = VisibleListing.post_id) AS like_count`;

// The price a card is sorted and filtered by: the rental price when
// browsing rentals, the sale price when browsing sales, otherwise the sale
// price if the viewer can see one.
function displayPriceSql(option) {
    if (option === 'rent') return 'VisibleListing.rent_price_per_day';
    if (option === 'sale') return 'VisibleListing.sale_price';
    return `CASE WHEN VisibleListing.sale_visible THEN VisibleListing.sale_price
                 ELSE VisibleListing.rent_price_per_day END`;
}

function escapeLike(value) {
    return value.replace(/[\\%_]/g, (character) => `\\${character}`);
}

function inList(column, values, parameters) {
    parameters.push(...values);
    return `${column} IN (${values.map(() => '?').join(', ')})`;
}

function categoryFilter(categoryIds, parameters) {
    parameters.push(...categoryIds);
    return `EXISTS (
        SELECT 1 FROM Post_Category
        WHERE Post_Category.post_id = VisibleListing.post_id
          AND Post_Category.category_id IN (${categoryIds.map(() => '?').join(', ')})
    )`;
}

// Explore, search, profiles, and favorites. Filters and pagination run in
// the database, after visibility, so counts and pages are always right.
//
// filters: { q, option: 'rent'|'sale', audience: number[], types: number[],
//            colors: number[], sizes: string[], conditions: string[],
//            minPrice, maxPrice, ownerEmail, favoritesOf, postIds: number[] }
async function searchListings(db, viewerEmail, {
    filters = {},
    sort = 'newest',
    page = 1,
    pageSize = 12,
    limit,
} = {}) {
    const parameters = [viewerEmail ?? null];
    const conditions = [LISTED_FOR_VIEWER];
    const filterParameters = [];
    const option = filters.option === 'rent' || filters.option === 'sale' ? filters.option : null;

    if (option === 'rent') conditions.push('VisibleListing.rent_visible');
    if (option === 'sale') conditions.push('VisibleListing.sale_visible');
    if (filters.q) {
        const pattern = `%${escapeLike(filters.q)}%`;
        conditions.push(`(VisibleListing.title LIKE ? ESCAPE '\\' OR VisibleListing.description LIKE ? ESCAPE '\\')`);
        filterParameters.push(pattern, pattern);
    }
    for (const group of ['audience', 'types', 'colors']) {
        if (filters[group]?.length) conditions.push(categoryFilter(filters[group], filterParameters));
    }
    if (filters.sizes?.length) conditions.push(inList('VisibleListing.size', filters.sizes, filterParameters));
    if (filters.conditions?.length) {
        conditions.push(inList('VisibleListing.item_condition', filters.conditions, filterParameters));
    }
    if (filters.minPrice !== undefined || filters.maxPrice !== undefined) {
        // Without a rent or sale filter, a card matches when either price
        // the viewer can see is in range.
        const ranges = option
            ? [displayPriceSql(option)]
            : ['CASE WHEN VisibleListing.sale_visible THEN VisibleListing.sale_price END',
                'CASE WHEN VisibleListing.rent_visible THEN VisibleListing.rent_price_per_day END'];
        const clauses = ranges.map((priceSql) => {
            const parts = [`${priceSql} IS NOT NULL`];
            if (filters.minPrice !== undefined) {
                parts.push(`${priceSql} >= ?`);
                filterParameters.push(filters.minPrice);
            }
            if (filters.maxPrice !== undefined) {
                parts.push(`${priceSql} <= ?`);
                filterParameters.push(filters.maxPrice);
            }
            return `(${parts.join(' AND ')})`;
        });
        conditions.push(`(${clauses.join(' OR ')})`);
    }
    if (filters.postIds) conditions.push(inList('VisibleListing.post_id', filters.postIds, filterParameters));
    if (filters.ownerEmail) {
        conditions.push('VisibleListing.owner_id = ?');
        filterParameters.push(filters.ownerEmail);
    }
    if (filters.favoritesOf) {
        conditions.push(`EXISTS (
            SELECT 1 FROM Wishlist
            WHERE Wishlist.post_id = VisibleListing.post_id AND Wishlist.email = ?
        )`);
        filterParameters.push(filters.favoritesOf);
    }

    const where = conditions.join(' AND ');
    const orderBy = SORTS[sort] || SORTS.newest;
    const total = limit === undefined
        ? (await get(
            db,
            `${withViewer()} SELECT COUNT(*) AS total FROM VisibleListing WHERE ${where}`,
            [...parameters, ...filterParameters],
        )).total
        : undefined;

    const rowLimit = limit ?? pageSize;
    const offset = limit === undefined ? (page - 1) * pageSize : 0;
    const rows = await all(
        db,
        `${withViewer()}
         SELECT ${CARD_COLUMNS}, ${displayPriceSql(option)} AS display_price
         FROM VisibleListing
         LEFT JOIN User Lister ON Lister.email = VisibleListing.owner_id
         WHERE ${where}
         ORDER BY ${orderBy}
         LIMIT ? OFFSET ?`,
        [...parameters, ...filterParameters, rowLimit, offset],
    );

    await attachImagesAndCategories(db, rows);
    return { listings: rows.map(toListingCard), total };
}

// Counts of what a viewer can see in one member's closet. Listings hidden
// from the viewer are not counted.
async function countListingsFor(db, viewerEmail, ownerEmail) {
    return get(
        db,
        `${withViewer()}
         SELECT COUNT(*) AS total,
                COALESCE(SUM(VisibleListing.rent_visible), 0) AS rent,
                COALESCE(SUM(VisibleListing.sale_visible), 0) AS sale
         FROM VisibleListing
         WHERE ${LISTED_FOR_VIEWER} AND VisibleListing.owner_id = ?`,
        [viewerEmail ?? null, ownerEmail],
    );
}

module.exports = {
    CONDITIONS,
    SIZES,
    SORTS,
    attachImagesAndCategories,
    countListingsFor,
    parseMeasurements,
    searchListings,
    toListingCard,
    toListingDetail,
};
