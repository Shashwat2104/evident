import { extractTextItems, getDocumentProxy, type StructuredTextItem } from "unpdf";

export type ExtractErrorCode = "encrypted" | "unreadable" | "too_many_pages" | "no_text";

/** A failure with a message that is safe to show to the user. */
export class ExtractError extends Error {
  constructor(
    public code: ExtractErrorCode,
    message: string,
  ) {
    super(message);
  }
}

export type Page = {
  page: number; // 1-based
  lines: string[];
  /** No text layer: a scanned image or a blank page. */
  scanned: boolean;
};

function mapError(e: unknown): ExtractError {
  if (e instanceof ExtractError) return e;
  if (e instanceof Error && e.name === "PasswordException") {
    return new ExtractError("encrypted", "This PDF is password-protected. Remove the password and upload it again.");
  }
  return new ExtractError("unreadable", "This file could not be read as a PDF.");
}

/**
 * Turns positioned text pieces into lines. Pieces on one baseline form a line, ordered left to right.
 * A wide horizontal gap becomes " | ", so the cells of a table row stay together on one line.
 */
export function buildLines(items: StructuredTextItem[]): string[] {
  const pieces = items.filter((i) => i.str.trim() !== "").sort((a, b) => b.y - a.y || a.x - b.x);
  const rows: StructuredTextItem[][] = [];
  let baseline = NaN;
  for (const it of pieces) {
    const tolerance = Math.max(1.5, it.fontSize * 0.4);
    if (rows.length && Math.abs(it.y - baseline) <= tolerance) rows[rows.length - 1].push(it);
    else {
      rows.push([it]);
      baseline = it.y;
    }
  }
  return rows
    .map((row) => {
      row.sort((a, b) => a.x - b.x);
      let text = row[0].str.trim();
      for (let i = 1; i < row.length; i++) {
        const prev = row[i - 1];
        const gap = row[i].x - (prev.x + prev.width);
        const size = Math.max(row[i].fontSize, 1);
        text += (gap > size * 1.5 ? " | " : gap > size * 0.15 ? " " : "") + row[i].str.trim();
      }
      return text;
    })
    .filter((l) => l !== "");
}

/** Reads every page. Throws ExtractError with a user-safe message for unusable files. */
export async function extractPages(data: Uint8Array, maxPages: number): Promise<Page[]> {
  let pages: Page[];
  let pdf;
  try {
    pdf = await getDocumentProxy(new Uint8Array(data)); // copy: PDF.js takes ownership of the buffer
  } catch (e) {
    throw mapError(e);
  }
  try {
    if (pdf.numPages > maxPages) {
      throw new ExtractError("too_many_pages", `This PDF has ${pdf.numPages} pages. The limit is ${maxPages}.`);
    }
    const { items } = await extractTextItems(pdf);
    pages = items.map((pageItems, i) => {
      const lines = buildLines(pageItems);
      return { page: i + 1, lines, scanned: lines.length === 0 };
    });
  } catch (e) {
    throw mapError(e);
  } finally {
    await pdf.loadingTask.destroy();
  }
  if (pages.every((p) => p.scanned)) {
    throw new ExtractError("no_text", "Scanned PDFs are not supported in this version.");
  }
  return pages;
}
