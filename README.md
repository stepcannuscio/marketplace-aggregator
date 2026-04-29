# Marketplace Aggregator

Project constraints and fixed build decisions live in
[PROJECT_RULES.md](PROJECT_RULES.md).

## Quick Start

Install dependencies once:

```sh
pnpm install
```

If `pnpm install` warns about ignored build scripts for `esbuild`, run
`pnpm approve-builds` and approve `esbuild`.

Start the full local demo:

```sh
pnpm dev:local
```

This starts the local services in parallel, including:

- Web UI: `http://localhost:5173`
- Listings API: `http://localhost:4000`
- Demo token: `demo-token`

Open `http://localhost:5173`, keep `demo-token` in the token field, create a
listing, and use the mock marketplace controls on the listing to trigger
`item_sold` or `new_comment`.

The web UI reads through Vite's `/api` proxy.

## Running Pieces Separately

Use these only when you want to run part of the stack by itself.

### Web UI Only

```sh
pnpm dev:web
```

This starts only Vite at `http://localhost:5173`. The UI still needs the
listings API at `http://localhost:4000` for create/list/mock-event actions.

### Listings API Only

```sh
pnpm dev:listings-api
```

This starts only the API at `http://localhost:4000` with `demo-token`.

## Build

```sh
pnpm build
```

## Automated Tests

Run all workspace tests:

```sh
pnpm test
```

Run only the web UI test suite:

```sh
pnpm --filter @marketplace/web test
```

Run the web UI tests in watch mode while editing:

```sh
pnpm --filter @marketplace/web test:watch
```

The web tests use Vitest, React Testing Library, and jsdom. They mock browser
storage, timers, and API calls, so they do not require the local API or Vite dev
server to be running.

## AWS Deploy Placeholder

The one-command deploy entrypoint is present, but AWS orchestration is still a
placeholder in this phase:

```sh
pnpm deploy:infra
```

## Test the Local Demo

Start the full stack first:

```sh
pnpm dev:local
```

### UI Smoke Test

1. Open `http://localhost:5173`.
2. Use `demo-token` in the token field.
3. Create a listing with a title, description, and USD price.
4. Confirm the listing appears with `publishState`, quantity, marketplace ID
   when present, and recent activity.
5. Use the mock marketplace panel to trigger `item_sold` and `new_comment`.
6. Confirm recent activity updates inline on the listing.

### API Smoke Test

Create a listing:

```sh
curl -i http://localhost:4000/listings \
  -X POST \
  -H 'Authorization: Bearer demo-token' \
  -H 'Idempotency-Key: test-listing-1' \
  -H 'Content-Type: application/json' \
  -d '{
    "title": "Desk lamp",
    "description": "Adjustable task lamp",
    "price": { "amount": 42, "currency": "USD" },
    "quantity": 2
  }'
```

Copy the returned `listing.id`.

The created listing should include:

- `sellerId: "demo-seller"`
- `publishState: "PENDING"`
- `recentActivity: []`

It should not include `marketplaceListingId` until a later publish step assigns
one.

Run the same command again with the same `Idempotency-Key`. The API should
return `200` with the original listing instead of creating a duplicate.

List listings:

```sh
curl -i http://localhost:4000/listings \
  -H 'Authorization: Bearer demo-token'
```

Listings are returned newest first. Each listing includes inline
`recentActivity`, so `GET /listings` contains enough data to render the main
local UI.

Add mock activity:

```sh
curl -i http://localhost:4000/mock-marketplace/events \
  -X POST \
  -H 'Authorization: Bearer demo-token' \
  -H 'Content-Type: application/json' \
  -d '{
    "type": "new_comment",
    "listingId": "LISTING_ID",
    "commentText": "Is pickup available?",
    "commenterUsername": "buyer-one"
  }'
```

Replace `LISTING_ID` with the listing id from the create response. Run
`GET /listings` again. The listing should include the new item in
`recentActivity`.

## Useful Failure Checks

### Missing Auth

```sh
curl -i http://localhost:4000/listings
```

This should return `401` because the demo token is missing.

### Unsupported Mock Event

Replace `LISTING_ID` with an existing listing id:

```sh
curl -i http://localhost:4000/mock-marketplace/events \
  -X POST \
  -H 'Authorization: Bearer demo-token' \
  -H 'Content-Type: application/json' \
  -d '{ "type": "price_change_request", "listingId": "LISTING_ID" }'
```

This should return `400` because the MVP only supports `item_sold` and
`new_comment`.
