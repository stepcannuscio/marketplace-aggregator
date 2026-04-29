import { createHmac, timingSafeEqual } from "node:crypto";

export function signMockMarketplaceWebhook(
  rawBody: string | Uint8Array,
  secret: string,
) {
  return `sha256=${createHmac("sha256", secret).update(rawBody).digest("hex")}`;
}

export function verifyMockMarketplaceWebhookSignature(
  rawBody: string | Uint8Array,
  signatureHeader: string | undefined,
  secret: string,
) {
  if (!signatureHeader?.startsWith("sha256=")) {
    return false;
  }

  const expected = Buffer.from(
    signMockMarketplaceWebhook(rawBody, secret),
    "utf8",
  );
  const received = Buffer.from(signatureHeader, "utf8");

  return (
    expected.length === received.length && timingSafeEqual(expected, received)
  );
}
