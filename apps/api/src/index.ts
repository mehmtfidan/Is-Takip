import { Hono } from "hono";
import { classifyEmail, inferCompany, inferCompanyFromSubject, inferRole, normalize } from "./classifier";
import type { EmailClassification } from "./classifier";

type Bindings = {
  DB: D1Database;
  GOOGLE_CLIENT_ID: string;
  GOOGLE_CLIENT_SECRET: string;
  GOOGLE_REDIRECT_URI: string;
  SESSION_SECRET: string;
  DEV_ALLOWED_EMAILS?: string;
  APP_ENV?: string;
  GMAIL_CLIENT_ID: string;
  GMAIL_CLIENT_SECRET: string;
  GMAIL_REDIRECT_URI: string;
  APP_URL?: string;
  ASSETS: Fetcher;
};

type Variables = {
  userId: string;
};

type ApplicationInput = {
  company: string;
  role: string;
  source?: string | null;
  applied_at?: string | null;
  status?: ApplicationStatus;
  cv_version?: string | null;
  notes?: string | null;
};

type SyncCursor = {
  folder: "inbox" | "sent";
  pageToken?: string;
  days: number;
  rangeStart: string;
  rangeEnd: string;
};

const applicationStatuses = ["applied", "in_review", "action_required", "interview", "offer", "rejected", "withdrawn"] as const;
type ApplicationStatus = (typeof applicationStatuses)[number];
const missingCompany = "Şirket bilgisi bekleniyor";
const missingRole = "Pozisyon bilgisi bekleniyor";
const app = new Hono<{ Bindings: Bindings; Variables: Variables }>();

function isEmailMessageType(value: string): value is EmailClassification["messageType"] {
  switch (value) {
    case "application_received":
    case "viewed":
    case "cv_downloaded":
    case "document_request":
    case "interview":
    case "offer":
    case "rejected":
    case "in_review":
    case "general":
      return true;
    default:
      return false;
  }
}

function isSuggestedApplicationStatus(
  value: string | null,
): value is NonNullable<EmailClassification["suggestedStatus"]> {
  return value === "applied" || value === "in_review" || value === "action_required"
    || value === "interview" || value === "offer" || value === "rejected";
}

function storedBodyClassification(message: {
  message_type: string | null;
  confidence: number | null;
  suggested_status: string | null;
  evidence: string | null;
}): EmailClassification | null {
  if (!message.message_type || !isEmailMessageType(message.message_type)
    || message.message_type === "general" || message.confidence === null || message.confidence < 70) {
    return null;
  }
  return {
    messageType: message.message_type,
    confidence: message.confidence,
    suggestedStatus: isSuggestedApplicationStatus(message.suggested_status) ? message.suggested_status : null,
    evidence: message.evidence ?? "E-posta gövdesinden başvuru gelişmesi algılandı",
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function googleErrorReason(responseBody: string): string | undefined {
  try {
    const payload: unknown = JSON.parse(responseBody);
    if (!isRecord(payload) || !isRecord(payload.error) || !Array.isArray(payload.error.errors)) {
      return undefined;
    }
    for (const detail of payload.error.errors) {
      if (isRecord(detail) && typeof detail.reason === "string" && /^[A-Za-z0-9._-]{1,80}$/.test(detail.reason)) {
        return detail.reason;
      }
    }
  } catch {
    return undefined;
  }
  return undefined;
}

type GmailPayloadPart = {
  mimeType?: string;
  body?: { data?: string };
  parts?: GmailPayloadPart[];
};

function decodeGmailBody(data: string | undefined): string | null {
  if (!data || !/^[A-Za-z0-9_-]*={0,2}$/u.test(data)) return null;
  const base64 = data.replace(/-/gu, "+").replace(/_/gu, "/");
  if (base64.length % 4 === 1) return null;
  const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
  const binary = atob(padded);
  return new TextDecoder().decode(Uint8Array.from(binary, (character) => character.charCodeAt(0)));
}

function stripQuotedHistory(text: string): string {
  const quoteMarkers = [
    /\n\s*On .{1,180}\bwrote:\s*\n/iu,
    /\n\s*-{2,}\s*(?:Original Message|Forwarded message)\s*-{2,}/iu,
    /\n\s*(?:From|Gönderen|Kimden):\s[^\n]*\n\s*(?:Sent|Date|Gönderildi|Tarih):/iu,
  ];
  const quoteStart = quoteMarkers
    .map((marker) => marker.exec(text)?.index)
    .filter((index): index is number => index !== undefined)
    .reduce((earliest, index) => Math.min(earliest, index), text.length);
  return text.slice(0, quoteStart).trim();
}

function extractEmailText(payload: GmailPayloadPart | undefined): string {
  if (!payload) return "";
  const parts: GmailPayloadPart[] = [];
  const visit = (part: GmailPayloadPart) => {
    parts.push(part);
    for (const child of part.parts ?? []) visit(child);
  };
  visit(payload);
  for (const part of parts) {
    if (part.mimeType?.toLowerCase() !== "text/plain") continue;
    const text = decodeGmailBody(part.body?.data);
    if (text) return stripQuotedHistory(text);
  }
  for (const part of parts) {
    if (part.mimeType?.toLowerCase() !== "text/html") continue;
    const html = decodeGmailBody(part.body?.data);
    if (html) {
      return stripQuotedHistory(html
        .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/giu, " ")
        .replace(/<[^>]*>/gu, " ")
        .replace(/&nbsp;|&#160;/giu, " ")
        .replace(/&amp;/giu, "&")
        .replace(/&lt;/giu, "<")
        .replace(/&gt;/giu, ">")
        .replace(/&quot;/giu, "\"")
        .replace(/&#39;|&apos;/giu, "'"));
    }
  }
  return "";
}

function isApplicationInput(value: unknown): value is ApplicationInput {
  if (!isRecord(value)) return false;
  const input = value;
  const optionalTextFields = ["source", "cv_version", "notes"] as const;
  const hasValidOptionalText = optionalTextFields.every((field) =>
    input[field] === undefined || input[field] === null || typeof input[field] === "string"
  );
  const hasValidStatus = input.status === undefined ||
    (typeof input.status === "string" && applicationStatuses.some((status) => status === input.status));
  const hasValidAppliedAt = input.applied_at === undefined || input.applied_at === null ||
    (typeof input.applied_at === "string" && !Number.isNaN(Date.parse(input.applied_at)));

  return typeof input.company === "string" && typeof input.role === "string" &&
    hasValidOptionalText && hasValidStatus && hasValidAppliedAt;
}

function cookieSecurityAttribute(requestUrl: string): string {
  return new URL(requestUrl).protocol === "https:" ? "; Secure" : "";
}

function parseCookies(header: string | undefined): Record<string, string> {
  const cookies: Record<string, string> = {};
  for (const part of (header ?? "").split(";")) {
    const separator = part.indexOf("=");
    if (separator < 0) continue;
    const key = part.slice(0, separator).trim();
    cookies[key] = decodeURIComponent(part.slice(separator + 1).trim());
  }
  return cookies;
}

async function deriveEncryptionKey(secret: string): Promise<CryptoKey> {
  if (!secret) throw new Error("SESSION_SECRET is not configured");
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(secret));
  return crypto.subtle.importKey("raw", digest, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

async function encryptSecret(secret: string, sessionSecret: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    await deriveEncryptionKey(sessionSecret),
    new TextEncoder().encode(secret),
  );
  return `${bytesToBase64(iv)}.${bytesToBase64(new Uint8Array(encrypted))}`;
}

async function decryptSecret(encrypted: string, sessionSecret: string): Promise<string> {
  const [ivValue, cipherValue] = encrypted.split(".");
  const decrypted = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: base64ToBytes(ivValue) },
    await deriveEncryptionKey(sessionSecret),
    base64ToBytes(cipherValue),
  );
  return new TextDecoder().decode(decrypted);
}

async function revokeGoogleToken(encrypted: string, sessionSecret: string): Promise<boolean> {
  try {
    const token = await decryptSecret(encrypted, sessionSecret);
    const response = await fetch("https://oauth2.googleapis.com/revoke", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token }),
    });
    return response.ok;
  } catch {
    return false;
  }
}

app.get("/api/auth/google", (context) => {
  const state = crypto.randomUUID();
  const secure = cookieSecurityAttribute(context.req.url);
  const params = new URLSearchParams({
    client_id: context.env.GOOGLE_CLIENT_ID,
    redirect_uri: context.env.GOOGLE_REDIRECT_URI,
    response_type: "code",
    scope: "openid email profile",
    state,
  });
  context.header("Set-Cookie", `iskanka_oauth_state=${encodeURIComponent(state)}; HttpOnly; Path=/api/auth/google/callback; SameSite=Lax; Max-Age=600${secure}`);
  return context.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`);
});

app.get("/api/auth/google/callback", async (context) => {
  const url = new URL(context.req.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const cookies = parseCookies(context.req.header("Cookie"));
  if (!code || !state || cookies.iskanka_oauth_state !== state) {
    return context.json({ error: "Invalid OAuth state" }, 400);
  }

  const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: context.env.GOOGLE_CLIENT_ID,
      client_secret: context.env.GOOGLE_CLIENT_SECRET,
      redirect_uri: context.env.GOOGLE_REDIRECT_URI,
      grant_type: "authorization_code",
    }),
  });
  if (!tokenResponse.ok) return context.json({ error: "Google token exchange failed" }, 502);
  const tokens = await tokenResponse.json() as { access_token?: string };
  if (!tokens.access_token) return context.json({ error: "Google token exchange failed" }, 502);

  const profileResponse = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
    headers: { Authorization: `Bearer ${tokens.access_token}` },
  });
  if (!profileResponse.ok) return context.json({ error: "Google profile request failed" }, 502);
  const profile = await profileResponse.json() as { sub?: string; email?: string; name?: string };
  if (!profile.sub || !profile.email) return context.json({ error: "Google profile incomplete" }, 502);

  const email = profile.email.trim().toLowerCase();
  const allowed = (context.env.DEV_ALLOWED_EMAILS ?? "")
    .split(",").map((item) => item.trim().toLowerCase()).filter(Boolean);
  const invite = await context.env.DB.prepare("SELECT 1 FROM invites WHERE email = ?").bind(email).first();
  if (!allowed.includes(email) && !invite) {
    return context.json({ error: "This account is not invited" }, 403);
  }

  const now = new Date().toISOString();
  await context.env.DB.prepare(
    "INSERT INTO users (id, email, display_name, created_at, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET email = excluded.email, display_name = excluded.display_name, updated_at = excluded.updated_at",
  ).bind(profile.sub, email, profile.name ?? null, now, now).run();
  await context.env.DB.prepare("UPDATE invites SET accepted_at = COALESCE(accepted_at, ?) WHERE email = ?").bind(now, email).run();

  const sessionId = crypto.randomUUID();
  const expires = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
  await context.env.DB.prepare(
    "INSERT INTO sessions (id, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)",
  ).bind(sessionId, profile.sub, expires, now).run();

  const secure = cookieSecurityAttribute(context.req.url);
  context.header("Set-Cookie", `iskanka_oauth_state=; HttpOnly; Path=/api/auth/google/callback; SameSite=Lax; Max-Age=0${secure}`);
  context.header("Set-Cookie", `iskanka_session=${encodeURIComponent(sessionId)}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${7 * 24 * 60 * 60}${secure}`, { append: true });
  return context.redirect(context.env.APP_URL ?? "http://127.0.0.1:5173/");
});

app.post("/api/auth/logout", async (context) => {
  const cookies = parseCookies(context.req.header("Cookie"));
  if (cookies.iskanka_session) {
    await context.env.DB.prepare("DELETE FROM sessions WHERE id = ?").bind(cookies.iskanka_session).run();
  }
  const secure = cookieSecurityAttribute(context.req.url);
  context.header("Set-Cookie", `iskanka_session=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0${secure}`);
  return context.json({ ok: true });
});

app.get("/api/auth/me", async (context) => {
  const cookies = parseCookies(context.req.header("Cookie"));
  if (!cookies.iskanka_session) return context.json({ authenticated: false }, 401);
  const session = await context.env.DB.prepare(
    "SELECT users.id, users.email, users.display_name FROM sessions JOIN users ON users.id = sessions.user_id WHERE sessions.id = ? AND sessions.expires_at > ?",
  ).bind(cookies.iskanka_session, new Date().toISOString()).first<{ id: string; email: string; display_name: string | null }>();
  if (!session) return context.json({ authenticated: false }, 401);
  return context.json({ authenticated: true, user: session });
});

app.get("/api/gmail/connect", async (context) => {
  const cookies = parseCookies(context.req.header("Cookie"));
  if (!cookies.iskanka_session) return context.json({ error: "Unauthorized" }, 401);
  const session = await context.env.DB.prepare(
    "SELECT user_id FROM sessions WHERE id = ? AND expires_at > ?",
  ).bind(cookies.iskanka_session, new Date().toISOString()).first<{ user_id: string }>();
  if (!session) return context.json({ error: "Unauthorized" }, 401);
  if (!context.env.SESSION_SECRET) return context.json({ error: "SESSION_SECRET is not configured" }, 500);

  const state = crypto.randomUUID();
  const secure = cookieSecurityAttribute(context.req.url);
  const params = new URLSearchParams({
    client_id: context.env.GMAIL_CLIENT_ID,
    redirect_uri: context.env.GMAIL_REDIRECT_URI,
    response_type: "code",
    scope: "openid email profile https://www.googleapis.com/auth/gmail.readonly",
    access_type: "offline",
    prompt: "consent",
    state,
  });
  context.header("Set-Cookie", `iskanka_gmail_state=${encodeURIComponent(state)}; HttpOnly; Path=/api/gmail/callback; SameSite=Lax; Max-Age=600${secure}`);
  return context.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`);
});

app.get("/api/gmail/callback", async (context) => {
  const cookies = parseCookies(context.req.header("Cookie"));
  if (!cookies.iskanka_session) return context.json({ error: "Unauthorized" }, 401);
  const session = await context.env.DB.prepare(
    "SELECT sessions.user_id, users.email FROM sessions JOIN users ON users.id = sessions.user_id WHERE sessions.id = ? AND sessions.expires_at > ?",
  ).bind(cookies.iskanka_session, new Date().toISOString()).first<{ user_id: string; email: string }>();
  if (!session) return context.json({ error: "Unauthorized" }, 401);
  if (!context.env.SESSION_SECRET) return context.json({ error: "SESSION_SECRET is not configured" }, 500);

  const url = new URL(context.req.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  if (!code || !state || cookies.iskanka_gmail_state !== state) {
    return context.json({ error: "Invalid Gmail OAuth state" }, 400);
  }

  const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: context.env.GMAIL_CLIENT_ID,
      client_secret: context.env.GMAIL_CLIENT_SECRET,
      redirect_uri: context.env.GMAIL_REDIRECT_URI,
      grant_type: "authorization_code",
    }),
  });
  if (!tokenResponse.ok) return context.json({ error: "Gmail token exchange failed" }, 502);
  const tokens = await tokenResponse.json() as { access_token?: string; refresh_token?: string };
  if (!tokens.access_token) return context.json({ error: "Gmail token exchange failed" }, 502);

  const profileResponse = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
    headers: { Authorization: `Bearer ${tokens.access_token}` },
  });
  if (!profileResponse.ok) return context.json({ error: "Gmail account request failed" }, 502);
  const profile = await profileResponse.json() as { email?: string };
  if (!profile.email) return context.json({ error: "Gmail account incomplete" }, 502);

  const providerEmail = profile.email.trim().toLowerCase();
  if (providerEmail !== session.email.toLowerCase()) {
    return context.json({ error: "Gmail account must match the signed-in account" }, 403);
  }

  const existing = await context.env.DB.prepare(
    "SELECT id, encrypted_refresh_token FROM mail_accounts WHERE user_id = ?",
  ).bind(session.user_id).first<{ id: string; encrypted_refresh_token: string }>();
  const refreshToken = tokens.refresh_token ?? existing?.encrypted_refresh_token;
  if (!refreshToken) return context.json({ error: "Gmail refresh token unavailable" }, 502);
  const storedRefreshToken = tokens.refresh_token
    ? await encryptSecret(tokens.refresh_token, context.env.SESSION_SECRET)
    : refreshToken;

  const accountId = existing?.id ?? crypto.randomUUID();
  const now = new Date().toISOString();
  await context.env.DB.prepare(
    "INSERT INTO mail_accounts (id, user_id, provider, provider_email, encrypted_refresh_token, scopes, status, created_at, updated_at) VALUES (?, ?, 'google', ?, ?, ?, 'connected', ?, ?) ON CONFLICT(user_id) DO UPDATE SET provider_email = excluded.provider_email, encrypted_refresh_token = excluded.encrypted_refresh_token, scopes = excluded.scopes, status = 'connected', updated_at = excluded.updated_at",
  ).bind(accountId, session.user_id, providerEmail, storedRefreshToken, "openid email profile https://www.googleapis.com/auth/gmail.readonly", now, now).run();

  await context.env.DB.prepare(
    "INSERT INTO sync_state (id, user_id, mail_account_id, last_history_id, last_sync_at, last_success_at, status, error, updated_at) VALUES (?, ?, ?, NULL, NULL, NULL, 'idle', NULL, ?) ON CONFLICT(user_id) DO UPDATE SET mail_account_id = excluded.mail_account_id, status = 'idle', error = NULL, updated_at = excluded.updated_at",
  ).bind(existing?.id ? crypto.randomUUID() : crypto.randomUUID(), session.user_id, accountId, now).run();

  const secure = cookieSecurityAttribute(context.req.url);
  context.header("Set-Cookie", `iskanka_gmail_state=; HttpOnly; Path=/api/gmail/callback; SameSite=Lax; Max-Age=0${secure}`);
  return context.redirect(context.env.APP_URL ?? "http://127.0.0.1:5173/");
});

app.get("/api/gmail/status", async (context) => {
  const cookies = parseCookies(context.req.header("Cookie"));
  if (!cookies.iskanka_session) return context.json({ connected: false }, 401);
  const session = await context.env.DB.prepare(
    "SELECT user_id FROM sessions WHERE id = ? AND expires_at > ?",
  ).bind(cookies.iskanka_session, new Date().toISOString()).first<{ user_id: string }>();
  if (!session) return context.json({ connected: false }, 401);
  const account = await context.env.DB.prepare(
    "SELECT provider_email, status, updated_at FROM mail_accounts WHERE user_id = ?",
  ).bind(session.user_id).first<{ provider_email: string; status: string; updated_at: string }>();
  const sync = account
    ? await context.env.DB.prepare(
      "SELECT last_sync_at, last_success_at, status, error FROM sync_state WHERE user_id = ?",
    ).bind(session.user_id).first<{
      last_sync_at: string | null;
      last_success_at: string | null;
      status: string;
      error: string | null;
    }>()
    : null;
  return context.json(account
    ? { connected: account.status === "connected", account, sync: sync ?? null }
    : { connected: false, sync: null });
});

app.get("/api/gmail/messages", async (context) => {
  const cookies = parseCookies(context.req.header("Cookie"));
  if (!cookies.iskanka_session) return context.json({ error: "Unauthorized" }, 401);
  const session = await context.env.DB.prepare(
    "SELECT sessions.user_id FROM sessions JOIN users ON users.id = sessions.user_id WHERE sessions.id = ? AND sessions.expires_at > ?",
  ).bind(cookies.iskanka_session, new Date().toISOString()).first<{ user_id: string }>();
  if (!session) return context.json({ error: "Unauthorized" }, 401);
  const account = await context.env.DB.prepare(
    "SELECT id FROM mail_accounts WHERE user_id = ?",
  ).bind(session.user_id).first<{ id: string }>();
  const offset = Number(context.req.query("offset") ?? "0");
  if (!Number.isSafeInteger(offset) || offset < 0) {
    return context.json({ error: "offset must be a non-negative integer" }, 400);
  }
  if (!account) return context.json({ inboxCount: 0, sentCount: 0, totalCount: 0, offset, messages: [] });

  const counts = await context.env.DB.prepare(
    "SELECT folder, COUNT(*) AS count FROM email_messages WHERE mail_account_id = ? GROUP BY folder",
  ).bind(account.id).all<{ folder: string; count: number }>();
  const countMap = new Map((counts.results ?? []).map((row) => [row.folder, Number(row.count)]));
  const total = await context.env.DB.prepare(
    "SELECT COUNT(*) AS count FROM email_messages WHERE mail_account_id = ?",
  ).bind(account.id).first<{ count: number }>();
  const messages = await context.env.DB.prepare(
    "SELECT id, provider_message_id, provider_thread_id, sender, recipients, subject, internal_date, snippet, folder, company, role, message_type, application_id FROM email_messages WHERE mail_account_id = ? ORDER BY internal_date DESC LIMIT 10 OFFSET ?",
  ).bind(account.id, offset).all();

  return context.json({
    inboxCount: countMap.get("inbox") ?? 0,
    sentCount: countMap.get("sent") ?? 0,
    totalCount: Number(total?.count ?? 0),
    offset,
    messages: messages.results ?? [],
  });
});

app.post("/api/gmail/classify", async (context) => {
  const cookies = parseCookies(context.req.header("Cookie"));
  if (!cookies.iskanka_session) return context.json({ error: "Unauthorized" }, 401);
  const session = await context.env.DB.prepare(
    "SELECT sessions.user_id FROM sessions JOIN users ON users.id = sessions.user_id WHERE sessions.id = ? AND sessions.expires_at > ?",
  ).bind(cookies.iskanka_session, new Date().toISOString()).first<{ user_id: string }>();
  if (!session) return context.json({ error: "Unauthorized" }, 401);
  const account = await context.env.DB.prepare(
    "SELECT id FROM mail_accounts WHERE user_id = ?",
  ).bind(session.user_id).first<{ id: string }>();
  if (!account) return context.json({ error: "Gmail is not connected" }, 409);

  const messages = await context.env.DB.prepare(
    "SELECT id, provider_thread_id, sender, recipients, subject, snippet, folder, internal_date, company, role, body_application_confirmation, message_type, confidence, suggested_status, evidence FROM email_messages WHERE mail_account_id = ? AND review_status = 'pending' AND classified_at IS NULL ORDER BY internal_date DESC LIMIT 200",
  ).bind(account.id).all<{
    id: string;
    provider_thread_id: string | null;
    sender: string | null;
    recipients: string | null;
    subject: string | null;
    snippet: string | null;
    folder: string;
    internal_date: string | null;
    company: string | null;
    role: string | null;
    body_application_confirmation: number;
    message_type: string | null;
    confidence: number | null;
    suggested_status: string | null;
    evidence: string | null;
  }>();
  const applications = (await context.env.DB.prepare(
    "SELECT id, company, role FROM applications WHERE user_id = ?",
  ).bind(session.user_id).all<{ id: string; company: string; role: string }>()).results ?? [];
  let classified = 0;
  let autoCreated = 0;
  let autoLinked = 0;
  for (const message of messages.results ?? []) {
    const classifiedAt = new Date().toISOString();
    const sender = message.sender ?? "";
    const subject = message.subject ?? "";
    const snippet = message.snippet ?? "";
    const result = message.body_application_confirmation
      ? {
        messageType: "application_received" as const,
        confidence: 96,
        suggestedStatus: "applied" as const,
        evidence: "Başvurunun gönderildiğini/alındığını doğrulayan ileti",
      }
      : storedBodyClassification(message)
        ?? classifyEmail(subject, snippet, sender, message.folder, message.recipients ?? "");
    const inferredCompany = message.company
      ?? inferCompany(message.folder === "sent" ? message.recipients ?? "" : sender)
      ?? inferCompanyFromSubject(subject, snippet);
    const inferredRole = message.role ?? inferRole(subject, snippet);
    const company = inferredCompany ?? missingCompany;
    const role = inferredRole ?? missingRole;
    const matches = inferredCompany && inferredRole
      ? applications.filter((item) =>
        normalize(item.company) === normalize(inferredCompany) && normalize(item.role) === normalize(inferredRole)
      )
      : [];
    let linkedApplication = matches.length === 1 ? matches[0] : null;
    let ambiguousMatch = matches.length > 1;
    if (!linkedApplication && message.provider_thread_id) {
      const threadApplications = (await context.env.DB.prepare(
        `SELECT DISTINCT applications.id, applications.company, applications.role
         FROM email_messages
         JOIN applications ON applications.id = email_messages.application_id
           AND applications.user_id = email_messages.user_id
         WHERE email_messages.user_id = ? AND email_messages.provider_thread_id = ?`,
      ).bind(session.user_id, message.provider_thread_id).all<{ id: string; company: string; role: string }>()).results ?? [];
      if (threadApplications.length === 1) {
        linkedApplication = threadApplications[0];
        ambiguousMatch = false;
      } else if (threadApplications.length > 1) {
        ambiguousMatch = true;
      }
    }
    const automaticConfirmation = result.messageType === "application_received"
      && result.confidence >= 95
      && !ambiguousMatch;
    if (automaticConfirmation && linkedApplication) {
      const linkedCompany = inferredCompany ?? linkedApplication.company;
      const linkedRole = inferredRole ?? linkedApplication.role;
      await context.env.DB.prepare(
        "UPDATE email_messages SET message_type = ?, confidence = ?, suggested_status = ?, evidence = ?, company = ?, role = ?, application_id = ?, review_status = 'approved', classified_at = ? WHERE id = ? AND review_status = 'pending'",
      ).bind(result.messageType, result.confidence, result.suggestedStatus, result.evidence, linkedCompany, linkedRole, linkedApplication.id, classifiedAt, message.id).run();
      const saved = await context.env.DB.prepare(
        "SELECT review_status FROM email_messages WHERE id = ? AND user_id = ?",
      ).bind(message.id, session.user_id).first<{ review_status: string }>();
      if (saved?.review_status === "approved") autoLinked += 1;
    } else if (automaticConfirmation) {
      const newApplicationId = crypto.randomUUID();
      const now = new Date().toISOString();
      const appliedAt = message.internal_date?.slice(0, 10) ?? null;
      await context.env.DB.batch([
        context.env.DB.prepare(
          `INSERT INTO applications (id, company, role, source, applied_at, status, created_at, updated_at, user_id)
           SELECT ?, ?, ?, 'Gmail', ?, 'applied', ?, ?, ?
           WHERE EXISTS (SELECT 1 FROM email_messages WHERE id = ? AND user_id = ? AND review_status = 'pending')
           AND (? = 0 OR NOT EXISTS (
             SELECT 1 FROM applications WHERE user_id = ?
               AND lower(trim(company)) = lower(trim(?))
               AND lower(trim(role)) = lower(trim(?))
           ))`,
        ).bind(
          newApplicationId, company, role, appliedAt, now, now, session.user_id, message.id, session.user_id,
          inferredCompany && inferredRole ? 1 : 0, session.user_id, company, role,
        ),
        context.env.DB.prepare(
          `INSERT INTO application_events (id, application_id, event_type, old_status, new_status, created_at, user_id)
           SELECT ?, ?, 'status_changed', NULL, 'applied', ?, ?
           WHERE EXISTS (SELECT 1 FROM applications WHERE id = ? AND user_id = ?)`,
        ).bind(crypto.randomUUID(), newApplicationId, now, session.user_id, newApplicationId, session.user_id),
        context.env.DB.prepare(
          `UPDATE email_messages SET message_type = ?, confidence = ?, suggested_status = ?, evidence = ?, company = ?, role = ?, application_id = ?, review_status = 'approved', classified_at = ?
           WHERE id = ? AND user_id = ? AND review_status = 'pending'
             AND EXISTS (SELECT 1 FROM applications WHERE id = ? AND user_id = ?)`,
        ).bind(result.messageType, result.confidence, result.suggestedStatus, result.evidence, company, role, newApplicationId, classifiedAt, message.id, session.user_id, newApplicationId, session.user_id),
      ]);
      const created = await context.env.DB.prepare(
        "SELECT id FROM applications WHERE id = ? AND user_id = ?",
      ).bind(newApplicationId, session.user_id).first<{ id: string }>();
      const saved = await context.env.DB.prepare(
        "SELECT review_status FROM email_messages WHERE id = ? AND user_id = ?",
      ).bind(message.id, session.user_id).first<{ review_status: string }>();
      if (created && saved?.review_status === "approved") {
        applications.push({ id: newApplicationId, company, role });
        autoCreated += 1;
      } else {
        let racedMatch: { id: string; company: string; role: string } | null = null;
        if (inferredCompany && inferredRole) {
          const currentApplications = (await context.env.DB.prepare(
            "SELECT id, company, role FROM applications WHERE user_id = ?",
          ).bind(session.user_id).all<{ id: string; company: string; role: string }>()).results ?? [];
          const exactMatches = currentApplications.filter((item) =>
            normalize(item.company) === normalize(inferredCompany) && normalize(item.role) === normalize(inferredRole)
          );
          if (exactMatches.length === 1) racedMatch = exactMatches[0];
        }
        if (!racedMatch && message.provider_thread_id) {
          const threadApplications = (await context.env.DB.prepare(
            `SELECT DISTINCT applications.id, applications.company, applications.role
             FROM email_messages
             JOIN applications ON applications.id = email_messages.application_id
               AND applications.user_id = email_messages.user_id
             WHERE email_messages.user_id = ? AND email_messages.provider_thread_id = ?`,
          ).bind(session.user_id, message.provider_thread_id).all<{ id: string; company: string; role: string }>()).results ?? [];
          if (threadApplications.length === 1) racedMatch = threadApplications[0];
        }
        if (racedMatch) {
          await context.env.DB.prepare(
            "UPDATE email_messages SET message_type = ?, confidence = ?, suggested_status = ?, evidence = ?, company = ?, role = ?, application_id = ?, review_status = 'approved', classified_at = ? WHERE id = ? AND user_id = ? AND review_status = 'pending'",
          ).bind(result.messageType, result.confidence, result.suggestedStatus, result.evidence, inferredCompany ?? racedMatch.company, inferredRole ?? racedMatch.role, racedMatch.id, classifiedAt, message.id, session.user_id).run();
          autoLinked += 1;
        } else {
          await context.env.DB.prepare(
            "UPDATE email_messages SET message_type = ?, confidence = ?, suggested_status = ?, evidence = ?, company = ?, role = ?, application_id = NULL, classified_at = ? WHERE id = ? AND review_status = 'pending'",
          ).bind(result.messageType, result.confidence, result.suggestedStatus, result.evidence, company, role, classifiedAt, message.id).run();
        }
      }
    } else {
      await context.env.DB.prepare(
        "UPDATE email_messages SET message_type = ?, confidence = ?, suggested_status = ?, evidence = ?, company = ?, role = ?, application_id = ?, classified_at = ? WHERE id = ? AND review_status = 'pending'",
      ).bind(result.messageType, result.confidence, result.suggestedStatus, result.evidence, inferredCompany, inferredRole, ambiguousMatch ? null : linkedApplication?.id ?? null, classifiedAt, message.id).run();
    }
    classified += 1;
  }
  return context.json({ classified, autoCreated, autoLinked });
});

app.post("/api/gmail/review/:id/:action", async (context) => {
  const cookies = parseCookies(context.req.header("Cookie"));
  if (!cookies.iskanka_session) return context.json({ error: "Unauthorized" }, 401);
  const session = await context.env.DB.prepare(
    "SELECT user_id FROM sessions WHERE id = ? AND expires_at > ?",
  ).bind(cookies.iskanka_session, new Date().toISOString()).first<{ user_id: string }>();
  if (!session) return context.json({ error: "Unauthorized" }, 401);

  const id = context.req.param("id");
  const action = context.req.param("action");
  if (action !== "approve" && action !== "dismiss") return context.notFound();
  const message = await context.env.DB.prepare(
    "SELECT review_status, application_id FROM email_messages WHERE id = ? AND user_id = ?",
  ).bind(id, session.user_id).first<{ review_status: string; application_id: string | null }>();
  if (!message) return context.json({ error: "message not found" }, 404);

  const targetStatus = action === "approve" ? "approved" : "dismissed";
  if (message.review_status !== "pending") {
    if (message.review_status !== targetStatus) return context.json({ error: "message already reviewed" }, 409);
    return context.json({ ok: true, applicationId: message.application_id });
  }
  if (action === "dismiss") {
    await context.env.DB.prepare(
      "UPDATE email_messages SET review_status = 'dismissed' WHERE id = ? AND user_id = ? AND review_status = 'pending'",
    ).bind(id, session.user_id).run();
    return context.json({ ok: true });
  }

  let body: Record<string, unknown>;
  try {
    const requestBody: unknown = await context.req.json();
    if (!isRecord(requestBody)) return context.json({ error: "invalid request body" }, 400);
    body = requestBody;
  } catch {
    return context.json({ error: "invalid JSON body" }, 400);
  }
  const status = typeof body.status === "string" && body.status ? body.status : null;
  if (status && !applicationStatuses.some((allowed) => allowed === status)) {
    return context.json({ error: "invalid status" }, 400);
  }

  const now = new Date().toISOString();
  const pendingMessage = "EXISTS (SELECT 1 FROM email_messages WHERE id = ? AND user_id = ? AND review_status = 'pending')";
  const addEvent = (applicationId: string, oldStatus: string | null, newStatus: string) =>
    context.env.DB.prepare(
      `INSERT INTO application_events (id, application_id, event_type, old_status, new_status, created_at, user_id) SELECT ?, ?, 'status_changed', ?, ?, ?, ? WHERE ${pendingMessage}`,
    ).bind(crypto.randomUUID(), applicationId, oldStatus, newStatus, now, session.user_id, id, session.user_id);
  const markApproved = (applicationId: string) => context.env.DB.prepare(
    "UPDATE email_messages SET review_status = 'approved', application_id = ? WHERE id = ? AND user_id = ? AND review_status = 'pending'",
  ).bind(applicationId, id, session.user_id);

  if (typeof body.applicationId !== "string" || !body.applicationId) {
    return context.json({ error: "applicationId is required; unconfirmed messages cannot create applications" }, 400);
  }
  const applicationId = body.applicationId;
  const existing = await context.env.DB.prepare(
    "SELECT status FROM applications WHERE id = ? AND user_id = ?",
  ).bind(applicationId, session.user_id).first<{ status: string }>();
  if (!existing) return context.json({ error: "application not found" }, 404);

  const statements = status && status !== existing.status
    ? [
      addEvent(applicationId, existing.status, status),
      context.env.DB.prepare(
        `UPDATE applications SET status = ?, updated_at = ? WHERE id = ? AND user_id = ? AND ${pendingMessage}`,
      ).bind(status, now, applicationId, session.user_id, id, session.user_id),
    ]
    : [];
  await context.env.DB.batch([...statements, markApproved(applicationId)]);

  const saved = await context.env.DB.prepare(
    "SELECT application_id FROM email_messages WHERE id = ? AND user_id = ?",
  ).bind(id, session.user_id).first<{ application_id: string | null }>();
  if (!saved?.application_id) return context.json({ error: "message already reviewed" }, 409);
  return context.json({ ok: true, applicationId: saved.application_id });
});

app.get("/api/gmail/review", async (context) => {
  const cookies = parseCookies(context.req.header("Cookie"));
  if (!cookies.iskanka_session) return context.json({ error: "Unauthorized" }, 401);
  const session = await context.env.DB.prepare(
    "SELECT sessions.user_id FROM sessions JOIN users ON users.id = sessions.user_id WHERE sessions.id = ? AND sessions.expires_at > ?",
  ).bind(cookies.iskanka_session, new Date().toISOString()).first<{ user_id: string }>();
  if (!session) return context.json({ error: "Unauthorized" }, 401);
  const account = await context.env.DB.prepare(
    "SELECT id FROM mail_accounts WHERE user_id = ?",
  ).bind(session.user_id).first<{ id: string }>();
  if (!account) return context.json({ messages: [] });
  const messages = await context.env.DB.prepare(
    "SELECT id, provider_message_id, provider_thread_id, sender, subject, snippet, folder, internal_date, message_type, confidence, suggested_status, evidence, company, role, application_id FROM email_messages WHERE mail_account_id = ? AND message_type IN ('application_received','in_review') AND confidence >= 78 AND review_status = 'pending' ORDER BY confidence DESC, internal_date DESC LIMIT 100",
  ).bind(account.id).all();
  return context.json({ messages: messages.results ?? [] });
});

app.get("/api/gmail/activities", async (context) => {
  const cookies = parseCookies(context.req.header("Cookie"));
  if (!cookies.iskanka_session) return context.json({ error: "Unauthorized" }, 401);
  const session = await context.env.DB.prepare(
    "SELECT sessions.user_id FROM sessions JOIN users ON users.id = sessions.user_id WHERE sessions.id = ? AND sessions.expires_at > ?",
  ).bind(cookies.iskanka_session, new Date().toISOString()).first<{ user_id: string }>();
  if (!session) return context.json({ error: "Unauthorized" }, 401);
  const account = await context.env.DB.prepare(
    "SELECT id FROM mail_accounts WHERE user_id = ?",
  ).bind(session.user_id).first<{ id: string }>();
  const messages = account
    ? await context.env.DB.prepare(
      `SELECT email_messages.id, email_messages.provider_message_id, email_messages.provider_thread_id,
              email_messages.sender, email_messages.subject, email_messages.snippet, email_messages.folder,
              email_messages.internal_date, email_messages.message_type, email_messages.confidence,
              email_messages.suggested_status, email_messages.evidence,
              COALESCE(email_messages.company, applications.company) AS company,
              COALESCE(email_messages.role, applications.role) AS role,
              email_messages.application_id, email_messages.review_status,
              applications.status AS application_status
       FROM email_messages
       LEFT JOIN applications ON applications.id = email_messages.application_id
         AND applications.user_id = email_messages.user_id
       WHERE email_messages.mail_account_id = ?
         AND email_messages.message_type IN ('application_received','in_review','viewed','cv_downloaded','document_request','interview','offer','rejected')
         AND email_messages.confidence >= 70
         AND email_messages.review_status != 'dismissed'
       ORDER BY email_messages.internal_date DESC LIMIT 100`,
    ).bind(account.id).all()
    : { results: [] };
  const events = await context.env.DB.prepare(
    `SELECT application_events.id, application_events.event_type, application_events.old_status,
            application_events.new_status, application_events.created_at,
            applications.id AS application_id, applications.company, applications.role,
            applications.status AS application_status
     FROM application_events
     JOIN applications ON applications.id = application_events.application_id
     WHERE applications.user_id = ?
     ORDER BY application_events.created_at DESC`,
  ).bind(session.user_id).all();
  return context.json({ messages: messages.results ?? [], events: events.results ?? [] });
});

app.post("/api/gmail/disconnect", async (context) => {
  const cookies = parseCookies(context.req.header("Cookie"));
  if (!cookies.iskanka_session) return context.json({ error: "Unauthorized" }, 401);
  const session = await context.env.DB.prepare(
    "SELECT user_id FROM sessions WHERE id = ? AND expires_at > ?",
  ).bind(cookies.iskanka_session, new Date().toISOString()).first<{ user_id: string }>();
  if (!session) return context.json({ error: "Unauthorized" }, 401);
  const account = await context.env.DB.prepare(
    "SELECT encrypted_refresh_token FROM mail_accounts WHERE user_id = ?",
  ).bind(session.user_id).first<{ encrypted_refresh_token: string }>();
  const revoked = account
    ? await revokeGoogleToken(account.encrypted_refresh_token, context.env.SESSION_SECRET)
    : true;
  await context.env.DB.prepare("DELETE FROM sync_state WHERE user_id = ?").bind(session.user_id).run();
  await context.env.DB.prepare("DELETE FROM mail_accounts WHERE user_id = ?").bind(session.user_id).run();
  return context.json({ ok: true, revoked });
});

app.delete("/api/account", async (context) => {
  const cookies = parseCookies(context.req.header("Cookie"));
  if (!cookies.iskanka_session) return context.json({ error: "Unauthorized" }, 401);
  const session = await context.env.DB.prepare(
    "SELECT sessions.user_id, users.email FROM sessions JOIN users ON users.id = sessions.user_id WHERE sessions.id = ? AND sessions.expires_at > ?",
  ).bind(cookies.iskanka_session, new Date().toISOString()).first<{ user_id: string; email: string }>();
  if (!session) return context.json({ error: "Unauthorized" }, 401);

  const account = await context.env.DB.prepare(
    "SELECT encrypted_refresh_token FROM mail_accounts WHERE user_id = ?",
  ).bind(session.user_id).first<{ encrypted_refresh_token: string }>();
  const revoked = account
    ? await revokeGoogleToken(account.encrypted_refresh_token, context.env.SESSION_SECRET)
    : true;
  const userTables = ["application_events", "reminders", "applications", "email_messages", "sync_runs", "sync_state", "mail_accounts", "sessions"];
  await context.env.DB.batch([
    ...userTables.map((table) => context.env.DB.prepare(`DELETE FROM ${table} WHERE user_id = ?`).bind(session.user_id)),
    context.env.DB.prepare("DELETE FROM invites WHERE email = ?").bind(session.email),
    context.env.DB.prepare("DELETE FROM users WHERE id = ?").bind(session.user_id),
  ]);
  const secure = cookieSecurityAttribute(context.req.url);
  context.header("Set-Cookie", `iskanka_session=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0${secure}`);
  return context.json({ ok: true, revoked });
});

app.post("/api/gmail/sync", async (context) => {
  const cookies = parseCookies(context.req.header("Cookie"));
  if (!cookies.iskanka_session) return context.json({ error: "Unauthorized" }, 401);
  const session = await context.env.DB.prepare(
    "SELECT sessions.user_id, users.email FROM sessions JOIN users ON users.id = sessions.user_id WHERE sessions.id = ? AND sessions.expires_at > ?",
  ).bind(cookies.iskanka_session, new Date().toISOString()).first<{ user_id: string; email: string }>();
  if (!session) return context.json({ error: "Unauthorized" }, 401);

  const account = await context.env.DB.prepare(
    "SELECT id, encrypted_refresh_token, status FROM mail_accounts WHERE user_id = ?",
  ).bind(session.user_id).first<{ id: string; encrypted_refresh_token: string; status: string }>();
  if (!account || account.status !== "connected") return context.json({ error: "Gmail is not connected" }, 409);

  const body = await context.req.json<{ days?: number }>().catch(() => ({ days: 30 })) as { days?: number };
  const requestedDays = Number.isFinite(body.days) ? Math.trunc(body.days ?? 30) : 30;
  const days = Math.min(365, Math.max(1, requestedDays));
  const syncState = await context.env.DB.prepare(
    "SELECT scan_cursor FROM sync_state WHERE user_id = ?",
  ).bind(session.user_id).first<{ scan_cursor: string | null }>();
  const rangeEnd = new Date();
  const rangeStart = new Date(rangeEnd);
  rangeStart.setUTCDate(rangeStart.getUTCDate() - days);
  let cursor: SyncCursor = {
    folder: "inbox",
    days,
    rangeStart: rangeStart.toISOString(),
    rangeEnd: rangeEnd.toISOString(),
  };
  if (syncState?.scan_cursor) {
    try {
      const saved = JSON.parse(syncState.scan_cursor) as Partial<SyncCursor>;
      if (
        (saved.folder === "inbox" || saved.folder === "sent")
        && saved.days === days
        && typeof saved.rangeStart === "string"
        && typeof saved.rangeEnd === "string"
        && !Number.isNaN(Date.parse(saved.rangeStart))
        && !Number.isNaN(Date.parse(saved.rangeEnd))
        && (saved.pageToken === undefined || typeof saved.pageToken === "string")
      ) {
        cursor = saved as SyncCursor;
      }
    } catch {
      cursor = {
        folder: "inbox",
        days,
        rangeStart: rangeStart.toISOString(),
        rangeEnd: rangeEnd.toISOString(),
      };
    }
  }
  const fixedRangeStart = new Date(cursor.rangeStart);
  const fixedRangeEnd = new Date(cursor.rangeEnd);
  const gmailDate = fixedRangeStart.toISOString().slice(0, 10).replaceAll("-", "/");
  fixedRangeEnd.setUTCDate(fixedRangeEnd.getUTCDate() + 1);
  const gmailEndDate = fixedRangeEnd.toISOString().slice(0, 10).replaceAll("-", "/");
  const runId = crypto.randomUUID();
  const now = new Date().toISOString();
  await context.env.DB.prepare(
    "INSERT INTO sync_runs (id, user_id, mail_account_id, range_start, range_end, found_count, stored_count, duplicate_count, status, started_at) VALUES (?, ?, ?, ?, ?, 0, 0, 0, 'running', ?)",
  ).bind(runId, session.user_id, account.id, cursor.rangeStart, cursor.rangeEnd, now).run();

  let refreshToken: string;
  try {
    refreshToken = await decryptSecret(account.encrypted_refresh_token, context.env.SESSION_SECRET);
  } catch {
    await context.env.DB.prepare("UPDATE sync_runs SET status = 'failed', error = 'Gmail refresh token decryption failed', completed_at = ? WHERE id = ?").bind(new Date().toISOString(), runId).run();
    await context.env.DB.prepare("UPDATE sync_state SET status = 'failed', error = 'Gmail refresh token decryption failed', updated_at = ? WHERE user_id = ?").bind(new Date().toISOString(), session.user_id).run();
    return context.json({ error: "Gmail refresh token decryption failed" }, 502);
  }
  const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: context.env.GMAIL_CLIENT_ID,
      client_secret: context.env.GMAIL_CLIENT_SECRET,
      refresh_token: refreshToken,
      grant_type: "refresh_token",
    }),
  });
  if (!tokenResponse.ok) {
    await context.env.DB.prepare("UPDATE sync_runs SET status = 'failed', error = 'Gmail access token refresh failed', completed_at = ? WHERE id = ?").bind(new Date().toISOString(), runId).run();
    await context.env.DB.prepare("UPDATE sync_state SET status = 'failed', error = 'Gmail access token refresh failed', updated_at = ? WHERE user_id = ?").bind(new Date().toISOString(), session.user_id).run();
    return context.json({ error: "Gmail access token refresh failed" }, 502);
  }
  const token = await tokenResponse.json() as { access_token?: string };
  if (!token.access_token) {
    await context.env.DB.prepare("UPDATE sync_runs SET status = 'failed', error = 'Gmail access token refresh failed', completed_at = ? WHERE id = ?").bind(new Date().toISOString(), runId).run();
    await context.env.DB.prepare("UPDATE sync_state SET status = 'failed', error = 'Gmail access token refresh failed', updated_at = ? WHERE user_id = ?").bind(new Date().toISOString(), session.user_id).run();
    return context.json({ error: "Gmail access token refresh failed" }, 502);
  }

  const inboxSignals = [
    "application", "başvuru", "basvuru", "başvurunuz", "başvuru işleminiz", "başvuru kaydınız",
    "başvuru formu", "iş başvurusu", "personel alımı", "memur alımı", "kadro", "unvan", "ünvan",
    "gönderildi", "iletildi",
    "application received", "application submitted", "submitted", "has been received", "thank you for applying",
    "başvurunuz alındı",
    "application viewed", "application was viewed", "başvurunuz görüntülendi", "başvurunuz incelendi",
    "application status", "başvuru durumu", "CV incelendi", "özgeçmiş incelendi", "resume viewed",
    "profile viewed", "CV indirildi", "özgeçmiş indirildi", "resume downloaded", "your resume was downloaded",
    "interview", "mülakat", "assessment", "teklif", "offer", "rejected", "ret",
    "değerlendirme", "next round", "not moving forward",
  ];
  const sentSignals = [
    "application", "başvuru", "basvuru", "başvurmak", "apply", "pozisyon", "position",
    "role", "kariyer", "career", "job", "opportunity", "CV", "özgeçmiş", "resume",
  ];
  const signals = (cursor.folder === "sent" ? sentSignals : inboxSignals)
    .map((signal) => `"${signal}"`).join(" OR ");
  const q = `after:${gmailDate} before:${gmailEndDate} in:${cursor.folder} -in:spam -in:trash -category:promotions (${signals})`;
  const listParams = new URLSearchParams({ maxResults: "20", q });
  if (cursor.pageToken) listParams.set("pageToken", cursor.pageToken);
  const listResponse = await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/messages?${listParams.toString()}`, {
    headers: { Authorization: `Bearer ${token.access_token}` },
  });
  if (!listResponse.ok) {
    const upstream = await listResponse.text();
    await context.env.DB.prepare("UPDATE sync_runs SET status = 'failed', error = ?, completed_at = ? WHERE id = ?").bind(`Gmail message search failed (${listResponse.status})`, new Date().toISOString(), runId).run();
    await context.env.DB.prepare("UPDATE sync_state SET status = 'failed', error = ?, updated_at = ? WHERE user_id = ?").bind(`Gmail message search failed (${listResponse.status})`, new Date().toISOString(), session.user_id).run();
    return context.json({
      error: "Gmail message search failed",
      upstream_status: listResponse.status,
      upstream_reason: googleErrorReason(upstream),
    }, 502);
  }
  const list = await listResponse.json() as { messages?: Array<{ id: string }>; nextPageToken?: string };
  const messages = list.messages ?? [];

  let stored = 0;
  let duplicates = 0;
  for (const message of messages) {
    const detailResponse = await fetch(
      `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(message.id)}?format=full`,
      { headers: { Authorization: `Bearer ${token.access_token}` } },
    );
    if (detailResponse.status === 404) continue;
    if (!detailResponse.ok) {
      const error = `Gmail message details failed (${detailResponse.status})`;
      const failedAt = new Date().toISOString();
      await context.env.DB.prepare(
        "UPDATE sync_runs SET status = 'failed', error = ?, completed_at = ? WHERE id = ?",
      ).bind(error, failedAt, runId).run();
      await context.env.DB.prepare(
        "UPDATE sync_state SET status = 'failed', error = ?, updated_at = ? WHERE user_id = ?",
      ).bind(error, failedAt, session.user_id).run();
      return context.json({ error: "Gmail message details failed", upstream_status: detailResponse.status }, 502);
    }
    const detail = await detailResponse.json() as {
      id?: string;
      threadId?: string;
      snippet?: string;
      internalDate?: string;
      labelIds?: string[];
      payload?: GmailPayloadPart & { headers?: Array<{ name?: string; value?: string }> };
    };
    const headers = new Map((detail.payload?.headers ?? []).map((header) => [header.name?.toLowerCase() ?? "", header.value ?? ""]));
    const subject = headers.get("subject") ?? "";
    const sender = headers.get("from") ?? "";
    const recipients = headers.get("to") ?? "";
    const bodyText = extractEmailText(detail.payload);
    const bodyClassification = bodyText
      ? classifyEmail(subject, bodyText, sender, cursor.folder, recipients)
      : null;
    const bodyApplicationConfirmation = bodyClassification?.messageType === "application_received"
      && bodyClassification.confidence >= 95
      ? 1
      : 0;
    const storedClassification = bodyClassification
      && bodyClassification.messageType !== "general"
      && bodyClassification.confidence >= 70
      ? bodyClassification
      : null;
    const company = inferCompany(cursor.folder === "sent" ? recipients : sender)
      ?? inferCompanyFromSubject(subject, bodyText || detail.snippet || "");
    const role = inferRole(subject, bodyText || detail.snippet || "");
    const internalDate = detail.internalDate ? new Date(Number(detail.internalDate)).toISOString() : null;
    const existing = await context.env.DB.prepare(
      "SELECT id, company, role, review_status FROM email_messages WHERE mail_account_id = ? AND provider_message_id = ?",
    ).bind(account.id, detail.id ?? message.id).first<{
      id: string;
      company: string | null;
      role: string | null;
      review_status: string;
    }>();
    if (existing) {
      const bodyClassificationType = existing.review_status !== "dismissed" ? storedClassification : null;
      const refreshBodySignal = existing.review_status !== "dismissed"
        && (bodyClassificationType !== null || bodyApplicationConfirmation === 1);
      await context.env.DB.prepare(
        `UPDATE email_messages
         SET provider_thread_id = COALESCE(provider_thread_id, ?),
             sender = COALESCE(sender, ?),
             recipients = COALESCE(recipients, ?),
             subject = COALESCE(subject, ?),
             internal_date = COALESCE(internal_date, ?),
             snippet = COALESCE(snippet, ?),
             company = CASE WHEN company IS NULL OR company = ? THEN COALESCE(?, company) ELSE company END,
             role = CASE WHEN role IS NULL OR role = ? THEN COALESCE(?, role) ELSE role END,
             body_application_confirmation = CASE WHEN review_status != 'dismissed' AND ? = 1 THEN 1 ELSE body_application_confirmation END,
             message_type = CASE WHEN review_status != 'dismissed' AND ? IS NOT NULL THEN ? ELSE message_type END,
             confidence = CASE WHEN review_status != 'dismissed' AND ? IS NOT NULL THEN ? ELSE confidence END,
             suggested_status = CASE WHEN review_status != 'dismissed' AND ? IS NOT NULL THEN ? ELSE suggested_status END,
             evidence = CASE WHEN review_status != 'dismissed' AND ? IS NOT NULL THEN ? ELSE evidence END,
             classified_at = CASE WHEN review_status = 'pending' AND ? = 1 THEN NULL ELSE classified_at END
         WHERE id = ?`,
      ).bind(
        detail.threadId ?? null,
        sender || null, recipients || null, subject || null, internalDate, detail.snippet ?? null,
        missingCompany, company && company !== missingCompany ? company : null,
        missingRole, role && role !== missingRole ? role : null,
        bodyApplicationConfirmation,
        bodyClassificationType?.messageType ?? null, bodyClassificationType?.messageType ?? null,
        bodyClassificationType?.confidence ?? null, bodyClassificationType?.confidence ?? null,
        bodyClassificationType?.suggestedStatus ?? null, bodyClassificationType?.suggestedStatus ?? null,
        bodyClassificationType?.evidence ?? null, bodyClassificationType?.evidence ?? null,
        refreshBodySignal ? 1 : 0,
        existing.id,
      ).run();
      duplicates += 1;
      continue;
    }
    await context.env.DB.prepare(
      "INSERT INTO email_messages (id, mail_account_id, user_id, provider_message_id, provider_thread_id, sender, recipients, subject, internal_date, snippet, folder, labels, review_status, created_at, company, role, body_application_confirmation, message_type, confidence, suggested_status, evidence) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?)",
    ).bind(
      crypto.randomUUID(), account.id, session.user_id, detail.id ?? message.id, detail.threadId ?? null,
      sender || null, recipients || null, subject || null,
      internalDate,
      detail.snippet ?? null, cursor.folder, JSON.stringify(detail.labelIds ?? []), now, company, role, bodyApplicationConfirmation,
      storedClassification?.messageType ?? null, storedClassification?.confidence ?? null,
      storedClassification?.suggestedStatus ?? null, storedClassification?.evidence ?? null,
    ).run();
    stored += 1;
  }

  let nextCursor: SyncCursor | null;
  if (list.nextPageToken) {
    nextCursor = { ...cursor, pageToken: list.nextPageToken };
  } else if (cursor.folder === "inbox") {
    nextCursor = { ...cursor, folder: "sent", pageToken: undefined };
  } else {
    nextCursor = null;
  }

  await context.env.DB.prepare(
    "UPDATE sync_runs SET found_count = ?, stored_count = ?, duplicate_count = ?, status = 'completed', completed_at = ? WHERE id = ?",
  ).bind(messages.length, stored, duplicates, new Date().toISOString(), runId).run();
  await context.env.DB.prepare(
    "UPDATE sync_state SET scan_cursor = ?, last_sync_at = ?, last_success_at = ?, status = 'idle', error = NULL, updated_at = ? WHERE user_id = ?",
  ).bind(nextCursor ? JSON.stringify(nextCursor) : null, now, now, now, session.user_id).run();

  return context.json({
    folder: cursor.folder,
    found: messages.length,
    stored,
    duplicates,
    nextFolder: nextCursor?.folder ?? null,
    complete: nextCursor === null,
    rangeStart: cursor.rangeStart,
    rangeEnd: cursor.rangeEnd,
  });
});

app.use("/api/applications/*", async (context, next) => {
  const cookies = parseCookies(context.req.header("Cookie"));
  if (!cookies.iskanka_session) return context.json({ error: "Unauthorized" }, 401);
  const session = await context.env.DB.prepare(
    "SELECT user_id FROM sessions WHERE id = ? AND expires_at > ?",
  ).bind(cookies.iskanka_session, new Date().toISOString()).first<{ user_id: string }>();
  if (!session) return context.json({ error: "Unauthorized" }, 401);
  context.set("userId", session.user_id);
  await next();
});

app.use("/api/applications", async (context, next) => {
  const cookies = parseCookies(context.req.header("Cookie"));
  if (!cookies.iskanka_session) return context.json({ error: "Unauthorized" }, 401);
  const session = await context.env.DB.prepare(
    "SELECT user_id FROM sessions WHERE id = ? AND expires_at > ?",
  ).bind(cookies.iskanka_session, new Date().toISOString()).first<{ user_id: string }>();
  if (!session) return context.json({ error: "Unauthorized" }, 401);
  context.set("userId", session.user_id);
  await next();
});

app.get("/api/applications", async (context) => {
  const userId = context.get("userId") as string;
  const result = await context.env.DB.prepare(
    "SELECT * FROM applications WHERE user_id = ? ORDER BY created_at DESC",
  ).bind(userId).all();
  const responses = await context.env.DB.prepare(
    `SELECT COUNT(*) AS count
     FROM applications
     WHERE user_id = ? AND (
       status IN ('in_review','action_required','interview','offer','rejected')
       OR EXISTS (
         SELECT 1 FROM email_messages
         WHERE email_messages.application_id = applications.id
           AND email_messages.user_id = applications.user_id
           AND email_messages.message_type IN ('in_review','viewed','cv_downloaded','document_request','interview','offer','rejected')
           AND email_messages.confidence >= 70
           AND email_messages.review_status != 'dismissed'
       )
       OR EXISTS (
         SELECT 1 FROM application_events
         WHERE application_events.application_id = applications.id
           AND application_events.new_status IN ('in_review','action_required','interview','offer','rejected')
       )
     )`,
  ).bind(userId).first<{ count: number }>();
  return context.json({ applications: result.results ?? [], responseCount: Number(responses?.count ?? 0) });
});

app.post("/api/applications", async (context) => {
  const userId = context.get("userId") as string;
  const input = await context.req.json<unknown>();
  if (!isApplicationInput(input) || !input.company.trim() || !input.role.trim()) {
    return context.json({ error: "company and role are required" }, 400);
  }
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const status = input.status ?? "applied";
  await context.env.DB.prepare(
    "INSERT INTO applications (id, company, role, source, applied_at, status, cv_version, notes, created_at, updated_at, user_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
  ).bind(id, input.company.trim(), input.role.trim(), input.source ?? null, input.applied_at ?? null, status, input.cv_version ?? null, input.notes ?? null, now, now, userId).run();
  await context.env.DB.prepare(
    "INSERT INTO application_events (id, application_id, event_type, old_status, new_status, created_at, user_id) VALUES (?, ?, 'status_changed', NULL, ?, ?, ?)",
  ).bind(crypto.randomUUID(), id, status, now, userId).run();
  return context.json({ id }, 201);
});

app.patch("/api/applications/:id", async (context) => {
  const userId = context.get("userId") as string;
  const id = context.req.param("id");
  const input = await context.req.json<unknown>();
  if (!isApplicationInput(input) || !input.company.trim() || !input.role.trim()) {
    return context.json({ error: "company and role are required" }, 400);
  }
  const existing = await context.env.DB.prepare(
    "SELECT status FROM applications WHERE id = ? AND user_id = ?",
  ).bind(id, userId).first<{ status: string }>();
  if (!existing) return context.json({ error: "application not found" }, 404);
  const status = input.status ?? existing.status;
  const now = new Date().toISOString();
  await context.env.DB.prepare(
    "UPDATE applications SET company = ?, role = ?, source = ?, applied_at = ?, status = ?, cv_version = ?, notes = ?, updated_at = ? WHERE id = ? AND user_id = ?",
  ).bind(input.company.trim(), input.role.trim(), input.source ?? null, input.applied_at ?? null, status, input.cv_version ?? null, input.notes ?? null, now, id, userId).run();
  if (status !== existing.status) {
    await context.env.DB.prepare(
      "INSERT INTO application_events (id, application_id, event_type, old_status, new_status, created_at, user_id) VALUES (?, ?, 'status_changed', ?, ?, ?, ?)",
    ).bind(crypto.randomUUID(), id, existing.status, status, now, userId).run();
  }
  return context.json({ ok: true });
});

app.delete("/api/applications/:id", async (context) => {
  const userId = context.get("userId") as string;
  const id = context.req.param("id");
  await context.env.DB.prepare("DELETE FROM applications WHERE id = ? AND user_id = ?").bind(id, userId).run();
  return context.json({ ok: true });
});

app.get("/health", async (context) => {
  try {
    const result = await context.env.DB.prepare("SELECT 1 AS ready").first<{ ready: number }>();
    return result?.ready === 1 ? context.json({ status: "ok" }) : context.json({ status: "unavailable" }, 503);
  } catch {
    return context.json({ status: "unavailable" }, 503);
  }
});

app.get("*", (context) => context.env.ASSETS.fetch(context.req.raw));
app.post("*", (context) => context.notFound());
app.patch("*", (context) => context.notFound());
app.delete("*", (context) => context.notFound());

export default app;
