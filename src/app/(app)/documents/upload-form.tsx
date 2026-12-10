"use client";

import { upload } from "@vercel/blob/client";
import { useRouter } from "next/navigation";
import { useState } from "react";

/** Uploads a PDF straight to private storage, then registers it. Pass `docId` to add a new version. */
export function UploadForm({ ownerKey, docId, maxMb, label }: { ownerKey: string; docId?: string; maxMb: number; label: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function onPick(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = ""; // allow picking the same file again
    if (!file) return;
    // Quick feedback only. The server checks type, size and content again.
    if (file.size > maxMb * 1024 * 1024) return setMessage(`The file is larger than ${maxMb} MB.`);
    if (!/\.pdf$/i.test(file.name)) return setMessage("Choose a PDF file.");

    setBusy(true);
    setMessage(null);
    try {
      const versionId = crypto.randomUUID();
      await upload(`u/${ownerKey}/v/${versionId}/file.pdf`, file, {
        access: "private",
        handleUploadUrl: "/api/uploads",
        contentType: "application/pdf",
      });
      const res = await fetch("/api/documents", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ versionId, docId, name: file.name }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) setMessage(data.error ?? "Upload failed.");
      else if (data.duplicate) setMessage("This file is already stored as a version of this document.");
      router.refresh();
    } catch {
      setMessage("Upload failed. Check that the file is a PDF and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-1">
      <label className="inline-block cursor-pointer rounded border border-foreground/30 px-3 py-1.5 text-sm">
        {busy ? "Uploading…" : label}
        <input type="file" accept="application/pdf,.pdf" onChange={onPick} disabled={busy} className="sr-only" />
      </label>
      {message && (
        <p role="alert" className="text-sm text-red-600">
          {message}
        </p>
      )}
    </div>
  );
}
