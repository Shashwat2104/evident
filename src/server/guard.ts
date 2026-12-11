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
