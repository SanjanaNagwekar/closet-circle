const { all, get } = require('./database');

// Responses that leave the API identify people by User.public_id. Email
// addresses stay internal: they are account identifiers, not profile data.

const AVAILABLE_LISTING = `
    Post.listing_status = 'published'
    AND NOT EXISTS (
        SELECT 1
        FROM Transaction_Listing SoldListing
        JOIN Transactions SoldTransaction USING (transaction_id)
        WHERE SoldListing.post_id = Post.post_id
          AND SoldListing.intent = 'purchase'
          AND SoldTransaction.status = 'purchased'
    )`;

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

function groupValues(rows, valueKey) {
    const grouped = new Map();
    for (const row of rows) {
        if (!grouped.has(row.post_id)) grouped.set(row.post_id, []);
        grouped.get(row.post_id).push(row[valueKey]);
    }
    return grouped;
}

async function attachImagesAndCategories(db, posts) {
    if (posts.length === 0) return posts;

    const postIds = posts.map((post) => post.post_id);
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
             WHERE post_id IN (${placeholders})`,
            postIds,
        ),
    ]);

    const imagesByPost = groupValues(images, 'image_url');
    const categoriesByPost = groupValues(categories, 'category_id');
    for (const post of posts) {
        post.images = imagesByPost.get(post.post_id) || [];
        post.categories = categoriesByPost.get(post.post_id) || [];
    }
    return posts;
}

// Removes internal account identifiers from a Post row and adds lister info.
function toPublicPost(row) {
    const {
        owner_id: _ownerId,
        lister_public_id: listerPublicId,
        lister_first_name: listerFirstName,
        lister_last_name: listerLastName,
        ...post
    } = row;
    return {
        ...post,
        lister: toLister(listerPublicId, listerFirstName, listerLastName),
    };
}

async function listPublicPosts(db, { ownerPublicId, trending = false } = {}) {
    const conditions = [AVAILABLE_LISTING];
    const parameters = [];
    if (ownerPublicId !== undefined) {
        conditions.push('Lister.public_id = ?');
        parameters.push(ownerPublicId);
    }

    const rows = await all(
        db,
        `SELECT Post.*,
                Lister.public_id AS lister_public_id,
                Lister.first_name AS lister_first_name,
                Lister.last_name AS lister_last_name,
                (SELECT COUNT(*) FROM User_Like WHERE User_Like.post_id = Post.post_id) AS like_count
         FROM Post
         LEFT JOIN User Lister ON Lister.email = Post.owner_id
         WHERE ${conditions.join(' AND ')}
         ORDER BY ${trending ? 'like_count DESC, Post.post_id' : 'Post.post_id'}
         ${trending ? 'LIMIT 8' : ''}`,
        parameters,
    );

    return attachImagesAndCategories(db, rows.map(toPublicPost));
}

module.exports = {
    AVAILABLE_LISTING,
    attachImagesAndCategories,
    findUserByPublicId,
    listPublicPosts,
    toLister,
    toPublicPerson,
    toPublicPost,
    toPublicProfile,
};
