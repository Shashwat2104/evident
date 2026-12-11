import { NeedsKeyError, QuotaError } from "@/server/ai/errors";
import type { Passage, VerifiedClaim } from "@/server/answer/verify";
import { getFileBytes, processVersion, unfinishedVersions } from "./library";
import { searchLibrary, type SearchResult } from "./search";
import { KEY_EVENT, getUserKey } from "./user-key";

async function post<T>(url: string, body: unknown): Promise<T> {
  let res: Response;
  const key = getUserKey();
  try {
    res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", ...(key ? { "x-gemini-key": key } : {}) },
      body: JSON.stringify(body),
    });
  } catch {
    throw new Error("Could not reach the server. Check your connection.");
  }
  const data = await res.json().catch(() => ({}));
  if (res.status === 429 && data.quota) throw new QuotaError(data.error, Boolean(data.ownKey));
  if (data.needsKey) throw new NeedsKeyError(data.error);
  if (!res.ok) throw new Error(data.error ?? "The request failed.");
  return data as T;
}

export const embedDocuments = async (texts: string[]) => (await post<{ vectors: number[][] }>("/api/embed", { task: "document", texts })).vectors;
export const embedQuery = async (text: string) => (await post<{ vectors: number[][] }>("/api/embed", { task: "query", texts: [text] })).vectors[0];

export type Answer =
  | { answered: false; message: string }
  | { answered: true; claims: VerifiedClaim[] };

const NOT_FOUND = "The documents do not contain enough evidence to answer this question.";

/** Finds evidence in this browser, abstains if it is weak (without calling the model), otherwise asks and gets verified claims. */
export async function ask(question: string, search: (q: string) => Promise<SearchResult> = (q) => searchLibrary(q, embedQuery)): Promise<Answer> {
  const found = await search(question);
  if (!found.sufficient) return { answered: false, message: NOT_FOUND };
  const result = await post<{ answered: boolean; claims: VerifiedClaim[]; message?: string }>("/api/ask", {
    question,
    passages: found.passages satisfies Passage[],
  });
  return result.answered && result.claims.length ? { answered: true, claims: result.claims } : { answered: false, message: result.message ?? NOT_FOUND };
}

/** Waits `ms`, but wakes up at once when the user saves a new API key, so processing continues without the full wait. */
const waitOrKey = (ms: number) =>
  new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer);
      window.removeEventListener(KEY_EVENT, done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    window.addEventListener(KEY_EVENT, done);
  });

export const processDeps = (onChange: () => void) => ({ embed: embedDocuments, onChange, sleep: waitOrKey });

/** Continues every version that stopped before it was ready. */
export async function resumeProcessing(onChange: () => void): Promise<void> {
  for (const id of await unfinishedVersions()) await processVersion(id, processDeps(onChange));
}

/** Opens a stored PDF at a page in a new tab. Call it directly from a click, so the browser allows the tab. */
export async function openPdf(versionId: string, page: number): Promise<boolean> {
  const tab = window.open("about:blank", "_blank");
  const bytes = await getFileBytes(versionId);
  if (!bytes || !tab) {
    tab?.close();
    return false;
  }
  tab.location.href = `${URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }))}#page=${page}`;
  return true;
}
