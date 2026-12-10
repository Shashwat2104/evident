import { requireOwner } from "@/server/auth/session";
import { getStore } from "@/server/store/blob";
import { readCatalog } from "@/server/store/catalog";
import { filePath, isId } from "@/server/store/paths";

/** Streams the signed-in user's own PDF. The storage is private, so this route is the only way to open a file. */
export async function GET(_request: Request, { params }: { params: Promise<{ versionId: string }> }) {
  const owner = await requireOwner();
  if (owner instanceof Response) return owner;

  const { versionId } = await params;
  const notFound = () => Response.json({ error: "Not found" }, { status: 404 });
  if (!isId(versionId)) return notFound();

  // The path starts with the caller's own key, so another user's file cannot be reached. The catalog check
  // also hides documents that are being deleted.
  const { catalog } = await readCatalog(owner);
  if (!catalog.documents.some((d) => d.status === "active" && d.versions.some((v) => v.id === versionId))) return notFound();
  const file = await getStore().get(filePath(owner, versionId));
  if (!file) return notFound();

  return new Response(new Uint8Array(file.data), {
    headers: {
      "content-type": "application/pdf",
      "content-disposition": "inline",
      "x-content-type-options": "nosniff",
      "cache-control": "private, no-store",
    },
  });
}
