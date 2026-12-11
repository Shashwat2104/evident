import { BookMarked } from "lucide-react";
import { Sidebar } from "./sidebar";

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col md:flex-row">
      <aside className="flex shrink-0 flex-col gap-4 border-b border-line px-4 py-3 md:sticky md:top-0 md:h-screen md:w-60 md:border-r md:border-b-0 md:py-5">
        <div className="flex items-center gap-2 px-2 text-lg font-medium">
          <BookMarked size={18} strokeWidth={1.5} aria-hidden />
          Evident
        </div>
        <Sidebar />
      </aside>
      <div className="flex-1">{children}</div>
    </div>
  );
}
