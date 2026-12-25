# Closet Circle

Closet Circle is a full-stack peer-to-peer clothing marketplace designed to make borrowing, exchanging, and discovering clothing more sustainable.

Users can create profiles, browse and list clothing, save favorites, manage a shopping cart, complete marketplace transactions, and view buyer and seller history.

## Product Preview

[![Closet Circle marketplace homepage](documentation/closet-circle-preview.png)](https://closet-circle-self.vercel.app)

*Open the [live application](https://closet-circle-self.vercel.app) to explore the marketplace.*

## Project Links

- **Live Application:** [closet-circle-self.vercel.app](https://closet-circle-self.vercel.app)
- **Interactive Figma Prototype:** [View the Closet Circle prototype](https://www.figma.com/proto/k5AJqFEcWgS2aVGf8On20e/Closet-Circle?node-id=37-9388&starting-point-node-id=35%3A2594&t=XDBsDJr5WX6pSzP0-1)

> **Live deployment:** The Vercel frontend connects to the Railway-hosted Express API and persistent SQLite storage. Seeded browsing, Auth0 sign-in, profiles, favorites, cart, listings, checkout, and rental workflows are available in the hosted application. Checkout is a simulated marketplace workflow and does not process real payments.

## Tech Stack

### Frontend
- Next.js
- React
- TypeScript
- Tailwind CSS
- Auth0

### Backend
- Node.js
- Express.js
- SQLite
- REST APIs

## Key Features

- Authenticated user accounts and profiles
- Seller listing drafts, previews, publishing, editing, archiving, and deletion
- Validated clothing image uploads with multi-image previews
- Clothing listings and product discovery
- Trending and categorized marketplace listings
- Favorites and wishlist management
- Buyer-owned shopping carts
- Atomic checkout with availability validation and order price snapshots
- Rental booking calendar with buffer days and owner-blocked dates, full price breakdowns, and requests that expire after 24 hours
- Rental assistant that searches, checks dates and prices, and suggests an item for the shopper to approve
- Buyer order history
- Seller transaction history
- Profile management

## Architecture

Closet Circle follows a client-server architecture:

- The **Next.js frontend** is deployed on Vercel and provides the marketplace UI, Auth0 session flow, and a same-origin proxy for authenticated API requests.
- The **Node.js/Express backend** is deployed on Railway and exposes REST API endpoints for users, listings, profiles, carts, transactions, rentals, and marketplace data.
- **SQLite** stores users, listing states, categories, transactions, rental requests, favorites, and related application data on a persistent Railway volume.
- Uploaded listing images are stored alongside the database on the backend's persistent volume.
- **Auth0** provides user authentication.

## Engineering Highlights

Closet Circle is designed, built, and maintained by [Sanjana Nagwekar](https://github.com/SanjanaNagwekar). Highlights of the work include:

- **End-to-end marketplace workflows:** buyer and seller journeys spanning discovery, favorites, carts, checkout, order history, and seller transaction history.
- **Security at the API boundary:** Auth0 authentication with token issuer, audience, and signature validation, server-side ownership checks, and a same-origin proxy that keeps access tokens out of browser code.
- **Listing lifecycle management:** drafts, previews, publishing, editing, archiving, and deletion, with validated multi-image uploads.
- **Transaction integrity:** atomic checkout that revalidates price and availability, order price snapshots, and date-based rentals with seller approval and conflict prevention.
- **Production deployment:** a Vercel-hosted Next.js frontend, a containerized Express API on Railway, and persistent SQLite and upload storage with versioned migrations.
- **Automated verification:** backend test coverage for authentication, authorization, listings, carts, checkout, and rentals, plus continuous integration on every push and pull request.

## Rental Assistant

Shoppers can describe what they need, such as "a dress for a wedding on January 17, size small, under $60 total." The assistant uses the Claude API and five read-only tools to search listings, check dates, and compare total costs, then suggests one item. It cannot change anything itself: the shopper approves each suggestion, which goes through the same cart and rental routes as the rest of the site.

[How it works, how it is evaluated, and its limitations](documentation/assistant.md)

## Database Design

The application uses a relational SQLite database to model users, listings, transactions, categories, favorites, and other marketplace data.

![Closet Circle Database ERD](server/databases/closet_circle_erd.png)

## Running Locally

### Prerequisites

Make sure the following are installed:

- Node.js 22.13 or later
- npm

### 1. Clone the Repository

```bash
git clone https://github.com/SanjanaNagwekar/closet-circle.git
cd closet-circle
```

### 2. Configure Auth0

Create a local environment file for the Next.js client:

```bash
cp client/.env.example client/.env.local
```

Fill in the Auth0 values in `client/.env.local`:

```text
AUTH0_DOMAIN=your-tenant.us.auth0.com
AUTH0_CLIENT_ID=
AUTH0_CLIENT_SECRET=
AUTH0_SECRET=
AUTH0_AUDIENCE=https://api.closet-circle
AUTH0_SCOPE=openid profile email offline_access
APP_BASE_URL=http://localhost:3000
API_BASE_URL=http://127.0.0.1:8800
```

Generate a fresh session secret with:

```bash
openssl rand -hex 32
```

Use that value for `AUTH0_SECRET`. Do not commit `.env.local` or any real credentials.

For the local Auth0 application, configure:

```text
Allowed Callback URL: http://localhost:3000/api/auth/callback
Allowed Logout URL:   http://localhost:3000
```

Create an Auth0 API with `https://api.closet-circle` as its identifier. The value only needs to be a stable identifier; it does not need to be a public URL. Add a Post Login Action to place the user's email in the API access token:

```javascript
exports.onExecutePostLogin = async (event, api) => {
  api.accessToken.setCustomClaim(
    'https://closet-circle.app/email',
    event.user.email,
  );
};
```

Add the Action to the Login flow, then configure the Express API:

```bash
cp server/.env.example server/.env
```

The client and server must use the same `AUTH0_AUDIENCE`. The server validates the token issuer, audience, and signature and reads the current user's email from `AUTH0_EMAIL_CLAIM`.

The project uses Auth0's Next.js v4 middleware while preserving the existing `/api/auth/*` login, logout, and callback URLs. Access tokens stay on the Next.js server and are attached to API requests by the `/backend-api/*` route handler rather than being exposed to browser code.

`API_BASE_URL` is read by the Next.js server. Browser requests use the same-origin `/backend-api/*` proxy, so client components do not need deployment-specific API URLs.

### 3. Install and Start the Backend

In one terminal:

```bash
cd server
npm ci
npm run db:setup
npm start
```

The backend API runs at:

```text
http://localhost:8800
```

For local development with automatic restarts, use:

```bash
npm run dev
```

The backend also supports optional environment overrides:

```bash
DATABASE_PATH=./data/closet-circle.db \
UPLOADS_PATH=./data/uploads \
CLIENT_ORIGINS=http://localhost:3000 \
AUTH0_DOMAIN=your-tenant.us.auth0.com \
AUTH0_AUDIENCE=https://api.closet-circle \
PORT=8800 \
HOST=127.0.0.1 \
APP_TIMEZONE=America/Los_Angeles \
npm start
```

The rental assistant needs an `ANTHROPIC_API_KEY` in `server/.env`. Everything else works without one.

`APP_TIMEZONE` decides what "today" means for rental dates. Rate limits, `TRUST_PROXY_HOPS`, and the Litestream backup variables are described in `server/.env.example`.

For a deployed API, place `DATABASE_PATH` and `UPLOADS_PATH` on persistent storage and run a single API instance. The database uses WAL mode and a write timeout so reads can continue during normal writes. Multiple allowed origins can be supplied as a comma-separated `CLIENT_ORIGINS` value.

Database commands:

```bash
npm run db:migrate  # apply pending schema migrations
npm run db:seed     # add demo data when the database is empty
npm run db:setup    # migrate and seed an empty database
npm run db:seed:activity  # local only: add demo members, orders, and rentals in every state
npm run db:reset    # rebuild the local database from scratch
npm run db:backup   # snapshot the database and uploads to ./backups
npm run db:restore -- <snapshot-folder> --yes  # restore a snapshot (stop the API first)
```

Continuous backups use Litestream; see [documentation/backups.md](documentation/backups.md) for setup and restore steps.

The API exposes `/health` for process health and `/ready` for database and authentication readiness.

### Container deployment

The backend includes a Dockerfile for a single-instance deployment with persistent storage mounted at `/data`:

```bash
cd server
docker build -t closet-circle-api .
docker run --rm -p 8800:8800 \
  -e CLIENT_ORIGINS=http://localhost:3000 \
  -e AUTH0_DOMAIN=your-tenant.us.auth0.com \
  -e AUTH0_AUDIENCE=https://api.closet-circle \
  -v closet-circle-data:/data \
  closet-circle-api
```

For a hosted deployment, set `CLIENT_ORIGINS` to the frontend origin and attach persistent storage at `/data`.

### 4. Install and Start the Frontend

In a separate terminal:

```bash
cd client
npm ci
npm run dev
```

The frontend runs at:

```text
http://localhost:3000
```

## Verification

### Backend tests

From the `server` directory:

```bash
npm test
```

The tests verify server startup and health, public marketplace visibility, authentication and ownership boundaries, listing drafts and publishing, image validation, listing updates, cart isolation, checkout behavior, rental approvals and date conflicts, the rental assistant, archiving, deletion, and removal of legacy mutation endpoints.

### Frontend production build

From the `client` directory:

```bash
npm run build
```

Running the production build is the quickest way to catch TypeScript, Next.js, authentication-integration, or bundling issues before deployment.

## Project Documentation

Current product and engineering documentation is available in the [`documentation`](documentation/) directory:

- [Product case study](documentation/product_case_study.md)
- [Current architecture](documentation/architecture.md)
- [Current features and workflows](documentation/features.md)
- [Rental assistant](documentation/assistant.md)
- [Usability study guide](documentation/usability-study-guide.md)
- [Early design documents](documentation/archive/): initial block architecture, layer diagram, class diagram, use-case sequence diagrams, and feature notes

Database schema files and the ER diagram are available in [`server/databases`](server/databases/).

## Contributing

Closet Circle is an independently owned and maintained project and is not accepting outside contributions at this time.

## Maintainer

[Sanjana Nagwekar](https://github.com/SanjanaNagwekar)
