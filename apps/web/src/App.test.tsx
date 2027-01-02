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
      return Response.json({ applications: [application], responseCount: 1 });
    }
    if (url === "/api/gmail/status") {
      return Response.json({
        connected: gmailConnected,
        ...(gmailConnected ? { account: { provider_email: "test@example.com", updated_at: "2027-01-01" } } : {}),
      });
    }
    if (url.startsWith("/api/gmail/messages")) {
      return Response.json({ inboxCount: 0, sentCount: 0, totalCount: 0, offset: 0, messages: [] });
    }
    if (url === "/api/gmail/review") return Response.json({ messages: [] });
    if (url === "/api/gmail/activities") return Response.json({ messages: [], events: [] });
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

    expect(await screen.findByRole("heading", { name: "Bir sonraki fırsatına odaklan." })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Google ile devam et" })).toHaveAttribute("href", "/api/auth/google");
  });

  it("loads the user's applications in the dashboard", async () => {
    window.location.hash = "dashboard";
    vi.stubGlobal("fetch", createAuthenticatedFetch());
    render(<App />);

    expect(await screen.findByRole("heading", { name: "Genel Bakış" })).toBeInTheDocument();
    expect(screen.getByText("Toplam başvuru")).toBeInTheDocument();
    expect(screen.getByText("Geri dönüş alınan")).toBeInTheDocument();
    expect(screen.getByText("100% yanıt oranı")).toBeInTheDocument();
    expect(screen.getByText("Acme")).toBeInTheDocument();
  });

  it("keeps the signed-in workspace visible when Gmail data cannot be loaded", async () => {
    const fallback = createAuthenticatedFetch(true);
    vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input) === "/api/gmail/messages?offset=0") {
        return Promise.resolve(Response.json({ error: "Gmail verisi alınamadı" }, { status: 502 }));
      }
      return fallback(input, init);
    }));
    render(<App />);

    expect(await screen.findByRole("heading", { name: "Genel Bakış" })).toBeInTheDocument();
    expect(await screen.findByRole("alert")).toHaveTextContent("Gmail verisi alınamadı");
    expect(screen.queryByRole("link", { name: "Google ile devam et" })).not.toBeInTheDocument();
  });

  it("shows application stage history and email developments without an approval queue", async () => {
    window.location.hash = "activities";
    const fallback = createAuthenticatedFetch(true);
    vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input) === "/api/gmail/activities") {
        return Promise.resolve(Response.json({
          messages: [
            {
              id: "email-1",
              provider_message_id: "provider-1",
              provider_thread_id: "thread-1",
              sender: "Acme <jobs@acme.com>",
              subject: "Mülakat daveti",
              snippet: "Seni görüşmeye davet ediyoruz.",
              folder: "inbox",
              internal_date: "2027-01-02T10:00:00.000Z",
              message_type: "interview",
              confidence: 96,
              suggested_status: "interview",
              company: "Acme",
              role: "Frontend",
              application_id: "app-1",
              review_status: "approved",
              application_status: "interview",
            },
            {
              id: "email-2",
              provider_message_id: "provider-2",
              provider_thread_id: null,
              sender: "Acme <jobs@acme.com>",
              subject: "CV indirildi",
              snippet: "CV’niz indirildi.",
              folder: "inbox",
              internal_date: "2027-01-02T08:00:00.000Z",
              message_type: "cv_downloaded",
              confidence: 94,
              suggested_status: "in_review",
              company: "Acme",
              role: "Frontend",
              application_id: "app-1",
              review_status: "approved",
              application_status: "interview",
            },
          ],
          events: [{
            id: "event-1",
            event_type: "status_changed",
            old_status: "applied",
            new_status: "interview",
            created_at: "2027-01-02T09:00:00.000Z",
            application_id: "app-1",
            company: "Acme",
            role: "Frontend",
            application_status: "interview",
          }],
        }));
      }
      return fallback(input, init);
    }));
    render(<App />);

    expect(await screen.findByRole("heading", { name: "Aşamalar ve e-posta gelişmeleri" })).toBeInTheDocument();
    expect(screen.getByText("Başvuruldu → Mülakat")).toBeInTheDocument();
    expect(screen.getByText("Mülakat gelişmesi")).toBeInTheDocument();
    expect(screen.getAllByText("CV indirildi")).not.toHaveLength(0);
    expect(screen.getAllByRole("link", { name: "Gmail’de aç" })[0]).toHaveAttribute(
      "href",
      "https://mail.google.com/mail/u/0/#all/thread-1",
    );
    expect(screen.queryByText(/onay bekliyor/i)).not.toBeInTheDocument();
  });

  it("paginates through all synchronized candidate email rows", async () => {
    window.location.hash = "mails";
    const fallback = createAuthenticatedFetch(true);
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === "/api/gmail/messages?offset=0") {
        return Promise.resolve(Response.json({
          inboxCount: 11,
          sentCount: 0,
          totalCount: 11,
          offset: 0,
          messages: Array.from({ length: 10 }, (_, index) => ({
            id: `message-${index}`,
            provider_message_id: `provider-${index}`,
            provider_thread_id: `thread-${index}`,
            sender: "Acme",
            subject: `İleti ${index}`,
            snippet: "Başvuru güncellemesi",
            folder: "inbox",
            internal_date: "2027-01-02",
          })),
        }));
      }
      if (url === "/api/gmail/messages?offset=10") {
        return Promise.resolve(Response.json({
          inboxCount: 11,
          sentCount: 0,
          totalCount: 11,
          offset: 10,
          messages: [{
            id: "message-10",
            provider_message_id: "provider-10",
            provider_thread_id: "thread-10",
            sender: "Acme",
            subject: "İleti 10",
            snippet: "Başvuru güncellemesi",
            folder: "inbox",
            internal_date: "2027-01-02",
          }],
        }));
      }
      return fallback(input, init);
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<App />);

    fireEvent.click(await screen.findByRole("button", { name: "Sonraki" }));

    expect(await screen.findByText("11–11 / 11")).toBeInTheDocument();
    expect(screen.getByText("İleti 10")).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith("/api/gmail/messages?offset=10", { headers: {} });
  });

  it("shows a Gmail link for a message that needs application matching", async () => {
    window.location.hash = "mails";
    const fallback = createAuthenticatedFetch(true);
    vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input) === "/api/gmail/review") {
        return Promise.resolve(Response.json({
          messages: [{
            id: "review-email",
            provider_message_id: "provider-review",
            provider_thread_id: "thread-review",
            sender: "Hiring team",
            subject: "Application progress",
            snippet: "Your application is being reviewed.",
            folder: "inbox",
            internal_date: "2027-01-02",
            message_type: "in_review",
            confidence: 90,
            suggested_status: "in_review",
            company: "Acme",
            role: "Frontend",
          }],
        }));
      }
      return fallback(input, init);
    }));
    render(<App />);

    fireEvent.click(await screen.findByRole("button", { name: "Kontrol gereken (1)" }));

    expect(await screen.findByRole("link", { name: "Gmail’de aç" })).toHaveAttribute(
      "href",
      "https://mail.google.com/mail/u/0/#all/thread-review",
    );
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
