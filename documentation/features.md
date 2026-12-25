# Current Features and Workflows

This document describes the behavior available in the hosted Closet Circle application today. Checkout is a simulated marketplace transaction and does not collect payment.

## Public discovery

- Browse seeded and user-created published listings. Search, filters, and pages are handled by the server, which only returns listings the visitor is allowed to see.
- Search listing titles and descriptions.
- Filter by rent or sale, audience, item type, color, size, condition, and price.
- Open a quick view for details without leaving the results page.
- Open any listing's own page at `/items/[id]`, with photos, rent and buy options, size and fit, and the seller. Shared links show the photo, title, and price for public listings and a generic preview for anything else.
- Cards show what the visitor can do, for example "Rent $8/day · Buy $45".

## Accounts and profiles

- Sign in through Auth0.
- Create and update a marketplace profile.
- View private buyer, seller, and rental activity only for the signed-in account.
- Send, accept, decline, and cancel friend requests, and remove friends. Friends are mutual: a request does nothing until it is accepted.
- Choose a default for who sees new listings in Settings.

## Seller workflow

```mermaid
flowchart LR
    Start[Create listing] --> Draft[Save draft]
    Draft --> Edit[Edit and preview]
    Edit --> Publish[Publish]
    Publish --> Market[Visible in marketplace]
    Market --> Archive[Archive]
    Archive --> Edit
    Draft --> Delete[Delete]
    Archive --> Delete
```

- Create sale, rental, or dual-purpose listings, choosing separately who can rent and who can buy: public, friends only, or off (for example "Rent: friends only · Sell: public").
- Set a sale price and pickup or shipping, a daily rental price, an optional deposit and cleaning fee, minimum and maximum rental length (at least 2 days), buffer days, measurements, fit notes, and retail value.
- Confirm the item is not on the prohibited items list before publishing.
- Changing a listing to friends only declines pending rental requests from people who are not friends. Accepted rentals and sales are never cancelled.
- Upload up to five validated JPEG, PNG, or WebP images.
- Save incomplete work as a draft.
- Preview and publish complete listings.
- Edit, archive, republish, or delete owned listings.
- Accept or decline rental requests, and block off dates when an item is not available.
- Review sales and rental income in seller history.

## Buyer workflow

- Save and remove favorites.
- Add items to buy to a cart.
- Pick dates on an item's calendar, see the full price, and send a rental request.
- Describe what is needed to the [rental assistant](assistant.md), then approve or decline the item it suggests.
- Remove cart items or complete the simulated checkout.
- See purchases under Orders and rentals under Requests.

## Purchase lifecycle

Checkout revalidates each listing's publication state, availability, and current price. A successful purchase records the price snapshot, archives the sold listing, declines conflicting pending rental requests, and opens a new pending cart for the buyer.

## Rental lifecycle

```mermaid
stateDiagram-v2
    [*] --> Pending: Renter sends dates
    Pending --> Cancelled: Renter cancels
    Pending --> Declined: Owner declines
    Pending --> Expired: No reply in 24 hours
    Pending --> Accepted: Owner accepts
    Accepted --> Cancelled: Renter or owner cancels
    Accepted --> Completed: Owner marks returned
```

- The item page has a calendar of the days an item is free. It never shows who booked it.
- The price breakdown covers the daily rate, cleaning fee, deposit, and total due at pickup. The server works out the price again before saving a request, and saves it with the request.
- Owners have 24 hours to accept or decline. Accepting one request declines the others that need the item on the same days, including its buffer days.
- Owners can block off dates on each listing's rental calendar.
- Renters can cancel an accepted rental for free until 48 hours before it starts. Later cancellations are recorded as late.
- The Requests page shows everything received and sent, with what needs a reply first.

## Reliability and verification

- Backend tests cover authentication, ownership, listing lifecycle, uploads, cart isolation, checkout, rental availability, request expiry, and the rental assistant.
- The frontend production build performs TypeScript and Next.js validation.
- CI runs tests, builds, and runtime dependency audits.
- `/health` checks the API process; `/ready` checks database and authentication configuration.
