import type { Server } from "node:http";

import { createInMemoryListingStore } from "@marketplace/local-store";
import { projectName } from "@marketplace/shared";

import { startListingsApi } from "../../listings-api/src/index.js";
import {
  publishListing,
  publishToMockMarketplace,
} from "../../marketplace-publisher/src/publish.js";
import { startWebhookReceiver } from "../../marketplace-webhook-receiver/src/index.js";
import { startMockMarketplace } from "../../mock-marketplace/src/index.js";

const demoToken = process.env.DEMO_TOKEN ?? "demo-token";
const webhookSecret =
  process.env.MOCK_MARKETPLACE_WEBHOOK_SECRET ?? "local-webhook-secret";
const listingsApiPort = Number.parseInt(process.env.LISTINGS_API_PORT ?? "4000", 10);
const mockMarketplacePort = Number.parseInt(
  process.env.MOCK_MARKETPLACE_PORT ?? "4001",
  10,
);
const webhookReceiverPort = Number.parseInt(
  process.env.WEBHOOK_RECEIVER_PORT ?? "4002",
  10,
);

const store = createInMemoryListingStore({
  sellerId: "demo-seller",
  recentActivityLimit: 10,
});

const webhookUrl = `http://localhost:${webhookReceiverPort}/webhooks/mock-marketplace`;
const publishToMockMarketplaceDelivery = publishToMockMarketplace({
  baseUrl: `http://localhost:${mockMarketplacePort}`,
  headers: {
    Authorization: `Bearer ${demoToken}`,
  },
});
const servers: Server[] = [
  startListingsApi({
    port: listingsApiPort,
    demoToken,
    store,
    afterListingCreated: async (listing) => {
      const outcome = await publishListing(listing, {
        deliver: publishToMockMarketplaceDelivery,
        idempotencyKey: `publish-${listing.id}`,
      });

      if (outcome.kind !== "published") {
        console.error("Local auto-publish failed.", outcome);
      }
    },
  }),
  startWebhookReceiver({
    port: webhookReceiverPort,
    webhookSecret,
    store,
  }),
  startMockMarketplace({
    port: mockMarketplacePort,
    demoToken,
    webhookSecret,
    webhookUrl,
  }),
];

console.log(`${projectName}:local-backend using one shared in-memory store`);

function shutdown(signal: NodeJS.Signals) {
  console.log(`${projectName}:local-backend received ${signal}, shutting down`);

  for (const server of servers) {
    server.close();
  }
}

process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
