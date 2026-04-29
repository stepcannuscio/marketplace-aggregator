import { describe, expect, it, vi } from "vitest";
import type { Listing } from "@marketplace/shared";

import { createSqsAfterListingCreated } from "./sqs.js";

function listingFixture(overrides: Partial<Listing> = {}): Listing {
  return {
    id: "lst_1",
    sellerId: "demo-seller",
    title: "Desk lamp",
    description: "A nice lamp",
    price: { amount: 42, currency: "USD" },
    quantity: 3,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    publishState: "PENDING",
    recentActivity: [],
    ...overrides,
  };
}

describe("createSqsAfterListingCreated", () => {
  it("sends a SendMessageCommand with the correct queue URL and message body", async () => {
    const send = vi.fn().mockResolvedValue({});
    const enqueue = createSqsAfterListingCreated({
      client: { send } as never,
      queueUrl: "https://sqs.us-east-1.amazonaws.com/123456789/publish-queue",
    });

    const listing = listingFixture();
    await enqueue(listing);

    expect(send).toHaveBeenCalledOnce();
    const [command] = send.mock.calls[0];
    expect(command.constructor.name).toBe("SendMessageCommand");
    expect(command.input).toEqual({
      QueueUrl: "https://sqs.us-east-1.amazonaws.com/123456789/publish-queue",
      MessageBody: JSON.stringify({
        listingId: "lst_1",
        listing,
        publishIdempotencyKey: "publish-lst_1",
      }),
    });
  });

  it("propagates rejection from the SQS client", async () => {
    const send = vi.fn().mockRejectedValue(new Error("SQS unavailable"));
    const enqueue = createSqsAfterListingCreated({
      client: { send } as never,
      queueUrl: "https://sqs.us-east-1.amazonaws.com/123456789/publish-queue",
    });

    await expect(enqueue(listingFixture())).rejects.toThrow("SQS unavailable");
  });
});
