import { render, screen, waitFor, fireEvent, act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";
import type { Listing, ListingActivity } from "@marketplace/shared";

const tokenStorageKey = "marketplace-demo-token";
const fixedUuid = "00000000-0000-4000-8000-000000000000";

const fetchMock = vi.fn<typeof fetch>();

function createMemoryStorage(): Storage {
  const values = new Map<string, string>();

  return {
    get length() {
      return values.size;
    },
    clear: vi.fn(() => values.clear()),
    getItem: vi.fn((key: string) => values.get(key) ?? null),
    key: vi.fn((index: number) => [...values.keys()][index] ?? null),
    removeItem: vi.fn((key: string) => values.delete(key)),
    setItem: vi.fn((key: string, value: string) => {
      values.set(key, String(value));
    }),
  };
}

function jsonResponse(body: unknown, status = 200) {
  return Promise.resolve(
    new Response(JSON.stringify(body), {
      status,
      headers: {
        "Content-Type": "application/json",
      },
    }),
  );
}

function apiError(message: string, status = 400) {
  return jsonResponse(
    {
      error: {
        code: "test_error",
        message,
      },
    },
    status,
  );
}

function queueJsonResponses(...responses: Array<{ body: unknown; status?: number }>) {
  for (const response of responses) {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify(response.body), {
        status: response.status ?? 200,
        headers: {
          "Content-Type": "application/json",
        },
      }),
    );
  }
}

function makeActivity(
  overrides: Partial<ListingActivity> & Pick<ListingActivity, "type">,
): ListingActivity {
  const { type, ...activityOverrides } = overrides;
  const base = {
    id: "act_1",
    eventId: "evt_1",
    listingId: "lst_1",
    occurredAt: "2026-01-02T12:00:00.000Z",
    summary: "Activity summary",
  };

  if (type === "item_sold") {
    return {
      ...base,
      type: "item_sold",
      quantitySold: 1,
      buyerUsername: "buyer-two",
      summary: "Sold 1 item",
      ...activityOverrides,
    } as ListingActivity;
  }

  return {
    ...base,
    type: "new_comment",
    commentText: "Is pickup available?",
    commenterUsername: "buyer-one",
    summary: "New comment: Is pickup available?",
    ...activityOverrides,
  } as ListingActivity;
}

function makeListing(overrides: Partial<Listing> = {}): Listing {
  return {
    id: "lst_1",
    sellerId: "demo-seller",
    title: "Desk lamp",
    description: "Adjustable task lamp",
    price: {
      amount: 42,
      currency: "USD",
    },
    quantity: 1,
    createdAt: "2026-01-02T12:00:00.000Z",
    updatedAt: "2026-01-02T12:00:00.000Z",
    publishState: "PENDING",
    recentActivity: [],
    ...overrides,
  };
}

function listResponse(listings: Listing[]) {
  return {
    listings,
  };
}

function acceptedEventResponse() {
  return {
    acceptedEvent: {
      eventId: "evt_accepted",
      listingId: "lst_1",
      type: "new_comment",
      acceptedAt: "2026-01-02T12:00:00.000Z",
    },
  };
}

function renderApp() {
  return render(<App />);
}

function fetchCall(index: number) {
  const call = fetchMock.mock.calls[index];

  if (!call) {
    throw new Error(`Expected fetch call ${index} to exist.`);
  }

  return call;
}

function fetchBody(index: number) {
  const init = fetchCall(index)[1];

  if (!init?.body || typeof init.body !== "string") {
    throw new Error(`Expected fetch call ${index} to have a JSON body.`);
  }

  return JSON.parse(init.body) as unknown;
}

async function waitForFetchCalls(count: number) {
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(count));
}

async function flushAsyncUpdates() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

beforeEach(() => {
  vi.stubGlobal("localStorage", createMemoryStorage());
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);

  const cryptoMock = Object.create(globalThis.crypto) as Crypto;
  Object.defineProperty(cryptoMock, "randomUUID", {
    value: vi.fn(() => fixedUuid as ReturnType<Crypto["randomUUID"]>),
  });
  vi.stubGlobal("crypto", cryptoMock);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("App", () => {
  it("renders the local demo shell and loads listings with the default token", async () => {
    queueJsonResponses({ body: listResponse([]) });

    renderApp();

    expect(
      screen.getByRole("heading", { name: "Marketplace Aggregator" }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Demo token")).toHaveValue("demo-token");
    expect(screen.getByRole("heading", { name: "Create listing" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Listings" })).toBeInTheDocument();

    await screen.findByText("No listings yet.");
    expect(screen.getByRole("button", { name: "Refresh" })).toBeInTheDocument();

    expect(fetchMock).toHaveBeenCalledWith("/api/listings", {
      headers: {
        Authorization: "Bearer demo-token",
      },
    });
  });

  it("uses a saved token from localStorage", async () => {
    localStorage.setItem(tokenStorageKey, "saved-token");
    queueJsonResponses({ body: listResponse([]) });

    renderApp();

    expect(screen.getByLabelText("Demo token")).toHaveValue("saved-token");
    await waitForFetchCalls(1);
    expect(fetchCall(0)[1]).toEqual({
      headers: {
        Authorization: "Bearer saved-token",
      },
    });
  });

  it("renders listing fields and both supported activity types from GET /listings", async () => {
    const listingWithActivity = makeListing({
      id: "lst_activity",
      title: "Oak desk",
      description: "Solid wood writing desk",
      price: {
        amount: 125.5,
        currency: "USD",
      },
      quantity: 3,
      publishState: "PUBLISHED",
      marketplaceListingId: "mk_123",
      recentActivity: [
        makeActivity({
          id: "act_comment",
          type: "new_comment",
          summary: "New comment: Is pickup available?",
        }),
        makeActivity({
          id: "act_sold",
          type: "item_sold",
          summary: "Sold 1 item",
        }),
      ],
    });
    const listingWithoutMarketplaceId = makeListing({
      id: "lst_pending",
      title: "Desk lamp",
      marketplaceListingId: undefined,
      recentActivity: [],
    });
    queueJsonResponses({
      body: listResponse([listingWithActivity, listingWithoutMarketplaceId]),
    });

    renderApp();

    expect(await screen.findByText("Oak desk")).toBeInTheDocument();
    expect(screen.getByText("Solid wood writing desk")).toBeInTheDocument();
    expect(screen.getByText("$125.50")).toBeInTheDocument();
    expect(screen.getByText("PUBLISHED")).toBeInTheDocument();
    expect(screen.getByText("mk_123")).toBeInTheDocument();
    expect(screen.getByText("Not assigned")).toBeInTheDocument();
    expect(screen.getByText("New comment: Is pickup available?")).toBeInTheDocument();
    expect(screen.getByText("buyer-one: Is pickup available?")).toBeInTheDocument();
    expect(screen.getByText("Sold 1 item")).toBeInTheDocument();
    expect(screen.getByText("Quantity sold: 1 to buyer-two")).toBeInTheDocument();
    expect(screen.getByText("No recent activity.")).toBeInTheDocument();
  });

  it("stores token changes and disables actions when the token is cleared", async () => {
    const user = userEvent.setup();
    queueJsonResponses({ body: listResponse([]) });

    renderApp();
    await screen.findByText("No listings yet.");

    await user.clear(screen.getByLabelText("Demo token"));

    await screen.findByText("Enter the demo token to load listings.");
    expect(localStorage.getItem(tokenStorageKey)).toBeNull();
    expect(screen.getByRole("button", { name: "Create listing" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Refresh" })).toBeDisabled();

    await user.type(screen.getByLabelText("Demo token"), "new-token");
    expect(localStorage.getItem(tokenStorageKey)).toBe("new-token");
  });

  it("displays API errors from listing reads", async () => {
    fetchMock.mockResolvedValueOnce(
      await apiError("Invalid demo token.", 401),
    );

    renderApp();

    expect(await screen.findByText("Invalid demo token.")).toBeInTheDocument();
  });

  it("creates a listing with an idempotency key and refreshes from GET /listings", async () => {
    const user = userEvent.setup();
    const createdListing = makeListing({
      title: "Validation lamp",
      description: "Created from test",
    });
    queueJsonResponses(
      { body: listResponse([]) },
      { body: { listing: createdListing }, status: 201 },
      { body: listResponse([createdListing]) },
    );

    renderApp();
    await screen.findByText("No listings yet.");

    await user.type(screen.getByLabelText("Title"), "Validation lamp");
    await user.type(screen.getByLabelText("Description"), "Created from test");
    await user.type(screen.getByLabelText("Price USD"), "42");
    await user.click(screen.getByRole("button", { name: "Create listing" }));

    await screen.findByText("Listing created.");
    expect(await screen.findByText("Validation lamp")).toBeInTheDocument();
    expect(screen.getByLabelText("Title")).toHaveValue("");
    expect(screen.getByLabelText("Description")).toHaveValue("");
    expect(screen.getByLabelText("Price USD")).toHaveValue(null);

    const createCall = fetchCall(1);
    expect(createCall[0]).toBe("/api/listings");
    expect(createCall[1]).toMatchObject({
      method: "POST",
      headers: {
        Authorization: "Bearer demo-token",
        "Content-Type": "application/json",
        "Idempotency-Key": `web-${fixedUuid}`,
      },
    });
    expect(fetchBody(1)).toEqual({
      title: "Validation lamp",
      description: "Created from test",
      price: {
        amount: 42,
        currency: "USD",
      },
      quantity: 1,
    });
    expect(fetchCall(2)[0]).toBe("/api/listings");
  });

  it("rejects a non-positive price before creating a listing", async () => {
    queueJsonResponses({ body: listResponse([]) });

    renderApp();
    await screen.findByText("No listings yet.");

    fireEvent.change(screen.getByLabelText("Title"), {
      target: { value: "Bad price listing" },
    });
    fireEvent.change(screen.getByLabelText("Description"), {
      target: { value: "Should not be created" },
    });
    fireEvent.change(screen.getByLabelText("Price USD"), {
      target: { value: "0" },
    });
    fireEvent.submit(screen.getByRole("button", { name: "Create listing" }).closest("form")!);

    expect(await screen.findByText("Price must be a positive USD amount.")).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("displays create listing API errors", async () => {
    const user = userEvent.setup();
    queueJsonResponses({ body: listResponse([]) });
    fetchMock.mockResolvedValueOnce(await apiError("Request failed validation."));

    renderApp();
    await screen.findByText("No listings yet.");

    await user.type(screen.getByLabelText("Title"), "Bad listing");
    await user.type(screen.getByLabelText("Description"), "Rejected by API");
    await user.type(screen.getByLabelText("Price USD"), "5");
    await user.click(screen.getByRole("button", { name: "Create listing" }));

    expect(await screen.findByText("Request failed validation.")).toBeInTheDocument();
  });

  it("sends item_sold mock marketplace events and refreshes listings", async () => {
    const user = userEvent.setup();
    const listing = makeListing();
    const soldListing = makeListing({
      quantity: 0,
      recentActivity: [
        makeActivity({
          type: "item_sold",
          summary: "Sold 1 item",
        }),
      ],
    });
    queueJsonResponses(
      { body: listResponse([listing]) },
      { body: acceptedEventResponse(), status: 202 },
      { body: listResponse([soldListing]) },
    );

    renderApp();
    await screen.findByText("Desk lamp");

    await user.click(screen.getByRole("button", { name: "item_sold" }));

    await screen.findByText("Mock marketplace event accepted.");
    expect(fetchCall(1)[0]).toBe("/api/mock-marketplace/events");
    expect(fetchBody(1)).toEqual({
      type: "item_sold",
      listingId: "lst_1",
      quantitySold: 1,
      buyerUsername: "buyer-one",
    });
    expect(await screen.findByText("Sold 1 item")).toBeInTheDocument();
  });

  it("sends new_comment mock marketplace events and clears the comment input", async () => {
    const user = userEvent.setup();
    const listing = makeListing();
    const commentedListing = makeListing({
      recentActivity: [
        makeActivity({
          type: "new_comment",
          summary: "New comment: Is delivery available?",
          commentText: "Is delivery available?",
        }),
      ],
    });
    queueJsonResponses(
      { body: listResponse([listing]) },
      { body: acceptedEventResponse(), status: 202 },
      { body: listResponse([commentedListing]) },
    );

    renderApp();
    await screen.findByText("Desk lamp");

    const commentInput = screen.getByLabelText("new_comment text for Desk lamp");
    await user.type(commentInput, "Is delivery available?");
    await user.click(screen.getByRole("button", { name: "new_comment" }));

    await screen.findByText("Mock marketplace event accepted.");
    expect(fetchBody(1)).toEqual({
      type: "new_comment",
      listingId: "lst_1",
      commentText: "Is delivery available?",
      commenterUsername: "buyer-one",
    });
    expect(commentInput).toHaveValue("");
    expect(await screen.findByText("New comment: Is delivery available?")).toBeInTheDocument();
  });

  it("does not send blank new_comment mock marketplace events", async () => {
    const user = userEvent.setup();
    queueJsonResponses({ body: listResponse([makeListing()]) });

    renderApp();
    await screen.findByText("Desk lamp");

    await user.click(screen.getByRole("button", { name: "new_comment" }));

    expect(await screen.findByText("Enter a comment before sending new_comment.")).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("displays mock marketplace API errors", async () => {
    const user = userEvent.setup();
    queueJsonResponses({ body: listResponse([makeListing()]) });
    fetchMock.mockResolvedValueOnce(await apiError("Listing not found.", 404));

    renderApp();
    await screen.findByText("Desk lamp");

    await user.click(screen.getByRole("button", { name: "item_sold" }));

    expect(await screen.findByText("Listing not found.")).toBeInTheDocument();
  });

  it("manually refreshes listings through GET /api/listings", async () => {
    const user = userEvent.setup();
    queueJsonResponses(
      { body: listResponse([]) },
      {
        body: listResponse([
          makeListing({
            title: "Refreshed listing",
          }),
        ]),
      },
    );

    renderApp();
    await screen.findByText("No listings yet.");

    await user.click(screen.getByRole("button", { name: "Refresh" }));

    expect(await screen.findByText("Refreshed listing")).toBeInTheDocument();
    expect(fetchCall(1)[0]).toBe("/api/listings");
  });

  it("polls every 3 seconds when a listing is pending", async () => {
    vi.useFakeTimers();
    fetchMock.mockImplementation(() => jsonResponse(listResponse([makeListing()])));

    renderApp();
    await flushAsyncUpdates();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/Polling every 3s/)).toBeInTheDocument();

    await act(async () => {
      vi.advanceTimersByTime(2_999);
      await Promise.resolve();
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await act(async () => {
      vi.advanceTimersByTime(1);
      await Promise.resolve();
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchCall(1)[0]).toBe("/api/listings");
  });

  it("polls every 10 seconds when no listings are pending", async () => {
    vi.useFakeTimers();
    fetchMock.mockImplementation(() =>
      jsonResponse(
        listResponse([
          makeListing({
            publishState: "PUBLISHED",
          }),
        ]),
      ),
    );

    renderApp();
    await flushAsyncUpdates();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/Polling every 10s/)).toBeInTheDocument();

    await act(async () => {
      vi.advanceTimersByTime(9_999);
      await Promise.resolve();
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await act(async () => {
      vi.advanceTimersByTime(1);
      await Promise.resolve();
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchCall(1)[0]).toBe("/api/listings");
  });

  it("does not fetch or poll when the saved token is empty", async () => {
    vi.useFakeTimers();
    localStorage.setItem(tokenStorageKey, "");

    renderApp();
    await flushAsyncUpdates();
    expect(screen.getByText("Enter the demo token to load listings.")).toBeInTheDocument();

    await act(async () => {
      vi.advanceTimersByTime(10_000);
      await Promise.resolve();
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
