import { z } from "zod";
import { ConfigError } from "@/server/ai/config";
import { QuotaError } from "@/server/ai/errors";
import { embedDocuments, embedQuery } from "@/server/ai/gemini";
import { quotaResponse, readGuarded, userKey } from "@/server/guard";

export const maxDuration = 60;

const Body = z.object({
  task: z.enum(["document", "query"]),
  texts: z.array(z.string().min(1).max(8000)).min(1).max(16),
});

/** Stateless: turns texts into embeddings with the server's Gemini key. Stores and logs nothing about the texts. */
export async function POST(request: Request) {
  const raw = await readGuarded(request, "embed", 400);
  if (raw instanceof Response) return raw;
  const body = Body.safeParse(raw);
  if (!body.success) return Response.json({ error: "Bad request" }, { status: 400 });
  const key = userKey(request);
  if (key === null) return Response.json({ error: "That does not look like a Gemini API key." }, { status: 400 });

  try {
    const vectors =
      body.data.task === "query" ? [await embedQuery(body.data.texts[0], key)] : await embedDocuments(body.data.texts, key);
    return Response.json({ vectors });
  } catch (e) {
    if (e instanceof QuotaError) return quotaResponse(e.ownKey);
    if (e instanceof ConfigError) {
      console.error("[embed] not configured:", e.message); // names the missing variable, never a value
      return Response.json({ error: "AI is not set up on this server." }, { status: 503 });
    }
    // Name and HTTP status only. Messages can contain document text.
    console.error("[embed] failed:", e instanceof Error ? e.name : "unknown", (e as { status?: number }).status ?? "");
    return Response.json({ error: "Embedding failed. Try again." }, { status: 500 });
  }
}
