import { requireOwner } from "@/server/auth/session";
import { deleteDocument } from "@/server/store/delete";
import { isId } from "@/server/store/paths";

/** Deletes the caller's document with every version, file, text, chunk and embedding. */
export async function DELETE(_request: Request, { params }: { params: Promise<{ docId: string }> }) {
  const owner = await requireOwner();
  if (owner instanceof Response) return owner;

  const { docId } = await params;
  if (!isId(docId)) return Response.json({ error: "Not found" }, { status: 404 });
  try {
    // Only the caller's own catalog is searched, so another user's document id is simply "not found".
    if (!(await deleteDocument(owner, docId))) return Response.json({ error: "Not found" }, { status: 404 });
    return Response.json({ deleted: true });
  } catch (e) {
    console.error("[delete] failed:", e instanceof Error ? e.name : "unknown");
    return Response.json({ error: "Delete did not finish. Try again." }, { status: 500 });
  }
}
