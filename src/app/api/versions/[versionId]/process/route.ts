import { ConfigError } from "@/server/ai/config";
import { embedDocuments } from "@/server/ai/gemini";
import { requireOwner } from "@/server/auth/session";
import { NotFoundError, runStep } from "@/server/processing/steps";
import { rateLimit } from "@/server/rate-limit";
import { isId } from "@/server/store/paths";

// One step may run for up to ~200 s (see steps.ts). The host allows 300 s.
export const maxDuration = 300;

/** Runs one bounded processing step. The browser calls this again until the result says `done`. */
export async function POST(_request: Request, { params }: { params: Promise<{ versionId: string }> }) {
  const owner = await requireOwner();
  if (owner instanceof Response) return owner;

  const { versionId } = await params;
  if (!isId(versionId)) return Response.json({ error: "Not found" }, { status: 404 });
  if (!rateLimit(`process:${owner}`, 600, 60 * 60 * 1000)) {
    return Response.json({ error: "Too many requests. Try again later." }, { status: 429 });
  }

  try {
    return Response.json(await runStep(owner, versionId, { embed: embedDocuments }));
  } catch (e) {
    if (e instanceof NotFoundError) return Response.json({ error: "Not found" }, { status: 404 });
    if (e instanceof ConfigError) {
      console.error("[process] not configured:", e.message); // names the missing variable, never a value
      return Response.json({ error: "AI is not set up on this server." }, { status: 503 });
    }
    // Log the kind of error only. Messages can contain document text.
    console.error("[process] failed:", e instanceof Error ? e.name : "unknown");
    return Response.json({ error: "Processing failed. Try again." }, { status: 500 });
  }
}
