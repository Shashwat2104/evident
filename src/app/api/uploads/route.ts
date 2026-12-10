import { handleUpload, type HandleUploadBody } from "@vercel/blob/client";
import { requireOwner } from "@/server/auth/session";
import { limits } from "@/server/limits";
import { rateLimit } from "@/server/rate-limit";
import { parseUploadPath } from "@/server/store/paths";

/** Issues a short-lived token that lets the browser upload ONE PDF to the caller's own folder. */
export async function POST(request: Request) {
  const owner = await requireOwner();
  if (owner instanceof Response) return owner;

  const body = (await request.json().catch(() => null)) as HandleUploadBody | null;
  // Only token requests are accepted. "Upload completed" callbacks are not used.
  if (!body || body.type !== "blob.generate-client-token") {
    return Response.json({ error: "Bad request" }, { status: 400 });
  }
  if (!rateLimit(`upload:${owner}`, 30, 60 * 60 * 1000)) {
    return Response.json({ error: "Too many uploads. Try again later." }, { status: 429 });
  }

  try {
    const result = await handleUpload({
      request,
      body,
      onBeforeGenerateToken: async (pathname) => {
        // The path must be inside the caller's own folder. ownerKey comes from the session, never from the request.
        if (!parseUploadPath(owner, pathname)) throw new Error("Invalid upload path");
        return {
          allowedContentTypes: ["application/pdf"],
          maximumSizeInBytes: limits().maxBytes,
          addRandomSuffix: false,
          allowOverwrite: false,
          validUntil: Date.now() + 10 * 60 * 1000,
        };
      },
    });
    return Response.json(result);
  } catch (e) {
    console.error("[uploads] token refused:", e instanceof Error ? e.message : "unknown error");
    return Response.json({ error: "Upload not allowed" }, { status: 400 });
  }
}
