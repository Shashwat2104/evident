import { GoogleGenAI } from "@google/genai";
import { DEFAULT_ANSWER_MODEL, DEFAULT_EMBED_MODEL, EMBED_DIM, modelFromEnv, requireEnv } from "./config";
import { QuotaError } from "./errors";

// The project key and the model names come from the environment. The project key never leaves the server.
// A user may bring their own key (`apiKey`). It is used for that one call only: never cached, stored or logged.
let client: GoogleGenAI | undefined;
function getClient(apiKey?: string): GoogleGenAI {
  // A timeout keeps one stuck call from using up the whole serverless time limit.
  const httpOptions = { timeout: 60_000 };
  if (apiKey) return new GoogleGenAI({ apiKey, httpOptions });
  return (client ??= new GoogleGenAI({ apiKey: requireEnv("GEMINI_API_KEY"), httpOptions }));
}

/**
 * Rate limit or daily quota (HTTP 429) becomes QuotaError. Everything else is passed on unchanged.
 * The two SDK APIs throw different error classes (the interactions one is not exported), so check the shape.
 */
function mapError(e: unknown, ownKey: boolean): unknown {
  const status = typeof e === "object" && e !== null && "status" in e ? (e as { status?: unknown }).status : undefined;
  if (status === 429 || (e instanceof Error && /RESOURCE_EXHAUSTED/i.test(e.message))) {
    return new QuotaError("The AI quota is used up for now.", ownKey);
  }
  return e;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The service answers 503 when a model is busy. That is temporary, so try again twice before giving up. */
async function withRetry<T>(call: () => Promise<T>, ownKey: boolean): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await call();
    } catch (e) {
      const status = typeof e === "object" && e !== null && "status" in e ? (e as { status?: unknown }).status : undefined;
      if (status !== 503 || attempt >= 2) throw mapError(e, ownKey);
      await sleep(1000 * (attempt + 1));
    }
  }
}

const EMBED_CONCURRENCY = 8;

/**
 * One request per text. The embedding model treats a list of texts as ONE input and returns one vector
 * (checked live), so a batch call would silently give the wrong number of vectors.
 */
async function embed(texts: string[], taskType: "RETRIEVAL_DOCUMENT" | "RETRIEVAL_QUERY", apiKey?: string): Promise<number[][]> {
  const model = modelFromEnv("GEMINI_EMBED_MODEL", DEFAULT_EMBED_MODEL);
  const out: number[][] = new Array(texts.length);
  let next = 0;
  const worker = async () => {
    while (next < texts.length) {
      const i = next++;
      const response = await withRetry(() =>
        getClient(apiKey).models.embedContent({ model, contents: [texts[i]], config: { taskType, outputDimensionality: EMBED_DIM } }),
        Boolean(apiKey),
      );
      const values = response.embeddings?.length === 1 ? (response.embeddings[0].values ?? []) : [];
      if (values.length !== EMBED_DIM) throw new Error("The embedding model returned vectors of an unexpected shape.");
      out[i] = values;
    }
  };
  await Promise.all(Array.from({ length: Math.min(EMBED_CONCURRENCY, texts.length) }, worker));
  return out;
}

/** Embeddings for document chunks. */
export const embedDocuments = (texts: string[], apiKey?: string) => embed(texts, "RETRIEVAL_DOCUMENT", apiKey);

/** Embedding for a user's question. */
export async function embedQuery(text: string, apiKey?: string): Promise<number[]> {
  return (await embed([text], "RETRIEVAL_QUERY", apiKey))[0];
}

/**
 * Asks the answer model for JSON that matches `schema`. Returns the raw JSON text.
 *
 * Uses generateContent, which does not keep requests. (The interactions API keeps them by default and, checked
 * live, failed with the chosen model: "TypeError: unusable".)
 */
export async function generateJson(system: string, prompt: string, schema: Record<string, unknown>, apiKey?: string): Promise<string> {
  const model = modelFromEnv("GEMINI_ANSWER_MODEL", DEFAULT_ANSWER_MODEL);
  const response = await withRetry(() =>
    getClient(apiKey).models.generateContent({
      model,
      contents: prompt,
      config: { systemInstruction: system, temperature: 0, responseMimeType: "application/json", responseJsonSchema: schema },
    }),
    Boolean(apiKey),
  );
  const text = response.text;
  if (!text) throw new Error("The answer model returned no text.");
  return text;
}

/** Tests only. */
export function resetClient(): void {
  client = undefined;
}
