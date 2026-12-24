-- Phase 2: booking calendar and rental requests.
--
-- Rentals leave the cart. A rental request is now made from the item page,
-- so it no longer belongs to a checked-out cart (`transaction_id`). Requests
-- gain a message, an expiry, the price the two sides agreed to, and a record
-- of who cancelled.

-- Dates the owner has blocked off.
CREATE TABLE Owner_Blackout(
    blackout_id INTEGER PRIMARY KEY AUTOINCREMENT,
    post_id INTEGER NOT NULL,
    start_date DATE NOT NULL,
    end_date DATE NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CHECK (end_date >= start_date),
    FOREIGN KEY (post_id) REFERENCES Post(post_id) ON DELETE CASCADE
);

CREATE INDEX idx_owner_blackout_post ON Owner_Blackout(post_id, start_date, end_date);

-- SQLite cannot change a CHECK constraint or a foreign key in place, so the
-- table is rebuilt.
CREATE TABLE Rental_Request_New(
    rental_id INTEGER PRIMARY KEY AUTOINCREMENT,
    post_id INTEGER NOT NULL,
    renter_email VARCHAR(60) NOT NULL,
    seller_email VARCHAR(60) NOT NULL,
    start_date DATE NOT NULL,
    end_date DATE NOT NULL,
    -- The price shown when the request was sent. `total_amount` is what is
    -- due at pickup: days x daily rate, the cleaning fee, and the deposit.
    rental_days INTEGER NOT NULL CHECK (rental_days > 0),
    daily_rate REAL NOT NULL CHECK (daily_rate > 0),
    cleaning_fee REAL NOT NULL DEFAULT 0 CHECK (cleaning_fee >= 0),
    deposit_amount REAL NOT NULL DEFAULT 0 CHECK (deposit_amount >= 0),
    total_amount REAL NOT NULL CHECK (total_amount > 0),
    message VARCHAR(500),
    status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'approved', 'declined', 'cancelled', 'completed', 'expired')),
    expires_at TIMESTAMP NOT NULL,
    cancelled_by TEXT CHECK (cancelled_by IN ('renter', 'owner')),
    late_cancellation INTEGER NOT NULL DEFAULT 0 CHECK (late_cancellation IN (0, 1)),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL,
    decision_at TIMESTAMP,
    completed_at TIMESTAMP,
    CHECK (end_date >= start_date),
    FOREIGN KEY (post_id) REFERENCES Post(post_id) ON DELETE CASCADE,
    FOREIGN KEY (renter_email) REFERENCES User(email) ON DELETE CASCADE,
    FOREIGN KEY (seller_email) REFERENCES User(email) ON DELETE CASCADE
);

-- Existing requests were made at days x daily rate, with no fees. Ones still
-- waiting for a reply get a full 24 hours from now, so nobody's request
-- expires the moment this runs.
INSERT INTO Rental_Request_New (
    rental_id, post_id, renter_email, seller_email, start_date, end_date,
    rental_days, daily_rate, total_amount, status, expires_at, cancelled_by,
    created_at, updated_at, decision_at, completed_at
)
SELECT rental_id, post_id, renter_email, seller_email, start_date, end_date,
       CAST(julianday(end_date) - julianday(start_date) AS INTEGER) + 1,
       daily_rate,
       ROUND(daily_rate * (CAST(julianday(end_date) - julianday(start_date) AS INTEGER) + 1), 2),
       status,
       CASE WHEN status = 'pending'
            THEN datetime('now', '+24 hours')
            ELSE datetime(created_at, '+24 hours')
       END,
       CASE WHEN status = 'cancelled' THEN 'renter' END,
       created_at, updated_at, decision_at, completed_at
FROM Rental_Request;

DROP TABLE Rental_Request;
ALTER TABLE Rental_Request_New RENAME TO Rental_Request;

CREATE INDEX idx_rental_request_renter
    ON Rental_Request(renter_email, status, start_date);
CREATE INDEX idx_rental_request_seller
    ON Rental_Request(seller_email, status, start_date);
CREATE INDEX idx_rental_request_availability
    ON Rental_Request(post_id, status, start_date, end_date);
CREATE INDEX idx_rental_request_expiry
    ON Rental_Request(status, expires_at);

-- The cart is purchase-only now. Rentals left in open carts are removed
-- rather than sent: their owner never pressed send, and they were added
-- before the cleaning fee and deposit were part of the price.
DELETE FROM Transaction_Listing
WHERE intent = 'rental'
  AND transaction_id IN (SELECT transaction_id FROM Transactions WHERE status = 'pending');
