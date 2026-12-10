import { beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.fn();
vi.mock("@/auth", () => ({ auth: () => auth() }));

import { POST } from "@/app/api/uploads/route";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const V = "33333333-3333-4333-8333-333333333333";

const post = (body: unknown) => POST(new Request("http://x/api/uploads", { method: "POST", body: JSON.stringify(body) }));
const tokenRequest = (pathname: string) => ({
  type: "blob.generate-client-token",
  payload: { pathname, multipart: false, clientPayload: null },
});

beforeEach(() => auth.mockReset());

describe("upload token route", () => {
  it("returns 401 without a session", async () => {
    auth.mockResolvedValue(null);
    expect((await post(tokenRequest(`u/${A}/v/${V}/file.pdf`))).status).toBe(401);
  });

  it("rejects bodies that are not token requests", async () => {
    auth.mockResolvedValue({ user: { id: A } });
    expect((await post({ type: "blob.upload-completed", payload: {} })).status).toBe(400);
    expect((await post("garbage")).status).toBe(400);
  });

  it("refuses a token for another user's folder or any other path", async () => {
    auth.mockResolvedValue({ user: { id: A } });
    for (const p of [`u/${B}/v/${V}/file.pdf`, `u/${A}/catalog.json`, `users/x.json`, `u/${A}/v/${V}/file.pdf/../../x`]) {
      expect((await post(tokenRequest(p))).status).toBe(400);
    }
  });
});
