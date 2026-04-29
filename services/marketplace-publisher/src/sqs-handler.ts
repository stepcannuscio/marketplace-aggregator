import type { Listing } from "@marketplace/shared";

import {
  publishListing,
  publishToMockMarketplace,
  type MarketplacePublishDelivery,
} from "./publish.js";

interface PublishQueueMessage {
  listingId: string;
  listing: Listing;
  publishIdempotencyKey: string;
}

interface SQSRecord {
  messageId: string;
  body: string;
}

interface SQSEvent {
  Records: SQSRecord[];
}

interface SQSBatchResponse {
  batchItemFailures: { itemIdentifier: string }[];
}

export function createMarketplacePublisherSqsHandler(options: {
  deliver: MarketplacePublishDelivery;
}) {
  return async function handleSqsEvent(
    event: SQSEvent,
  ): Promise<SQSBatchResponse> {
    const batchItemFailures: { itemIdentifier: string }[] = [];

    for (const record of event.Records) {
      let message: PublishQueueMessage;

      try {
        message = JSON.parse(record.body) as PublishQueueMessage;
      } catch {
        console.error("Unparseable SQS record — consuming as poison pill", {
          messageId: record.messageId,
        });
        continue;
      }

      const outcome = await publishListing(message.listing, {
        deliver: options.deliver,
        idempotencyKey: message.publishIdempotencyKey,
      });

      if (outcome.kind === "retryable_failure") {
        batchItemFailures.push({ itemIdentifier: record.messageId });
      } else if (outcome.kind === "failed") {
        console.error("Terminal publish failure — consuming without retry", {
          listingId: outcome.listingId,
          errorCode: outcome.errorCode,
          message: outcome.message,
        });
      }
    }

    return { batchItemFailures };
  };
}

export const marketplacePublisherLambdaHandler =
  createMarketplacePublisherSqsHandler({
    deliver: publishToMockMarketplace({
      baseUrl: process.env.MOCK_MARKETPLACE_URL ?? "http://localhost:4001",
      headers: {
        Authorization: `Bearer ${process.env.DEMO_TOKEN ?? "demo-token"}`,
      },
    }),
  });
