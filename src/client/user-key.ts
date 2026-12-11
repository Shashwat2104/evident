// The user's own Gemini API key. It lives only in this browser (localStorage) and is sent, over HTTPS, in a header of
// each AI request so the server can use it for that one call. The server does not store or log it.
const STORAGE_KEY = "evident_gemini_key";
export const KEY_EVENT = "evident-key-changed";

const storage = () => (typeof localStorage === "undefined" ? null : localStorage);

export const getUserKey = (): string | null => storage()?.getItem(STORAGE_KEY) ?? null;

/** Same shape check as the server. Real Gemini keys are one long token of letters, digits, `.`, `_` and `-`. */
export const looksLikeKey = (s: string) => /^[A-Za-z0-9._-]{20,200}$/.test(s.trim());

export function setUserKey(key: string): void {
  storage()?.setItem(STORAGE_KEY, key.trim());
  if (typeof window !== "undefined") window.dispatchEvent(new Event(KEY_EVENT));
}

export function clearUserKey(): void {
  storage()?.removeItem(STORAGE_KEY);
  if (typeof window !== "undefined") window.dispatchEvent(new Event(KEY_EVENT));
}
