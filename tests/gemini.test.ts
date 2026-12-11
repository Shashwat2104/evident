import { beforeEach, describe, expect, it, vi } from "vitest";

const embedContent = vi.fn();
const generateContent = vi.fn();
const ctor = vi.fn();

vi.mock("@google/genai", () => {
  class ApiError extends Error {
    status: number;
    constructor(o: { message: string; status: number }) {
      super(o.message);
      this.status = o.status;
    }
  }
  class GoogleGenAI {
    models = { embedContent, generateContent };
    constructor(o: unknown) {
      ctor(o);
    }
  }
  return { ApiError, GoogleGenAI };
});

import { ApiError } from "@google/genai";
import { ConfigError, DEFAULT_ANSWER_MODEL, DEFAULT_EMBED_MODEL, EMBED_DIM } from "@/server/ai/config";
import { QuotaError } from "@/server/ai/errors";
import { embedDocuments, embedQuery, generateJson, resetClient } from "@/server/ai/gemini";

const vec = () => ({ values: new Array(EMBED_DIM).fill(0.1) });

beforeEach(() => {
  embedContent.mockReset();
  generateContent.mockReset();
  ctor.mockReset();
  resetClient();
  process.env.GEMINI_API_KEY = "test-key";
  process.env.GEMINI_EMBED_MODEL = "embed-model-x";
  process.env.GEMINI_ANSWER_MODEL = "answer-model-x";
});

describe("embeddings", () => {
  it("sends one request per text and returns the vectors in input order", async () => {
    embedContent.mockImplementation(async ({ contents }: { contents: string[] }) => ({
      embeddings: [{ values: new Array(EMBED_DIM).fill(contents[0] === "a" ? 1 : 2) }],
    }));
    const out = await embedDocuments(["a", "b", "a"]);
    expect(out.map((v) => v[0])).toEqual([1, 2, 1]);
    expect(embedContent).toHaveBeenCalledTimes(3);
    expect(embedContent).toHaveBeenCalledWith({
      model: "embed-model-x",
      contents: ["a"],
      config: { taskType: "RETRIEVAL_DOCUMENT", outputDimensionality: EMBED_DIM },
    });
  });

  it("retries a busy (503) model, then gives up after two retries", async () => {
    vi.useFakeTimers();
    try {
      const busy = Object.assign(new Error("busy"), { status: 503 });
      embedContent.mockRejectedValueOnce(busy).mockResolvedValueOnce({ embeddings: [vec()] });
      const p = embedQuery("q");
      await vi.advanceTimersByTimeAsync(1000);
      await expect(p).resolves.toHaveLength(EMBED_DIM);
      embedContent.mockReset();
      embedContent.mockRejectedValue(busy);
      const q = embedQuery("q").catch((e) => e);
      await vi.advanceTimersByTimeAsync(3000);
      expect(await q).toBe(busy);
      expect(embedContent).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it("uses the query task type for questions", async () => {
    embedContent.mockResolvedValue({ embeddings: [vec()] });
    await embedQuery("what is the rent?");
    expect(embedContent.mock.calls[0][0].config.taskType).toBe("RETRIEVAL_QUERY");
  });

  it("turns a 429 into QuotaError", async () => {
    embedContent.mockRejectedValue(new ApiError({ message: "slow down", status: 429 }));
    await expect(embedDocuments(["a"])).rejects.toBeInstanceOf(QuotaError);
  });

  it("recognises RESOURCE_EXHAUSTED messages as quota too", async () => {
    embedContent.mockRejectedValue(new ApiError({ message: "RESOURCE_EXHAUSTED: daily limit", status: 400 }));
    await expect(embedDocuments(["a"])).rejects.toBeInstanceOf(QuotaError);
  });

  it("passes other errors on unchanged", async () => {
    const boom = new ApiError({ message: "bad request", status: 400 });
    embedContent.mockRejectedValue(boom);
    await expect(embedDocuments(["a"])).rejects.toBe(boom);
  });

  it("rejects a response with the wrong number or size of vectors", async () => {
    embedContent.mockResolvedValue({ embeddings: [vec(), vec()] });
    await expect(embedDocuments(["a"])).rejects.toThrow(/unexpected shape/);
    embedContent.mockResolvedValue({ embeddings: [{ values: [1, 2, 3] }] });
    await expect(embedDocuments(["a"])).rejects.toThrow(/unexpected shape/);
  });

  it("fails clearly when the key or model is not configured", async () => {
    delete process.env.GEMINI_API_KEY;
    await expect(embedDocuments(["a"])).rejects.toBeInstanceOf(ConfigError);
    process.env.GEMINI_API_KEY = "k";
    resetClient();
    delete process.env.GEMINI_EMBED_MODEL; // a missing model is fine: the default in code is used (see the next tests)
    embedContent.mockResolvedValue({ embeddings: [vec()] });
    await expect(embedDocuments(["a"])).resolves.toHaveLength(1);
  });

  it("sets a request timeout and sends the key only to the SDK", async () => {
    embedContent.mockResolvedValue({ embeddings: [vec()] });
    await embedDocuments(["a"]);
    expect(ctor).toHaveBeenCalledWith({ apiKey: "test-key", httpOptions: { timeout: 60_000 } });
  });
});

describe("default models", () => {
  it("uses the defaults in code when the environment names no model", async () => {
    delete process.env.GEMINI_EMBED_MODEL;
    delete process.env.GEMINI_ANSWER_MODEL;
    embedContent.mockResolvedValue({ embeddings: [vec()] });
    generateContent.mockResolvedValue({ text: "{}" });
    await embedQuery("q");
    await generateJson("s", "p", {});
    expect(embedContent.mock.calls[0][0].model).toBe(DEFAULT_EMBED_MODEL);
    expect(generateContent.mock.calls[0][0].model).toBe(DEFAULT_ANSWER_MODEL);
  });

  it("lets the environment override them, and ignores a blank value", async () => {
    embedContent.mockResolvedValue({ embeddings: [vec()] });
    await embedQuery("q");
    expect(embedContent.mock.calls[0][0].model).toBe("embed-model-x");
    process.env.GEMINI_EMBED_MODEL = "   ";
    await embedQuery("q");
    expect(embedContent.mock.calls[1][0].model).toBe(DEFAULT_EMBED_MODEL);
  });

  it("a user's key alone is enough: no project key and no model variables", async () => {
    delete process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_EMBED_MODEL;
    embedContent.mockResolvedValue({ embeddings: [vec()] });
    await expect(embedQuery("q", "user-key-aaaaaaaaaaaaaaaaaaaa")).resolves.toHaveLength(EMBED_DIM);
  });
});

describe("a user's own API key", () => {
  it("uses a separate client with that key, and does not cache it", async () => {
    embedContent.mockResolvedValue({ embeddings: [vec()] });
    await embedQuery("q", "user-key-aaaaaaaaaaaaaaaaaaaa");
    await embedQuery("q", "other-key-bbbbbbbbbbbbbbbbbbbb");
    await embedQuery("q");
    expect(ctor.mock.calls.map((c) => c[0].apiKey)).toEqual(["user-key-aaaaaaaaaaaaaaaaaaaa", "other-key-bbbbbbbbbbbbbbbbbbbb", "test-key"]);
  });

  it("works even when the project key is not configured", async () => {
    delete process.env.GEMINI_API_KEY;
    embedContent.mockResolvedValue({ embeddings: [vec()] });
    await expect(embedQuery("q", "user-key-aaaaaaaaaaaaaaaaaaaa")).resolves.toHaveLength(EMBED_DIM);
    await expect(embedQuery("q")).rejects.toBeInstanceOf(ConfigError);
  });

  it("marks a quota error as the user's own when their key was used", async () => {
    embedContent.mockRejectedValue(Object.assign(new Error("quota"), { status: 429 }));
    await expect(embedQuery("q", "user-key-aaaaaaaaaaaaaaaaaaaa")).rejects.toMatchObject({ ownKey: true });
    await expect(embedQuery("q")).rejects.toMatchObject({ ownKey: false });
    generateContent.mockRejectedValue(Object.assign(new Error("quota"), { status: 429 }));
    await expect(generateJson("s", "p", {}, "user-key-aaaaaaaaaaaaaaaaaaaa")).rejects.toMatchObject({ ownKey: true });
  });
});

describe("generateJson", () => {
  it("sends the rules, the schema and zero temperature as JSON mode, and returns the text", async () => {
    generateContent.mockResolvedValue({ text: '{"ok":true}' });
    const schema = { type: "object" };
    expect(await generateJson("rules", "question", schema)).toBe('{"ok":true}');
    expect(generateContent).toHaveBeenCalledWith({
      model: "answer-model-x",
      contents: "question",
      config: { systemInstruction: "rules", temperature: 0, responseMimeType: "application/json", responseJsonSchema: schema },
    });
  });

  it("does not use the interactions API, which keeps requests by default", async () => {
    generateContent.mockResolvedValue({ text: "{}" });
    await generateJson("s", "p", {});
    expect(Object.keys(generateContent.mock.calls[0][0])).not.toContain("store");
  });

  it("maps quota errors (any error object with status 429) and rejects empty answers", async () => {
    generateContent.mockRejectedValue(Object.assign(new Error("quota"), { status: 429 }));
    await expect(generateJson("s", "p", {})).rejects.toBeInstanceOf(QuotaError);
    generateContent.mockReset();
    generateContent.mockResolvedValue({ text: "" });
    await expect(generateJson("s", "p", {})).rejects.toThrow(/no text/);
  });

  it("passes other errors on unchanged", async () => {
    const boom = Object.assign(new Error("server error"), { status: 500 });
    generateContent.mockRejectedValue(boom);
    await expect(generateJson("s", "p", {})).rejects.toBe(boom);
  });
});
