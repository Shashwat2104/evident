/** Builds small text PDFs for tests (ASCII only, Helvetica). No dependencies. */
export type Placed = { x: number; y: number; text: string; size?: number };

const esc = (s: string) => s.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");

/** Each page is a list of text items placed at (x, y) in PDF points (origin bottom-left, page is 612x792). */
export function makePdf(pages: Placed[][]): Uint8Array {
  const objects: string[] = [];
  objects[1] = "<< /Type /Catalog /Pages 2 0 R >>";
  const kids = pages.map((_, i) => `${4 + 2 * i} 0 R`).join(" ");
  objects[2] = `<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`;
  objects[3] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>";
  pages.forEach((items, i) => {
    const stream = items.map((t) => `BT /F1 ${t.size ?? 12} Tf ${t.x} ${t.y} Td (${esc(t.text)}) Tj ET`).join("\n");
    objects[4 + 2 * i] =
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + 2 * i} 0 R >>`;
    objects[5 + 2 * i] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;
  });

  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  for (let n = 1; n < objects.length; n++) {
    offsets[n] = out.length;
    out += `${n} 0 obj\n${objects[n]}\nendobj\n`;
  }
  const xref = out.length;
  out += `xref\n0 ${objects.length}\n0000000000 65535 f \n`;
  for (let n = 1; n < objects.length; n++) out += `${String(offsets[n]).padStart(10, "0")} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(out);
}

/** Lines of body text, top to bottom, starting near the top of the page. */
export function lines(texts: string[], x = 72, top = 720, lineHeight = 14): Placed[] {
  return texts.map((text, i) => ({ x, y: top - i * lineHeight, text }));
}

/** A table: each cell is placed in its own column, so cells are far apart horizontally. */
export function table(rows: string[][], x = 72, top = 600, colWidth = 150, lineHeight = 16): Placed[] {
  return rows.flatMap((row, r) => row.map((text, c) => ({ x: x + c * colWidth, y: top - r * lineHeight, text })));
}
