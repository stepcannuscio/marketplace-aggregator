# Project Rules

This file is the durable source of truth for fixed project constraints and
agent handoff context.

## Product Shape

- Build from scratch with a local-first workflow.
- The prototype targets a single mocked marketplace: `mock-marketplace`.
- The evaluator path is: create listing -> async outbound send -> signed
  webhook -> updated listing read model.
- The MVP UI is intentionally plain and browser-driven.

## Fixed Stack

- `pnpm` monorepo with TypeScript.
- React + Vite frontend.
- Shared contracts package for request, response, and event types.
- AWS deploy stack: API Gateway, Lambda, DynamoDB, SQS + DLQ, S3 + CloudFront,
  and SSM.

## Service Names

- `listings-api`
- `mock-marketplace`
- `marketplace-publisher`
- `marketplace-webhook-receiver`

Keep these implementation identifiers stable for this prototype handoff. In
docs, describe their responsibilities specifically: async mock marketplace
publish worker and mock marketplace webhook receiver.

## MVP Scope

- Single read endpoint for the app: `GET /listings`.
- Poll `GET /listings` in the MVP UI instead of adding a separate activity read
  endpoint.
- `GET /listings` should include enough inline activity data to render the main
  screen.
- Supported mock marketplace events are only:
  - `item_sold`
  - `new_comment`

## API Surface

- MVP write endpoint: `POST /listings`
- MVP read endpoint: `GET /listings`
- Mock event trigger endpoint: `POST /mock-marketplace/events`
- Signed webhook endpoint: `POST /webhooks/mock-marketplace`
- Do not add other public endpoints in MVP unless these rules are updated.

## Read Model

- `GET /listings` must return all data needed to render the main screen.
- Each listing should include:
  - listing fields
  - `publishState`
  - `marketplaceListingId?`
  - inline recent activity or most recent activity

## Explicit Non-Goals

- No publish fan-out topic in the MVP flow.
- No scheduled recovery job in MVP.
- No separate activity endpoint in MVP.
- No mock marketplace events beyond sold/comment in MVP.
- No multi-marketplace targeting in the create-listing flow.

## Safety Requirements

- `POST /listings` requires `Idempotency-Key`.
- Outbound listing send behavior must be duplicate-safe.
- Mock marketplace webhooks must use HMAC signing and verification.
- Secrets must not be committed; local development may use env vars, and AWS
  deploys must use SSM.

## Developer Experience

- Keep a one-command AWS deploy path via `node scripts/deploy.mjs`.
- Keep a simple local manual testing path that does not require AWS deployment.
- Prefer deliberate simplicity over premature optimization.

## Local vs AWS

- Local mode is the first-class development path.
- Local mode should preserve the same HTTP contract as AWS mode.
- Local mode may use in-memory persistence and env-based secrets.
- AWS mode is the credibility and deployment path, not the default development
  loop.

## Testing Expectations

- Prefer tests around contracts and critical flow safety over broad coverage.
- Minimum critical cases:
  - idempotent listing creation
  - async `PENDING` -> `PUBLISHED`
  - retryable vs non-retryable send outcomes
  - invalid webhook signature rejected
  - duplicate webhook ignored

## Documentation Rules

- `README.md` should prioritize the shortest local path first, then the AWS
  deploy path.
- `APPROACH.md` should explain why the MVP uses a single polling read endpoint
  and document incremental activity reads as a later optimization.
