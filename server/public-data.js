const { get } = require('./database');

// Responses that leave the API identify people by User.public_id. Email
// addresses stay internal: they are account identifiers, not profile data.

const UNKNOWN_LISTER = Object.freeze({
    display: 'Unknown',
    username: 'unknown-user',
    avatarUrl: null,
});

function displayName(firstName, lastName) {
    const lastInitial = lastName ? `${lastName.charAt(0)}.` : '';
    return [firstName, lastInitial].filter(Boolean).join(' ') || 'Unknown';
}

function toLister(publicId, firstName, lastName) {
    if (!publicId) return { ...UNKNOWN_LISTER };
    return {
        display: displayName(firstName, lastName),
        username: publicId,
        avatarUrl: null,
    };
}

function toPublicProfile(user) {
    if (!user) return null;
    return {
        public_id: user.public_id,
        first_name: user.first_name,
        last_name: user.last_name,
        join_date: user.join_date,
        bio: user.bio,
    };
}

function toPublicPerson(user) {
    return {
        public_id: user.public_id,
        first_name: user.first_name,
        last_name: user.last_name,
    };
}

async function findUserByPublicId(db, publicId) {
    if (typeof publicId !== 'string' || !publicId) return null;
    return get(
        db,
        `SELECT email, public_id, first_name, last_name, join_date, bio
         FROM User
         WHERE public_id = ?`,
        [publicId],
    );
}

module.exports = {
    findUserByPublicId,
    toLister,
    toPublicPerson,
    toPublicProfile,
};
