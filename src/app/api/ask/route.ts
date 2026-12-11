import { z } from "zod";
import { ANSWER_SCHEMA, SYSTEM_PROMPT, buildPrompt } from "@/server/answer/prompt";
import { verifyAnswer } from "@/server/answer/verify";
import { ConfigError } from "@/server/ai/config";
import { QuotaError } from "@/server/ai/errors";
import { generateJson } from "@/server/ai/gemini";
import { quotaResponse, readGuarded, userKey } from "@/server/guard";

export const maxDuration = 120;

const Chunk = z.object({
  id: z.number().int(),
  page: z.number().int().positive(),
  pageEnd: z.number().int().positive(),
  text: z.string().min(1).max(8000),
  pageMap: z.array(z.tuple([z.number().int().positive(), z.number().int().nonnegative()])).min(1).max(50),
});
const Passage = z.object({
  ref: z.string().regex(/^P\d{1,2}$/),
  docId: z.string().max(100),
  docName: z.string().max(300),
  versionId: z.string().max(100),
  version: z.number().int().positive(),
  chunk: Chunk,
});
const Body = z.object({
  question: z.string().trim().min(3).max(1000),
  passages: z.array(Passage).min(1).max(10),
});

const ABSTAIN = {
  answered: false,
  message: "The documents do not contain enough evidence to answer this question.",
  claims: [],
};

/**
 * Stateless. The browser has already found the passages and decided there is enough evidence.
 * This route asks the model, then checks every citation against the passages it was given.
 */
export async function POST(request: Request) {
  const raw = await readGuarded(request, "ask", 120);
  if (raw instanceof Response) return raw;
  const body = Body.safeParse(raw);
  if (!body.success) return Response.json({ error: "Enter a question of 3 to 1000 characters." }, { status: 400 });
  const key = userKey(request);
  if (key === null) return Response.json({ error: "That does not look like a Gemini API key." }, { status: 400 });

  try {
    const { question, passages } = body.data;
    const text = await generateJson(SYSTEM_PROMPT, buildPrompt(question, passages), ANSWER_SCHEMA, key);
    const claims = verifyAnswer(text, passages);
    return Response.json(claims.length ? { answered: true, claims } : ABSTAIN);
  } catch (e) {
    if (e instanceof QuotaError) return quotaResponse(e.ownKey);
    if (e instanceof ConfigError) {
      console.error("[ask] not configured:", e.message);
      return Response.json({ error: "AI is not set up on this server." }, { status: 503 });
    }
    // Name and HTTP status only. Messages can contain document text.
    console.error("[ask] failed:", e instanceof Error ? e.name : "unknown", (e as { status?: number }).status ?? "");
    return Response.json({ error: "Could not answer. Try again." }, { status: 500 });
  }
}
