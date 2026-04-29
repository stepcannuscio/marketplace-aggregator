import { describe, expect, it } from "vitest";

import {
  signMockMarketplaceWebhook,
  verifyMockMarketplaceWebhookSignature,
} from "./hmac.js";

describe("shared Node helpers", () => {
  it("signs and verifies mock marketplace webhook bodies", () => {
    const rawBody = JSON.stringify({ eventId: "evt_1" });
    const signature = signMockMarketplaceWebhook(rawBody, "secret");

    expect(verifyMockMarketplaceWebhookSignature(rawBody, signature, "secret"))
      .toBe(true);
    expect(verifyMockMarketplaceWebhookSignature(rawBody, signature, "wrong"))
      .toBe(false);
    expect(verifyMockMarketplaceWebhookSignature(rawBody, "sha1=bad", "secret"))
      .toBe(false);
  });
});
