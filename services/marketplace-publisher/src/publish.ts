import type { Listing } from "@marketplace/shared";

export interface MarketplacePublishRequest {
  listing: Listing;
  idempotencyKey: string;
}

export interface MarketplacePublishDeliveryResult {
  status: number;
  marketplaceListingId?: string;
  body?: unknown;
}

export type MarketplacePublishDelivery = (
  request: MarketplacePublishRequest,
) => Promise<MarketplacePublishDeliveryResult>;

export type PublishOutcome =
  | {
      kind: "published";
      terminal: true;
      retryable: false;
      duplicate: boolean;
      listingId: string;
      marketplaceListingId: string;
      httpStatus?: number;
    }
  | {
      kind: "retryable_failure";
      terminal: false;
      retryable: true;
      duplicate: false;
      listingId: string;
      errorCode: string;
      message: string;
      httpStatus?: number;
    }
  | {
      kind: "failed";
      terminal: true;
      retryable: false;
      duplicate: false;
      listingId: string;
      errorCode: string;
      message: string;
      httpStatus?: number;
    };

export interface PublishListingOptions {
  deliver: MarketplacePublishDelivery;
  idempotencyKey?: string;
}

export interface PublishToMockMarketplaceOptions {
  endpointUrl?: string | URL;
  baseUrl?: string | URL;
  fetchImpl?: typeof fetch;
  headers?: Record<string, string>;
}

const retryableHttpStatuses = new Set([408, 409, 425, 429]);

function isRetryableStatus(status: number) {
  return status >= 500 || retryableHttpStatuses.has(status);
}

function retryableFailure(
  listingId: string,
  message: string,
  options: { errorCode: string; httpStatus?: number },
): PublishOutcome {
  return {
    kind: "retryable_failure",
    terminal: false,
    retryable: true,
    duplicate: false,
    listingId,
    errorCode: options.errorCode,
    message,
    httpStatus: options.httpStatus,
  };
}

function failed(
  listingId: string,
  message: string,
  options: { errorCode: string; httpStatus?: number },
): PublishOutcome {
  return {
    kind: "failed",
    terminal: true,
    retryable: false,
    duplicate: false,
    listingId,
    errorCode: options.errorCode,
    message,
    httpStatus: options.httpStatus,
  };
}

function extractMarketplaceListingId(body: unknown) {
  if (!body || typeof body !== "object") {
    return undefined;
  }

  const record = body as Record<string, unknown>;

  if (typeof record.marketplaceListingId === "string") {
    return record.marketplaceListingId;
  }

  if (record.listing && typeof record.listing === "object") {
    const listing = record.listing as Record<string, unknown>;

    if (typeof listing.marketplaceListingId === "string") {
      return listing.marketplaceListingId;
    }
  }

  return undefined;
}

export async function publishListing(
  listing: Listing,
  options: PublishListingOptions,
): Promise<PublishOutcome> {
  if (listing.publishState === "PUBLISHED" && listing.marketplaceListingId) {
    return {
      kind: "published",
      terminal: true,
      retryable: false,
      duplicate: true,
      listingId: listing.id,
      marketplaceListingId: listing.marketplaceListingId,
    };
  }

  try {
    const result = await options.deliver({
      listing,
      idempotencyKey: options.idempotencyKey ?? listing.id,
    });

    if (result.status >= 200 && result.status < 300) {
      const marketplaceListingId =
        result.marketplaceListingId ?? extractMarketplaceListingId(result.body);

      if (!marketplaceListingId) {
        return failed(
          listing.id,
          "Publish delivery succeeded without a marketplace listing id.",
          {
            errorCode: "missing_marketplace_listing_id",
            httpStatus: result.status,
          },
        );
      }

      return {
        kind: "published",
        terminal: true,
        retryable: false,
        duplicate: false,
        listingId: listing.id,
        marketplaceListingId,
        httpStatus: result.status,
      };
    }

    if (isRetryableStatus(result.status)) {
      return retryableFailure(
        listing.id,
        `Publish delivery returned retryable HTTP ${result.status}.`,
        {
          errorCode: "retryable_http_status",
          httpStatus: result.status,
        },
      );
    }

    return failed(
      listing.id,
      `Publish delivery returned non-retryable HTTP ${result.status}.`,
      {
        errorCode: "non_retryable_http_status",
        httpStatus: result.status,
      },
    );
  } catch (error) {
    return retryableFailure(
      listing.id,
      error instanceof Error ? error.message : "Publish delivery failed.",
      { errorCode: "delivery_error" },
    );
  }
}

export function publishToMockMarketplace(
  options: PublishToMockMarketplaceOptions,
): MarketplacePublishDelivery {
  const endpointUrl =
    options.endpointUrl ??
    new URL(
      "/mock-marketplace/listings",
      options.baseUrl ?? "http://localhost:4001",
    );

  return async ({ listing, idempotencyKey }) => {
    const response = await (options.fetchImpl ?? fetch)(
      endpointUrl.toString(),
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "idempotency-key": idempotencyKey,
          ...options.headers,
        },
        body: JSON.stringify({
          listingId: listing.id,
          sellerId: listing.sellerId,
          title: listing.title,
          description: listing.description,
          price: listing.price,
          quantity: listing.quantity,
        }),
      },
    );
    const text = await response.text();
    const body =
      text.trim().length > 0 ? (JSON.parse(text) as unknown) : undefined;

    return {
      status: response.status,
      marketplaceListingId: extractMarketplaceListingId(body),
      body,
    };
  };
}
