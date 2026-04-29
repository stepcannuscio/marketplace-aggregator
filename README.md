# Marketplace Aggregator

Marketplace Aggregator is a prototype for publishing seller listings to a
mock marketplace and keeping the UI updated from marketplace webhooks. The
local demo lets you create a listing, watch it publish asynchronously, and
trigger mock marketplace activity such as sales or comments.

Project constraints and fixed build decisions live in
[PROJECT_RULES.md](PROJECT_RULES.md).

## Run Locally

Install dependencies once:

```sh
pnpm install
```

If `pnpm install` warns about ignored build scripts for `esbuild`, run
`pnpm approve-builds` and approve `esbuild`.

Start the local demo:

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

### Running Pieces Separately

Use these only when you want to run part of the stack by itself.

#### Web UI Only

```sh
pnpm dev:web
```

This starts only Vite at `http://localhost:5173`. The UI still needs the
listings API at `http://localhost:4000` for create/list actions and the mock
marketplace API at `http://localhost:4001` for mock-event actions.

#### Local Backend Only

```sh
pnpm dev:backend
```

This starts the listings API, mock marketplace API, and webhook receiver without
Vite.

## AWS Deploy

Configure AWS credentials, then bootstrap CDK once per account/region:

```sh
export AWS_PROFILE=your-profile
export AWS_REGION=us-west-2
pnpm --filter @marketplace/infra-cdk cdk bootstrap
```

Optional pre-flight:

```sh
pnpm --filter @marketplace/infra-cdk synth
```

Deploy:

```sh
pnpm deploy:infra
```

The deploy prints an `App URL` and `API URL`. The stack creates demo SSM
parameters at `/marketplace-aggregator/demo-token` and
`/marketplace-aggregator/webhook-secret`; rotate them in SSM for non-demo use.

Destroy:

```sh
pnpm destroy
```

The prototype stack deletes its S3 web bucket and DynamoDB table on destroy.
At the prompt scale, the deployed stack should cost pennies to well under
$1/month outside normal free-tier variance, and roughly cents for a single day.
The stack avoids NAT gateways, provisioned databases, and always-on compute.

## Tests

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

## API Usage

For local API calls, start `pnpm dev:local`, then:

```sh
export API_URL="http://localhost:4000"
export MOCK_MARKETPLACE_URL="http://localhost:4001"
export DEMO_TOKEN="demo-token"
```

For deployed API calls, use the `API URL` printed by `pnpm deploy:infra`:

```sh
export API_URL="https://replace-with-api-id.execute-api.us-west-2.amazonaws.com"
export API_URL="${API_URL%/}"
export MOCK_MARKETPLACE_URL="$API_URL"
export DEMO_TOKEN="demo-token"
```

Create a listing:

```sh
curl -i "$API_URL/listings" \
  -X POST \
  -H "Authorization: Bearer $DEMO_TOKEN" \
  -H 'Idempotency-Key: test-listing-1' \
  -H 'Content-Type: application/json' \
  -d '{
    "title": "Desk lamp",
    "description": "Adjustable task lamp",
    "price": { "amount": 42, "currency": "USD" },
    "quantity": 2
  }'
```

List listings:

```sh
curl -i "$API_URL/listings" \
  -H "Authorization: Bearer $DEMO_TOKEN"
```

The created listing starts as `PENDING`. After the async publish step completes,
`GET /listings` shows it as `PUBLISHED` with a `marketplaceListingId`.

Add mock activity:

```sh
curl -i "$MOCK_MARKETPLACE_URL/mock-marketplace/events" \
  -X POST \
  -H "Authorization: Bearer $DEMO_TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{
    "type": "new_comment",
    "listingId": "LISTING_ID",
    "commentText": "Is pickup available?",
    "commenterUsername": "buyer-one"
  }'
```

Replace `LISTING_ID` with the listing id from the create response. Run
`GET /listings` again to see the event in `recentActivity`.
