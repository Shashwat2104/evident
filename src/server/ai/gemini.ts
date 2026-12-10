import { ApiError, GoogleGenAI } from "@google/genai";
import { EMBED_DIM, requireEnv } from "./config";
import { QuotaError } from "./errors";

// Keys and model names come from the environment. The key never leaves the server.
let client: GoogleGenAI | undefined;
function getClient(): GoogleGenAI {
  // A timeout keeps one stuck call from using up the whole serverless time limit.
  return (client ??= new GoogleGenAI({ apiKey: requireEnv("GEMINI_API_KEY"), httpOptions: { timeout: 60_000 } }));
}

/** Rate limit or daily quota (HTTP 429) becomes QuotaError. Everything else is passed on unchanged. */
function mapError(e: unknown): unknown {
  if (e instanceof ApiError && (e.status === 429 || /RESOURCE_EXHAUSTED/i.test(e.message))) {
    return new QuotaError("The AI quota is used up for now.");
  }
  return e;
}

async function embed(texts: string[], taskType: "RETRIEVAL_DOCUMENT" | "RETRIEVAL_QUERY"): Promise<number[][]> {
  const model = requireEnv("GEMINI_EMBED_MODEL");
  let response;
  try {
    response = await getClient().models.embedContent({
      model,
      contents: texts,
      config: { taskType, outputDimensionality: EMBED_DIM },
    });
  } catch (e) {
    throw mapError(e);
  }
  const vectors = (response.embeddings ?? []).map((x) => x.values ?? []);
  if (vectors.length !== texts.length || vectors.some((v) => v.length !== EMBED_DIM)) {
    throw new Error("The embedding model returned vectors of an unexpected shape.");
  }
  return vectors;
}

/** Embeddings for document chunks. */
export const embedDocuments = (texts: string[]) => embed(texts, "RETRIEVAL_DOCUMENT");

/** Embedding for a user's question. */
export async function embedQuery(text: string): Promise<number[]> {
  return (await embed([text], "RETRIEVAL_QUERY"))[0];
}

/** Asks the answer model for JSON that matches `schema`. Returns the raw JSON text. */
export async function generateJson(system: string, prompt: string, schema: Record<string, unknown>): Promise<string> {
  const model = requireEnv("GEMINI_ANSWER_MODEL");
  let response;
  try {
    response = await getClient().models.generateContent({
      model,
      contents: prompt,
      config: {
        systemInstruction: system,
        responseMimeType: "application/json",
        responseJsonSchema: schema,
        temperature: 0,
      },
    });
  } catch (e) {
    throw mapError(e);
  }
  const text = response.text;
  if (!text) throw new Error("The answer model returned no text.");
  return text;
}

/** Tests only. */
export function resetClient(): void {
  client = undefined;
}
