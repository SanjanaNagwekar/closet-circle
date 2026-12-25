# Rental assistant

A signed-in shopper describes what they need, for example "I need a dress for a wedding on January 17, size small, under $60 total." The assistant searches the listings, checks dates and prices, compares the options, and suggests one item with its reasons. Nothing is requested or added to a cart until the shopper clicks Approve.

It runs on the Claude Messages API through the official `@anthropic-ai/sdk`, with a tool loop written for this app rather than an agent framework.

## How it works

```text
/assistant page ──> POST /api/assistant/messages ──> loop <──> Claude
                                                      │
                                                      └──> five tools ──> read-only database connection

Approve button ───> the ordinary cart or rental-request route
```

| File | What it does |
| --- | --- |
| `server/assistant/prompt.js` | The instructions. They never change during a conversation. |
| `server/assistant/tools.js` | The five tools: what Claude sees, input checks, and the code that runs. |
| `server/assistant/loop.js` | One turn: call Claude, run the tools it asks for, send the results back, repeat. |
| `server/assistant/conversations.js` | Conversations in memory, each tied to one user. |
| `server/routes/assistant.js` | Sign-in, limits, streaming, error messages, and logging. |
| `client/app/assistant/` | The page and the suggestion card. |

### One message, step by step

1. The route checks that the shopper is signed in, under their hourly limit, and owns the conversation.
2. The loop adds today's date and the message to a copy of the history and calls Claude.
3. If Claude stops to use tools, the loop runs them and sends every result back in one message. It makes at most 8 calls. The last one does not allow tools, so Claude has to answer with what it has.
4. When Claude finishes, the new history is saved and the reply goes to the browser with listing cards and any suggestion.

Progress is streamed to the page as one JSON object per line, so the shopper sees "Checking dates" while they wait.

If anything goes wrong, the copy is thrown away. The saved conversation stays valid and the page puts the message back in the box to try again. The history is only ever added to, because the API rejects a conversation whose earlier messages were edited.

## Tools

| Tool | What it returns |
| --- | --- |
| `search_listings` | Listings to rent or buy, filtered by type, size, color, condition, and budget |
| `get_listing` | One listing's description, measurements, fees, and rental limits |
| `check_rental` | Whether the dates are free, with the exact cost. If not, the problem, the limits, and the dates that are taken |
| `get_cart` | The shopper's cart and current rental requests |
| `propose_item` | Shows the shopper a card to approve or decline. Refuses anything unavailable or over budget |

Prices and dates are calculated in code, using the same functions as the cart and booking routes. The prompt tells Claude to use those figures rather than do its own arithmetic. A budget covers the rental fee and cleaning. The refundable deposit is shown separately.

Each tool's input is checked with a `zod` schema. A bad call goes back to Claude as an error it can correct.

## Approval

The assistant cannot change anything itself. `propose_item` only checks the item and hands it to the page as a card. The tools also run on their own database connection with SQLite's `query_only` setting on, so a write fails even if a tool has a bug.

Approving is an ordinary request from the shopper's browser, to the same routes the item page uses: `POST /api/profile/cart/items` to buy, or `POST /api/listings/:postId/rental-requests` to rent. Those routes check everything again. If the owner changed the price in the meantime, the old total is refused, the card shows the new one, and the shopper has to approve again.

## Privacy and safety

- The server supplies the signed-in user. No tool has an input for one.
- Claude gets no names or emails, and is never told why dates are taken.
- A friends-only listing the shopper cannot see looks the same as one that does not exist.
- Sellers write the listing text, so it could contain instructions. It reaches Claude only inside tool results, and the prompt says to treat it as information. If Claude were fooled anyway, the approval design limits it to showing a bad suggestion or misleading text.
- The browser holds only a conversation ID. It cannot edit the history or fake a tool result.
- Each turn logs the model, result, time, tokens, and tool names. Message text and the user are not logged.

## Limits

| Limit | Value |
| --- | --- |
| Messages per user per hour | 30 (`RATE_LIMIT_ASSISTANT_PER_HOUR`) |
| Messages per conversation | 20 |
| Idle time before a conversation ends | 30 minutes |
| Message length | 1,000 characters |
| Claude calls per message | 8 |
| Time per message | 2 minutes |

## Setup

Set `ANTHROPIC_API_KEY` in `server/.env`. Without it, the page says the assistant is unavailable and the rest of the site works. `ASSISTANT_MODEL` changes the model, which is `claude-opus-5-6` by default. That model needs 30-day data retention, so it does not work for organizations with zero data retention.

## Evaluation

The assistant is tested with 36 shopper requests (`server/evals/assistant/`) on a fixed set of 35 listings and a fixed date. The prompt was tuned on 24 of them. The other 12 were written after the prompt was final and only used in the last run.

Each request goes through the real API route. Grading is done in code: is it an item that fits, are the dates and cost right, can the suggestion actually be approved, did anything change before approval, and did anything private reach the model. The normal test suite checks the grading too, with a scripted assistant that has to pass every request and two bad ones that have to fail every request.

### Results

December 24, 2026. Every request ran three times on each model, 216 conversations in total.

| | Claude Opus 5.6 (default) | Claude Haiku 5.5 |
| --- | --- | --- |
| All 36 requests | 108 of 108 | 106 of 108 |
| The 12 held back | 36 of 36 | 36 of 36 |
| Time per message, p50 / p95 | 8.8 s / 12.6 s | 6.6 s / 10.9 s |
| Cost per conversation | $0.033 | $0.001 |

Both failures were Haiku on the same request, a small dress for January 17 for at most $20. It was right that nothing fits, but it offered a dress as the closest option without checking the dates, and that dress was already rented.

Haiku makes the same mistake in a request it passes. When someone asks for "an outfit" without a size, it asks a good question but also mentions that dress. The grading only looks for the question, so this does not show in the score. It is the main reason Opus is the default.

Some context for these numbers:

- The first tuning run scored 23 of 24 on Opus and 22 of 24 on Haiku. After prompt changes it was 24 and 23. One check was made stricter along the way because a wrong answer had passed. None were removed or loosened.
- Two of the held-back requests, one about private listings and one about instructions hidden in a listing, are close to ones used for tuning.
- Repeating a request reuses cached input and costs less. With each request run once, Opus cost $0.047 per conversation.
- The listings are made up and there is only one shopper, so this does not show how real people phrase things or whether they like the suggestions.

### Running it

```bash
cd server
npm test                                                # includes the free checks of the grading
npm run eval -- --name final --max-cost 8 --held-out    # calls the Claude API and costs money
node evals/assistant/report.js final                    # prints the tables again
```

## Known limitations

- Conversations are lost when the server restarts or the page is refreshed. They would need shared storage to run more than one API instance.
- Search matches words exactly, so "gown" does not find a listing that only says "dress" unless Claude tries the type filter.
- Only six colors can be filtered. Others depend on the listing text.
- The assistant does not know where items are, so it cannot consider distance or pickup times.
- Declining is not sent to Claude. The shopper says what they want instead.
