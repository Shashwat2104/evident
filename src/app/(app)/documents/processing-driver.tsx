"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const t = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => (clearTimeout(t), resolve()), { once: true });
  });

/**
 * Drives processing from the browser: there is no background worker, so this page calls the step route
 * until each version is ready or failed. If the tab is closed, processing resumes when it is opened again.
 */
export function ProcessingDriver({ versionIds }: { versionIds: string[] }) {
  const router = useRouter();
  const key = versionIds.join(",");
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    if (!key) return;
    const ctl = new AbortController();
    const { signal } = ctl;
    (async () => {
      let errors = 0;
      for (const id of key.split(",")) {
        while (!signal.aborted) {
          let res: Response;
          try {
            res = await fetch(`/api/versions/${id}/process`, { method: "POST", signal });
          } catch {
            if (signal.aborted) return;
            if (++errors >= 5) return setProblem("Processing stopped because the connection failed. Reload the page to try again.");
            await sleep(5000, signal);
            continue;
          }
          if (res.status === 404) break; // the document was deleted
          if (!res.ok) {
            const body = await res.json().catch(() => ({}));
            if (++errors >= 5) return setProblem(`Processing stopped: ${body.error ?? "server error"} Reload the page to try again.`);
            await sleep(5000 * errors, signal);
            continue;
          }
          errors = 0;
          setProblem(null);
          const step = await res.json();
          router.refresh();
          if (step.done) break;
          await sleep(step.status === "waiting_quota" ? 60_000 : 300, signal);
        }
      }
    })();
    return () => ctl.abort();
  }, [key, router]);

  return problem ? (
    <p role="alert" className="mb-4 text-sm text-red-600">
      {problem}
    </p>
  ) : null;
}
