-- Phase 1: complete listing data, separate rent and sale visibility, and
-- mutual friends.
--
-- Listings used one `price` plus `bflag` (rent) and `sflag` (sell). They now
-- have a sale price, a daily rental price, and a visibility setting for each
-- option: `public`, `friends`, or `off`.
--
-- One-way follows in `Friend` become pending friend requests. A follow never
-- becomes a friendship on its own; the other person has to accept.

ALTER TABLE Post ADD COLUMN sale_price REAL CHECK (sale_price IS NULL OR sale_price > 0);
ALTER TABLE Post ADD COLUMN rent_price_per_day REAL
    CHECK (rent_price_per_day IS NULL OR rent_price_per_day > 0);
ALTER TABLE Post ADD COLUMN retail_value REAL CHECK (retail_value IS NULL OR retail_value > 0);
ALTER TABLE Post ADD COLUMN deposit_amount REAL CHECK (deposit_amount IS NULL OR deposit_amount >= 0);
ALTER TABLE Post ADD COLUMN cleaning_fee REAL CHECK (cleaning_fee IS NULL OR cleaning_fee >= 0);
-- Every rental covers at least two days: one for pickup, one for return.
ALTER TABLE Post ADD COLUMN min_rental_days INTEGER NOT NULL DEFAULT 2 CHECK (min_rental_days >= 2);
ALTER TABLE Post ADD COLUMN max_rental_days INTEGER NOT NULL DEFAULT 14 CHECK (max_rental_days >= 2);
ALTER TABLE Post ADD COLUMN buffer_days INTEGER NOT NULL DEFAULT 0 CHECK (buffer_days >= 0);
ALTER TABLE Post ADD COLUMN rent_visibility TEXT NOT NULL DEFAULT 'off'
    CHECK (rent_visibility IN ('public', 'friends', 'off'));
ALTER TABLE Post ADD COLUMN sale_visibility TEXT NOT NULL DEFAULT 'off'
    CHECK (sale_visibility IN ('public', 'friends', 'off'));
ALTER TABLE Post ADD COLUMN sale_local_pickup INTEGER NOT NULL DEFAULT 1 CHECK (sale_local_pickup IN (0, 1));
ALTER TABLE Post ADD COLUMN sale_ships INTEGER NOT NULL DEFAULT 0 CHECK (sale_ships IN (0, 1));
-- JSON object of measurements in inches, for example {"chest": 38, "length": 27}.
ALTER TABLE Post ADD COLUMN measurements TEXT;
ALTER TABLE Post ADD COLUMN fit_notes TEXT;
-- When the owner confirmed the listing is not a prohibited item.
ALTER TABLE Post ADD COLUMN prohibited_items_confirmed_at TIMESTAMP;

-- Backfill. A listing offered for sale keeps its price as the sale price.
-- A listing offered for rent keeps its price as the daily rate, which is
-- what renters were charged before. Drafts offered for neither keep their
-- price as a sale price so the owner does not lose it.
UPDATE Post
SET sale_price = CASE
        WHEN price > 0 AND (sflag = 1 OR COALESCE(bflag, 0) = 0) THEN price
        ELSE NULL
    END,
    rent_price_per_day = CASE WHEN price > 0 AND bflag = 1 THEN price ELSE NULL END,
    sale_visibility = CASE WHEN sflag = 1 THEN 'public' ELSE 'off' END,
    rent_visibility = CASE WHEN bflag = 1 THEN 'public' ELSE 'off' END,
    -- Existing published listings were created before the confirmation
    -- existed; record the migration as the point they were grandfathered in.
    prohibited_items_confirmed_at = CASE
        WHEN listing_status = 'published' THEN CURRENT_TIMESTAMP
        ELSE NULL
    END;

-- The cart trigger read the old columns. Recreate it on the new ones before
-- the old columns are dropped.
DROP TRIGGER IF EXISTS transaction_listing_defaults;

ALTER TABLE Post DROP COLUMN price;
ALTER TABLE Post DROP COLUMN bflag;
ALTER TABLE Post DROP COLUMN sflag;

CREATE TRIGGER transaction_listing_defaults
AFTER INSERT ON Transaction_Listing
WHEN NEW.unit_price IS NULL
BEGIN
    UPDATE Transaction_Listing
    SET intent = CASE
            WHEN (
                SELECT sale_visibility = 'off' AND rent_visibility <> 'off'
                FROM Post
                WHERE Post.post_id = NEW.post_id
            ) THEN 'rental'
            ELSE NEW.intent
        END,
        unit_price = (
            SELECT CASE
                       WHEN sale_visibility = 'off' AND rent_visibility <> 'off'
                           THEN rent_price_per_day
                       WHEN NEW.intent = 'rental' THEN rent_price_per_day
                       ELSE sale_price
                   END
            FROM Post
            WHERE Post.post_id = NEW.post_id
        )
    WHERE transaction_id = NEW.transaction_id AND post_id = NEW.post_id;
END;

CREATE INDEX idx_post_visibility ON Post(listing_status, rent_visibility, sale_visibility);

-- Default visibility for a member's new listings (Settings).
ALTER TABLE User ADD COLUMN default_rent_visibility TEXT NOT NULL DEFAULT 'public'
    CHECK (default_rent_visibility IN ('public', 'friends', 'off'));
ALTER TABLE User ADD COLUMN default_sale_visibility TEXT NOT NULL DEFAULT 'public'
    CHECK (default_sale_visibility IN ('public', 'friends', 'off'));

-- Mutual friends. A friendship is an accepted request, in either direction.
--   pending  -> accepted | declined | cancelled
--   accepted -> removed
CREATE TABLE Friend_Request(
    request_id INTEGER PRIMARY KEY AUTOINCREMENT,
    sender_email VARCHAR(60) NOT NULL,
    recipient_email VARCHAR(60) NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'accepted', 'declined', 'cancelled', 'removed')),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL,
    responded_at TIMESTAMP,
    CHECK (sender_email <> recipient_email),
    FOREIGN KEY (sender_email) REFERENCES User(email) ON DELETE CASCADE,
    FOREIGN KEY (recipient_email) REFERENCES User(email) ON DELETE CASCADE
);

-- At most one open (pending or accepted) request per pair of people,
-- whichever of them sent it.
CREATE UNIQUE INDEX idx_friend_request_open_pair
    ON Friend_Request(min(sender_email, recipient_email), max(sender_email, recipient_email))
    WHERE status IN ('pending', 'accepted');
CREATE INDEX idx_friend_request_recipient ON Friend_Request(recipient_email, status);
CREATE INDEX idx_friend_request_sender ON Friend_Request(sender_email, status);

-- Each friendship in both directions, for "is the viewer a friend of the
-- owner" checks.
CREATE VIEW Friendship AS
    SELECT sender_email AS email, recipient_email AS friend_email, request_id
    FROM Friend_Request
    WHERE status = 'accepted'
    UNION ALL
    SELECT recipient_email AS email, sender_email AS friend_email, request_id
    FROM Friend_Request
    WHERE status = 'accepted';

-- Follows become pending requests from the follower. When two people
-- followed each other, one pending request is kept for the pair.
INSERT INTO Friend_Request (sender_email, recipient_email, status)
SELECT Follow.email, Follow.friend_id, 'pending'
FROM Friend Follow
WHERE Follow.email <> Follow.friend_id
  AND (
      Follow.email < Follow.friend_id
      OR NOT EXISTS (
          SELECT 1 FROM Friend Reverse
          WHERE Reverse.email = Follow.friend_id AND Reverse.friend_id = Follow.email
      )
  );

DROP TABLE Friend;
