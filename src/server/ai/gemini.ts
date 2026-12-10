import { GoogleGenAI } from "@google/genai";
import { EMBED_DIM, requireEnv } from "./config";
import { QuotaError } from "./errors";

// Keys and model names come from the environment. The key never leaves the server.
let client: GoogleGenAI | undefined;
function getClient(): GoogleGenAI {
  // A timeout keeps one stuck call from using up the whole serverless time limit.
  return (client ??= new GoogleGenAI({ apiKey: requireEnv("GEMINI_API_KEY"), httpOptions: { timeout: 60_000 } }));
}

/**
 * Rate limit or daily quota (HTTP 429) becomes QuotaError. Everything else is passed on unchanged.
 * The two SDK APIs throw different error classes (the interactions one is not exported), so check the shape.
 */
function mapError(e: unknown): unknown {
  const status = typeof e === "object" && e !== null && "status" in e ? (e as { status?: unknown }).status : undefined;
  if (status === 429 || (e instanceof Error && /RESOURCE_EXHAUSTED/i.test(e.message))) {
    return new QuotaError("The AI quota is used up for now.");
  }
  return e;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The service answers 503 when a model is busy. That is temporary, so try again twice before giving up. */
async function withRetry<T>(call: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await call();
    } catch (e) {
      const status = typeof e === "object" && e !== null && "status" in e ? (e as { status?: unknown }).status : undefined;
      if (status !== 503 || attempt >= 2) throw mapError(e);
      await sleep(1000 * (attempt + 1));
    }
  }
}

const EMBED_CONCURRENCY = 8;

/**
 * One request per text. The embedding model treats a list of texts as ONE input and returns one vector
 * (checked live), so a batch call would silently give the wrong number of vectors.
 */
async function embed(texts: string[], taskType: "RETRIEVAL_DOCUMENT" | "RETRIEVAL_QUERY"): Promise<number[][]> {
  const model = requireEnv("GEMINI_EMBED_MODEL");
  const out: number[][] = new Array(texts.length);
  let next = 0;
  const worker = async () => {
    while (next < texts.length) {
      const i = next++;
      const response = await withRetry(() =>
        getClient().models.embedContent({ model, contents: [texts[i]], config: { taskType, outputDimensionality: EMBED_DIM } }),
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
export const embedDocuments = (texts: string[]) => embed(texts, "RETRIEVAL_DOCUMENT");

/** Embedding for a user's question. */
export async function embedQuery(text: string): Promise<number[]> {
  return (await embed([text], "RETRIEVAL_QUERY"))[0];
}

/**
 * Asks the answer model for JSON that matches `schema`. Returns the raw JSON text.
 *
 * Uses the interactions API, which the chosen model is documented with. That API STORES every request and
 * response on Google's side by default, so `store: false` is required: user document text must not be kept.
 */
export async function generateJson(system: string, prompt: string, schema: Record<string, unknown>): Promise<string> {
  const model = requireEnv("GEMINI_ANSWER_MODEL");
  const interaction = await withRetry(() =>
    getClient().interactions.create({
      model,
      system_instruction: system,
      input: prompt,
      store: false,
      generation_config: { temperature: 0 },
      response_format: { type: "text", mime_type: "application/json", schema },
    }),
  );
  const text = interaction.output_text;
  if (!text) throw new Error("The answer model returned no text.");
  return text;
}

/** Tests only. */
export function resetClient(): void {
  client = undefined;
}
