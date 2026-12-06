const express = require('express');
const multer = require('multer');
const { all, exec, get, run } = require('../database');
const {
    declineUnreachableRentalRequests,
    removeUnreachableCartItems,
} = require('../access-policy');
const { parseMeasurements } = require('../listing-data');
const { validate, z } = require('../validation');

const statusBody = z.object({
    status: z.enum(['draft', 'published', 'archived'], { error: 'Invalid listing status' }),
});
const {
    removeFiles,
    storedImagePath,
    storedImageUrl,
    validateImageSignatures,
} = require('../listing-storage');

const LISTING_STATUSES = new Set(['draft', 'published', 'archived']);
const CONDITIONS = new Set(['new', 'excellent', 'good', 'worn']);
const SIZES = new Set([
    'XX-Small', 'X-Small', 'Small', 'Medium', 'Large', 'X-Large',
    'XX-Large', '3X-Large', '4X-Large',
]);
// Measurements are in inches.
const MEASUREMENT_KEYS = ['chest', 'waist', 'hips', 'length', 'inseam', 'shoulders', 'sleeve'];
const MAX_RENTAL_DAYS = 60;
const MAX_BUFFER_DAYS = 14;

function asyncRoute(handler) {
    return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
}

function badRequest(message) {
    const error = new Error(message);
    error.statusCode = 400;
    return error;
}

function parseJson(value, fieldName, fallback) {
    if (value === undefined || value === '') return fallback;
    try {
        return JSON.parse(value);
    } catch {
        throw badRequest(`${fieldName} must be valid JSON`);
    }
}

// Multipart forms send every field as a string. Empty money fields mean
// "not set".
const money = (label) => z
    .string()
    .trim()
    .optional()
    .transform((value) => (value ? Number(value) : null))
    .refine((value) => value === null || (Number.isFinite(value) && value >= 0 && value <= 100000), {
        error: `${label} must be a valid amount`,
    });

const wholeDays = (label, fallback) => z
    .string()
    .trim()
    .optional()
    .transform((value) => (value ? Number(value) : fallback))
    .refine((value) => Number.isInteger(value) && value >= 0 && value <= 365, {
        error: `${label} must be a whole number of days`,
    });

const flag = (fallback) => z
    .string()
    .optional()
    .transform((value) => (value === undefined ? fallback : value === 'true' || value === '1'));

const visibility = z.enum(['public', 'friends', 'off'], { error: 'Choose who can see this option' });

const listingBodySchema = z.object({
    title: z.string().trim().max(50, { error: 'Title must be 50 characters or fewer' }).default(''),
    description: z.string().trim().max(500, { error: 'Description must be 500 characters or fewer' }).default(''),
    itemCondition: z.string().trim().default(''),
    size: z.string().trim().default(''),
    salePrice: money('Sale price'),
    rentPricePerDay: money('Daily rental price'),
    retailValue: money('Retail value'),
    depositAmount: money('Deposit'),
    cleaningFee: money('Cleaning fee'),
    minRentalDays: wholeDays('Minimum rental length', 2),
    maxRentalDays: wholeDays('Maximum rental length', 14),
    bufferDays: wholeDays('Buffer days', 0),
    rentVisibility: visibility.default('off'),
    saleVisibility: visibility.default('off'),
    saleLocalPickup: flag(true),
    saleShips: flag(false),
    measurements: z.string().optional(),
    fitNotes: z.string().trim().max(300, { error: 'Fit notes must be 300 characters or fewer' }).default(''),
    prohibitedItemsConfirmed: flag(false),
    categories: z.string().optional(),
    existingImages: z.string().optional(),
    status: z.string().optional(),
}, { error: 'Invalid listing' });

function parseMeasurementsInput(value) {
    const parsed = parseJson(value, 'measurements', {});
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw badRequest('measurements must be an object');
    }
    const measurements = {};
    for (const key of MEASUREMENT_KEYS) {
        const raw = parsed[key];
        if (raw === undefined || raw === null || raw === '') continue;
        const inches = Number(raw);
        if (!Number.isFinite(inches) || inches <= 0 || inches > 200) {
            throw badRequest(`Enter ${key} in inches`);
        }
        measurements[key] = Math.round(inches * 10) / 10;
    }
    return measurements;
}

function parseListingBody(body) {
    const result = listingBodySchema.safeParse(body ?? {});
    if (!result.success) throw badRequest(result.error.issues[0]?.message || 'Invalid listing');
    const values = result.data;

    const categories = parseJson(values.categories, 'categories', []);
    const existingImages = parseJson(values.existingImages, 'existingImages', []);
    if (!Array.isArray(categories)) throw badRequest('categories must be a JSON array');
    if (!Array.isArray(existingImages)) throw badRequest('existingImages must be a JSON array');

    return {
        title: values.title,
        description: values.description,
        itemCondition: values.itemCondition,
        size: values.size,
        salePrice: values.salePrice,
        rentPricePerDay: values.rentPricePerDay,
        retailValue: values.retailValue,
        depositAmount: values.depositAmount,
        cleaningFee: values.cleaningFee,
        minRentalDays: values.minRentalDays,
        maxRentalDays: values.maxRentalDays,
        bufferDays: values.bufferDays,
        rentVisibility: values.rentVisibility,
        saleVisibility: values.saleVisibility,
        saleLocalPickup: values.saleLocalPickup,
        saleShips: values.saleShips,
        measurements: parseMeasurementsInput(values.measurements),
        fitNotes: values.fitNotes,
        prohibitedItemsConfirmed: values.prohibitedItemsConfirmed,
        categories: [...new Set(
            categories
                .map(Number)
                .filter((categoryId) => Number.isInteger(categoryId) && categoryId >= 1 && categoryId <= 15),
        )],
        existingImages: existingImages.filter((imageUrl) => typeof imageUrl === 'string'),
    };
}

// The editor's values for a saved listing, so publishing from the closet
// checks exactly what the owner would see in the editor.
function storedListingValues(listing) {
    return {
        title: listing.title || '',
        description: listing.description || '',
        itemCondition: listing.item_condition,
        size: listing.size,
        salePrice: listing.sale_price,
        rentPricePerDay: listing.rent_price_per_day,
        retailValue: listing.retail_value,
        depositAmount: listing.deposit_amount,
        cleaningFee: listing.cleaning_fee,
        minRentalDays: listing.min_rental_days,
        maxRentalDays: listing.max_rental_days,
        bufferDays: listing.buffer_days,
        rentVisibility: listing.rent_visibility,
        saleVisibility: listing.sale_visibility,
        saleLocalPickup: listing.sale_local_pickup === 1,
        saleShips: listing.sale_ships === 1,
        measurements: listing.measurements,
        fitNotes: listing.fit_notes || '',
        prohibitedItemsConfirmed: Boolean(listing.prohibited_items_confirmed_at),
        categories: listing.categories,
    };
}

function validateListing(listing, status, imageUrls) {
    if (!LISTING_STATUSES.has(status)) return ['Invalid listing status'];

    const errors = [];
    const renting = listing.rentVisibility !== 'off';
    const selling = listing.saleVisibility !== 'off';
    if (listing.minRentalDays < 2) errors.push('Rentals are at least 2 days, to allow for pickup and drop-off');
    if (listing.maxRentalDays < listing.minRentalDays) {
        errors.push('The maximum rental length must be at least the minimum');
    }
    if (listing.maxRentalDays > MAX_RENTAL_DAYS) errors.push(`Rentals can be at most ${MAX_RENTAL_DAYS} days`);
    if (listing.bufferDays > MAX_BUFFER_DAYS) errors.push(`Buffer days can be at most ${MAX_BUFFER_DAYS}`);

    if (status === 'published') {
        if (!listing.title) errors.push('Title is required');
        if (!listing.description) errors.push('Description is required');
        if (!CONDITIONS.has(listing.itemCondition)) errors.push('Select a valid condition');
        if (!SIZES.has(listing.size)) errors.push('Select a valid size');
        if (!renting && !selling) errors.push('Offer the item for rent, for sale, or both');
        if (selling && !(listing.salePrice > 0)) errors.push('Enter a sale price');
        if (selling && !listing.saleLocalPickup && !listing.saleShips) {
            errors.push('Choose local pickup, shipping, or both for a sale');
        }
        if (renting && !(listing.rentPricePerDay > 0)) errors.push('Enter a daily rental price');
        if (listing.categories.length < 2) errors.push('Select an audience and item type');
        if (imageUrls.length === 0) errors.push('Add at least one image');
        if (!listing.prohibitedItemsConfirmed) {
            errors.push('Confirm that this item is not on the prohibited items list');
        }
    }

    return errors;
}

async function getOrCreateCloset(db, email) {
    const existingCloset = await get(
        db,
        `SELECT closet_id FROM Closet_Creation WHERE admin = ? ORDER BY closet_id LIMIT 1`,
        [email],
    );
    if (existingCloset) return existingCloset.closet_id;

    const user = await get(db, `SELECT email FROM User WHERE email = ?`, [email]);
    if (!user) {
        const error = new Error('Complete your profile before creating a listing');
        error.statusCode = 409;
        throw error;
    }

    const closet = await run(
        db,
        `INSERT INTO Closet (name, public, description) VALUES (?, 1, ?)`,
        [`Personal closet: ${email}`, 'Personal marketplace listings'],
    );
    await run(
        db,
        `INSERT INTO Closet_Creation (closet_id, admin) VALUES (?, ?)`,
        [closet.lastID, email],
    );
    await run(
        db,
        `INSERT INTO Closet_Membership (closet_id, email) VALUES (?, ?)`,
        [closet.lastID, email],
    );
    return closet.lastID;
}

async function loadListing(db, postId, email) {
    const listing = await get(
        db,
        `SELECT Post.*,
                EXISTS (
                    SELECT 1
                    FROM Transaction_Listing
                    JOIN Transactions USING (transaction_id)
                    WHERE Transaction_Listing.post_id = Post.post_id
                      AND Transaction_Listing.intent = 'purchase'
                      AND Transactions.status = 'purchased'
                ) AS sold
         FROM Post
         WHERE Post.post_id = ? AND Post.owner_id = ?`,
        [postId, email],
    );
    if (!listing) return null;

    const [images, categories] = await Promise.all([
        all(db, `SELECT image_url FROM Post_Image WHERE post_id = ? ORDER BY image_id`, [postId]),
        all(db, `SELECT category_id FROM Post_Category WHERE post_id = ? ORDER BY category_id`, [postId]),
    ]);
    listing.images = images.map((image) => image.image_url);
    listing.categories = categories.map((category) => category.category_id);
    listing.measurements = parseMeasurements(listing.measurements);
    return listing;
}

async function replaceListingDetails(db, postId, listing, status, imageUrls) {
    await run(
        db,
        `UPDATE Post
         SET title = ?, description = ?, item_condition = ?, size = ?,
             sale_price = ?, rent_price_per_day = ?, retail_value = ?,
             deposit_amount = ?, cleaning_fee = ?,
             min_rental_days = ?, max_rental_days = ?, buffer_days = ?,
             rent_visibility = ?, sale_visibility = ?,
             sale_local_pickup = ?, sale_ships = ?,
             measurements = ?, fit_notes = ?,
             prohibited_items_confirmed_at = CASE
                 WHEN ? THEN COALESCE(prohibited_items_confirmed_at, CURRENT_TIMESTAMP)
                 ELSE NULL
             END,
             listing_status = ?, updated_at = CURRENT_TIMESTAMP
         WHERE post_id = ?`,
        [
            listing.title,
            listing.description,
            listing.itemCondition,
            listing.size,
            listing.salePrice,
            listing.rentPricePerDay,
            listing.retailValue,
            listing.depositAmount,
            listing.cleaningFee,
            listing.minRentalDays,
            listing.maxRentalDays,
            listing.bufferDays,
            listing.rentVisibility,
            listing.saleVisibility,
            listing.saleLocalPickup ? 1 : 0,
            listing.saleShips ? 1 : 0,
            Object.keys(listing.measurements).length ? JSON.stringify(listing.measurements) : null,
            listing.fitNotes || null,
            listing.prohibitedItemsConfirmed ? 1 : 0,
            status,
            postId,
        ],
    );

    await run(db, `DELETE FROM Post_Category WHERE post_id = ?`, [postId]);
    for (const categoryId of listing.categories) {
        await run(
            db,
            `INSERT INTO Post_Category (post_id, category_id) VALUES (?, ?)`,
            [postId, categoryId],
        );
    }

    await run(db, `DELETE FROM Post_Image WHERE post_id = ?`, [postId]);
    for (const imageUrl of imageUrls) {
        await run(
            db,
            `INSERT INTO Post_Image (post_id, image_url) VALUES (?, ?)`,
            [postId, imageUrl],
        );
    }
}

// After an owner changes who can see a listing, people it no longer reaches
// lose pending requests and cart items for it. Accepted rentals and
// purchases are never cancelled (policies.md, "Who can see your listing").
async function applyAccessChanges(db, postId) {
    const autoDeclinedCount = await declineUnreachableRentalRequests(db, { postId });
    const removedFromCartsCount = await removeUnreachableCartItems(db, { postId });
    return { autoDeclinedCount, removedFromCartsCount };
}

const noLimit = (req, res, next) => next();

module.exports = (db, { requireUser }, { imageUpload, uploadLimiter = noLimit, uploadsPath }) => {
    const router = express.Router();
    const uploadImages = imageUpload.array('images', 5);

    router.get('/', ...requireUser, asyncRoute(async (req, res) => {
        const posts = await all(
            db,
            `SELECT post_id FROM Post WHERE owner_id = ? ORDER BY updated_at DESC, date_posted DESC`,
            [req.currentUser.email],
        );
        const listings = await Promise.all(
            posts.map((post) => loadListing(db, post.post_id, req.currentUser.email)),
        );
        res.json({ listings });
    }));

    router.post('/', ...requireUser, uploadLimiter, uploadImages, asyncRoute(async (req, res) => {
        const files = req.files || [];
        try {
            validateImageSignatures(files);
            const listing = parseListingBody(req.body);
            const status = req.body.status === 'published' ? 'published' : 'draft';
            const imageUrls = files.map((file) => storedImageUrl(file));
            const errors = validateListing(listing, status, imageUrls);
            if (errors.length) {
                const error = new Error(errors.join('. '));
                error.statusCode = 400;
                throw error;
            }

            await exec(db, 'BEGIN IMMEDIATE;');
            try {
                const closetId = await getOrCreateCloset(db, req.currentUser.email);
                const result = await run(
                    db,
                    `INSERT INTO Post (
                        closet_id, owner_id, title, likes, description, item_condition,
                        size, listing_status, updated_at
                     ) VALUES (?, ?, ?, 0, ?, ?, ?, ?, CURRENT_TIMESTAMP)`,
                    [
                        closetId,
                        req.currentUser.email,
                        listing.title,
                        listing.description,
                        listing.itemCondition,
                        listing.size,
                        status,
                    ],
                );
                await replaceListingDetails(db, result.lastID, listing, status, imageUrls);
                await exec(db, 'COMMIT;');
                const savedListing = await loadListing(db, result.lastID, req.currentUser.email);
                res.status(201).json({ listing: savedListing });
            } catch (error) {
                await exec(db, 'ROLLBACK;');
                throw error;
            }
        } catch (error) {
            removeFiles(files);
            throw error;
        }
    }));

    router.put('/:postId', ...requireUser, uploadLimiter, uploadImages, asyncRoute(async (req, res) => {
        const files = req.files || [];
        try {
            validateImageSignatures(files);
            const postId = Number(req.params.postId);
            const currentListing = await loadListing(db, postId, req.currentUser.email);
            if (!currentListing) {
                const error = new Error('Listing not found');
                error.statusCode = 404;
                throw error;
            }

            const listing = parseListingBody(req.body);
            const status = req.body.status || currentListing.listing_status;
            const currentImages = new Set(currentListing.images);
            const existingImages = listing.existingImages.filter((imageUrl) => currentImages.has(imageUrl));
            const newImageUrls = files.map((file) => storedImageUrl(file));
            const imageUrls = [...existingImages, ...newImageUrls];
            const errors = validateListing(listing, status, imageUrls);
            if (errors.length) {
                const error = new Error(errors.join('. '));
                error.statusCode = 400;
                throw error;
            }

            let effects;
            await exec(db, 'BEGIN IMMEDIATE;');
            try {
                await replaceListingDetails(db, postId, listing, status, imageUrls);
                effects = await applyAccessChanges(db, postId);
                await exec(db, 'COMMIT;');
            } catch (error) {
                await exec(db, 'ROLLBACK;');
                throw error;
            }

            const removedImages = currentListing.images.filter((imageUrl) => !existingImages.includes(imageUrl));
            removeFiles(
                removedImages
                    .map((imageUrl) => storedImagePath(imageUrl, uploadsPath))
                    .filter(Boolean),
            );
            const savedListing = await loadListing(db, postId, req.currentUser.email);
            res.json({ listing: savedListing, ...effects });
        } catch (error) {
            removeFiles(files);
            throw error;
        }
    }));

    router.patch('/:postId/status', ...requireUser, validate({ body: statusBody }), asyncRoute(async (req, res) => {
        const postId = Number(req.params.postId);
        const { status } = req.body;
        const listing = await loadListing(db, postId, req.currentUser.email);
        if (!listing) {
            res.status(404).json({ error: 'Listing not found' });
            return;
        }

        if (status === 'published') {
            const errors = validateListing(storedListingValues(listing), status, listing.images);
            if (errors.length) {
                res.status(400).json({ error: errors.join('. ') });
                return;
            }
        }

        let effects;
        await exec(db, 'BEGIN IMMEDIATE;');
        try {
            await run(
                db,
                `UPDATE Post SET listing_status = ?, updated_at = CURRENT_TIMESTAMP
                 WHERE post_id = ? AND owner_id = ?`,
                [status, postId, req.currentUser.email],
            );
            effects = await applyAccessChanges(db, postId);
            await exec(db, 'COMMIT;');
        } catch (error) {
            await exec(db, 'ROLLBACK;');
            throw error;
        }
        res.json({ listing: await loadListing(db, postId, req.currentUser.email), ...effects });
    }));

    router.delete('/:postId', ...requireUser, asyncRoute(async (req, res) => {
        const postId = Number(req.params.postId);
        const listing = await loadListing(db, postId, req.currentUser.email);
        if (!listing) {
            res.status(404).json({ error: 'Listing not found' });
            return;
        }

        const transaction = await get(
            db,
            `SELECT transaction_id FROM Transaction_Listing WHERE post_id = ? LIMIT 1`,
            [postId],
        );
        if (transaction) {
            res.status(409).json({ error: 'Archive listings that are part of an order' });
            return;
        }

        await run(
            db,
            `DELETE FROM Post WHERE post_id = ? AND owner_id = ?`,
            [postId, req.currentUser.email],
        );
        removeFiles(
            listing.images
                .map((imageUrl) => storedImagePath(imageUrl, uploadsPath))
                .filter(Boolean),
        );
        res.status(204).end();
    }));

    router.use((error, req, res, next) => {
        if (error instanceof multer.MulterError) {
            const message = error.code === 'LIMIT_FILE_SIZE'
                ? 'Each image must be 5 MB or smaller'
                : error.code === 'LIMIT_FIELD_COUNT' || error.code === 'LIMIT_FIELD_VALUE'
                    ? 'The listing form has too many or too long fields'
                    : 'Upload up to five JPEG, PNG, or WebP images';
            res.status(400).json({ error: message });
            return;
        }
        next(error);
    });

    return router;
};
