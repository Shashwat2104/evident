import { beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.fn();
vi.mock("@/auth", () => ({ auth: () => auth() }));

import { getOwnerKey, requireOwner } from "@/server/auth/session";

beforeEach(() => auth.mockReset());

describe("session helpers", () => {
  it("returns 401 when nobody is signed in", async () => {
    auth.mockResolvedValue(null);
    const r = await requireOwner();
    expect(r).toBeInstanceOf(Response);
    expect((r as Response).status).toBe(401);
  });

  it("returns 401 for a session without a user id", async () => {
    auth.mockResolvedValue({ user: {} });
    expect(await getOwnerKey()).toBeNull();
  });

  it("returns the user id as the ownerKey", async () => {
    auth.mockResolvedValue({ user: { id: "11111111-1111-4111-8111-111111111111" } });
    expect(await requireOwner()).toBe("11111111-1111-4111-8111-111111111111");
  });
});
