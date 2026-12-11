import { beforeEach, describe, expect, it, vi } from "vitest";
import { ask } from "@/client/api";
import { deleteDocument } from "@/client/library";
import { searchLibrary } from "@/client/search";
import { embedText } from "./helpers/fake-embedder";
import { addReady, deleteAll } from "./helpers/library";
import { lines } from "./helpers/make-pdf";

const page = (...text: string[]) => lines(text);
const embedQuery = async (q: string) => embedText(q);
const find = (q: string) => searchLibrary(q, embedQuery);

beforeEach(async () => {
  await deleteAll();
  vi.restoreAllMocks();
});

describe("searchLibrary", () => {
  it("returns nothing and is not sufficient when there are no documents", async () => {
    expect(await find("What is the deposit?")).toMatchObject({ passages: [], sufficient: false });
  });

  it("finds the passage with the answer, with document, version and page", async () => {
    await addReady([page("Intro text."), page("The security deposit is 2,500 pounds.")], undefined, "lease.pdf");
    const r = await find("What is the security deposit?");
    expect(r.sufficient).toBe(true);
    expect(r.passages[0]).toMatchObject({ ref: "P1", docName: "lease.pdf", version: 1 });
    expect(r.passages[0].chunk.text).toContain("2,500 pounds");
    expect(r.passages.map((p) => p.ref)).toEqual(r.passages.map((_, i) => `P${i + 1}`));
  });

  it("is not sufficient for a question the documents do not cover", async () => {
    await addReady([page("The security deposit is 2,500 pounds.")]);
    expect((await find("Which dinosaurs lived in Jurassic swamps?")).sufficient).toBe(false);
  });

  it("searches the active version only", async () => {
    const first = await addReady([page("The notice period is 30 days.")]);
    await addReady([page("The notice period is 60 days.")], first.docId);
    const text = (await find("What is the notice period?")).passages.map((p) => p.chunk.text).join(" ");
    expect(text).toContain("60 days");
    expect(text).not.toContain("30 days");
  });

  it("compares documents in one pool, so the better match wins across documents", async () => {
    await addReady([page("Pets are not allowed in the building.")], undefined, "rules.pdf");
    await addReady([page("The monthly rent is 1,200 pounds.")], undefined, "lease.pdf");
    expect((await find("What is the monthly rent?")).passages[0].docName).toBe("lease.pdf");
  });

  it("never returns a deleted document's text", async () => {
    const { docId } = await addReady([page("The security deposit is 2,500 pounds.")]);
    expect((await find("What is the security deposit?")).passages.length).toBeGreaterThan(0);
    await deleteDocument(docId);
    expect(await find("What is the security deposit?")).toMatchObject({ passages: [], sufficient: false });
  });
});

describe("ask", () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });

  const reply = (body: unknown, status = 200) => fetchMock.mockResolvedValue(new Response(JSON.stringify(body), { status }));
  const claims = [{ text: "x", citations: [{ docId: "d", docName: "lease.pdf", versionId: "v", version: 1, page: 1, quote: "q" }] }];

  it("abstains without calling the server when the evidence is weak", async () => {
    await addReady([page("The security deposit is 2,500 pounds.")]);
    fetchMock.mockImplementation(async () => new Response(JSON.stringify({ vectors: [embedText("dinosaurs jurassic swamps")] })));
    const out = await ask("Which dinosaurs lived in Jurassic swamps?");
    expect(out.answered).toBe(false);
    expect(fetchMock.mock.calls.every(([url]) => url === "/api/embed")).toBe(true); // never /api/ask
  });

  it("sends the question and the retrieved passages, and returns the verified claims", async () => {
    await addReady([page("The security deposit is 2,500 pounds.")]);
    reply({ answered: true, claims });
    const out = await ask("What is the security deposit?", (q) => searchLibrary(q, embedQuery));
    expect(out).toEqual({ answered: true, claims });
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(fetchMock.mock.calls[0][0]).toBe("/api/ask");
    expect(body.question).toBe("What is the security deposit?");
    expect(body.passages[0].chunk.text).toContain("2,500 pounds");
  });

  it("turns the server's abstention into an abstention", async () => {
    await addReady([page("The security deposit is 2,500 pounds.")]);
    reply({ answered: false, claims: [], message: "No evidence." });
    expect(await ask("What is the security deposit?", (q) => searchLibrary(q, embedQuery))).toEqual({ answered: false, message: "No evidence." });
  });

  it("shows server errors in plain words", async () => {
    await addReady([page("The security deposit is 2,500 pounds.")]);
    reply({ error: "Could not answer. Try again." }, 500);
    await expect(ask("What is the security deposit?", (q) => searchLibrary(q, embedQuery))).rejects.toThrow("Could not answer");
  });
});
