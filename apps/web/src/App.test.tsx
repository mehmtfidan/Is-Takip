import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";

const application = {
  id: "app-1",
  company: "Acme",
  role: "Frontend",
  source: "Gmail",
  applied_at: "2027-01-01",
  status: "interview" as const,
  cv_version: "v2",
  notes: "Takip notu",
  created_at: "2027-01-01T10:00:00.000Z",
};

function createAuthenticatedFetch(gmailConnected = false) {
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url === "/api/auth/me") {
      return Response.json({ authenticated: true, user: { email: "test@example.com" } });
    }
    if (url === "/api/applications" && !init?.method) {
      return Response.json({ applications: [application] });
    }
    if (url === "/api/gmail/status") {
      return Response.json({
        connected: gmailConnected,
        ...(gmailConnected ? { account: { provider_email: "test@example.com", updated_at: "2027-01-01" } } : {}),
      });
    }
    if (url === "/api/gmail/messages") return Response.json({ inboxCount: 0, sentCount: 0, messages: [] });
    if (url === "/api/gmail/review" || url === "/api/gmail/activities") return Response.json({ messages: [] });
    return Response.json({ ok: true });
  });
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.location.hash = "";
});

describe("App", () => {
  it("shows a sign-in screen when there is no session", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(
      Response.json({ authenticated: false }, { status: 401 }),
    ));
    render(<App />);

    expect(await screen.findByRole("heading", { name: "Sürecin, senin kontrolünde." })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Google ile devam et" })).toHaveAttribute("href", "/api/auth/google");
  });

  it("loads the user's applications in the dashboard", async () => {
    window.location.hash = "dashboard";
    vi.stubGlobal("fetch", createAuthenticatedFetch());
    render(<App />);

    expect(await screen.findByRole("heading", { name: "Genel Bakış" })).toBeInTheDocument();
    expect(screen.getByText("Toplam başvuru")).toBeInTheDocument();
    expect(screen.getByText("Acme")).toBeInTheDocument();
  });

  it("offers Gmail reauthorization without disconnecting the account", async () => {
    window.location.hash = "settings";
    vi.stubGlobal("fetch", createAuthenticatedFetch(true));
    render(<App />);

    expect(await screen.findByRole("link", { name: "Gmail izinlerini yenile" }))
      .toHaveAttribute("href", "/api/gmail/connect");
    expect(screen.getByText("Google’da salt okunur erişimi yeniden onayla. Eşitlenmiş e-postalar korunur."))
      .toBeInTheDocument();
  });

  it("continues Gmail pagination and classifies messages when one sync is started", async () => {
    window.location.hash = "mails";
    const fallback = createAuthenticatedFetch(true);
    let syncPages = 0;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === "/api/gmail/sync") {
        syncPages += 1;
        return Response.json({
          folder: syncPages === 1 ? "inbox" : "sent",
          found: syncPages === 1 ? 20 : 5,
          stored: syncPages === 1 ? 20 : 5,
          duplicates: 0,
          complete: syncPages === 2,
        });
      }
      if (url === "/api/gmail/classify") {
        return Response.json({ classified: 0, autoCreated: 0, autoLinked: 0 });
      }
      return fallback(input, init);
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<App />);

    fireEvent.click(await screen.findByRole("button", { name: "Şimdi eşitle" }));

    expect(await screen.findByText(/Tarama tamamlandı: 25 ileti bulundu, 25 yeni eklendi/)).toBeInTheDocument();
    expect(syncPages).toBe(2);
    expect(fetchMock).toHaveBeenCalledWith("/api/gmail/classify", expect.anything());
  });

  it("keeps all application fields when an application is edited", async () => {
    window.location.hash = "applications";
    const fetchMock = createAuthenticatedFetch();
    vi.stubGlobal("fetch", fetchMock);
    render(<App />);

    fireEvent.click(await screen.findByRole("button", { name: "Düzenle" }));
    fireEvent.click(screen.getByRole("button", { name: "Güncelle" }));
    await screen.findByRole("button", { name: "Başvuruyu ekle" });

    const patch = fetchMock.mock.calls.find(([, init]) => init?.method === "PATCH");
    expect(JSON.parse(String(patch?.[1]?.body))).toMatchObject({
      status: "interview",
      source: "Gmail",
      applied_at: "2027-01-01",
      cv_version: "v2",
      notes: "Takip notu",
    });
  });
});
