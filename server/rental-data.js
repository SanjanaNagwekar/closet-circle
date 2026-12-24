const { all, get } = require('./database');
const { cancellationTerms } = require('./booking');
const { fromTimestamp, today } = require('./dates');

// Rental request reads. Each side of a rental sees the other by name and
// public ID, never by email.

const RENTAL_SQL = `
    SELECT Rental_Request.*, Post.title, Post.size, Post.item_condition,
           Renter.public_id AS renter_public_id,
           Renter.first_name AS renter_first_name,
           Renter.last_name AS renter_last_name,
           Seller.public_id AS seller_public_id,
           Seller.first_name AS seller_first_name,
           Seller.last_name AS seller_last_name
    FROM Rental_Request
    JOIN Post ON Post.post_id = Rental_Request.post_id
    JOIN User Renter ON Renter.email = Rental_Request.renter_email
    JOIN User Seller ON Seller.email = Rental_Request.seller_email`;

async function withImages(db, rentals) {
    await Promise.all(rentals.map(async (rental) => {
        const images = await all(
            db,
            `SELECT image_url FROM Post_Image WHERE post_id = ? ORDER BY image_id`,
            [rental.post_id],
        );
        rental.images = images.map((image) => image.image_url);
    }));
    return rentals;
}

// `role` is the viewer's side of the rental: "renter" or "owner".
function toPublicRental(rental, role, now) {
    const {
        renter_email: _renterEmail,
        seller_email: _sellerEmail,
        ...publicRental
    } = rental;
    return {
        ...publicRental,
        expires_at: fromTimestamp(rental.expires_at).toISOString(),
        late_cancellation: rental.late_cancellation === 1,
        cancellation: cancellationTerms(rental, role, { now, todayDate: today({ now }) }),
    };
}

// Everything one person has asked to rent ("renter") or been asked for
// ("owner"), newest first.
async function listPublicRentals(db, email, role, now) {
    const column = role === 'owner' ? 'seller_email' : 'renter_email';
    const rentals = await all(
        db,
        `${RENTAL_SQL}
         WHERE Rental_Request.${column} = ?
         ORDER BY Rental_Request.created_at DESC, Rental_Request.rental_id DESC`,
        [email],
    );
    await withImages(db, rentals);
    return rentals.map((rental) => toPublicRental(rental, role, now));
}

async function loadPublicRental(db, rentalId, role, now) {
    const rental = await get(db, `${RENTAL_SQL} WHERE Rental_Request.rental_id = ?`, [rentalId]);
    if (!rental) return null;
    await withImages(db, [rental]);
    return toPublicRental(rental, role, now);
}

module.exports = { listPublicRentals, loadPublicRental };
