import {
  type SubmitEvent,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from "react";
import {
  type Listing,
  type ListingActivity,
  type ListListingsResponse,
  type MockMarketplaceEventRequest,
} from "@marketplace/shared";

const tokenStorageKey = "marketplace-demo-token";
const pendingPollMs = 3_000;
const idlePollMs = 10_000;

type CreateListingForm = {
  title: string;
  description: string;
  priceUsd: string;
};

type RequestState = {
  isLoadingListings: boolean;
  isCreatingListing: boolean;
  actionListingId?: string;
  message?: string;
  error?: string;
};

function defaultToken() {
  return localStorage.getItem(tokenStorageKey) ?? "demo-token";
}

function makeIdempotencyKey() {
  return `web-${globalThis.crypto.randomUUID()}`;
}

async function parseJsonResponse<T>(response: Response): Promise<T> {
  const body = (await response.json()) as unknown;

  if (!response.ok) {
    const apiError =
      body &&
      typeof body === "object" &&
      "error" in body &&
      body.error &&
      typeof body.error === "object" &&
      "message" in body.error &&
      typeof body.error.message === "string"
        ? body.error.message
        : `Request failed with HTTP ${response.status}`;

    throw new Error(apiError);
  }

  return body as T;
}

function formatCurrency(amount: number, currency: string) {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency,
  }).format(amount);
}

function formatDateTime(value: string) {
  return new Intl.DateTimeFormat("en-US", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

function activityDetail(activity: ListingActivity) {
  if (activity.type === "item_sold") {
    const buyer = activity.buyerUsername ? ` to ${activity.buyerUsername}` : "";

    return `Quantity sold: ${activity.quantitySold}${buyer}`;
  }

  const commenter = activity.commenterUsername
    ? `${activity.commenterUsername}: `
    : "";

  return `${commenter}${activity.commentText}`;
}

export function App() {
  const [token, setToken] = useState(defaultToken);
  const [listings, setListings] = useState<Listing[]>([]);
  const [form, setForm] = useState<CreateListingForm>({
    title: "",
    description: "",
    priceUsd: "",
  });
  const [commentTextByListingId, setCommentTextByListingId] = useState<
    Record<string, string>
  >({});
  const [requestState, setRequestState] = useState<RequestState>({
    isLoadingListings: false,
    isCreatingListing: false,
  });

  const trimmedToken = token.trim();
  const hasPendingListings = useMemo(
    () => listings.some((listing) => listing.publishState === "PENDING"),
    [listings],
  );

  const updateToken = (value: string) => {
    setToken(value);

    if (value.trim()) {
      localStorage.setItem(tokenStorageKey, value);
      return;
    }

    localStorage.removeItem(tokenStorageKey);
  };

  const refreshListings = useCallback(
    async (options?: { quiet?: boolean }) => {
      if (!trimmedToken) {
        setListings([]);
        setRequestState((current) => ({
          ...current,
          isLoadingListings: false,
          error: "Enter the demo token to load listings.",
        }));
        return;
      }

      if (!options?.quiet) {
        setRequestState((current) => ({
          ...current,
          isLoadingListings: true,
          error: undefined,
        }));
      }

      try {
        const data = await fetch("/api/listings", {
          headers: {
            Authorization: `Bearer ${trimmedToken}`,
          },
        }).then((response) => parseJsonResponse<ListListingsResponse>(response));

        setListings(data.listings);
        setRequestState((current) => ({
          ...current,
          isLoadingListings: false,
          error: undefined,
        }));
      } catch (error) {
        setRequestState((current) => ({
          ...current,
          isLoadingListings: false,
          error:
            error instanceof Error
              ? error.message
              : "Unable to load listings.",
        }));
      }
    },
    [trimmedToken],
  );

  useEffect(() => {
    void refreshListings();
  }, [refreshListings]);

  useEffect(() => {
    if (!trimmedToken) {
      return undefined;
    }

    const interval = window.setInterval(() => {
      void refreshListings({ quiet: true });
    }, hasPendingListings ? pendingPollMs : idlePollMs);

    return () => window.clearInterval(interval);
  }, [hasPendingListings, refreshListings, trimmedToken]);

  const createListing = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();

    const priceAmount = Number.parseFloat(form.priceUsd);

    if (!trimmedToken) {
      setRequestState((current) => ({
        ...current,
        error: "Enter the demo token before creating a listing.",
      }));
      return;
    }

    if (!Number.isFinite(priceAmount) || priceAmount <= 0) {
      setRequestState((current) => ({
        ...current,
        error: "Price must be a positive USD amount.",
      }));
      return;
    }

    setRequestState((current) => ({
      ...current,
      isCreatingListing: true,
      message: undefined,
      error: undefined,
    }));

    try {
      await fetch("/api/listings", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${trimmedToken}`,
          "Content-Type": "application/json",
          "Idempotency-Key": makeIdempotencyKey(),
        },
        body: JSON.stringify({
          title: form.title,
          description: form.description,
          price: {
            amount: priceAmount,
            currency: "USD",
          },
          quantity: 1,
        }),
      }).then((response) => parseJsonResponse(response));

      setForm({ title: "", description: "", priceUsd: "" });
      setRequestState((current) => ({
        ...current,
        isCreatingListing: false,
        message: "Listing created.",
      }));
      await refreshListings({ quiet: true });
    } catch (error) {
      setRequestState((current) => ({
        ...current,
        isCreatingListing: false,
        error:
          error instanceof Error
            ? error.message
            : "Unable to create listing.",
      }));
    }
  };

  const sendMockEvent = async (
    listingId: string,
    eventRequest: MockMarketplaceEventRequest,
  ) => {
    if (!trimmedToken) {
      setRequestState((current) => ({
        ...current,
        error: "Enter the demo token before sending mock marketplace events.",
      }));
      return;
    }

    setRequestState((current) => ({
      ...current,
      actionListingId: listingId,
      message: undefined,
      error: undefined,
    }));

    try {
      await fetch("/api/mock-marketplace/events", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${trimmedToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(eventRequest),
      }).then((response) => parseJsonResponse(response));

      setRequestState((current) => ({
        ...current,
        actionListingId: undefined,
        message: "Mock marketplace event accepted.",
      }));
      await refreshListings({ quiet: true });
    } catch (error) {
      setRequestState((current) => ({
        ...current,
        actionListingId: undefined,
        error:
          error instanceof Error
            ? error.message
            : "Unable to send mock marketplace event.",
      }));
    }
  };

  const sendItemSold = (listing: Listing) =>
    sendMockEvent(listing.id, {
      type: "item_sold",
      listingId: listing.id,
      quantitySold: 1,
      buyerUsername: "buyer-one",
    });

  const sendComment = (listing: Listing) => {
    const commentText = commentTextByListingId[listing.id]?.trim();

    if (!commentText) {
      setRequestState((current) => ({
        ...current,
        error: "Enter a comment before sending new_comment.",
      }));
      return;
    }

    void sendMockEvent(listing.id, {
      type: "new_comment",
      listingId: listing.id,
      commentText,
      commenterUsername: "buyer-one",
    });
    setCommentTextByListingId((current) => ({
      ...current,
      [listing.id]: "",
    }));
  };

  return (
    <main className="app-shell">
      <header className="app-header">
        <div>
          <p className="eyebrow">Local marketplace demo</p>
          <h1>Marketplace Aggregator</h1>
        </div>
        <label className="token-field">
          <span>Demo token</span>
          <input
            aria-label="Demo token"
            value={token}
            onChange={(event) => updateToken(event.target.value)}
            placeholder="demo-token"
          />
        </label>
      </header>

      {(requestState.message || requestState.error) && (
        <section
          className={requestState.error ? "notice notice-error" : "notice"}
          aria-live="polite"
        >
          {requestState.error ?? requestState.message}
        </section>
      )}

      <section className="workspace">
        <form className="panel create-panel" onSubmit={createListing}>
          <div className="panel-heading">
            <h2>Create listing</h2>
            <p>Creates one local mock marketplace listing with quantity 1.</p>
          </div>
          <label>
            <span>Title</span>
            <input
              required
              value={form.title}
              onChange={(event) =>
                setForm((current) => ({
                  ...current,
                  title: event.target.value,
                }))
              }
              placeholder="Desk lamp"
            />
          </label>
          <label>
            <span>Description</span>
            <textarea
              required
              rows={4}
              value={form.description}
              onChange={(event) =>
                setForm((current) => ({
                  ...current,
                  description: event.target.value,
                }))
              }
              placeholder="Adjustable task lamp"
            />
          </label>
          <label>
            <span>Price USD</span>
            <input
              required
              min="0.01"
              step="0.01"
              type="number"
              value={form.priceUsd}
              onChange={(event) =>
                setForm((current) => ({
                  ...current,
                  priceUsd: event.target.value,
                }))
              }
              placeholder="42.00"
            />
          </label>
          <button
            type="submit"
            disabled={requestState.isCreatingListing || !trimmedToken}
          >
            {requestState.isCreatingListing ? "Creating..." : "Create listing"}
          </button>
        </form>

        <section className="panel listings-panel">
          <div className="panel-heading listings-heading">
            <div>
              <h2>Listings</h2>
              <p>
                Read from <code>GET /listings</code>. Polling{" "}
                {hasPendingListings ? "every 3s" : "every 10s"}.
              </p>
            </div>
            <button
              type="button"
              className="secondary-button"
              disabled={requestState.isLoadingListings || !trimmedToken}
              onClick={() => void refreshListings()}
            >
              {requestState.isLoadingListings ? "Loading..." : "Refresh"}
            </button>
          </div>

          {listings.length === 0 ? (
            <div className="empty-state">
              {requestState.isLoadingListings
                ? "Loading listings..."
                : "No listings yet."}
            </div>
          ) : (
            <div className="listing-list">
              {listings.map((listing) => (
                <article className="listing-card" key={listing.id}>
                  <div className="listing-main">
                    <div>
                      <div className="listing-title-row">
                        <h3>{listing.title}</h3>
                        <span
                          className={`state-pill state-${listing.publishState.toLowerCase()}`}
                        >
                          {listing.publishState}
                        </span>
                      </div>
                      <p className="description">{listing.description}</p>
                    </div>
                    <dl className="listing-meta">
                      <div>
                        <dt>Price</dt>
                        <dd>
                          {formatCurrency(
                            listing.price.amount,
                            listing.price.currency,
                          )}
                        </dd>
                      </div>
                      <div>
                        <dt>Quantity</dt>
                        <dd>{listing.quantity}</dd>
                      </div>
                      <div>
                        <dt>Marketplace ID</dt>
                        <dd>{listing.marketplaceListingId ?? "Not assigned"}</dd>
                      </div>
                      <div>
                        <dt>Updated</dt>
                        <dd>{formatDateTime(listing.updatedAt)}</dd>
                      </div>
                    </dl>
                  </div>

                  <section className="mock-panel">
                    <div>
                      <h4>Mock marketplace</h4>
                      <p>Trigger supported mock marketplace events for this listing.</p>
                    </div>
                    <div className="mock-actions">
                      <button
                        type="button"
                        className="secondary-button"
                        disabled={requestState.actionListingId === listing.id}
                        onClick={() => void sendItemSold(listing)}
                      >
                        item_sold
                      </button>
                      <input
                        aria-label={`new_comment text for ${listing.title}`}
                        value={commentTextByListingId[listing.id] ?? ""}
                        onChange={(event) =>
                          setCommentTextByListingId((current) => ({
                            ...current,
                            [listing.id]: event.target.value,
                          }))
                        }
                        placeholder="Is pickup available?"
                      />
                      <button
                        type="button"
                        className="secondary-button"
                        disabled={requestState.actionListingId === listing.id}
                        onClick={() => sendComment(listing)}
                      >
                        new_comment
                      </button>
                    </div>
                  </section>

                  <section className="activity-panel">
                    <h4>Recent activity</h4>
                    {listing.recentActivity.length === 0 ? (
                      <p className="muted">No recent activity.</p>
                    ) : (
                      <ul>
                        {listing.recentActivity.map((activity) => (
                          <li key={activity.id}>
                            <div>
                              <strong>{activity.summary}</strong>
                              <span>{activityDetail(activity)}</span>
                            </div>
                            <time dateTime={activity.occurredAt}>
                              {formatDateTime(activity.occurredAt)}
                            </time>
                          </li>
                        ))}
                      </ul>
                    )}
                  </section>
                </article>
              ))}
            </div>
          )}
        </section>
      </section>
    </main>
  );
}
