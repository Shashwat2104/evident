import { rateLimit } from "./rate-limit";

/** Requests larger than this are refused. Real requests are far smaller. */
export const MAX_BODY_CHARS = 200_000;

/**
 * Rate limit and size check for the open routes. No accounts exist, so the caller is identified by its IP address.
 * Returns the parsed JSON body, or an error Response.
 * shortcut: limits are per server instance and an IP can be shared, so this reduces abuse but does not prevent it.
 */
export async function readGuarded(request: Request, route: string, limit: number): Promise<unknown | Response> {
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0].trim() || "unknown";
  if (!rateLimit(`${route}:${ip}`, limit, 60 * 60 * 1000)) {
    return Response.json({ error: "Too many requests. Try again later." }, { status: 429 });
  }
  const text = await request.text().catch(() => "");
  if (text.length > MAX_BODY_CHARS) return Response.json({ error: "The request is too large." }, { status: 413 });
  try {
    return JSON.parse(text);
  } catch {
    return Response.json({ error: "Bad request" }, { status: 400 });
  }
}

/**
 * The user's own Gemini key, from the `x-gemini-key` header. Returns undefined when absent, null when it is malformed.
 * It is passed to the AI call and never stored or logged.
 */
export function userKey(request: Request): string | undefined | null {
  const key = request.headers.get("x-gemini-key")?.trim();
  if (!key) return undefined;
  return /^[A-Za-z0-9._-]{20,200}$/.test(key) ? key : null;
}

/** The JSON body for a quota error. `ownKey` tells the browser whether the user's own key ran out. */
export const quotaResponse = (ownKey: boolean) =>
  Response.json(
    {
      quota: true,
      ownKey,
      error: ownKey ? "The quota of your API key is used up for now." : "The project's AI quota has been used up.",
    },
    { status: 429 },
  );

/** The server has no working key or model access. The browser answers by asking the user for their own API key. */
export const needsKeyResponse = () =>
  Response.json({ needsKey: true, error: "This app has no working AI key right now. Add your own Gemini API key to continue." }, { status: 503 });

/**
 * Turns a failed AI call (anything that is not a quota error) into a response the user can act on.
 * Logs the error name and HTTP status only: messages can contain document text or the user's key.
 */
export function upstreamErrorResponse(e: unknown, route: string, ownKey: boolean, fallback: string): Response {
  const status = typeof e === "object" && e !== null && "status" in e ? Number((e as { status?: unknown }).status) : undefined;
  console.error(`[${route}] failed:`, e instanceof Error ? e.name : "unknown", status ?? "");
  if (ownKey && (status === 400 || status === 401 || status === 403)) {
    return Response.json({ error: "Google rejected your API key. Check it, then save it again." }, { status: 400 });
  }
  if (!ownKey && (status === 401 || status === 403 || status === 404)) {
    return needsKeyResponse();
  }
  if (status !== undefined && status >= 500) {
    return Response.json({ error: "The AI service is busy. Try again in a minute." }, { status: 503 });
  }
  return Response.json({ error: fallback }, { status: 500 });
}
