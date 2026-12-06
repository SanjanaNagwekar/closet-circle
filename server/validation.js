const { z } = require('zod');
const { isCalendarDate } = require('./dates');

// A positive integer ID from a URL parameter or JSON body.
const idSchema = (message) => z.coerce
    .number({ error: message })
    .int({ error: message })
    .positive({ error: message });

// A YYYY-MM-DD calendar date.
const calendarDateSchema = (message) => z
    .string({ error: message })
    .refine(isCalendarDate, { error: message });

// Express middleware that validates `params`, `query`, and `body` against
// zod schemas. Parsed values replace the raw ones, so handlers receive typed,
// trimmed data. The first problem is returned as a 400 with the schema's
// user-facing message.
function validate(schemas) {
    return (req, res, next) => {
        for (const part of ['params', 'query', 'body']) {
            const schema = schemas[part];
            if (!schema) continue;
            const result = schema.safeParse(req[part] ?? {});
            if (!result.success) {
                const issue = result.error.issues[0];
                res.status(400).json({ error: issue?.message || 'Invalid request' });
                return;
            }
            req[part] = result.data;
        }
        next();
    };
}

module.exports = { calendarDateSchema, idSchema, validate, z };
