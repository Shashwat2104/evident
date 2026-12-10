"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

export function DeleteButton({ docId, name }: { docId: string; name: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onClick() {
    if (!window.confirm(`Delete "${name}" and all its versions? This cannot be undone.`)) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/documents/${docId}`, { method: "DELETE" });
      if (!res.ok) setError((await res.json().catch(() => ({}))).error ?? "Delete failed.");
      router.refresh();
    } catch {
      setError("Delete failed. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <span className="flex flex-col items-end gap-1">
      <button onClick={onClick} disabled={busy} className="rounded border border-red-600 px-3 py-1 text-sm text-red-600 disabled:opacity-50">
        {busy ? "Deleting…" : "Delete"}
      </button>
      {error && <span role="alert" className="text-sm text-red-600">{error}</span>}
    </span>
  );
}
