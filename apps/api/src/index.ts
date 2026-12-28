import { Hono } from "hono";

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
  source?: string;
  applied_at?: string;
  status?: string;
  cv_version?: string;
  notes?: string;
};

const applicationStatuses = ["applied", "in_review", "action_required", "interview", "offer", "rejected", "withdrawn"];
const app = new Hono<{ Bindings: Bindings; Variables: Variables }>();

function isApplicationInput(value: unknown): value is ApplicationInput {
  if (!value || typeof value !== "object") return false;
  const input = value as ApplicationInput;
  return typeof input.company === "string" && typeof input.role === "string" &&
    (!input.status || applicationStatuses.includes(input.status));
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

type EmailClassification = {
  messageType: "application_received" | "viewed" | "document_request" | "interview" | "offer" | "rejected" | "in_review" | "general";
  confidence: number;
  suggestedStatus: "applied" | "in_review" | "action_required" | "interview" | "offer" | "rejected" | null;
  evidence: string;
};

function classifyEmail(subject: string, snippet: string, sender: string, folder: string, recipients = ""): EmailClassification {
  const text = `${subject}\n${snippet}\n${sender}\n${recipients}`.toLocaleLowerCase("tr");
  const has = (patterns: string[]) => patterns.some((pattern) => text.includes(pattern));
  const noise = has([
    "daha önce yaptığın", "daha önce yaptığın başvuruları", "sana uygun olan", "uygun olan yeni ilan",
    "yayınlanan ilanları incelemeye", "yayinlanan ilanlari incelemeye", "şimdi başvur", "hemen başvur",
    "ilan önerisi", "ilan derledik", "teklifin için son şans", "son şans",
    "indirim", "kampanya", "ücretsiz deneme", "premium", "newsletter", "bülten", "seminer", "webinar",
    "fiyat", "satın alma", "promosyon",
  ]);
  if (noise) return { messageType: "general", confidence: 35, suggestedStatus: null, evidence: "İlan önerisi, kampanya veya reklam mesajı" };

  const normalizedSubject = subject.toLocaleLowerCase("tr");
  const sentGenericJobAd = folder === "sent"
    && (normalizedSubject.includes("iş ilanı") || normalizedSubject.includes("job listing") || normalizedSubject.includes("job ad"))
    && !normalizedSubject.includes("başvur") && !normalizedSubject.includes("application");
  if (sentGenericJobAd) return { messageType: "general", confidence: 35, suggestedStatus: null, evidence: "Gönderilen genel ilan/ilan notu" };

  const promo = has(["indirim", "kampanya", "ücretsiz deneme", "premium", "newsletter", "bülten", "seminer", "webinar", "fiyat", "satın alma"]);
  const jobContext = has(["işe alım", "ise alim", "iş başvur", "is basvur", "başvuru", "basvuru", "pozisyon", "position", "candidate", "process", "sürec", "surec", "next round"]);

  if (!promo && jobContext && (has(["mülakata davet", "mulakata davet", "interview invitation", "invite you to interview"]) || (has(["mülakat", "mulakat", "interview"]) && has(["davet", "bir sonraki aşama", "bir sonraki asama", "next round"])))) {
    return { messageType: "interview", confidence: 96, suggestedStatus: "interview", evidence: "Mülakat/görüşme sinyali" };
  }
  if (!promo && jobContext && has(["iş teklifi", "is teklifi", "offer"]) && has(["pozisyon", "başvuru", "basvuru", "işe alım", "ise alim", "candidate"])) {
    return { messageType: "offer", confidence: 96, suggestedStatus: "offer", evidence: "Teklif sinyali" };
  }
  if (jobContext && has(["not moving forward", "başvurunuz değerlendirilmedi", "başvurunuzla ilerlemiyoruz", "olumsuz sonuç", "olumsuz sonuc"])) {
    return { messageType: "rejected", confidence: 95, suggestedStatus: "rejected", evidence: "Olumsuz sonuç sinyali" };
  }
  if (jobContext && has(["belge", "document", "bilgi talep", "bilgilerinizi", "gerekli evrak"])) {
    return { messageType: "document_request", confidence: 90, suggestedStatus: "action_required", evidence: "Belge/bilgi talebi sinyali" };
  }
  if (jobContext && has(["görüntülendi", "goruntulendi", "viewed", "incelendi", "resume viewed", "profile viewed"])) {
    return { messageType: "viewed", confidence: 88, suggestedStatus: "in_review", evidence: "Başvuru/CV görüntülenme sinyali" };
  }
  if (jobContext && has(["değerlendirme", "degerlendirme", "in review", "başvurunuz alındı", "basvurunuz alindi", "application received"])) {
    return { messageType: "in_review", confidence: 84, suggestedStatus: "in_review", evidence: "Değerlendirme veya başvuru alındı sinyali" };
  }
  if (folder === "sent" && /başvur|application/i.test(`${subject}\n${snippet}`)) {
    return { messageType: "application_received", confidence: 82, suggestedStatus: "applied", evidence: "Gönderilen başvuru yazışması sinyali" };
  }
  const applicationConfirmation = /başvurunuz.+(?:gönderildi|alındı|ulaştı)|application received|başvurunuz.+submitted/iu.test(`${subject}\n${snippet}`);
  if (applicationConfirmation && !promo) {
    return { messageType: "application_received", confidence: 78, suggestedStatus: "applied", evidence: "Başvuru sinyali" };
  }
  return { messageType: "general", confidence: 35, suggestedStatus: null, evidence: "Belirgin başvuru sinyali bulunamadı" };
}

function inferCompany(sender: string): string | null {
  const angle = sender.match(/<([^>]+)>/)?.[1] ?? sender;
  const domain = angle.split("@")[1]?.toLowerCase();
  if (!domain) return null;
  const platformDomains = ["linkedin.com", "kariyer.net", "indeed.com", "yenibiris.com", "eleman.net", "gmail.com"];
  if (platformDomains.some((platform) => domain.endsWith(platform))) return null;
  return domain.split(".")[0] || null;
}

function inferCompanyFromSubject(subject: string): string | null {
  const viewed = subject.match(/başvurunuz\s+(.+?)\s+(?:şirketine|tarafından)/iu);
  if (viewed?.[1]) return viewed[1].trim();
  const sent = subject.match(/^(.+?)\s+İş\s+Başvurusu/iu);
  if (sent?.[1]) return sent[1].trim();
  return null;
}

function inferRole(subject: string): string | null {
  const role = subject.match(/^(.+?)\s+Pozisyonu\s+Başvurusu/iu);
  if (role?.[1]) return role[1].trim();
  return null;
}

async function deriveEncryptionKey(secret: string): Promise<CryptoKey> {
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

app.get("/api/auth/google", (context) => {
  const state = crypto.randomUUID();
  const params = new URLSearchParams({
    client_id: context.env.GOOGLE_CLIENT_ID,
    redirect_uri: context.env.GOOGLE_REDIRECT_URI,
    response_type: "code",
    scope: "openid email profile",
    state,
  });
  context.header("Set-Cookie", `iskanka_oauth_state=${encodeURIComponent(state)}; HttpOnly; Path=/api/auth/google/callback; SameSite=Lax; Max-Age=600`);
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

  context.header("Set-Cookie", "iskanka_oauth_state=; HttpOnly; Path=/api/auth/google/callback; Max-Age=0");
  context.header("Set-Cookie", `iskanka_session=${encodeURIComponent(sessionId)}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${7 * 24 * 60 * 60}`, { append: true });
  return context.redirect(context.env.APP_URL ?? "http://127.0.0.1:5173/");
});

app.post("/api/auth/logout", async (context) => {
  const cookies = parseCookies(context.req.header("Cookie"));
  if (cookies.iskanka_session) {
    await context.env.DB.prepare("DELETE FROM sessions WHERE id = ?").bind(cookies.iskanka_session).run();
  }
  context.header("Set-Cookie", "iskanka_session=; HttpOnly; Path=/; Max-Age=0");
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

  const state = crypto.randomUUID();
  const params = new URLSearchParams({
    client_id: context.env.GMAIL_CLIENT_ID,
    redirect_uri: context.env.GMAIL_REDIRECT_URI,
    response_type: "code",
    scope: "openid email profile https://www.googleapis.com/auth/gmail.readonly",
    access_type: "offline",
    prompt: "consent",
    state,
  });
  context.header("Set-Cookie", `iskanka_gmail_state=${encodeURIComponent(state)}; HttpOnly; Path=/api/gmail/callback; SameSite=Lax; Max-Age=600`);
  return context.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`);
});

app.get("/api/gmail/callback", async (context) => {
  const cookies = parseCookies(context.req.header("Cookie"));
  if (!cookies.iskanka_session) return context.json({ error: "Unauthorized" }, 401);
  const session = await context.env.DB.prepare(
    "SELECT sessions.user_id, users.email FROM sessions JOIN users ON users.id = sessions.user_id WHERE sessions.id = ? AND sessions.expires_at > ?",
  ).bind(cookies.iskanka_session, new Date().toISOString()).first<{ user_id: string; email: string }>();
  if (!session) return context.json({ error: "Unauthorized" }, 401);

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

  context.header("Set-Cookie", "iskanka_gmail_state=; HttpOnly; Path=/api/gmail/callback; Max-Age=0");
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
  return context.json(account ? { connected: account.status === "connected", account } : { connected: false });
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
  if (!account) return context.json({ inboxCount: 0, sentCount: 0, messages: [] });

  const counts = await context.env.DB.prepare(
    "SELECT folder, COUNT(*) AS count FROM email_messages WHERE mail_account_id = ? GROUP BY folder",
  ).bind(account.id).all<{ folder: string; count: number }>();
  const countMap = new Map((counts.results ?? []).map((row) => [row.folder, Number(row.count)]));
  const messages = await context.env.DB.prepare(
    "SELECT id, provider_message_id, sender, recipients, subject, internal_date, snippet, folder FROM email_messages WHERE mail_account_id = ? ORDER BY internal_date DESC LIMIT 50",
  ).bind(account.id).all();

  return context.json({
    inboxCount: countMap.get("inbox") ?? 0,
    sentCount: countMap.get("sent") ?? 0,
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

  const body = await context.req.json<{ force?: boolean }>().catch(() => ({ force: true })) as { force?: boolean };
  const where = body.force ? "" : " AND message_type IS NULL";
  const messages = await context.env.DB.prepare(
    `SELECT id, sender, recipients, subject, snippet, folder FROM email_messages WHERE mail_account_id = ?${where} ORDER BY internal_date DESC LIMIT 200`,
  ).bind(account.id).all<{ id: string; sender: string | null; recipients: string | null; subject: string | null; snippet: string | null; folder: string }>();
  let classified = 0;
  for (const message of messages.results ?? []) {
    const sender = message.sender ?? "";
    const subject = message.subject ?? "";
    const snippet = message.snippet ?? "";
    const result = classifyEmail(subject, snippet, sender, message.folder, message.recipients ?? "");
    const company = inferCompany(sender) ?? inferCompanyFromSubject(subject);
    const role = inferRole(message.subject ?? "");
    let applicationId: string | null = null;
    if (company) {
      const application = await context.env.DB.prepare(
        "SELECT id FROM applications WHERE user_id = ? AND lower(company) = lower(?) LIMIT 1",
      ).bind(session.user_id, company).first<{ id: string }>();
      applicationId = application?.id ?? null;
    }
    await context.env.DB.prepare(
      "UPDATE email_messages SET message_type = ?, confidence = ?, suggested_status = ?, evidence = ?, company = ?, role = ?, application_id = ?, review_status = 'pending' WHERE id = ?",
    ).bind(result.messageType, result.confidence, result.suggestedStatus, result.evidence, company, role, applicationId, message.id).run();
    classified += 1;
  }
  return context.json({ classified });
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
    "SELECT id, sender, subject, snippet, folder, internal_date, message_type, confidence, suggested_status, evidence, company, role FROM email_messages WHERE mail_account_id = ? AND message_type IN ('application_received','in_review') AND confidence >= 78 AND review_status = 'pending' ORDER BY confidence DESC, internal_date DESC LIMIT 100",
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
  if (!account) return context.json({ messages: [] });
  const messages = await context.env.DB.prepare(
    "SELECT id, sender, subject, snippet, folder, internal_date, message_type, confidence, suggested_status, evidence, company, role, application_id FROM email_messages WHERE mail_account_id = ? AND message_type IN ('viewed','document_request','interview','offer','rejected') AND confidence >= 70 AND review_status = 'pending' ORDER BY confidence DESC, internal_date DESC LIMIT 100",
  ).bind(account.id).all();
  return context.json({ messages: messages.results ?? [] });
});

app.post("/api/gmail/disconnect", async (context) => {
  const cookies = parseCookies(context.req.header("Cookie"));
  if (!cookies.iskanka_session) return context.json({ error: "Unauthorized" }, 401);
  const session = await context.env.DB.prepare(
    "SELECT user_id FROM sessions WHERE id = ? AND expires_at > ?",
  ).bind(cookies.iskanka_session, new Date().toISOString()).first<{ user_id: string }>();
  if (!session) return context.json({ error: "Unauthorized" }, 401);
  await context.env.DB.prepare("DELETE FROM sync_state WHERE user_id = ?").bind(session.user_id).run();
  await context.env.DB.prepare("DELETE FROM mail_accounts WHERE user_id = ?").bind(session.user_id).run();
  return context.json({ ok: true });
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
  const days = Math.min(365, Math.max(1, body.days ?? 30));
  const rangeEnd = new Date();
  const rangeStart = new Date(rangeEnd);
  rangeStart.setUTCDate(rangeStart.getUTCDate() - days);
  const gmailDate = rangeStart.toISOString().slice(0, 10).replaceAll("-", "/");
  const runId = crypto.randomUUID();
  const now = new Date().toISOString();
  await context.env.DB.prepare(
    "INSERT INTO sync_runs (id, user_id, mail_account_id, range_start, range_end, found_count, stored_count, duplicate_count, status, started_at) VALUES (?, ?, ?, ?, ?, 0, 0, 0, 'running', ?)",
  ).bind(runId, session.user_id, account.id, rangeStart.toISOString(), rangeEnd.toISOString(), now).run();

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

  const syncState = await context.env.DB.prepare(
    "SELECT scan_cursor FROM sync_state WHERE user_id = ?",
  ).bind(session.user_id).first<{ scan_cursor: string | null }>();
  let cursor: { folder: "inbox" | "sent"; pageToken?: string } = { folder: "inbox" };
  if (syncState?.scan_cursor) {
    try { cursor = JSON.parse(syncState.scan_cursor) as typeof cursor; } catch { cursor = { folder: "inbox" }; }
  }

  const inboxSignals = [
    "application", "başvuru", "basvuru", "application received", "başvurunuz alındı",
    "application viewed", "başvurunuz görüntülendi", "application status", "başvuru durumu",
    "CV incelendi", "özgeçmiş incelendi", "resume viewed", "profile viewed",
    "interview", "mülakat", "assessment", "teklif", "offer", "rejected", "ret",
    "değerlendirme", "next round", "not moving forward",
  ];
  const sentSignals = [
    "application", "başvuru", "basvuru", "başvurmak", "apply", "pozisyon", "position",
    "role", "kariyer", "career", "job", "opportunity", "CV", "özgeçmiş", "resume",
  ];
  const signals = (cursor.folder === "sent" ? sentSignals : inboxSignals)
    .map((signal) => `"${signal}"`).join(" OR ");
  const q = `after:${gmailDate} in:${cursor.folder} -in:spam -in:trash -category:promotions (${signals})`;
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
      upstream_error: upstream.slice(0, 300),
    }, 502);
  }
  const list = await listResponse.json() as { messages?: Array<{ id: string }>; nextPageToken?: string };
  const messages = list.messages ?? [];

  let stored = 0;
  let duplicates = 0;
  for (const message of messages) {
    const detailResponse = await fetch(
      `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(message.id)}?format=metadata&metadataHeaders=Subject&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Date`,
      { headers: { Authorization: `Bearer ${token.access_token}` } },
    );
    if (!detailResponse.ok) continue;
    const detail = await detailResponse.json() as {
      id?: string;
      threadId?: string;
      snippet?: string;
      internalDate?: string;
      labelIds?: string[];
      payload?: { headers?: Array<{ name?: string; value?: string }> };
    };
    const headers = new Map((detail.payload?.headers ?? []).map((header) => [header.name?.toLowerCase() ?? "", header.value ?? ""]));
    const existing = await context.env.DB.prepare(
      "SELECT 1 FROM email_messages WHERE mail_account_id = ? AND provider_message_id = ?",
    ).bind(account.id, detail.id ?? message.id).first();
    if (existing) {
      duplicates += 1;
      continue;
    }
    await context.env.DB.prepare(
      "INSERT INTO email_messages (id, mail_account_id, user_id, provider_message_id, provider_thread_id, sender, recipients, subject, internal_date, snippet, folder, labels, review_status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)",
    ).bind(
      crypto.randomUUID(), account.id, session.user_id, detail.id ?? message.id, detail.threadId ?? null,
      headers.get("from") ?? null, headers.get("to") ?? null, headers.get("subject") ?? null,
      detail.internalDate ? new Date(Number(detail.internalDate)).toISOString() : null,
      detail.snippet ?? null, cursor.folder, JSON.stringify(detail.labelIds ?? []), now,
    ).run();
    stored += 1;
  }

  let nextCursor: { folder: "inbox" | "sent"; pageToken?: string } | null;
  if (list.nextPageToken) {
    nextCursor = { folder: cursor.folder, pageToken: list.nextPageToken };
  } else if (cursor.folder === "inbox") {
    nextCursor = { folder: "sent" };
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
  return context.json({ applications: result.results ?? [] });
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
