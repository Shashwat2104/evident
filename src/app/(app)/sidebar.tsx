"use client";

import { FileText, Lock, Search, Trash2 } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { deleteAll } from "@/client/library";

const items = [
  { href: "/documents", label: "Documents", Icon: FileText },
  { href: "/ask", label: "Ask", Icon: Search },
];

export function Sidebar() {
  const path = usePathname();

  async function onDeleteAll() {
    if (!window.confirm("Delete every document and all stored text from this browser? This cannot be undone.")) return;
    await deleteAll();
    window.location.reload(); // every screen reads the browser store again
  }

  return (
    <>
      <nav className="flex gap-1 md:flex-col" aria-label="Main">
        {items.map(({ href, label, Icon }) => {
          const active = path.startsWith(href);
          return (
            <Link
              key={href}
              href={href}
              aria-current={active ? "page" : undefined}
              className={`flex h-9 items-center gap-2.5 rounded-lg border px-2.5 text-sm transition-colors ${
                active ? "border-line bg-raised text-ink" : "border-transparent text-ink-2 hover:bg-raised hover:text-ink"
              }`}
            >
              <Icon size={16} strokeWidth={1.5} aria-hidden />
              {label}
            </Link>
          );
        })}
      </nav>
      <div className="mt-auto hidden flex-col gap-2 px-2 text-sm text-ink-3 md:flex">
        <p className="flex items-start gap-2">
          <Lock size={16} strokeWidth={1.5} className="mt-0.5 shrink-0" aria-hidden />
          Your documents stay in this browser
        </p>
        <button onClick={onDeleteAll} className="btn btn-quiet btn-danger btn-sm -ml-2.5 justify-start">
          <Trash2 size={16} strokeWidth={1.5} aria-hidden />
          Delete all data
        </button>
      </div>
    </>
  );
}
