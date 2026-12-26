import { describe, expect, it, vi } from "vitest";
import app from "../src/index";

function createEnvironment(first: ReturnType<typeof vi.fn>) {
  const DB = {
    prepare: vi.fn(() => ({ first })),
  } as unknown as D1Database;

  return { DB };
}

describe("GET /health", () => {
  it("reports success when D1 responds", async () => {
    const environment = createEnvironment(vi.fn().mockResolvedValue({ ready: 1 }));
    const response = await app.request("/health", {}, environment);

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ status: "ok" });
  });

  it("returns a generic unavailable response when D1 fails", async () => {
    const environment = createEnvironment(vi.fn().mockRejectedValue(new Error("database detail")));
    const response = await app.request("/health", {}, environment);

    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toEqual({ status: "unavailable" });
  });
});