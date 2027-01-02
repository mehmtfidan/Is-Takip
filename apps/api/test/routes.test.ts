import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import app from "../src/index";

type TestStatement = {
  bind: (...values: SQLInputValue[]) => TestStatement;
  first: () => Promise<Record<string, unknown> | null>;
  all: () => Promise<{ results: Record<string, unknown>[] }>;
  run: () => Promise<unknown>;
};

const migrations = new URL("../migrations/", import.meta.url);

function createDatabase() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON");
  const files = readdirSync(migrations).filter((name) => name.endsWith(".sql")).sort();
  for (const file of files) sqlite.exec(readFileSync(new URL(file, migrations), "utf8"));

  const statement = (sql: string, values: SQLInputValue[] = []): TestStatement => ({
    bind: (...nextValues) => statement(sql, nextValues),
    first: async () => (sqlite.prepare(sql).get(...values) as Record<string, unknown> | undefined) ?? null,
    all: async () => ({ results: sqlite.prepare(sql).all(...values) as Record<string, unknown>[] }),
    run: async () => sqlite.prepare(sql).run(...values),
  });
  const DB = {
    prepare: (sql: string) => statement(sql),
    batch: async (items: TestStatement[]) => {
      sqlite.exec("BEGIN");
      try {
        const results = items.map((item) => item.run());
        sqlite.exec("COMMIT");
        return await Promise.all(results);
      } catch (error) {
        sqlite.exec("ROLLBACK");
        throw error;
      }
    },
  } as unknown as D1Database;
  return { sqlite, DB };
}

let db: ReturnType<typeof createDatabase>;

const environment = () => ({ DB: db.DB, SESSION_SECRET: "test-secret", APP_ENV: "production" });

function call(user: string, path: string, body?: unknown, method = "POST") {
  return app.request(path, {
    method,
    headers: {
      Cookie: `iskanka_session=s-${user}`,
      "Content-Type": "application/json",
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  }, environment());
}

function count(table: string): number {
  const result = db.sqlite.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get() as { count: number };
  return result.count;
}

beforeEach(() => {
  db = createDatabase();
  for (const user of ["a", "b"]) {
    db.sqlite.exec(`
      INSERT INTO users VALUES ('${user}', '${user}@example.com', '${user}', '2027', '2027');
      INSERT INTO sessions VALUES ('s-${user}', '${user}', '2999-01-01', '2027');
      INSERT INTO mail_accounts VALUES ('m-${user}', '${user}', 'google', '${user}@example.com', 'x.y', 's', 'connected', '2027', '2027');
      INSERT INTO email_messages (id, mail_account_id, user_id, provider_message_id, folder, created_at, message_type, suggested_status)
        VALUES ('e-${user}', 'm-${user}', '${user}', 'p-${user}', 'inbox', '2027', 'interview', 'interview');
    `);
  }
});

afterEach(() => vi.unstubAllGlobals());

describe("Gmail synchronization", () => {
  it("returns a sanitized Gmail API rejection reason", async () => {
    const keyMaterial = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("test-secret"));
    const key = await crypto.subtle.importKey("raw", keyMaterial, "AES-GCM", false, ["encrypt"]);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const cipher = new Uint8Array(await crypto.subtle.encrypt(
      { name: "AES-GCM", iv },
      key,
      new TextEncoder().encode("refresh"),
    ));
    const encrypted = `${btoa(String.fromCharCode(...iv))}.${btoa(String.fromCharCode(...cipher))}`;
    db.sqlite.prepare("UPDATE mail_accounts SET encrypted_refresh_token = ? WHERE user_id = 'a'").run(encrypted);

    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ access_token: "access" }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        error: {
          code: 403,
          errors: [{ reason: "insufficientPermissions" }],
        },
      }), { status: 403 }));
    vi.stubGlobal("fetch", fetchMock);

    const response = await call("a", "/api/gmail/sync", { days: 30 });
    expect(response.status).toBe(502);
    expect(await response.json()).toMatchObject({
      error: "Gmail message search failed",
      upstream_status: 403,
      upstream_reason: "insufficientPermissions",
    });
  });

  it("keeps a fixed 30-day search window while continuing inbox and sent pages", async () => {
    const keyMaterial = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("test-secret"));
    const key = await crypto.subtle.importKey("raw", keyMaterial, "AES-GCM", false, ["encrypt"]);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const cipher = new Uint8Array(await crypto.subtle.encrypt(
      { name: "AES-GCM", iv },
      key,
      new TextEncoder().encode("refresh"),
    ));
    const encrypted = `${btoa(String.fromCharCode(...iv))}.${btoa(String.fromCharCode(...cipher))}`;
    db.sqlite.prepare("UPDATE mail_accounts SET encrypted_refresh_token = ? WHERE user_id = 'a'").run(encrypted);
    db.sqlite.prepare(
      "INSERT INTO sync_state (id, user_id, mail_account_id, status, updated_at) VALUES ('sync-a', 'a', 'm-a', 'idle', '2027')",
    ).run();
    db.sqlite.prepare("UPDATE email_messages SET review_status = 'dismissed' WHERE id = 'e-a'").run();
    db.sqlite.prepare(
      "INSERT INTO email_messages (id, mail_account_id, user_id, provider_message_id, folder, created_at, review_status) VALUES ('old-download', 'm-a', 'a', 'gmail-download', 'inbox', '2026', 'pending')",
    ).run();

    const listUrls: URL[] = [];
    const bodyData = btoa("Your application for Senior Backend Engineer at Acme has been received.")
      .replace(/\+/gu, "-")
      .replace(/\//gu, "_")
      .replace(/=+$/u, "");
    const downloadedBodyData = btoa("Your CV has been downloaded. Position: Senior Backend Engineer.")
      .replace(/\+/gu, "-")
      .replace(/\//gu, "_")
      .replace(/=+$/u, "");
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "https://oauth2.googleapis.com/token") {
        return Promise.resolve(Response.json({ access_token: "access" }));
      }
      if (url.includes("/messages?")) {
        listUrls.push(new URL(url));
        if (listUrls.length === 1) {
          return Promise.resolve(Response.json({
            messages: [{ id: "gmail-message" }, { id: "gmail-download" }],
            nextPageToken: "page-2",
          }));
        }
        return Promise.resolve(Response.json({ messages: [] }));
      }
      if (url.includes("/messages/gmail-download?")) {
        return Promise.resolve(Response.json({
          id: "gmail-download",
          threadId: "gmail-thread",
          internalDate: String(Date.parse("2026-12-24T09:00:00.000Z")),
          snippet: "Your application is progressing.",
          payload: {
            mimeType: "text/plain",
            body: { data: downloadedBodyData },
            headers: [
              { name: "From", value: "Recruiting <jobs@acme.com>" },
              { name: "Subject", value: "Application progress" },
            ],
          },
        }));
      }
      if (url.includes("/messages/gmail-message?")) {
        return Promise.resolve(Response.json({
          id: "gmail-message",
          threadId: "gmail-thread",
          internalDate: String(Date.parse("2026-12-24T10:00:00.000Z")),
          payload: {
            mimeType: "text/plain",
            body: { data: bodyData },
            headers: [
              { name: "From", value: "LinkedIn <jobs-noreply@linkedin.com>" },
              { name: "Subject", value: "Application update" },
            ],
          },
        }));
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    const first = await call("a", "/api/gmail/sync", { days: 30 });
    const second = await call("a", "/api/gmail/sync", { days: 30 });
    const third = await call("a", "/api/gmail/sync", { days: 30 });
    expect(await first.json()).toMatchObject({ complete: false, nextFolder: "inbox" });
    expect(await second.json()).toMatchObject({ complete: false, nextFolder: "sent" });
    expect(await third.json()).toMatchObject({ complete: true, nextFolder: null });
    expect(listUrls).toHaveLength(3);

    const queries = listUrls.map((url) => url.searchParams.get("q") ?? "");
    const dateRanges = queries.map((query) => query.match(/after:\S+ before:\S+/u)?.[0]);
    expect(dateRanges[1]).toBe(dateRanges[0]);
    expect(dateRanges[2]).toBe(dateRanges[0]);
    expect(queries.map((query) => /in:inbox/u.test(query) ? "inbox" : "sent"))
      .toEqual(["inbox", "inbox", "sent"]);
    expect(queries[0]).toContain("\"kadro\"");
    expect(queries[0]).toContain("\"CV indirildi\"");
    expect(listUrls[1].searchParams.get("pageToken")).toBe("page-2");
    expect(db.sqlite.prepare("SELECT company, role, body_application_confirmation FROM email_messages WHERE provider_message_id = 'gmail-message'").get())
      .toEqual({ company: "Acme", role: "Senior Backend Engineer", body_application_confirmation: 1 });
    expect(db.sqlite.prepare("SELECT company, role, message_type, confidence FROM email_messages WHERE provider_message_id = 'gmail-download'").get())
      .toEqual({ company: "acme", role: "Senior Backend Engineer", message_type: "cv_downloaded", confidence: 94 });
    const classified = await call("a", "/api/gmail/classify");
    expect(await classified.json()).toMatchObject({ autoCreated: 1, classified: 2 });
    expect(db.sqlite.prepare("SELECT company, role FROM applications WHERE user_id = 'a'").get())
      .toEqual({ company: "Acme", role: "Senior Backend Engineer" });
    expect(db.sqlite.prepare("SELECT application_id, message_type FROM email_messages WHERE provider_message_id = 'gmail-download'").get())
      .toEqual({ application_id: expect.any(String), message_type: "cv_downloaded" });
    const applications = await call("a", "/api/applications", undefined, "GET");
    expect(await applications.json()).toMatchObject({ responseCount: 1 });
  });
});

describe("Gmail review", () => {
  it("includes Gmail message IDs for review links", async () => {
    db.sqlite.prepare(
      "UPDATE email_messages SET provider_thread_id = ?, message_type = ?, confidence = ?, review_status = ? WHERE id = 'e-a'",
    ).run("thread-a", "in_review", 90, "pending");

    const response = await call("a", "/api/gmail/review", undefined, "GET");
    const result = await response.json() as { messages: Array<{ provider_message_id: string; provider_thread_id: string }> };

    expect(result.messages).toContainEqual(expect.objectContaining({
      provider_message_id: "p-a",
      provider_thread_id: "thread-a",
    }));
  });

  it("does not create an application from an unconfirmed email", async () => {
    const response = await call("a", "/api/gmail/review/e-a/approve", { company: "Acme", role: "Frontend" });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: expect.stringContaining("unconfirmed messages cannot create applications") });
    expect(count("applications")).toBe(0);
    expect(count("application_events")).toBe(0);
  });

  it("rejects malformed or non-object review request bodies", async () => {
    for (const body of ["{", "[]"]) {
      const response = await app.request("/api/gmail/review/e-a/approve", {
        method: "POST",
        headers: { Cookie: "iskanka_session=s-a", "Content-Type": "application/json" },
        body,
      }, environment());
      expect(response.status).toBe(400);
    }
    expect(count("applications")).toBe(0);
  });

  it("does not expose another user's message or application", async () => {
    expect((await call("a", "/api/gmail/review/e-b/approve", { applicationId: "app-b" })).status).toBe(404);
    db.sqlite.exec("INSERT INTO applications (id, company, role, status, created_at, updated_at, user_id) VALUES ('app-b', 'Acme', 'Frontend', 'applied', '2027', '2027', 'b')");
    expect((await call("b", "/api/gmail/review/e-b/approve", { applicationId: "app-b" })).status).toBe(200);
    const application = db.sqlite.prepare("SELECT id FROM applications WHERE user_id = 'b'").get() as { id: string };
    expect((await call("a", "/api/gmail/review/e-a/approve", { applicationId: application.id })).status).toBe(404);
  });

  it("changes an existing application status only when requested", async () => {
    db.sqlite.exec("INSERT INTO applications (id, company, role, status, created_at, updated_at, user_id) VALUES ('app', 'Acme', 'FE', 'applied', '2027', '2027', 'a')");
    expect((await call("a", "/api/gmail/review/e-a/approve", { applicationId: "app" })).status).toBe(200);
    expect(db.sqlite.prepare("SELECT status FROM applications WHERE id = 'app'").get()).toEqual({ status: "applied" });

    db.sqlite.exec("UPDATE email_messages SET review_status = 'pending' WHERE id = 'e-a'");
    expect((await call("a", "/api/gmail/review/e-a/approve", { applicationId: "app", status: "interview" })).status).toBe(200);
    expect(db.sqlite.prepare("SELECT status FROM applications WHERE id = 'app'").get()).toEqual({ status: "interview" });
    expect(count("application_events")).toBe(1);
  });

  it("dismisses a message and prevents later approval", async () => {
    expect((await call("a", "/api/gmail/review/e-a/dismiss")).status).toBe(200);
    expect((await call("a", "/api/gmail/review/e-a/approve", { applicationId: "app-a" })).status).toBe(409);
    expect(count("applications")).toBe(0);
  });
});

describe("Gmail message and activity views", () => {
  it("reports the last successful Gmail sync separately from account connection time", async () => {
    db.sqlite.prepare(
      "INSERT INTO sync_state (id, user_id, mail_account_id, status, last_sync_at, last_success_at, error, updated_at) VALUES ('sync-a', 'a', 'm-a', 'idle', '2027-01-02T10:00:00.000Z', '2027-01-02T10:00:00.000Z', NULL, '2027')",
    ).run();

    const response = await call("a", "/api/gmail/status", undefined, "GET");
    expect(await response.json()).toMatchObject({
      connected: true,
      account: { provider_email: "a@example.com" },
      sync: {
        status: "idle",
        last_success_at: "2027-01-02T10:00:00.000Z",
        error: null,
      },
    });
  });

  it("paginates all synced candidate messages without mixing users", async () => {
    const insert = db.sqlite.prepare(
      "INSERT INTO email_messages (id, mail_account_id, user_id, provider_message_id, folder, created_at) VALUES (?, 'm-a', 'a', ?, 'inbox', '2027')",
    );
    for (let index = 0; index < 10; index += 1) insert.run(`page-${index}`, `provider-${index}`);

    const first = await call("a", "/api/gmail/messages?offset=0", undefined, "GET");
    const second = await call("a", "/api/gmail/messages?offset=10", undefined, "GET");
    const firstPage = await first.json() as { messages: unknown[]; totalCount: number; offset: number; inboxCount: number };
    const secondPage = await second.json() as { messages: unknown[]; totalCount: number; offset: number };

    expect(firstPage).toMatchObject({ totalCount: 11, offset: 0, inboxCount: 11 });
    expect(firstPage.messages).toHaveLength(10);
    expect(secondPage).toMatchObject({ totalCount: 11, offset: 10 });
    expect(secondPage.messages).toHaveLength(1);

    const invalid = await call("a", "/api/gmail/messages?offset=-1", undefined, "GET");
    expect(invalid.status).toBe(400);
  });

  it("shows approved email developments with their application and recorded stage events", async () => {
    db.sqlite.exec(`
      INSERT INTO applications (id, company, role, status, created_at, updated_at, user_id)
        VALUES ('app-a', 'Acme', 'Frontend', 'interview', '2027', '2027', 'a');
      INSERT INTO application_events (id, application_id, event_type, old_status, new_status, created_at, user_id)
        VALUES ('event-a', 'app-a', 'status_changed', 'applied', 'interview', '2027-01-02T10:00:00.000Z', 'a');
      UPDATE email_messages
        SET provider_thread_id = 'thread-a', message_type = 'interview', confidence = 96,
            suggested_status = 'interview', application_id = 'app-a', review_status = 'approved'
        WHERE id = 'e-a';
    `);

    const response = await call("a", "/api/gmail/activities", undefined, "GET");
    const result = await response.json() as {
      messages: Array<{ id: string; company: string; role: string; application_status: string; review_status: string }>;
      events: Array<{ id: string; application_id: string; new_status: string }>;
    };

    expect(result.messages).toContainEqual(expect.objectContaining({
      id: "e-a",
      company: "Acme",
      role: "Frontend",
      application_status: "interview",
      review_status: "approved",
    }));
    expect(result.events).toContainEqual(expect.objectContaining({
      id: "event-a",
      application_id: "app-a",
      new_status: "interview",
    }));
    expect(result.messages.some((item) => item.id === "e-b")).toBe(false);
  });
});

describe("Gmail classification", () => {
  it("automatically records a clearly confirmed application with an inferred role", async () => {
    db.sqlite.prepare(
      "UPDATE email_messages SET sender = ?, subject = ?, snippet = ?, internal_date = ? WHERE id = 'e-a'",
    ).run(
      "LinkedIn <jobs-noreply@linkedin.com>",
      "Başvurunuz Takımca şirketine gönderildi",
      "Senior Frontend Developer pozisyonu için başvurunuz alındı.",
      "2026-12-24T10:00:00.000Z",
    );

    const response = await call("a", "/api/gmail/classify");
    expect(await response.json()).toMatchObject({ classified: 1, autoCreated: 1, autoLinked: 0 });
    expect(db.sqlite.prepare("SELECT company, role, status, applied_at FROM applications WHERE user_id = 'a'").get())
      .toEqual({ company: "Takımca", role: "Senior Frontend Developer", status: "applied", applied_at: "2026-12-24" });
    expect(db.sqlite.prepare("SELECT review_status, classified_at FROM email_messages WHERE id = 'e-a'").get())
      .toMatchObject({ review_status: "approved" });
    expect(count("application_events")).toBe(1);
  });

  it("links a confirmed application to one exact existing record without changing its status", async () => {
    db.sqlite.exec(
      "INSERT INTO applications (id, company, role, status, created_at, updated_at, user_id) VALUES ('app-a', 'Acme', 'Frontend Developer', 'interview', '2027', '2027', 'a')",
    );
    db.sqlite.prepare(
      "UPDATE email_messages SET sender = ?, subject = ?, snippet = ? WHERE id = 'e-a'",
    ).run("jobs@acme.com", "Your application for Frontend Developer has been received", "We received your application.");

    const response = await call("a", "/api/gmail/classify");
    expect(await response.json()).toMatchObject({ autoCreated: 0, autoLinked: 1 });
    expect(db.sqlite.prepare("SELECT status FROM applications WHERE id = 'app-a'").get()).toEqual({ status: "interview" });
    expect(db.sqlite.prepare("SELECT application_id, review_status FROM email_messages WHERE id = 'e-a'").get())
      .toEqual({ application_id: "app-a", review_status: "approved" });
  });

  it("links a later email to an existing application through its Gmail thread", async () => {
    db.sqlite.exec(`
      INSERT INTO applications (id, company, role, status, created_at, updated_at, user_id)
        VALUES ('app-a', 'Acme', 'Frontend Developer', 'applied', '2027', '2027', 'a');
      UPDATE email_messages SET provider_thread_id = 'thread-a', application_id = 'app-a',
        review_status = 'approved', classified_at = '2027' WHERE id = 'e-a';
      INSERT INTO email_messages (
        id, mail_account_id, user_id, provider_message_id, provider_thread_id, sender, subject, snippet,
        folder, created_at, review_status
      ) VALUES (
        'e-stage', 'm-a', 'a', 'provider-stage', 'thread-a', 'jobs@linkedin.com',
        'Application update: interview invitation', 'Please review this application update.',
        'inbox', '2027', 'pending'
      );
    `);

    const response = await call("a", "/api/gmail/classify");
    expect(await response.json()).toMatchObject({ classified: 1, autoCreated: 0, autoLinked: 0 });
    expect(db.sqlite.prepare("SELECT message_type, application_id, review_status FROM email_messages WHERE id = 'e-stage'").get())
      .toEqual({ message_type: "interview", application_id: "app-a", review_status: "pending" });
  });

  it("auto-records a confirmed application when the position is unknown", async () => {
    db.sqlite.prepare(
      "UPDATE email_messages SET sender = ?, subject = ?, snippet = ?, body_application_confirmation = 1 WHERE id = 'e-a'",
    ).run("İBB <ik@ibb.gov.tr>", "Başvurunuz alındı", "Başvurunuz başarıyla kaydedilmiştir.");

    const response = await call("a", "/api/gmail/classify");
    expect(await response.json()).toMatchObject({ autoCreated: 1 });
    expect(db.sqlite.prepare("SELECT company, role, status FROM applications WHERE user_id = 'a'").get())
      .toEqual({ company: "İBB", role: "Pozisyon bilgisi bekleniyor", status: "applied" });
    expect(db.sqlite.prepare("SELECT review_status FROM email_messages WHERE id = 'e-a'").get())
      .toEqual({ review_status: "approved" });
  });

  it("does not create an application from an open job notice", async () => {
    db.sqlite.prepare(
      "UPDATE email_messages SET subject = ?, snippet = ?, sender = ? WHERE id = 'e-a'",
    ).run("İBB personel alımı", "Başvurular 15 Ocak'a kadar alınacaktır. Kadro: Bilgisayar Mühendisi", "ik@ibb.gov.tr");

    const response = await call("a", "/api/gmail/classify");
    expect(await response.json()).toMatchObject({ autoCreated: 0, autoLinked: 0 });
    expect(count("applications")).toBe(0);
    expect(db.sqlite.prepare("SELECT review_status FROM email_messages WHERE id = 'e-a'").get())
      .toEqual({ review_status: "pending" });
  });

  it("leaves unconfirmed messages in review and processes pending rows in distinct batches", async () => {
    db.sqlite.prepare(
      "UPDATE email_messages SET subject = ?, snippet = ? WHERE id = 'e-a'",
    ).run("Frontend role", "Please review our open positions.");
    const insert = db.sqlite.prepare(
      "INSERT INTO email_messages (id, mail_account_id, user_id, provider_message_id, folder, subject, snippet, created_at) VALUES (?, 'm-a', 'a', ?, 'inbox', 'Monthly newsletter', 'Open positions', '2027')",
    );
    for (let index = 0; index < 200; index += 1) {
      insert.run(`batch-${index}`, `provider-batch-${index}`);
    }

    const first = await call("a", "/api/gmail/classify");
    const second = await call("a", "/api/gmail/classify");
    expect(await first.json()).toMatchObject({ classified: 200 });
    expect(await second.json()).toMatchObject({ classified: 1 });
    expect(count("applications")).toBe(0);
    expect(db.sqlite.prepare("SELECT COUNT(*) AS count FROM email_messages WHERE user_id = 'a' AND classified_at IS NOT NULL").get())
      .toEqual({ count: 201 });
  });
});

describe("account and Gmail security", () => {
  it("sets Secure session cookies for HTTPS requests", async () => {
    const response = await app.request("https://iskanka.test/api/auth/logout", {
      method: "POST",
      headers: { Cookie: "iskanka_session=s-a" },
    }, environment());
    expect(response.headers.get("Set-Cookie")).toContain("Secure");
  });

  it("requires SESSION_SECRET before starting Gmail OAuth", async () => {
    const response = await app.request(
      "/api/gmail/connect",
      { headers: { Cookie: "iskanka_session=s-a" } },
      { DB: db.DB },
    );
    expect(response.status).toBe(500);
  });

  it("revokes the stored Google token on disconnect", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const keyMaterial = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("test-secret"));
    const key = await crypto.subtle.importKey("raw", keyMaterial, "AES-GCM", false, ["encrypt"]);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const cipher = new Uint8Array(await crypto.subtle.encrypt(
      { name: "AES-GCM", iv },
      key,
      new TextEncoder().encode("refresh"),
    ));
    const encrypted = `${btoa(String.fromCharCode(...iv))}.${btoa(String.fromCharCode(...cipher))}`;
    db.sqlite.prepare("UPDATE mail_accounts SET encrypted_refresh_token = ? WHERE user_id = 'a'").run(encrypted);

    await expect((await call("a", "/api/gmail/disconnect")).json()).resolves.toEqual({ ok: true, revoked: true });
    expect(fetchMock).toHaveBeenCalledWith("https://oauth2.googleapis.com/revoke", expect.anything());
  });

  it("deletes only the signed-in user's data", async () => {
    db.sqlite.exec(`
      INSERT INTO applications (id, company, role, status, created_at, updated_at, user_id)
        VALUES ('app-a', 'Acme', 'FE', 'applied', '2027', '2027', 'a');
      INSERT INTO applications (id, company, role, status, created_at, updated_at, user_id)
        VALUES ('app-b', 'Acme', 'FE', 'applied', '2027', '2027', 'b');
      INSERT INTO application_events (id, application_id, event_type, new_status, created_at, user_id)
        VALUES ('event-a', 'app-a', 'status_changed', 'applied', '2027', 'a');
      INSERT INTO application_events (id, application_id, event_type, new_status, created_at, user_id)
        VALUES ('event-b', 'app-b', 'status_changed', 'applied', '2027', 'b');
    `);
    await call("a", "/api/gmail/review/e-a/approve", { applicationId: "app-a" });
    await call("b", "/api/gmail/review/e-b/approve", { applicationId: "app-b" });
    expect((await call("a", "/api/account", undefined, "DELETE")).status).toBe(200);

    for (const table of ["users", "applications", "application_events", "email_messages", "mail_accounts", "sessions"]) {
      expect(count(table)).toBe(1);
    }
  });
});
