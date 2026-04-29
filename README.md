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
- Mock marketplace API: `http://localhost:4001`
- Webhook receiver: `http://localhost:4002`
- Demo token: `demo-token`

Open `http://localhost:5173`, keep `demo-token` in the token field, create a
listing, and wait briefly for polling to show it as published. Use the mock
marketplace controls on the listing to trigger `item_sold` or `new_comment`.

The web UI reads through Vite's `/api` proxy. Listing routes proxy to port
`4000`; mock marketplace routes proxy to port `4001`. The local backend runner
starts the listings API, mock marketplace API, and webhook receiver in one Node
process. The listings API and webhook receiver share the same in-memory store.

## Running Pieces Separately

Use these only when you want to run part of the stack by itself.

### Web UI Only

```sh
pnpm dev:web
```

This starts only Vite at `http://localhost:5173`. The UI still needs the
listings API at `http://localhost:4000` for create/list actions and the mock
marketplace API at `http://localhost:4001` for mock-event actions.

### Listings API Only

```sh
pnpm dev:listings-api
```

This starts only the API at `http://localhost:4000` with `demo-token`.

### Local Backend Only

```sh
pnpm dev:backend
```

This starts the listings API, mock marketplace API, and webhook receiver without
Vite.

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
4. Confirm the listing appears first as `PENDING`, then polling updates it to
   `PUBLISHED` with a marketplace ID.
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
one. In the full local demo, that publish step runs automatically in the
background: the local backend publishes to the mock marketplace, the mock
marketplace sends a signed `listing_published` webhook, and the shared store is
updated.

Run the same command again with the same `Idempotency-Key`. The API should
return `200` with the original listing instead of creating a duplicate.

List listings:

```sh
curl -i http://localhost:4000/listings \
  -H 'Authorization: Bearer demo-token'
```

Listings are returned newest first. Each listing includes inline
`recentActivity`, so `GET /listings` contains enough data to render the main
local UI. After the publish webhook is processed, this response should show the
listing with `publishState: "PUBLISHED"` and `marketplaceListingId`.

Exercise the standalone mock marketplace publish endpoint:

```sh
curl -i http://localhost:4001/mock-marketplace/listings \
  -X POST \
  -H 'Authorization: Bearer demo-token' \
  -H 'Idempotency-Key: publish-listing-1' \
  -H 'Content-Type: application/json' \
  -d '{
    "listingId": "LISTING_ID",
    "sellerId": "demo-seller",
    "title": "Desk lamp",
    "description": "Adjustable task lamp",
    "price": { "amount": 42, "currency": "USD" },
    "quantity": 2
  }'
```

Replace `LISTING_ID` with the listing id from the create response. The response
should include `marketplaceListingId`. This endpoint is useful for testing the
mock marketplace contract and idempotency behavior. In the full local backend,
it also sends a signed `listing_published` webhook to the webhook receiver, so
it can update the listings API read model when the receiver shares the same
in-memory store.

Add mock activity:

```sh
curl -i http://localhost:4001/mock-marketplace/events \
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

Run `GET /listings` again. The listing should include the new item in
`recentActivity`. In the local demo, the mock marketplace sends a signed webhook
to `http://localhost:4002/webhooks/mock-marketplace`, and the receiver updates
the same in-memory store used by the listings API.

## Useful Failure Checks

### Missing Auth

```sh
curl -i http://localhost:4000/listings
```

This should return `401` because the demo token is missing.

### Unsupported Mock Event

Replace `LISTING_ID` with an existing listing id:

```sh
curl -i http://localhost:4001/mock-marketplace/events \
  -X POST \
  -H 'Authorization: Bearer demo-token' \
  -H 'Content-Type: application/json' \
  -d '{ "type": "price_change_request", "listingId": "LISTING_ID" }'
```

This should return `400` because the MVP only supports `item_sold` and
`new_comment`.
