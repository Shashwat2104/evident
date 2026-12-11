import { beforeEach, describe, expect, it, vi } from "vitest";
import "fake-indexeddb/auto";
import { ask, embedDocuments, processDeps } from "@/client/api";
import { NeedsKeyError, QuotaError } from "@/server/ai/errors";
import { KEY_EVENT, clearUserKey, getUserKey, looksLikeKey, setUserKey } from "@/client/user-key";

const KEY = "AQ.user-own-key-1234567890-abcdef";

beforeEach(() => {
  const data = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  });
  vi.stubGlobal("window", new EventTarget());
});

describe("user key storage", () => {
  it("saves, reads and removes the key, and trims spaces", () => {
    expect(getUserKey()).toBeNull();
    setUserKey(`  ${KEY}  `);
    expect(getUserKey()).toBe(KEY);
    clearUserKey();
    expect(getUserKey()).toBeNull();
  });

  it("accepts real-looking keys (with dots) and rejects obvious mistakes", () => {
    expect(looksLikeKey(KEY)).toBe(true);
    for (const bad of ["", "short", "has a space in it 1234567890", "x".repeat(201)]) expect(looksLikeKey(bad)).toBe(false);
  });

  it("announces a change, so waiting processing can continue", () => {
    const seen = vi.fn();
    window.addEventListener(KEY_EVENT, seen);
    setUserKey(KEY);
    clearUserKey();
    expect(seen).toHaveBeenCalledTimes(2);
  });
});

describe("requests", () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });
  const reply = (body: unknown, status = 200) => fetchMock.mockImplementation(async () => new Response(JSON.stringify(body), { status }));

  it("sends the key in a header only when the user saved one", async () => {
    reply({ vectors: [[1]] });
    await embedDocuments(["a"]);
    expect(fetchMock.mock.calls[0][1].headers).not.toHaveProperty("x-gemini-key");
    setUserKey(KEY);
    await embedDocuments(["a"]);
    expect(fetchMock.mock.calls[1][1].headers["x-gemini-key"]).toBe(KEY);
    expect(fetchMock.mock.calls[1][1].body).not.toContain(KEY); // never in the body or the URL
    expect(fetchMock.mock.calls[1][0]).toBe("/api/embed");
  });

  it("turns the server's quota answer into a QuotaError that says whose quota it was", async () => {
    reply({ quota: true, ownKey: false, error: "The project's AI quota has been used up." }, 429);
    await expect(embedDocuments(["a"])).rejects.toMatchObject({ ownKey: false, message: expect.stringMatching(/project/) });
    reply({ quota: true, ownKey: true, error: "The quota of your API key is used up for now." }, 429);
    await expect(embedDocuments(["a"])).rejects.toBeInstanceOf(QuotaError);
    await expect(embedDocuments(["a"])).rejects.toMatchObject({ ownKey: true });
  });

  it("does not treat the plain rate limit (429 without the quota flag) as a quota error", async () => {
    reply({ error: "Too many requests. Try again later." }, 429);
    const err = await embedDocuments(["a"]).catch((e) => e);
    expect(err).not.toBeInstanceOf(QuotaError);
    expect(err.message).toMatch(/Too many/);
  });

  it("turns the server's needsKey answer into a NeedsKeyError, so the screen can ask for the user's key", async () => {
    reply({ needsKey: true, error: "This app has no working AI key right now. Add your own Gemini API key to continue." }, 503);
    await expect(embedDocuments(["a"])).rejects.toBeInstanceOf(NeedsKeyError);
    const found = { passages: [], sufficient: true, bestCosine: 1, coverage: 1 };
    await expect(ask("What is the deposit?", async () => found)).rejects.toBeInstanceOf(NeedsKeyError);
  });

  it("a plain server error stays a plain error and does not ask for a key", async () => {
    reply({ error: "The AI service is busy. Try again in a minute." }, 503);
    const err = await embedDocuments(["a"]).catch((e) => e);
    expect(err).not.toBeInstanceOf(NeedsKeyError);
    expect(err.message).toMatch(/busy/);
  });

  it("ask() carries the quota error up to the screen", async () => {
    reply({ quota: true, ownKey: false, error: "The project's AI quota has been used up." }, 429);
    const found = { passages: [], sufficient: true, bestCosine: 1, coverage: 1 };
    await expect(ask("What is the deposit?", async () => found)).rejects.toBeInstanceOf(QuotaError);
  });
});

describe("processing while the quota is used up", () => {
  it("stops waiting as soon as a key is saved", async () => {
    vi.useFakeTimers();
    try {
      let woke = false;
      const waiting = processDeps(() => undefined).sleep(60_000).then(() => (woke = true));
      await vi.advanceTimersByTimeAsync(1000);
      expect(woke).toBe(false);
      setUserKey(KEY);
      await waiting;
      expect(woke).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("still waits the full time when no key arrives", async () => {
    vi.useFakeTimers();
    try {
      let woke = false;
      const waiting = processDeps(() => undefined).sleep(60_000).then(() => (woke = true));
      await vi.advanceTimersByTimeAsync(59_000);
      expect(woke).toBe(false);
      await vi.advanceTimersByTimeAsync(1_500);
      await waiting;
      expect(woke).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});
