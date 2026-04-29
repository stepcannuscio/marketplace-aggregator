import { SendMessageCommand, SQSClient } from "@aws-sdk/client-sqs";

import type { Listing } from "@marketplace/shared";

interface PublishQueueMessage {
  listingId: string;
  listing: Listing;
  publishIdempotencyKey: string;
}

export function createSqsAfterListingCreated(options: {
  client: SQSClient;
  queueUrl: string;
}) {
  return async function enqueuePublish(listing: Listing): Promise<void> {
    const message: PublishQueueMessage = {
      listingId: listing.id,
      listing,
      publishIdempotencyKey: `publish-${listing.id}`,
    };

    await options.client.send(
      new SendMessageCommand({
        QueueUrl: options.queueUrl,
        MessageBody: JSON.stringify(message),
      }),
    );
  };
}
