import { describe, expect, it, vi } from "vitest";
import app from "../src/index";

function createEnvironment() {
  const query = {
    first: vi.fn().mockResolvedValue({ user_id: "user-1" }),
    run: vi.fn().mockResolvedValue({ success: true }),
  };
  const prepared = {
    bind: vi.fn(() => query),
    ...query,
  };
  const DB = {
    prepare: vi.fn(() => prepared),
  } as unknown as D1Database;

  return { DB, query };
}

describe("POST /api/applications", () => {
  it.each([
    { status: "" },
    { status: "unknown" },
    { notes: { private: "data" } },
    { applied_at: "not-a-date" },
  ])("rejects invalid application fields: %o", async (fields) => {
    const environment = createEnvironment();
    const response = await app.request(
      "/api/applications",
      {
        method: "POST",
        headers: {
          Cookie: "iskanka_session=session-1",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ company: "Example", role: "Engineer", ...fields }),
      },
      environment,
    );

    expect(response.status).toBe(400);
    expect(environment.query.run).not.toHaveBeenCalled();
  });
});
