# Approach - Marketplace Aggregator Prototype

## Summary

I built the prototype as a small API-driven integration pipeline: a React/Vite app creates seller listings, `listings-api` persists them, an SQS-backed publish worker calls a separate `mock-marketplace` service asynchronously, and HMAC-signed mock marketplace webhooks update the listing read model shown by the UI. The core marketplace path stays deterministic because listing creation, publish retry, webhook verification, and duplicate handling need to be auditable, cheap, and safe. AI would fit later around the workflow for recognition, pricing, reply drafting, or value-change alerts. The implemented demo path is intentionally narrow: create listing -> async mock publish -> `GET /listings` shows published state -> trigger sold/comment event -> `GET /listings` shows recent activity.

## Architecture

```mermaid
flowchart LR
    UI[React/Vite UI] -->|POST /listings| API[API Gateway + listings-api]
    UI -->|poll GET /listings| API
    API --> D[(DynamoDB listings + activity)]
    API -->|enqueue publish| Q[SQS publish queue + DLQ]
    Q --> P[marketplace-publisher Lambda]
    P -->|POST /mock-marketplace/listings| M[mock-marketplace Lambda]
    M -->|HMAC webhook| W[marketplace-webhook-receiver Lambda]
    UI -->|manual sold/comment| M
    W --> D
```

| Service | Why |
| --- | --- |
| API Gateway HTTP API | Low-cost public HTTP surface for the four MVP routes. |
| Lambda | No idle compute for API, publish worker, mock marketplace, or webhook receiver. |
| DynamoDB on-demand | Simple pay-per-request listing and activity storage with no database floor. |
| SQS + DLQ | Async publish retries without sleeping in Lambda; failed messages remain inspectable. |
| S3 + CloudFront | Cheap static hosting for the Vite app. |
| SSM Parameter Store | Demo token and webhook secret stay out of source control. |

The read model uses only `GET /listings` in the MVP. That is a deliberate tradeoff: it keeps the API surface small, keeps frontend polling and state management simple, and is enough for the prompt's requirement to show listings plus recent activity. A separate incremental activity endpoint was considered and deferred because it adds cursor semantics and extra UI state before the prototype needs them.

## Reference Marketplace

The mock marketplace is modeled conceptually on eBay because eBay is a realistic individual-seller resale marketplace: sellers authorize with OAuth, listing state can diverge from local state, quotas/rate limits matter, sandbox and production behavior differ, and marketplace notifications should be treated as useful but not perfectly complete. In production, seller-scoped OAuth refresh tokens would live in Secrets Manager, publish workers would honor marketplace throttling and `Retry-After`, and marketplace-specific queues/concurrency would prevent one integration from starving another. The prototype only implements the parts needed to prove the integration shape: async publish, duplicate-safe delivery, signed inbound events, and normalized activity writes for `item_sold` and `new_comment`.

## Safety And Cost

`POST /listings` requires an `Idempotency-Key`; duplicate submits return the existing listing instead of creating another one. Publish work is sent through SQS with a DLQ and retryable/non-retryable outcomes, and the mock marketplace publish call uses a stable publish idempotency key. Webhooks are HMAC-SHA256 signed by the mock marketplace and verified before any activity write. Duplicate webhook event IDs are conditionally handled so repeated deliveries do not duplicate feed items. The prototype uses a shared demo bearer token as the current auth boundary; production would replace it with seller auth and derive `sellerId` from the principal. Secrets are provided by env vars locally and SSM in AWS.

At 10 sellers, 1,000 listings/month, and 10,000 events/month, the AWS cost should stay around pennies to well under $1/month outside free-tier variance, and roughly cents for a single deployed day: API Gateway/Lambda/SQS/DynamoDB traffic is tiny, S3/CloudFront hosting is low, and there are no NAT gateways, provisioned databases, or idle containers. The first cost wall is sustained read traffic from polling plus DynamoDB read/write growth; the next operational wall is marketplace throttling. At moderate scale I would tune polling, add incremental reads or push updates, and isolate concurrency/rate limits per marketplace before changing the basic architecture.

## Cut Line And Next Steps

Intentionally cut from the MVP: real eBay OAuth/API calls, multi-marketplace targeting in the create flow, photos, polished UI, full seller auth, separate activity reads, push updates, scheduled recovery jobs, and extra event types beyond sold/comment. Those cuts protect the main evaluator path and avoid implying functionality the prototype does not implement.

Next I would build:


1. **Cognito-based seller auth** with seller-scoped DynamoDB keys and authorization checks on every listing/feed read.
2. **DynamoDB Streams fan-out Lambda** to push feed updates, notifications, and analytics without making webhook ingestion slower.
3. **Second marketplace integration** by adding SNS fan-out for the first time: listing creation publishes once, each marketplace gets its own SQS queue, Publisher Lambda, and marketplace-specific `PUBLISH#` row.
4. **API Gateway WebSocket API** for real-time seller updates, keeping the `since` cursor endpoint as reconnect/backfill support.
5. **Intelligence layer** after the reliable marketplace loop: image-based product recognition, price recommendations, value-change alerts, and smart reply drafting for buyer comments.
6. **Observability** with alarms on DLQ depth, publisher error rate, webhook 401/4xx rate, and SQS `ApproximateAgeOfOldestMessage`.
