import "@testing-library/jest-dom/vitest";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { App } from "./App";

describe("App", () => {
  it("renders the application dashboard", async () => {
    window.location.hash = "applications";
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "/api/auth/me") {
        return new Response(JSON.stringify({ authenticated: true, user: { email: "test@example.com" } }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url === "/api/applications") {
        return new Response(JSON.stringify({ applications: [] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url === "/api/gmail/status") {
        return new Response(JSON.stringify({ connected: false }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(null, { status: 404 });
    }));
    render(<App />);

    expect(await screen.findByRole("heading", { name: "Başvurularım" })).toBeInTheDocument();
    expect(await screen.findByRole("heading", { name: "Yeni başvuru" })).toBeInTheDocument();
  });
});