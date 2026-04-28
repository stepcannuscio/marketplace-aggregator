# Marketplace Aggregator

Project constraints and fixed build decisions live in
[PROJECT_RULES.md](PROJECT_RULES.md).

## Bootstrap

```sh
pnpm install
pnpm dev:web
pnpm build
```

If `pnpm install` warns about ignored build scripts for `esbuild`, run
`pnpm approve-builds` and approve `esbuild`.

## Test the Local API

### 1. Start the Local Stack

Run:

```sh
pnpm dev:local
```

The listings API runs at `http://localhost:4000` and uses `demo-token` by
default.

### 2. Create a Listing

Run:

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

### 3. List Listings

Run:

```sh
curl -i http://localhost:4000/listings \
  -H 'Authorization: Bearer demo-token'
```

Listings are returned newest first. Each listing includes inline
`recentActivity`, so `GET /listings` contains enough data to render the main
local UI.

### 4. Add Mock Activity

Replace `LISTING_ID` with the listing id from step 2:

```sh
curl -i http://localhost:4000/mock-ebay/events \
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
`recentActivity`.

## Useful Failure Checks

### Missing Auth

Run:

```sh
curl -i http://localhost:4000/listings
```

This should return `401` because the demo token is missing.

### Unsupported Mock Event

Replace `LISTING_ID` with an existing listing id:

```sh
curl -i http://localhost:4000/mock-ebay/events \
  -X POST \
  -H 'Authorization: Bearer demo-token' \
  -H 'Content-Type: application/json' \
  -d '{ "type": "price_change_request", "listingId": "LISTING_ID" }'
```

This should return `400` because the MVP only supports `item_sold` and
`new_comment`.
