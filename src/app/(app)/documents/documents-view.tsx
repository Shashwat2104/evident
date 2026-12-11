"use client";

import { FileText, Plus, RotateCw, Trash2, Upload } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { KeyPanel } from "../key-panel";
import { processDeps, resumeProcessing } from "@/client/api";
import { KEY_EVENT } from "@/client/user-key";
import { NeedsKeyError } from "@/server/ai/errors";
import { MAX_BYTES, MAX_PAGES, activeVersion, addVersion, deleteDocument, listDocs, processVersion, type Doc, type Version } from "@/client/library";

const NOTICE_KEY = "evident_notice";
const mb = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;

function Status({ v }: { v: Version }) {
  const dot = (c: string) => <span className={`inline-block size-1.5 rounded-full ${c}`} aria-hidden />;
  switch (v.status) {
    case "ready":
      return <span className="flex items-center gap-2 text-ink-2">{dot("bg-ok")}Ready</span>;
    case "failed":
      return <span className="flex items-center gap-2 text-danger">{dot("bg-danger")}{v.error ?? "Failed"}</span>;
    case "waiting_quota":
      return <span className="flex items-center gap-2 text-ink-2">{dot("bg-ink-3")}Waiting for AI quota</span>;
    default:
      return (
        <span className="flex items-center gap-2 text-ink-2">
          {dot("bg-ink-3")}
          Processing{v.progress ? ` ${v.progress.done} of ${v.progress.total}` : ""}
        </span>
      );
  }
}

export function DocumentsView() {
  const [docs, setDocs] = useState<Doc[] | null>(null);
  const [accepted, setAccepted] = useState<boolean | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [stalled, setStalled] = useState(false);
  const [needsKey, setNeedsKey] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const target = useRef<string | undefined>(undefined);

  const refresh = useCallback(async () => setDocs(await listDocs()), []);

  // The server has no working AI key: show the "add your own key" panel. Any other failure is shown as a message with Retry.
  const fail = useCallback((e: unknown) => {
    if (e instanceof NeedsKeyError) {
      setNeedsKey(true);
      setMessage(null);
      setStalled(false);
      return;
    }
    setStalled(true);
    setMessage(e instanceof Error ? e.message : "Processing stopped.");
  }, []);

  const run = useCallback(
    async (versionId: string) => {
      setStalled(false);
      try {
        await processVersion(versionId, processDeps(refresh));
      } catch (e) {
        fail(e);
      }
      await refresh();
    },
    [refresh, fail],
  );

  useEffect(() => {
    // Reading browser storage happens after the page loads, because the server has none of it.
    /* eslint-disable react-hooks/set-state-in-effect */
    setAccepted(localStorage.getItem(NOTICE_KEY) === "1");
    void refresh();
    resumeProcessing(refresh).catch(fail);
    // A saved key lets processing continue at once.
    const onKey = () => {
      setNeedsKey(false);
      setMessage(null);
      resumeProcessing(refresh).catch(fail);
    };
    window.addEventListener(KEY_EVENT, onKey);
    return () => window.removeEventListener(KEY_EVENT, onKey);
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [refresh, fail]);

  async function onPick(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = ""; // allow picking the same file again
    if (!file) return;
    setMessage(null);
    const result = await addVersion({ name: file.name, bytes: new Uint8Array(await file.arrayBuffer()), docId: target.current });
    if (result.kind === "rejected") setMessage(result.error);
    else if (result.kind === "duplicate") setMessage("This file is already stored as a version of this document.");
    await refresh();
    if (result.kind === "created") await run(result.versionId);
  }

  function choose(docId?: string) {
    target.current = docId;
    picker.current?.click();
  }

  async function onDelete(doc: Doc) {
    if (!window.confirm(`Delete "${doc.name}" and all its versions? This cannot be undone.`)) return;
    await deleteDocument(doc.id);
    await refresh();
  }

  if (accepted === null || docs === null) return <main className="px-8 py-10 text-ink-3">Loading</main>;

  if (!accepted) {
    return (
      <main className="mx-auto w-full max-w-2xl px-8 py-10">
        <h1 className="mb-6 font-serif text-3xl leading-tight font-medium">Before you upload</h1>
        <div className="flex flex-col gap-4 rounded-xl border border-line bg-card p-6 text-ink-2">
          <p>
            Your documents stay in this browser.{" "}
            <strong className="font-medium text-ink">Do not upload confidential documents.</strong> Deleting a document removes it from this
            browser at once.
          </p>
          <button
            className="btn btn-primary self-start"
            onClick={() => {
              localStorage.setItem(NOTICE_KEY, "1");
              setAccepted(true);
            }}
          >
            I understand
          </button>
        </div>
      </main>
    );
  }

  return (
    <main className="mx-auto w-full max-w-4xl px-8 py-10">
      <div className="mb-8 flex items-end justify-between gap-4">
        <h1 className="font-serif text-3xl leading-tight font-medium">Documents</h1>
        <button className="btn btn-primary" onClick={() => choose()}>
          <Upload size={16} strokeWidth={1.5} aria-hidden />
          Upload PDF
        </button>
        <input ref={picker} type="file" accept="application/pdf,.pdf" className="hidden" onChange={onPick} />
      </div>

      {(needsKey || docs.some((d) => d.versions.some((v) => v.status === "waiting_quota"))) && (
        <div className="mb-6">
          <KeyPanel quota={!needsKey} needsKey={needsKey} />
        </div>
      )}

      {message && (
        <p role="alert" className="mb-6 flex items-center justify-between gap-4 rounded-lg border border-line bg-card px-4 py-3 text-ink-2">
          {message}
          {stalled && (
            <button className="btn btn-sm" onClick={() => resumeProcessing(refresh).then(() => setMessage(null)).catch(fail)}>
              <RotateCw size={16} strokeWidth={1.5} aria-hidden />
              Retry
            </button>
          )}
        </p>
      )}

      {docs.length === 0 ? (
        <div className="rounded-xl border border-line bg-card px-6 py-12">
          <p className="text-lg font-medium">No documents yet</p>
          <p className="mt-1 text-ink-2">
            Upload a PDF of up to {mb(MAX_BYTES).replace(".0", "")} and {MAX_PAGES} pages. It is stored in this browser.
          </p>
        </div>
      ) : (
        <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-card">
          {docs.map((d) => {
            const active = activeVersion(d);
            return (
              <li key={d.id} className="p-5">
                <div className="flex items-start justify-between gap-4">
                  <h2 className="flex min-w-0 items-center gap-2 text-base font-medium">
                    <FileText size={16} strokeWidth={1.5} className="shrink-0 text-ink-3" aria-hidden />
                    <span className="truncate">{d.name}</span>
                  </h2>
                  <div className="flex shrink-0 gap-1">
                    <button className="btn btn-quiet btn-sm" onClick={() => choose(d.id)}>
                      <Plus size={16} strokeWidth={1.5} aria-hidden />
                      New version
                    </button>
                    <button className="btn btn-quiet btn-danger btn-sm" onClick={() => onDelete(d)}>
                      <Trash2 size={16} strokeWidth={1.5} aria-hidden />
                      Delete
                    </button>
                  </div>
                </div>
                <ul className="mt-3 flex flex-col gap-1.5 pl-6 text-sm">
                  {[...d.versions].reverse().map((v) => (
                    <li key={v.id} className="flex flex-wrap items-center gap-x-4 gap-y-1">
                      <span className="w-24 text-ink">
                        Version {v.n}
                        {v.id === active?.id && <span className="text-ink-3"> · active</span>}
                      </span>
                      <span className="font-mono text-xs text-ink-3">
                        {mb(v.size)}
                        {v.pages ? ` · ${v.pages} pages` : ""}
                      </span>
                      <Status v={v} />
                      {v.status === "processing" && v.progress && (
                        <progress className="h-1 w-24 accent-[var(--accent)]" value={v.progress.done} max={v.progress.total} aria-label="Progress" />
                      )}
                    </li>
                  ))}
                </ul>
              </li>
            );
          })}
        </ul>
      )}
    </main>
  );
}
