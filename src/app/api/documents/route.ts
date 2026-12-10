import { createHash } from "node:crypto";
import { z } from "zod";
import { requireOwner } from "@/server/auth/session";
import { limits } from "@/server/limits";
import { getStore } from "@/server/store/blob";
import { readCatalog, registerVersion, toPublic } from "@/server/store/catalog";
import { purgeDeleting } from "@/server/store/delete";
import { filePath } from "@/server/store/paths";

const Body = z.object({
  versionId: z.uuid(),
  docId: z.uuid().optional(),
  name: z.string().min(1).max(500),
});

const json = (body: unknown, status = 200) => Response.json(body, { status });

// A PDF starts with "%PDF-" (the spec allows a little junk before it, within the first 1024 bytes).
const looksLikePdf = (data: Uint8Array) => Buffer.from(data.subarray(0, 1024)).includes("%PDF-");

export async function GET() {
  const owner = await requireOwner();
  if (owner instanceof Response) return owner;
  await purgeDeleting(owner);
  const { catalog } = await readCatalog(owner);
  return json({ documents: catalog.documents.filter((d) => d.status === "active").map(toPublic) });
}

/** Registers a file the browser already uploaded: checks it, then adds it as a new document or the next version. */
export async function POST(request: Request) {
  const owner = await requireOwner();
  if (owner instanceof Response) return owner;

  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return json({ error: "Bad request" }, 400);
  const { versionId, docId, name } = parsed.data;

  const store = getStore();
  const path = filePath(owner, versionId); // always inside the caller's folder
  const meta = await store.head(path);
  if (!meta) return json({ error: "Upload not found" }, 404);

  // From here on, a rejected file is deleted. The size is checked again here because the token limit is not trusted alone.
  const reject = async (error: string, status: number) => {
    await store.del([path]);
    return json({ error }, status);
  };
  if (meta.size > limits().maxBytes) return reject("The file is too large.", 413);

  const stored = await store.get(path);
  if (!stored) return json({ error: "Upload not found" }, 404);
  if (!looksLikePdf(stored.data)) return reject("Only PDF files are accepted.", 415);

  const result = await registerVersion(owner, {
    versionId,
    docId,
    name,
    sha256: createHash("sha256").update(stored.data).digest("hex"),
    size: stored.data.byteLength,
  });

  switch (result.kind) {
    case "created":
      return json({ docId: result.docId, versionId: result.version.id, n: result.version.n }, 201);
    case "duplicate": // identical file already stored as a version of this document: drop the new copy
      await store.del([path]);
      return json({ duplicate: true, docId: result.docId, versionId: result.version.id, n: result.version.n });
    case "not_found":
      return reject("Document not found.", 404);
    case "version_exists": // this blob already belongs to a version, so it must NOT be deleted
      return json({ error: "Already registered." }, 409);
  }
}
