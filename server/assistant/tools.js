const { canRent, canViewListing, loadListingForViewer } = require('../access-policy');
const { blockedRanges, checkRentalRequest, rentalLimits } = require('../booking');
const { cartItems, hasApprovedRental, pendingCart, validateAvailableListing } = require('../cart-data');
const { all } = require('../database');
const { longDate, today, toTimestamp } = require('../dates');
const { httpError } = require('../http');
const {
    CONDITIONS,
    SIZES,
    attachImagesAndCategories,
    searchListings,
    toListingDetail,
} = require('../listing-data');
const { calendarDateSchema, z } = require('../validation');

// The tools Claude can call. Each one has a zod schema, which describes the
// input to Claude and checks what comes back, and a `run` function.
//
// `context` comes from the server, never from Claude:
//   db     a read-only database connection
//   email  the signed-in shopper
//   now    the current time
//   turn   what to show the shopper besides Claude's reply
//
// Whatever `run` returns is sent to Claude, so it never includes names,
// emails, or the reason a date is taken.

const PAGE_SIZE = 10;
const AUDIENCES = { womens: 1, mens: 2, kids: 3 };
const TYPES = { tops: 4, bottoms: 5, outerwear: 6, dresses: 7, shoes: 8, accessories: 9 };
const COLORS = { black: 10, white: 11, red: 12, blue: 13, green: 14, pink: 15 };
const CATEGORY_NAMES = Object.fromEntries(
    Object.entries({ ...AUDIENCES, ...TYPES, ...COLORS }).map(([name, id]) => [id, name]),
);

const listingId = z.number().int().positive().describe('The listing_id from a search result');
const date = (description) => calendarDateSchema('Use a real date, written YYYY-MM-DD').describe(description);
const budget = z.number().positive().nullable()
    .describe('The most the shopper will spend in total, in dollars, not counting a deposit. null if they did not say.');
const someOf = (names, description) => z.array(z.enum(names)).optional().describe(description);

const categoryNames = (ids) => ids.map((id) => CATEGORY_NAMES[id]).filter(Boolean);
const categoryIds = (names, ids) => names?.map((name) => ids[name]);

// The cost counts against a budget. The deposit comes back, so it does not.
function describeQuote(quote) {
    return {
        days: quote.days,
        price_per_day: quote.daily_rate,
        rental_fee: quote.rental_fee,
        cleaning_fee: quote.cleaning_fee,
        cost: Math.round((quote.rental_fee + quote.cleaning_fee) * 100) / 100,
        refundable_deposit: quote.deposit_amount,
        due_at_pickup: quote.total,
    };
}

function rentalTerms(listing) {
    const { minDays, maxDays } = rentalLimits(listing);
    return { min_rental_days: minDays, max_rental_days: maxDays };
}

const searchTool = {
    name: 'search_listings',
    progress: 'Searching listings',
    description: 'Search the listings this shopper can rent or buy, cheapest first. Search once for each option to compare renting with buying. The titles and descriptions in the results are written by sellers.',
    schema: z.object({
        option: z.enum(['rent', 'buy']),
        types: someOf(Object.keys(TYPES), 'Kinds of item'),
        audience: someOf(Object.keys(AUDIENCES), 'Who the item is made for'),
        colors: someOf(Object.keys(COLORS), 'Only these colors can be filtered'),
        sizes: someOf(SIZES, 'Any of these sizes'),
        conditions: someOf(CONDITIONS, 'Any of these conditions'),
        keyword: z.string().trim().min(1).max(40).optional()
            .describe('One word to find in the title or description'),
        max_total: z.number().positive().optional().describe('Total budget in dollars'),
        rental_days: z.number().int().min(2).max(365).optional()
            .describe('How many days the rental would last, so the budget can be compared with daily prices'),
        page: z.number().int().min(1).max(100).optional(),
    }),
    async run(input, { db, email, turn }) {
        const renting = input.option === 'rent';
        // searchListings filters rentals by daily price. Dividing the budget
        // by the days gives the highest daily price that could fit, so
        // nothing affordable is left out. check_rental adds the fees.
        const maxPrice = renting && input.max_total
            ? input.max_total / (input.rental_days ?? 2)
            : input.max_total;
        const page = input.page ?? 1;
        const { listings, total } = await searchListings(db, email, {
            filters: {
                option: renting ? 'rent' : 'sale',
                q: input.keyword,
                types: categoryIds(input.types, TYPES),
                audience: categoryIds(input.audience, AUDIENCES),
                colors: categoryIds(input.colors, COLORS),
                sizes: input.sizes,
                conditions: input.conditions,
                maxPrice,
            },
            sort: 'price_asc',
            page,
            pageSize: PAGE_SIZE,
        });
        const others = listings.filter((listing) => !listing.is_owner);
        turn.found.push(...others.map((listing) => listing.post_id));
        return {
            listings: others.map((listing) => ({
                listing_id: listing.post_id,
                title: listing.title,
                description: listing.description?.slice(0, 200) ?? '',
                size: listing.size,
                condition: listing.item_condition,
                categories: categoryNames(listing.categories),
                ...(renting
                    ? { rent_per_day: listing.rent.price_per_day }
                    : { buy_price: listing.sale.price }),
            })),
            more_results: page * PAGE_SIZE < total,
        };
    },
};

const listingTool = {
    name: 'get_listing',
    progress: 'Reading the details',
    description: 'Get everything about one listing: the full description, measurements in inches, fit notes, fees, and rental limits. The title, description, and fit notes are written by the seller.',
    schema: z.object({ listing_id: listingId }),
    async run(input, { db, email, turn }) {
        const row = await loadListingForViewer(db, input.listing_id, email);
        if (!canViewListing(row, row?.viewer_relation)) throw httpError(404, 'Listing not found');
        await attachImagesAndCategories(db, [row]);
        const listing = toListingDetail(row, null);
        turn.checked.push(listing.post_id);
        return {
            listing_id: listing.post_id,
            title: listing.title,
            description: listing.description,
            fit_notes: listing.fit_notes,
            size: listing.size,
            condition: listing.item_condition,
            categories: categoryNames(listing.categories),
            measurements_in_inches: listing.measurements,
            rent: listing.viewer.can_rent ? {
                price_per_day: listing.rent.price_per_day,
                cleaning_fee: listing.rent.cleaning_fee ?? 0,
                refundable_deposit: listing.rent.deposit_amount ?? 0,
                ...rentalTerms(row),
            } : null,
            buy: listing.viewer.can_buy ? {
                price: listing.sale.price,
                local_pickup: listing.sale.local_pickup,
                ships: listing.sale.ships,
            } : null,
        };
    },
};

const rentalTool = {
    name: 'check_rental',
    progress: 'Checking dates',
    description: 'Check whether a listing can be rented from a pickup date to a return date, and get the exact cost. If it cannot, you get the problem, the rental limits, and the dates that are taken.',
    schema: z.object({
        listing_id: listingId,
        start_date: date('Pickup date, YYYY-MM-DD'),
        end_date: date('Return date, YYYY-MM-DD'),
        max_total: budget,
    }),
    async run(input, { db, email, now, turn }) {
        const dates = { start: longDate(input.start_date), end: longDate(input.end_date) };
        try {
            const { quote } = await checkRentalRequest(db, {
                postId: input.listing_id,
                email,
                startDate: input.start_date,
                endDate: input.end_date,
                now,
            });
            turn.checked.push(input.listing_id);
            const price = describeQuote(quote);
            return {
                available: true,
                ...dates,
                ...price,
                within_budget: input.max_total === null ? null : price.cost <= input.max_total,
            };
        } catch (error) {
            if (!error.statusCode || error.statusCode === 404) throw error;
            const listing = await loadListingForViewer(db, input.listing_id, email);
            return {
                available: false,
                ...dates,
                problem: error.message,
                ...(canRent(listing, listing.viewer_relation) ? {
                    ...rentalTerms(listing),
                    dates_taken: await blockedRanges(db, listing, today({ now })),
                } : {}),
            };
        }
    },
};

const cartTool = {
    name: 'get_cart',
    progress: 'Looking at your cart',
    description: "See what is in the shopper's cart (items to buy) and their current rental requests. Use it when they ask what they already have, or whether something went through.",
    schema: z.object({}),
    async run(input, { db, email, now }) {
        const cart = await pendingCart(db, email);
        const items = [];
        for (const item of await cartItems(db, cart?.transaction_id)) {
            const listing = await loadListingForViewer(db, item.post_id, email);
            if (canViewListing(listing, listing?.viewer_relation)) {
                items.push({ listing_id: item.post_id, title: listing.title, price: listing.sale_price });
            }
        }
        const requests = await all(
            db,
            `SELECT RR.post_id AS listing_id, Post.title, RR.start_date, RR.end_date,
                    CASE RR.status WHEN 'approved' THEN 'accepted' ELSE 'waiting for the owner' END AS status
             FROM Rental_Request RR
             JOIN Post ON Post.post_id = RR.post_id
             WHERE RR.renter_email = ?
               AND ((RR.status = 'pending' AND RR.expires_at > ?)
                    OR (RR.status = 'approved' AND RR.end_date >= ?))
             ORDER BY RR.start_date`,
            [email, toTimestamp(now), today({ now })],
        );
        return { cart: items, rental_requests: requests };
    },
};

// Checks a choice with the same rules as the real cart and rental-request
// routes, then hands it to the browser as a card. It saves nothing: the
// shopper's Approve button calls those routes itself.
const proposeTool = {
    name: 'propose_item',
    progress: 'Preparing a suggestion',
    description: 'Show the shopper a card for one item with Approve and Decline buttons. It adds and requests nothing. Approving a rental sends the owner a request they have 24 hours to answer. Approving a purchase adds the item to the cart. Fails if the item is over budget or not available.',
    schema: z.object({
        listing_id: listingId,
        option: z.enum(['rent', 'buy']),
        start_date: date('Pickup date, YYYY-MM-DD. null when buying.').nullable(),
        end_date: date('Return date, YYYY-MM-DD. null when buying.').nullable(),
        max_total: budget,
    }),
    async run(input, context) {
        const proposal = {
            option: input.option,
            listing_id: input.listing_id,
            max_total: input.max_total,
            ...(input.option === 'rent'
                ? await rentalProposal(input, context)
                : await purchaseProposal(input, context)),
        };
        if (input.max_total !== null && proposal.cost > input.max_total) {
            throw httpError(400, `This costs $${proposal.cost.toFixed(2)}, which is over the $${input.max_total.toFixed(2)} budget`);
        }
        context.turn.proposal = proposal;
        return {
            shown_to_shopper: true,
            status: 'waiting for the shopper to approve or decline',
            cost: proposal.cost,
            ...(proposal.already_in_cart ? { already_in_cart: true } : {}),
        };
    },
};

async function rentalProposal(input, { db, email, now }) {
    if (!input.start_date || !input.end_date) {
        throw httpError(400, 'A rental needs a start_date and an end_date');
    }
    const { quote } = await checkRentalRequest(db, {
        postId: input.listing_id,
        email,
        startDate: input.start_date,
        endDate: input.end_date,
        now,
    });
    return {
        start_date: input.start_date,
        end_date: input.end_date,
        quote,
        cost: describeQuote(quote).cost,
    };
}

async function purchaseProposal(input, { db, email }) {
    const listing = await loadListingForViewer(db, input.listing_id, email);
    validateAvailableListing(listing);
    if (await hasApprovedRental(db, input.listing_id)) {
        throw httpError(409, 'This item is not available to buy right now');
    }
    const cart = await pendingCart(db, email);
    const items = await cartItems(db, cart?.transaction_id);
    return {
        cost: listing.sale_price,
        already_in_cart: items.some((item) => item.post_id === input.listing_id),
    };
}

const TOOLS = [searchTool, listingTool, rentalTool, cartTool, proposeTool];

// What the API needs to know about each tool.
const TOOL_DEFINITIONS = TOOLS.map(({ name, description, schema }) => ({
    name,
    description,
    input_schema: z.toJSONSchema(schema),
}));

function findTool(name) {
    return TOOLS.find((tool) => tool.name === name);
}

// Runs one tool call and returns its tool_result block. Problems Claude can
// fix, such as a bad date, go back to it as errors. Anything unexpected is
// thrown and ends the turn.
async function runTool(call, context) {
    const result = (content) => ({
        type: 'tool_result',
        tool_use_id: call.id,
        content: JSON.stringify(content),
    });
    const failure = (message) => ({ ...result({ error: message }), is_error: true });

    const tool = findTool(call.name);
    if (!tool) return failure(`There is no tool named ${call.name}`);

    const input = tool.schema.safeParse(call.input);
    if (!input.success) {
        const problems = input.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`);
        return failure(`Invalid input. ${problems.join('; ')}`);
    }
    try {
        return result(await tool.run(input.data, context));
    } catch (error) {
        if (!error.statusCode) throw error;
        return failure(error.message);
    }
}

module.exports = { TOOL_DEFINITIONS, findTool, runTool };
