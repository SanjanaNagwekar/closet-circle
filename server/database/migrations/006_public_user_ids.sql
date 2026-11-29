-- Give every user an opaque public identifier so profile links and
-- marketplace responses never need to expose an email address.
ALTER TABLE User ADD COLUMN public_id TEXT;

UPDATE User
SET public_id = lower(hex(randomblob(8)))
WHERE public_id IS NULL;

CREATE UNIQUE INDEX idx_user_public_id ON User(public_id);

CREATE TRIGGER user_assign_public_id
AFTER INSERT ON User
WHEN NEW.public_id IS NULL
BEGIN
    UPDATE User
    SET public_id = lower(hex(randomblob(8)))
    WHERE email = NEW.email;
END;
