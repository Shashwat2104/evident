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
import { ConfigError, EMBED_DIM } from "@/server/ai/config";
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
  it("asks for document embeddings of the right size and returns them in order", async () => {
    embedContent.mockResolvedValue({ embeddings: [vec(), vec()] });
    const out = await embedDocuments(["a", "b"]);
    expect(out).toHaveLength(2);
    expect(embedContent).toHaveBeenCalledWith({
      model: "embed-model-x",
      contents: ["a", "b"],
      config: { taskType: "RETRIEVAL_DOCUMENT", outputDimensionality: EMBED_DIM },
    });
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
    embedContent.mockResolvedValue({ embeddings: [vec()] });
    await expect(embedDocuments(["a", "b"])).rejects.toThrow(/unexpected shape/);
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
  it("sends the system rules, the schema and zero temperature, and returns the text", async () => {
    generateContent.mockResolvedValue({ text: '{"ok":true}' });
    const schema = { type: "object" };
    expect(await generateJson("rules", "question", schema)).toBe('{"ok":true}');
    expect(generateContent).toHaveBeenCalledWith({
      model: "answer-model-x",
      contents: "question",
      config: { systemInstruction: "rules", responseMimeType: "application/json", responseJsonSchema: schema, temperature: 0 },
    });
  });

  it("maps quota errors and rejects empty answers", async () => {
    generateContent.mockRejectedValue(new ApiError({ message: "quota", status: 429 }));
    await expect(generateJson("s", "p", {})).rejects.toBeInstanceOf(QuotaError);
    generateContent.mockResolvedValue({ text: "" });
    await expect(generateJson("s", "p", {})).rejects.toThrow(/no text/);
  });
});
