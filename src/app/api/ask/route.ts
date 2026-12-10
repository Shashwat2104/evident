import { z } from "zod";
import { ANSWER_SCHEMA, SYSTEM_PROMPT, buildPrompt } from "@/server/answer/prompt";
import { verifyAnswer } from "@/server/answer/verify";
import { ConfigError } from "@/server/ai/config";
import { QuotaError } from "@/server/ai/errors";
import { embedQuery, generateJson } from "@/server/ai/gemini";
import { requireOwner } from "@/server/auth/session";
import { rateLimit } from "@/server/rate-limit";
import { search } from "@/server/retrieval/search";

export const maxDuration = 120;

const Body = z.object({ question: z.string().trim().min(3).max(1000) });
const ABSTAIN = {
  answered: false,
  message: "The documents do not contain enough evidence to answer this question.",
  claims: [],
};

export async function POST(request: Request) {
  const owner = await requireOwner();
  if (owner instanceof Response) return owner;

  const body = Body.safeParse(await request.json().catch(() => null));
  if (!body.success) return Response.json({ error: "Enter a question of 3 to 1000 characters." }, { status: 400 });
  if (!rateLimit(`ask:${owner}`, 60, 60 * 60 * 1000)) {
    return Response.json({ error: "Too many questions. Try again later." }, { status: 429 });
  }

  try {
    const found = await search(owner, body.data.question, { embedQuery });
    // Not enough evidence: abstain without asking the model at all.
    if (!found.sufficient) return Response.json(ABSTAIN);

    const raw = await generateJson(SYSTEM_PROMPT, buildPrompt(body.data.question, found.passages), ANSWER_SCHEMA);
    const claims = verifyAnswer(raw, found.passages).map((c) => ({
      text: c.text,
      citations: c.citations.map((x) => ({ ...x, url: `/api/versions/${x.versionId}/file#page=${x.page}` })),
    }));
    return Response.json(claims.length ? { answered: true, claims } : ABSTAIN);
  } catch (e) {
    if (e instanceof QuotaError) {
      return Response.json({ error: "The AI quota is used up for now. Try again later." }, { status: 429 });
    }
    if (e instanceof ConfigError) {
      console.error("[ask] not configured:", e.message);
      return Response.json({ error: "AI is not set up on this server." }, { status: 503 });
    }
    console.error("[ask] failed:", e instanceof Error ? e.name : "unknown");
    return Response.json({ error: "Could not answer. Try again." }, { status: 500 });
  }
}
