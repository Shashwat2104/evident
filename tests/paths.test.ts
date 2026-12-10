import { describe, expect, it } from "vitest";
import { catalogPath, filePath, parseUploadPath, versionPaths } from "@/server/store/paths";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const V = "33333333-3333-4333-8333-333333333333";

describe("paths", () => {
  it("builds paths inside the owner's folder", () => {
    expect(catalogPath(A)).toBe(`u/${A}/catalog.json`);
    expect(filePath(A, V)).toBe(`u/${A}/v/${V}/file.pdf`);
    for (const p of versionPaths(A, V)) expect(p.startsWith(`u/${A}/v/${V}/`)).toBe(true);
  });

  it("refuses ids that are not UUIDs (traversal, slashes, empty)", () => {
    for (const bad of ["", "..", "../x", `${A}/../${B}`, "a/b", `${A}\\x`, "not-a-uuid"]) {
      expect(() => catalogPath(bad)).toThrow();
      expect(() => filePath(A, bad)).toThrow();
    }
  });

  it("parseUploadPath accepts only the caller's own file path", () => {
    expect(parseUploadPath(A, `u/${A}/v/${V}/file.pdf`)).toBe(V);
    expect(parseUploadPath(A, `u/${B}/v/${V}/file.pdf`)).toBeNull(); // another user's folder
    expect(parseUploadPath(A, `u/${A}/v/${V}/other.pdf`)).toBeNull();
    expect(parseUploadPath(A, `u/${A}/catalog.json`)).toBeNull();
    expect(parseUploadPath(A, `users/${A}.json`)).toBeNull();
    expect(parseUploadPath(A, `u/${A}/v/${V}/file.pdf/../../../x`)).toBeNull();
    expect(parseUploadPath("not-an-id", `u/${A}/v/${V}/file.pdf`)).toBeNull();
  });
});
