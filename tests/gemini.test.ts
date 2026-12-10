import { beforeEach, describe, expect, it, vi } from "vitest";

const embedContent = vi.fn();
const interactionsCreate = vi.fn();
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
    models = { embedContent };
    interactions = { create: interactionsCreate };
    constructor(o: unknown) {
      ctor(o);
    }
  }
  return { ApiError, GoogleGenAI };
});

import { ApiError } from "@google/genai";
import { ConfigError, EMBED_DIM } from "@/server/ai/config";
import { QuotaError } from "@/server/ai/errors";
import { embedDocuments, embedQuery, generateJson, resetClient } from "@/server/ai/gemini";

const vec = () => ({ values: new Array(EMBED_DIM).fill(0.1) });

beforeEach(() => {
  embedContent.mockReset();
  interactionsCreate.mockReset();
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
    delete process.env.GEMINI_EMBED_MODEL;
    await expect(embedDocuments(["a"])).rejects.toThrow("GEMINI_EMBED_MODEL is not set");
  });

  it("sets a request timeout and sends the key only to the SDK", async () => {
    embedContent.mockResolvedValue({ embeddings: [vec()] });
    await embedDocuments(["a"]);
    expect(ctor).toHaveBeenCalledWith({ apiKey: "test-key", httpOptions: { timeout: 60_000 } });
  });
});

describe("generateJson", () => {
  it("sends the rules, the schema and zero temperature, and returns the text", async () => {
    interactionsCreate.mockResolvedValue({ output_text: '{"ok":true}' });
    const schema = { type: "object" };
    expect(await generateJson("rules", "question", schema)).toBe('{"ok":true}');
    expect(interactionsCreate).toHaveBeenCalledWith({
      model: "answer-model-x",
      system_instruction: "rules",
      input: "question",
      store: false,
      generation_config: { temperature: 0 },
      response_format: { type: "text", mime_type: "application/json", schema },
    });
  });

  it("never lets Google store the user's document text", async () => {
    interactionsCreate.mockResolvedValue({ output_text: "{}" });
    await generateJson("s", "p", {});
    expect(interactionsCreate.mock.calls[0][0].store).toBe(false);
  });

  it("maps quota errors (any error object with status 429) and rejects empty answers", async () => {
    interactionsCreate.mockRejectedValue(Object.assign(new Error("quota"), { status: 429 }));
    await expect(generateJson("s", "p", {})).rejects.toBeInstanceOf(QuotaError);
    interactionsCreate.mockResolvedValue({ output_text: "" });
    await expect(generateJson("s", "p", {})).rejects.toThrow(/no text/);
  });

  it("passes other errors on unchanged", async () => {
    const boom = Object.assign(new Error("server error"), { status: 500 });
    interactionsCreate.mockRejectedValue(boom);
    await expect(generateJson("s", "p", {})).rejects.toBe(boom);
  });
});
