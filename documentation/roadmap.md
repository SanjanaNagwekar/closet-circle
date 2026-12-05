# Closet Circle Roadmap

This roadmap takes Closet Circle from a working demo to an app that can be shared with friends and the local community. Each phase is meant to be completed in its own working session, in order. Each phase lists its goal, what it depends on, its scope, the tests it needs, and what "done" means.

The rules users agree to are in [policies.md](policies.md). Each phase notes which policies it puts into practice.

## Product direction

- **Core idea:** rent clothes from people nearby and from friends, and buy and sell pre-loved items.
- **Rentals work like Airbnb:** pick a start and end date on a calendar that shows unavailable dates, then send a request that the owner accepts or declines.
- **Offers work like Depop:** a renter or buyer can offer a different price, and the owner can accept, decline, or counter.
- **Rentals are local only,** with in-person pickup and drop-off. Purchases can be picked up or shipped.
- **Owners control who sees each listing,** separately for renting and selling: public, friends only, or off.
- **Payments happen directly between users during the beta.** The app records agreed amounts and "marked paid" status.

## Rules for every phase

1. **Authorization lives on the server.** Every route that reads or changes a listing, request, offer, or order uses the shared access policy introduced in Phase 1. The UI hiding something is never the only protection.
2. **Dates are calendar dates.** Rental dates are stored as `YYYY-MM-DD`. "Today" is calculated in the app's timezone, never with `toISOString()` in UTC.
3. **State changes are transactional and explicit.** Each status change runs inside one `BEGIN IMMEDIATE` transaction and must be an allowed transition in that feature's state machine.
4. **Every schema change is a numbered migration** in `server/database/migrations/`, with backfills for existing data.
5. **Every new rule has tests** in `server/test/`. CI must pass before a phase is done.
6. **No emails or identifiers leak.** Users are referenced by `public_id`; another user's email address is never returned.
7. **Large components get split up** as their areas are rebuilt (`ProfilePage.tsx`, `ExplorePage.tsx`).

## Phases at a glance

| Phase | Focus | Estimate |
| --- | --- | --- |
| [0](#phase-0-foundation-fixes) | Foundation fixes and shared UI building blocks | 2–3 days |
| [1](#phase-1-listings-friends-visibility-and-item-page) | Listing data, mutual friends, visibility, item page | ~2 weeks |
| [2](#phase-2-booking-calendar-and-rental-requests) | Booking calendar and rental requests | ~1 week |
| [3](#phase-3-offers-purchases-and-handoffs) | Offers, purchases, and pickup and return | ~1.5 weeks |
| [4](#phase-4-messaging-and-notifications) | Messaging and notifications | ~1 week |
| [5](#phase-5-neighborhood-invites-and-circles) | Neighborhood, invites, and circles | ~1.5 weeks |
| [6](#phase-6-easy-listing) | Easy listing and AI autofill | ~1 week |
| [7](#phase-7-trust-policies-and-launch-readiness) | Trust, policies, and launch readiness | ~1.5 weeks |
| [8](#phase-8-after-launch) | After launch | Ongoing |

Phases 0–3 produce a complete rental and offer experience. Phases 4–7 make it ready to share with real users.

---

## Phase 0: Foundation fixes

**Goal:** fix known bugs and build the shared pieces that every later phase uses.

**Depends on:** nothing.

### Backend

- **Timezone bug.** `server/routes/rentals.js` and `server/routes/cart.js` calculate "today" with `new Date().toISOString().slice(0, 10)`, which is UTC. In California that is already tomorrow by the late afternoon, so same-day requests are rejected and the approve and complete checks are off by a day. Add a shared date helper that uses an `APP_TIMEZONE` setting (default `America/Los_Angeles`), and use it everywhere.
- **Overlapping requests.** When the owner approves a rental, automatically decline other pending requests for overlapping dates in the same transaction.
- **Security middleware.** Add `helmet` and `express-rate-limit`. Use stricter limits for write and upload routes.
- **Request validation.** Add `zod` and use it on every route that this phase or later phases change.
- **Backups.** Set up continuous SQLite backups (for example, Litestream to S3 or R2) and document how to restore.

### Frontend

- Next.js `loading.tsx`, `error.tsx`, and `not-found.tsx`.
- Shared components:
  - Toast notifications
  - Confirm dialog
  - Accessible modal and mobile bottom sheet
  - Loading skeletons
  - Empty states
  - Status badges
- A mobile bottom tab bar: Explore, Requests, Sell, Favorites, Profile.

### Tests

- Date helper at the timezone boundary (late evening Pacific time).
- Approving a request declines overlapping pending requests.
- Rate limiting returns `429`.

### Done when

- [x] The date bug is fixed and covered by tests.
- [x] Overlapping pending requests are declined on approval.
- [ ] Backups run and a restore has been tested once. *Snapshot backup and restore are built and tested (`server/test/backup.test.js`). Litestream config, image, and entrypoint are ready; it starts once a bucket and Railway variables are set up and a restore is tested ([backups.md](backups.md#one-time-setup-you-need-to-do-this)).*
- [x] Shared UI components are used by at least the existing cart and rental pages.
- [ ] CI is green. *Every CI step passes locally: server `npm ci`, audit (0 vulnerabilities), and tests; client audit and build. The pre-existing `tar` advisory is fixed by overriding `tar` to 8 in `server/package.json` (`sqlite3` 6.0.1 still asks for 7; its install and source-unpack steps were checked with 8). Check this off once the GitHub Actions run passes.*

---

## Phase 1: Listings, friends, visibility, and item page

**Goal:** give listings a complete data model, replace one-way follows with mutual friends, let owners choose who sees each listing, and give every item a page that can be shared.

**Depends on:** Phase 0.

**Policies covered:** [Who can see your listing](policies.md#who-can-see-your-listing), [Listing standards](policies.md#listing-standards), [Prohibited items](policies.md#3-prohibited-items).

### Data model (migration)

Add to `Post`:

| Field | Purpose |
| --- | --- |
| `sale_price` | Price to buy |
| `rent_price_per_day` | Daily rental price |
| `retail_value` | Used for price suggestions and the damage or loss cap |
| `deposit_amount` | Optional refundable deposit |
| `cleaning_fee` | Optional cleaning fee per rental |
| `min_rental_days`, `max_rental_days` | Rental length limits (default 2 and 14; 2 is also the app-wide minimum, so there is a day for pickup and a day for return) |
| `buffer_days` | Unavailable days after each rental for cleaning |
| `rent_visibility` | `public`, `friends`, or `off` |
| `sale_visibility` | `public`, `friends`, or `off` |
| `sale_local_pickup`, `sale_ships` | How a sale can be fulfilled |
| `measurements` | JSON, for example chest, waist, length, inseam |
| `fit_notes` | Owner's height, usual size, and how it fits |

- Backfill from the current `price`, `bflag`, and `sflag` columns. Existing rental-only listings get `rent_price_per_day = price`. Then remove all code that reads `bflag`, `sflag`, and `price`.
- Add a `Friend_Request` table (sender, recipient, status, timestamps) and make friendships mutual.
- Existing one-way follows become pending friend requests. They are never converted directly into friendships.

### Access policy

Create one module (for example, `server/access-policy.js`) with functions such as `canViewListing`, `canRent`, and `canBuy`. Each takes a listing and the viewer: signed out, stranger, friend, or owner.

Use it in every place that reads or acts on listings:

- Explore and search
- Profiles and item counts
- The item page
- Favorites
- The cart
- Rental requests

Distance checks for public rentals are added in Phase 5. Until then, public rentals are visible to everyone.

### API

- `GET /api/listings/:id`: returns only the options the viewer is allowed to see. A listing the viewer may not see returns a generic `404`.
- Friend requests: send, accept, decline, cancel, remove friend, and list friends and pending requests.
- Explore moves to server-side filtering, search, and pagination with visibility applied. The browser should no longer download every listing.

### Frontend

- **Item page at `/items/[id]`:**
  - Photo gallery
  - Rent and buy prices, showing only the options the viewer has
  - Size and fit panel
  - Seller card
  - A space for the booking box (Phase 2)
- **Link previews:** use `generateMetadata` so a shared public listing shows its photo, title, and price. Private listings use a generic preview.
- The quick view on Explore links to the item page.
- **Listing editor:** fields for the new data, including two visibility controls with plain-language help ("Rent: friends only · Sell: public") and a prohibited-items confirmation.
- Listing cards show what the viewer can do, for example "Rent $8/day · Buy $45".
- Friends UI: send and accept friend requests, and a list of friends and pending requests.
- A default visibility setting for new listings.

### Tests

- A **visibility matrix:** every viewer type (signed out, stranger, friend, owner) against each rent and sale visibility combination, for the listing page, Explore, profile item counts, favorites, the cart, and rental requests.
- Friend request transitions, and checks that a one-way follow grants no access.
- Removing a friend removes access but keeps accepted rentals.
- Changing a listing to friends only declines pending requests from non-friends.
- The migration backfill.

### Done when

- [ ] "Rent to friends only, sell publicly" works from start to finish.
- [ ] Every listing has a shareable URL with a correct link preview.
- [ ] Explore is paginated on the server.
- [ ] The visibility matrix tests pass.

---

## Phase 2: Booking calendar and rental requests

**Goal:** Airbnb-style booking. Pick dates on a calendar that shows unavailable days, see the full price, and send a request from the item page.

**Depends on:** Phase 1.

**Policies covered:** [Rentals](policies.md#5-rentals), [Cancellations and no-shows](policies.md#8-cancellations-and-no-shows), and the 24-hour expiry from [Requests and offers](policies.md#4-requests-and-offers).

### Data model

- An `Owner_Blackout` table: listing, start date, end date.
- On rental requests: `expires_at`, `message`, the agreed price breakdown (daily rate, days, cleaning fee, deposit, total), `cancelled_by`, and `late_cancellation`.

### API

- `GET /api/listings/:id/availability` returns blocked date ranges: accepted and active rentals extended by buffer days, owner blackouts, and nothing at all once the item is sold. It never reveals who booked. It follows the visibility rules.
- `POST /api/listings/:id/rental-requests` takes dates, an optional message, and the price shown.
  - The server recalculates the price and checks that the dates are available, within the minimum and maximum length, not in the past, and allowed by visibility.
- Owner blackout routes: create, list, and delete.
- **Expiry:** requests expire 24 hours after creation. For now, enforce this whenever requests are read; the scheduled job runner comes in Phase 3.
- **Cancellation:** renters cancel free until 48 hours before the start date. Later cancellations set `late_cancellation`.
- **Rentals leave the cart.** The cart becomes purchase-only. A migration converts existing rental items in carts into requests or removes them.

### Frontend

- A **date range calendar**, built on the `DateRangeCalendar` component from Phase 0 (`client/app/components/ui/`), which already does click-to-select ranges and a minimum length and takes an `isDateDisabled` callback for unavailable days:
  - Blocked and buffer days are greyed out.
  - Minimum and maximum lengths are enforced.
  - It is touch-friendly.
- A **price breakdown:** days × daily rate, cleaning fee, deposit, and total.
- A **booking box** on the item page that becomes a sticky bottom bar on mobile.
- An **owner calendar** for blocking off dates and viewing bookings.
- A **Requests page** with Received and Sent tabs. It replaces the current rentals pages and shows status, an expiry countdown, and actions.

### Tests

- Availability including buffer days and blackouts.
- Minimum and maximum length and past dates.
- Two renters requesting the same dates at the same time.
- Expiry.
- Free cancellation versus late cancellation.
- The server rejects a price that does not match its own calculation.

### Done when

- [ ] A renter can pick dates on a calendar that shows unavailable days, see the total, and send a request from the item page.
- [ ] The owner can accept or decline, and can block off dates.
- [ ] Requests expire after 24 hours.

---

## Phase 3: Offers, purchases, and handoffs

**Goal:** Depop-style offers for both rentals and purchases, purchases that the seller confirms, and an in-person pickup and return flow with condition photos.

**Depends on:** Phase 2.

**Policies covered:** [Requests and offers](policies.md#4-requests-and-offers), [Late returns](policies.md#6-late-returns), [Damage, stains, and loss](policies.md#7-damage-stains-and-loss) (recording only), [Purchases](policies.md#9-purchases), [Shipping purchases](policies.md#10-shipping-purchases), [Payments during the beta](policies.md#12-payments-during-the-beta).

### Offers

- An `Offer` table:
  - listing
  - kind (rental or purchase)
  - rental request or order
  - sender and recipient
  - amount
  - status: `pending`, `accepted`, `declined`, `countered`, `expired`
  - `expires_at`
  - `replaces_offer_id`
- **Rules:**
  - Offers expire after 24 hours.
  - A counteroffer replaces the previous offer.
  - Pending offers cannot be withdrawn.
  - The suggested offer is 15% below the listed price.
  - Owners can set an automatic-accept floor.
  - An accepted amount is locked into the request or order.
- A rental offer applies to the total or the daily rate. Choose one at the start of this phase and record the decision.

### Purchases

- **Remove the instant checkout.** Buying becomes a request or an offer.
- Purchase flow: buy request or offer → seller confirms → local pickup **or** shipping → completed.
- **Shipping:** the seller adds a tracking number within 3 days. Otherwise the buyer may cancel.
- Decide whether to keep a multi-item cart or switch to per-item Buy and Offer. Per-item is recommended because each item needs the seller's confirmation. Record the decision.

### Rental handoff lifecycle

- Statuses: `requested` → `accepted` → `picked_up` → `returned` → `completed`, plus `declined`, `cancelled`, `expired`, and `no_show`.
- **Condition photos:**
  - At pickup, both the renter and the owner take photos.
  - At return, the owner takes photos.
  - The renter can decline the item at pickup if it does not match the listing.
- Late returns are detected automatically. The late fee is calculated and shown (daily rate per late day, after a 2-hour grace period) and settled directly between users.
- Deposit status: `held` or `returned`. Both sides can mark a payment as paid.

### Scheduled jobs

An in-process scheduler (for example, `node-cron`, which is safe because there is a single API instance) that runs these jobs:

- Expire requests and offers.
- Flag shipping deadlines that have passed.
- Flag late returns.
- Run automatic declines.

Each job must be safe to run more than once.

### Engineering

- A state machine module for each flow: allowed transitions, who may perform each one, and any side effects.
- Start Playwright end-to-end tests for the main paths: list → request → counter → accept → pickup → return → complete, and buy → confirm → ship → complete.

### Done when

- [ ] Offers and counteroffers work for rentals and purchases with 24-hour expiry.
- [ ] Purchases require seller confirmation and support local pickup or shipping with tracking.
- [ ] Rentals move through pickup and return with condition photos.
- [ ] Late returns are flagged with a calculated fee.
- [ ] The scheduled jobs run, and running them twice causes no harm.

---

## Phase 4: Messaging and notifications

**Goal:** renters, buyers, and owners can coordinate in the app and find out when something needs their attention.

**Depends on:** Phase 3.

**Policies covered:** [Meeting up safely](policies.md#13-meeting-up-safely).

### Messaging

- One conversation per rental request, offer, or order. Simple polling is enough.
- **Pickup address:** a private profile field shared with the other person only after a request is accepted.
- Messages can include photos.

### Notifications

- A `Notification` table, a bell icon with an unread count, and a notifications page.
- **Email** (for example, Resend) for:
  - New request or offer
  - Counteroffer
  - Accepted or declined
  - Pickup tomorrow
  - Return due today
  - Late return
  - Shipping deadline
- Notification preferences in Settings.

### Tests

- Only the two people in a conversation can read or send messages.
- The address is hidden before acceptance and visible after.
- Notifications are created for each event, once.

### Done when

- [ ] Both sides can arrange pickup in the app.
- [ ] The address is revealed only after acceptance.
- [ ] Key events send in-app and email notifications.

---

## Phase 5: Neighborhood, invites, and circles

**Goal:** make "nearby" real and make it easy to bring friends in.

**Depends on:** Phase 1 (friends and visibility). This phase can run after Phase 4.

**Policies covered:** [Rentals: local only](policies.md#local-only), [Privacy and your location](policies.md#17-privacy-and-your-location).

### Location

- A ZIP code on the profile, converted to an approximate latitude and longitude using a bundled ZIP dataset rather than an outside service. Exact addresses are never stored here.
- Distances are rounded ("about 2 miles away").
- A **pickup radius** on each rental listing (default 15 miles, between 5 and 25). The access policy now enforces it for public rentals. Friends can rent from any distance.
- A **"Near me"** filter and sort on Explore.

### Invites and circles

- **Invite links and QR codes** for adding friends.
- A **friends' closets** feed.
- **Mutual friends** shown on seller cards.
- **Circles (optional):** groups such as a dorm, club, or neighborhood with an invite link, built on the existing `Closet`, `Closet_Membership`, and `Invitation` tables. Adding circles as a visibility option also means updating policies.md.

### Tests

- The radius is enforced for public rentals and ignored for friends.
- Distances are rounded, and coordinates are never returned.
- Invite tokens are single-use or expire, and cannot be guessed.

### Done when

- [ ] Renters see only public rentals within range, plus their friends' rentals.
- [ ] Friends can be added with a link or QR code.

---

## Phase 6: Easy listing

**Goal:** listing an item from a phone takes about a minute.

**Depends on:** Phase 1. AI autofill is best done after Phase 3, so it lands in a complete product.

### Work

- A **step-by-step listing form:** photos → details → pricing and visibility → review.
- **Phone photo upload:**
  - Camera capture
  - Drag to reorder
  - Resize and convert HEIC in the browser before upload
- **Thumbnails** generated on the server (for example, with `sharp`).
- **Price suggestions** from retail value: rent at about 3–5% of retail per day, and sale price based on condition.
- **Duplicate a listing**, and drafts that save automatically.
- **AI autofill from photos:**
  - A vision model returns title, category, color, condition, and description, with a confidence score for each field.
  - Fields with low confidence are flagged for the owner to confirm.
  - Log how often owners keep or edit each AI-filled field.

### Done when

- [ ] An iPhone user can list an item from photos without errors.
- [ ] The listing form works well on a phone screen.
- [ ] Autofill acceptance is being recorded.

---

## Phase 7: Trust, policies, and launch readiness

**Goal:** everything needed before sending Closet Circle to friends and the community.

**Depends on:** Phases 1–6.

**Policies covered:** [Who can use Closet Circle](policies.md#1-who-can-use-closet-circle), [Item not as described](policies.md#11-item-not-as-described), [Reviews](policies.md#14-reviews), [Community conduct](policies.md#15-community-conduct), [Resolving problems](policies.md#16-resolving-problems), [Changes to these policies](policies.md#18-changes-to-these-policies).

### Policies and accounts

- A **Policies page** in the app, based on policies.md.
- **Policy acceptance with version tracking:** at signup, and again whenever a new version is published.
- An **18+ confirmation** at signup.
- A **Privacy Policy** page and a **support form**.
- **Account deletion** and data export.

### Trust

- **Reviews in both directions** after completion, with fit feedback (runs small, true to size, runs large).
- **Response time** on profiles.
- A **verified email** badge.
- **Value limits for new users:** high-value rentals unlock after a few completed, reviewed rentals.
- **Report a problem:**
  - Not-as-described complaints and damage claims, with photos and 48-hour response deadlines.
  - Report and block users.
  - A simple admin review page.

### Launch

- **Onboarding:** sign up → set ZIP → add friends → list first item.
- **Demo data:** flag seeded data and hide it from real users. Keep demo accounts for recruiters.
- **Monitoring:** Sentry for errors, and a PostHog funnel covering view → request → accept → complete, and listing started → published.
- **Tests:** Playwright end-to-end tests for the main paths run in CI.
- **Mobile:** a final mobile pass and an "add to home screen" app manifest.

### Done when

- [ ] A new user can sign up, accept the policies, add friends, list an item, and complete a rental with a friend from start to finish.
- [ ] Problems can be reported and reviewed.
- [ ] Errors and usage are being tracked.

---

## Phase 8: After launch

These are done after the beta has real users:

- Run the usability study in [usability-study-guide.md](usability-study-guide.md) with beta users.
- A/B test AI autofill (time to list, listing completion), plus a labeled evaluation set for autofill accuracy, cost, and latency.
- Move to Postgres and object storage. Add pgvector for semantic and visual search.
- An AI shopping assistant that uses the marketplace's own APIs and asks for confirmation before acting.
- Payments with Stripe Connect: hold at request, charge on acceptance, pay the owner after completion. Get the policies and terms reviewed before handling real money.
- Bundles and outfit rentals, saved searches, and price-drop alerts.

---

## Starting a phase in a new session

Start a new session from the repository root with:

> Work on **Phase N** of `documentation/roadmap.md` for Closet Circle. Read the roadmap's "Rules for every phase", the Phase N section, and the policies it references in `documentation/policies.md`. Look at the current code before planning. Implement the scope, add the listed tests, keep CI passing, and check off the "Done when" items in the roadmap when they are complete.
