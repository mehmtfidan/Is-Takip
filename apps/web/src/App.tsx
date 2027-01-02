import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { ReviewActions } from "./ReviewActions";

type Page = "dashboard" | "applications" | "mails" | "activities" | "settings";
type ApplicationStatus = "applied" | "in_review" | "action_required" | "interview" | "offer" | "rejected" | "withdrawn";

type Application = {
  id: string;
  company: string;
  role: string;
  source: string | null;
  applied_at: string | null;
  status: ApplicationStatus;
  cv_version: string | null;
  notes: string | null;
  created_at: string;
};

type EmailMessage = {
  id: string;
  provider_message_id?: string;
  provider_thread_id?: string | null;
  sender: string | null;
  recipients?: string | null;
  subject: string | null;
  snippet: string | null;
  folder: string;
  internal_date: string | null;
  message_type?: string | null;
  confidence?: number | null;
  suggested_status?: ApplicationStatus | null;
  evidence?: string | null;
  company?: string | null;
  role?: string | null;
  application_id?: string | null;
};

type ActivityEmail = EmailMessage & {
  provider_message_id: string;
  message_type: string;
  review_status: string;
  application_status: ApplicationStatus | null;
};

type ApplicationEvent = {
  id: string;
  event_type: string;
  old_status: ApplicationStatus | null;
  new_status: ApplicationStatus | null;
  created_at: string;
  application_id: string;
  company: string;
  role: string;
  application_status: ApplicationStatus;
};

type GmailData = {
  connected: boolean;
  account?: { provider_email: string; updated_at: string };
  sync?: {
    last_sync_at: string | null;
    last_success_at: string | null;
    status: string;
    error: string | null;
  } | null;
};

type MailSection = "messages" | "matches";
type ActivityFilter = "all" | "stages" | "emails";

const applicationPageSize = 10;
const messagePageSize = 10;
const reviewPageSize = 10;
const activityPageSize = 10;

const statuses: Record<ApplicationStatus, string> = {
  applied: "Başvuruldu",
  in_review: "Değerlendiriliyor",
  action_required: "Aksiyon gerekli",
  interview: "Mülakat",
  offer: "Teklif",
  rejected: "Olumsuz",
  withdrawn: "Geri çekildi",
};

const pages: { id: Page; label: string; mark: string }[] = [
  { id: "dashboard", label: "Genel Bakış", mark: "◫" },
  { id: "applications", label: "Başvurularım", mark: "▤" },
  { id: "mails", label: "E-postalar", mark: "✉" },
  { id: "activities", label: "Aktiviteler", mark: "↗" },
  { id: "settings", label: "Bağlantılar", mark: "⚙" },
];

function isPage(value: string): value is Page {
  return pages.some((page) => page.id === value);
}

function isStatus(value: string): value is ApplicationStatus {
  return Object.hasOwn(statuses, value);
}

function BrandMark() {
  return (
    <span className="brand-mark" aria-hidden="true">
      <svg viewBox="0 0 64 64" focusable="false">
        <path d="M16 10 H52 L40 22 H32 Q27 22 27 27 V46 L16 57 V10 Z" fill="currentColor" />
        <circle cx="38" cy="34" r="6.5" fill="#E8793B" />
      </svg>
    </span>
  );
}

function formatDate(value: string | null): string {
  if (!value) return "Tarih belirtilmedi";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "Tarih belirtilmedi"
    : new Intl.DateTimeFormat("tr-TR", { dateStyle: "medium" }).format(date);
}

function formatDateTime(value: string | null): string {
  if (!value) return "Tarih belirtilmedi";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "Tarih belirtilmedi"
    : new Intl.DateTimeFormat("tr-TR", { dateStyle: "medium", timeStyle: "short" }).format(date);
}

function messageTypeLabel(messageType: string | null | undefined): string {
  const labels: Record<string, string> = {
    application_received: "Başvuru alındı",
    in_review: "Değerlendirme süreci",
    viewed: "Başvuru görüntülendi",
    cv_downloaded: "CV indirildi",
    document_request: "Belge veya bilgi talebi",
    interview: "Mülakat gelişmesi",
    offer: "Teklif gelişmesi",
    rejected: "Olumsuz yanıt",
  };
  return messageType ? labels[messageType] ?? "E-posta gelişmesi" : "E-posta gelişmesi";
}

function gmailMessageUrl(message: Pick<EmailMessage, "provider_thread_id" | "provider_message_id">): string | null {
  const gmailId = message.provider_thread_id ?? message.provider_message_id;
  return gmailId
    ? `https://mail.google.com/mail/u/0/#all/${encodeURIComponent(gmailId)}`
    : null;
}

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    headers: {
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
      ...init?.headers,
    },
  });
  let result: unknown = null;
  try {
    result = await response.json();
  } catch {
    result = null;
  }
  if (!response.ok) {
    const message = result && typeof result === "object" && "error" in result && typeof result.error === "string"
      ? result.error
      : "İstek tamamlanamadı.";
    let detail = "";
    if (result && typeof result === "object" && "upstream_status" in result && typeof result.upstream_status === "number") {
      const reason = "upstream_reason" in result && typeof result.upstream_reason === "string"
        ? `: ${result.upstream_reason}`
        : "";
      detail = ` (HTTP ${result.upstream_status}${reason})`;
    }
    throw new Error(`${message}${detail}`);
  }
  return result as T;
}

export function App() {
  const [authenticated, setAuthenticated] = useState<boolean | null>(null);
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState<Page>(() => {
    const hash = window.location.hash.slice(1);
    return isPage(hash) ? hash : "dashboard";
  });
  const [applications, setApplications] = useState<Application[]>([]);
  const [responseCount, setResponseCount] = useState(0);
  const [gmail, setGmail] = useState<GmailData>({ connected: false });
  const [inboxCount, setInboxCount] = useState(0);
  const [sentCount, setSentCount] = useState(0);
  const [messages, setMessages] = useState<EmailMessage[]>([]);
  const [totalMessageCount, setTotalMessageCount] = useState(0);
  const [messageOffset, setMessageOffset] = useState(0);
  const [mailSection, setMailSection] = useState<MailSection>("messages");
  const [reviewPage, setReviewPage] = useState(0);
  const [activityPage, setActivityPage] = useState(0);
  const [activityFilter, setActivityFilter] = useState<ActivityFilter>("all");
  const [applicationPage, setApplicationPage] = useState(0);
  const [gmailReviews, setGmailReviews] = useState<EmailMessage[]>([]);
  const [activityEmails, setActivityEmails] = useState<ActivityEmail[]>([]);
  const [applicationEvents, setApplicationEvents] = useState<ApplicationEvent[]>([]);
  const [messagePageLoading, setMessagePageLoading] = useState(false);
  const [error, setError] = useState("");
  const [syncDays, setSyncDays] = useState("30");
  const [syncStatus, setSyncStatus] = useState("");
  const [classificationStatus, setClassificationStatus] = useState("");
  const [syncRunning, setSyncRunning] = useState(false);
  const [classificationRunning, setClassificationRunning] = useState(false);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [company, setCompany] = useState("");
  const [role, setRole] = useState("");
  const [applicationStatus, setApplicationStatus] = useState<ApplicationStatus>("applied");
  const [appliedAt, setAppliedAt] = useState("");
  const [source, setSource] = useState("");
  const [cvVersion, setCvVersion] = useState("");
  const [notes, setNotes] = useState("");

  async function loadApplications(): Promise<void> {
    const result = await requestJson<{ applications: Application[]; responseCount?: number }>("/api/applications");
    setApplications(result.applications);
    setResponseCount(result.responseCount
      ?? result.applications.filter((application) => application.status !== "applied" && application.status !== "withdrawn").length);
  }

  async function loadGmailData(offset = 0): Promise<void> {
    const [statusResult, messageResult, reviewResult, activityResult] = await Promise.all([
      requestJson<GmailData>("/api/gmail/status"),
      requestJson<{
        inboxCount: number;
        sentCount: number;
        totalCount: number;
        offset: number;
        messages: EmailMessage[];
      }>(`/api/gmail/messages?offset=${offset}`),
      requestJson<{ messages: EmailMessage[] }>("/api/gmail/review"),
      requestJson<{ messages: ActivityEmail[]; events: ApplicationEvent[] }>("/api/gmail/activities"),
    ]);
    setGmail(statusResult);
    setInboxCount(messageResult.inboxCount);
    setSentCount(messageResult.sentCount);
    setMessages(messageResult.messages);
    setTotalMessageCount(messageResult.totalCount);
    setMessageOffset(messageResult.offset);
    setGmailReviews(reviewResult.messages);
    setActivityEmails(activityResult.messages);
    setApplicationEvents(activityResult.events);
  }

  async function loadMessagePage(offset: number): Promise<void> {
    setMessagePageLoading(true);
    try {
      const result = await requestJson<{
        inboxCount: number;
        sentCount: number;
        totalCount: number;
        offset: number;
        messages: EmailMessage[];
      }>(`/api/gmail/messages?offset=${offset}`);
      setInboxCount(result.inboxCount);
      setSentCount(result.sentCount);
      setTotalMessageCount(result.totalCount);
      setMessageOffset(result.offset);
      setMessages(result.messages);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "E-posta listesi yüklenemedi.");
    } finally {
      setMessagePageLoading(false);
    }
  }

  async function refreshAfterReview(): Promise<void> {
    await Promise.all([loadApplications(), loadGmailData()]);
  }

  useEffect(() => {
    let active = true;
    const updatePageFromHash = () => {
      const hash = window.location.hash.slice(1);
      if (isPage(hash)) setPage(hash);
    };
    window.addEventListener("hashchange", updatePageFromHash);

    void (async () => {
      try {
        const authResponse = await fetch("/api/auth/me");
        if (authResponse.status === 401) {
          if (active) setAuthenticated(false);
          return;
        }
        if (!authResponse.ok) throw new Error("Oturum bilgisi alınamadı.");
        const result = await authResponse.json() as {
          authenticated: boolean;
          user?: { email: string };
        };
        if (!active) return;
        if (!result.authenticated) return setAuthenticated(false);
        setAuthenticated(true);
        setEmail(result.user?.email ?? "");
        try {
          await Promise.all([loadApplications(), loadGmailData()]);
        } catch (caught) {
          if (active) setError(caught instanceof Error ? caught.message : "Başvuru ve e-posta verileri yüklenemedi.");
        }
      } catch (caught) {
        if (active) {
          setAuthenticated(false);
          setError(caught instanceof Error ? caught.message : "Oturum bilgisi alınamadı.");
        }
      } finally {
        if (active) setLoading(false);
      }
    })();

    return () => {
      active = false;
      window.removeEventListener("hashchange", updatePageFromHash);
    };
  }, []);

  useEffect(() => {
    if (page !== "applications" || !editingId) return;
    const formElement = document.getElementById("application-form");
    if (typeof formElement?.scrollIntoView === "function") {
      formElement.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, [editingId, page]);

  useEffect(() => {
    if (loading || authenticated !== true || !window.matchMedia("(max-width: 800px)").matches) return;
    const navigation = document.querySelector<HTMLElement>(".sidebar nav");
    const activeItem = navigation?.querySelector<HTMLElement>(".nav-item.active");
    if (!navigation || !activeItem) return;
    activeItem.scrollIntoView({ block: "nearest", inline: "center", behavior: "smooth" });
  }, [authenticated, loading, page]);

  function navigate(nextPage: Page): void {
    setPage(nextPage);
    window.location.hash = nextPage;
    setError("");
  }

  async function runSync(): Promise<void> {
    setError("");
    setSyncRunning(true);
    setSyncStatus("E-postalar taranıyor…");
    let found = 0;
    let stored = 0;
    let duplicates = 0;
    try {
      let complete = false;
      while (!complete) {
        const result = await requestJson<{
          folder: string;
          found: number;
          stored: number;
          duplicates: number;
          complete: boolean;
        }>("/api/gmail/sync", {
          method: "POST",
          body: JSON.stringify({ days: Number(syncDays) }),
        });
        found += result.found;
        stored += result.stored;
        duplicates += result.duplicates;
        complete = result.complete;
        setSyncStatus(
          `${complete ? "Tarama tamamlandı" : "Tarama sürüyor"}: ${found} ileti bulundu, ${stored} yeni eklendi, ${duplicates} yinelenen.`,
        );
      }
      await classifyMessages();
    } catch (caught) {
      setSyncStatus(
        found > 0
          ? `Tarama yarıda kaldı: ${found} ileti bulundu, ${stored} yeni eklendi, ${duplicates} yinelenen. Yeniden eşitleyerek sürdürebilirsin.`
          : "",
      );
      setError(caught instanceof Error ? caught.message : "E-posta taraması başarısız oldu.");
    } finally {
      setSyncRunning(false);
    }
  }

  async function classifyMessages(): Promise<void> {
    setError("");
    setClassificationStatus("Mesajlar sınıflandırılıyor…");
    setClassificationRunning(true);
    let classified = 0;
    let autoCreated = 0;
    let autoLinked = 0;
    try {
      let batch: { classified: number; autoCreated: number; autoLinked: number };
      do {
        batch = await requestJson<{ classified: number; autoCreated: number; autoLinked: number }>(
          "/api/gmail/classify",
          { method: "POST" },
        );
        classified += batch.classified;
        autoCreated += batch.autoCreated;
        autoLinked += batch.autoLinked;
      } while (batch.classified === 200);
      setClassificationStatus(
        `${classified} ileti sınıflandırıldı; ${autoCreated} yeni başvuru kaydedildi, ${autoLinked} mevcut başvuruya bağlandı.`,
      );
      await Promise.all([loadApplications(), loadGmailData()]);
    } catch (caught) {
      setClassificationStatus(
        classified > 0
          ? `Sınıflandırma yarıda kaldı: ${classified} ileti işlendi; yeniden sınıflandırarak sürdürebilirsin.`
          : "",
      );
      setError(caught instanceof Error ? caught.message : "Sınıflandırma başarısız oldu.");
    } finally {
      setClassificationRunning(false);
    }
  }

  function resetForm(): void {
    setEditingId(null);
    setCompany("");
    setRole("");
    setApplicationStatus("applied");
    setAppliedAt("");
    setSource("");
    setCvVersion("");
    setNotes("");
  }

  function editApplication(application: Application): void {
    setEditingId(application.id);
    setCompany(application.company);
    setRole(application.role);
    setApplicationStatus(application.status);
    setAppliedAt(application.applied_at ?? "");
    setSource(application.source ?? "");
    setCvVersion(application.cv_version ?? "");
    setNotes(application.notes ?? "");
  }

  async function submitApplication(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setError("");
    const payload = {
      company: company.trim(),
      role: role.trim(),
      status: applicationStatus,
      applied_at: appliedAt || null,
      source: source.trim() || null,
      cv_version: cvVersion.trim() || null,
      notes: notes.trim() || null,
    };
    try {
      if (editingId) {
        await requestJson(`/api/applications/${encodeURIComponent(editingId)}`, {
          method: "PATCH",
          body: JSON.stringify(payload),
        });
      } else {
        await requestJson("/api/applications", { method: "POST", body: JSON.stringify(payload) });
      }
      resetForm();
      await loadApplications();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Başvuru kaydedilemedi.");
    }
  }

  async function deleteApplication(application: Application): Promise<void> {
    if (!window.confirm(`${application.company} · ${application.role} başvurusu silinsin mi?`)) return;
    setError("");
    try {
      await requestJson(`/api/applications/${encodeURIComponent(application.id)}`, { method: "DELETE" });
      await loadApplications();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Başvuru silinemedi.");
    }
  }

  async function logout(): Promise<void> {
    setError("");
    try {
      await requestJson("/api/auth/logout", { method: "POST" });
      window.location.reload();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Oturum kapatılamadı.");
    }
  }

  async function disconnectGmail(): Promise<void> {
    setError("");
    try {
      const result = await requestJson<{ revoked?: boolean }>("/api/gmail/disconnect", { method: "POST" });
      if (result.revoked === false) {
        window.alert("Bağlantı kaldırıldı ancak Google izni iptal edilemedi. Google Hesabı güvenlik ayarlarından erişimi kaldırın.");
      }
      await loadGmailData();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Gmail bağlantısı kesilemedi.");
    }
  }

  async function deleteAccount(): Promise<void> {
    if (!window.confirm("Hesabınız ve tüm başvuru/e-posta kayıtlarınız kalıcı olarak silinecek. Devam edilsin mi?")) return;
    setError("");
    try {
      const result = await requestJson<{ revoked?: boolean }>("/api/account", { method: "DELETE" });
      if (result.revoked === false) {
        window.alert("Hesap silindi ancak Google izni iptal edilemedi. Google Hesabı güvenlik ayarlarından erişimi kaldırın.");
      }
      window.location.replace("/");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Hesap silinemedi.");
    }
  }

  const filteredApplications = applications.filter((application) => {
    const query = search.trim().toLocaleLowerCase("tr");
    const matchesText = !query || `${application.company} ${application.role}`.toLocaleLowerCase("tr").includes(query);
    return matchesText && (statusFilter === "all" || application.status === statusFilter);
  });
  const applicationPageCount = Math.max(1, Math.ceil(filteredApplications.length / applicationPageSize));
  const currentApplicationPage = Math.min(applicationPage, applicationPageCount - 1);
  const visibleApplications = filteredApplications.slice(
    currentApplicationPage * applicationPageSize,
    (currentApplicationPage + 1) * applicationPageSize,
  );
  const responseRate = applications.length ? Math.round((responseCount / applications.length) * 100) : 0;
  const waitingCount = applications.filter((item) => item.status === "applied" || item.status === "in_review").length;
  const interviewCount = applications.filter((item) => item.status === "interview").length;
  const activityFeed = [
    ...applicationEvents.map((event) => ({ kind: "stage" as const, id: event.id, date: event.created_at, event })),
    ...activityEmails.map((message) => ({ kind: "email" as const, id: message.id, date: message.internal_date ?? "", message })),
  ].sort((a, b) => (Date.parse(b.date) || 0) - (Date.parse(a.date) || 0));
  const filteredActivityFeed = activityFeed.filter((item) =>
    activityFilter === "all" || (activityFilter === "stages" ? item.kind === "stage" : item.kind === "email")
  );
  const activityPageCount = Math.max(1, Math.ceil(filteredActivityFeed.length / activityPageSize));
  const currentActivityPage = Math.min(activityPage, activityPageCount - 1);
  const visibleActivityFeed = filteredActivityFeed.slice(
    currentActivityPage * activityPageSize,
    (currentActivityPage + 1) * activityPageSize,
  );
  const reviewPageCount = Math.max(1, Math.ceil(gmailReviews.length / reviewPageSize));
  const currentReviewPage = Math.min(reviewPage, reviewPageCount - 1);
  const visibleGmailReviews = gmailReviews.slice(
    currentReviewPage * reviewPageSize,
    (currentReviewPage + 1) * reviewPageSize,
  );

  function openApplication(applicationId: string): void {
    const application = applications.find((item) => item.id === applicationId);
    if (!application) return;
    navigate("applications");
    editApplication(application);
  }

  function focusNewApplicationForm(): void {
    const formElement = document.getElementById("application-form");
    if (!formElement) return;
    formElement.scrollIntoView({ behavior: "smooth", block: "start" });
    formElement.querySelector<HTMLInputElement>('input[name="company"]')?.focus({ preventScroll: true });
  }

  function renderActivityItem(item: (typeof activityFeed)[number]) {
    const isStage = item.kind === "stage";
    const email = isStage ? null : item.message;
    const companyName = isStage ? item.event.company : item.message.company ?? "Şirket bilinmiyor";
    const roleName = isStage ? item.event.role : item.message.role ?? "Pozisyon bilinmiyor";
    const applicationId = isStage ? item.event.application_id : item.message.application_id;
    const currentStatus = isStage ? item.event.application_status : item.message.application_status;
    const title = isStage
      ? item.event.old_status && item.event.new_status
        ? `${statuses[item.event.old_status]} → ${statuses[item.event.new_status]}`
        : "Başvuru kaydedildi"
      : messageTypeLabel(item.message.message_type);
    const badgeText = isStage
      ? currentStatus ? statuses[currentStatus] : "Aşama güncellendi"
      : currentStatus
        ? `Kayıtlı aşama: ${statuses[currentStatus]}`
        : item.message.review_status === "pending" ? "Eşleşme kontrolü" : "Başvuru eşleşmedi";
    const gmailUrl = email ? gmailMessageUrl(email) : null;

    return (
      <li className="activity-item" key={`${item.kind}-${item.id}`}>
        <span className={`activity-marker${isStage ? " stage" : " email"}`} aria-hidden="true" />
        <div className="activity-body">
          <div className="activity-heading">
            <div className="activity-title">
              <strong>{companyName}</strong>
              <span>{roleName}</span>
            </div>
            <time dateTime={item.date || undefined}>{formatDateTime(item.date || null)}</time>
          </div>
          <p className="activity-description">{title}</p>
          {email?.subject && <p className="activity-subject">{email.subject}</p>}
          {email?.snippet && <p className="activity-snippet">{email.snippet}</p>}
          {email?.sender && <p className="activity-snippet">{email.sender}</p>}
          {email?.suggested_status && (
            <p className="activity-suggestion">
              E-postada algılanan aşama: {statuses[email.suggested_status]}
              {currentStatus ? ` · kayıtlı aşama: ${statuses[currentStatus]}` : ""}
            </p>
          )}
          {email?.evidence && (
            <p className="activity-evidence">
              {email.evidence}{email.confidence !== null && email.confidence !== undefined ? ` · Güven %${email.confidence}` : ""}
            </p>
          )}
          <div className="activity-meta">
            <span className={`status-badge ${currentStatus ? `status-${currentStatus}` : ""}`}>{badgeText}</span>
            {applicationId && (
              <button type="button" className="text-button" onClick={() => openApplication(applicationId)}>
                Başvuruyu düzenle
              </button>
            )}
            {gmailUrl && (
              <a
                className="text-button"
                href={gmailUrl}
                target="_blank"
                rel="noopener noreferrer"
              >
                Gmail’de aç
              </a>
            )}
          </div>
        </div>
      </li>
    );
  }

  if (loading) {
    return <main className="loading-screen" aria-live="polite">Fyndelis yükleniyor…</main>;
  }

  if (authenticated !== true) {
    return (
      <main className="login-screen">
        <section className="login-card" aria-labelledby="login-title">
          <a className="brand" href="/" aria-label="Fyndelis ana sayfa">
            <BrandMark />
            <span>Fyndelis</span>
          </a>
          <p className="project-kicker">FIND YOUR NEXT.</p>
          <h1 id="login-title">Bir sonraki fırsatına odaklan.</h1>
          <p>Başvurularını ve Gmail’den gelen gelişmeleri tek bir yerde takip et.</p>
          {error && <p className="notice" role="alert">{error}</p>}
          <a className="button button-primary login-button" href="/api/auth/google">Google ile devam et</a>
          <small>Yalnızca davetli hesaplar giriş yapabilir.</small>
        </section>
      </main>
    );
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <a className="brand" href="#dashboard" onClick={() => navigate("dashboard")} aria-label="Fyndelis ana sayfa">
          <BrandMark />
          <span>Fyndelis</span>
        </a>
        <p className="nav-caption">FIND YOUR NEXT.</p>
        <nav aria-label="Ana menü">
          {pages.map((item) => (
            <button
              type="button"
              key={item.id}
              className={`nav-item${page === item.id ? " active" : ""}`}
              aria-current={page === item.id ? "page" : undefined}
              onClick={() => navigate(item.id)}
            >
              <span className="nav-mark" aria-hidden="true">{item.mark}</span>
              <span>{item.label}</span>
              {item.id === "mails" && gmailReviews.length > 0 && (
                <span className="nav-count" aria-label={`${gmailReviews.length} eşleştirme kontrolü gereken ileti`}>
                  {gmailReviews.length}
                </span>
              )}
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <span className="account-email" title={email}>{email}</span>
          <button type="button" className="logout-button" onClick={() => void logout()}>Oturumu kapat</button>
        </div>
      </aside>

      <main className="main-content">
        <header className="topbar">
          <div>
            <p className="topbar-eyebrow">FYNDELIS / FIND YOUR NEXT.</p>
            <h1>{pages.find((item) => item.id === page)?.label}</h1>
          </div>
          <div className={`connection-chip${gmail.connected ? " connected" : ""}`}>
            <span aria-hidden="true" />
            {gmail.connected ? "Gmail bağlı" : "Gmail bağlı değil"}
          </div>
        </header>

        {error && (
          <div className="notice" role="alert">
            <span>{error}</span>
            <button type="button" aria-label="Bildirimi kapat" onClick={() => setError("")}>×</button>
          </div>
        )}

        {page === "dashboard" && (
          <>
            <section className="stats-grid" aria-label="Başvuru özeti">
              <article className="stat-card"><span>Toplam başvuru</span><strong>{applications.length}</strong><small>Kaydettiğin başvurular</small></article>
              <article className="stat-card"><span>Geri dönüş alınan</span><strong>{responseCount}</strong><small>{responseRate}% yanıt oranı</small></article>
              <article className="stat-card"><span>Mülakat</span><strong>{interviewCount}</strong><small>Görüşme aşamasındaki başvurular</small></article>
              <article className="stat-card"><span>Yanıt bekleyen</span><strong>{waitingCount}</strong><small>Başvuruldu veya değerlendiriliyor</small></article>
            </section>

            <div className="dashboard-grid">
              <section className="panel recent-panel">
                <div className="section-heading">
                  <div><p className="panel-kicker">GÜNCEL</p><h2>Son başvurular</h2></div>
                  <button type="button" className="text-button" onClick={() => navigate("applications")}>Tümünü gör</button>
                </div>
                {applications.length === 0 ? (
                  <p className="empty-state">İlk başvurunu eklediğinde burada görünecek.</p>
                ) : (
                  <ul className="recent-list">
                    {applications.slice(0, 5).map((application) => (
                      <li key={application.id}>
                        <div className="company-avatar" aria-hidden="true">{application.company.slice(0, 1).toLocaleUpperCase("tr")}</div>
                        <div className="recent-info"><strong>{application.company}</strong><span>{application.role}</span></div>
                        <span className={`status-badge status-${application.status}`}>{statuses[application.status]}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
              <section className="panel focus-panel">
                <p className="panel-kicker">GMAIL</p>
                <h2>{gmail.connected ? "E-posta takibini sürdür" : "Gmail’i bağla"}</h2>
                <p>{gmail.connected
                  ? `${inboxCount + sentCount} başvuru sinyali eşleşen ileti eşitlendi. Yeni gelişmeleri bulmak için eşitle.`
                  : "Başvuru yanıtlarını ve önemli gelişmeleri bulmak için Gmail hesabını bağla."}</p>
                {gmail.connected ? (
                  <button type="button" className="button button-primary" onClick={() => navigate("settings")}>Eşitleme ayarları</button>
                ) : (
                  <a className="button button-primary" href="/api/gmail/connect">Gmail’i bağla</a>
                )}
              </section>
            </div>
            {gmailReviews.length > 0 && (
              <section className="panel dashboard-review">
                <div className="section-heading">
                  <div><p className="panel-kicker">EŞLEŞTİRME</p><h2>Eşleşme kontrolü gereken e-postalar</h2></div>
                  <button type="button" className="text-button" onClick={() => navigate("mails")}>İncele</button>
                </div>
                <p>{gmailReviews.length} ileti başvuruyla güvenle eşleştirilemedi. Bu iletiler kendiliğinden yeni başvuru oluşturmaz.</p>
              </section>
            )}
            <section className="panel dashboard-activities">
              <div className="section-heading">
                <div><p className="panel-kicker">SÜREÇ TAKİBİ</p><h2>Son aktiviteler</h2></div>
                <button type="button" className="text-button" onClick={() => navigate("activities")}>Tüm aktiviteler</button>
              </div>
              {activityFeed.length === 0 ? (
                <p className="empty-state">Başvurularındaki aşama değişiklikleri ve eşleşen e-posta gelişmeleri burada görünür.</p>
              ) : (
                <ul className="activity-list">{activityFeed.slice(0, 5).map(renderActivityItem)}</ul>
              )}
            </section>
          </>
        )}

        {page === "applications" && (
          <div className="workspace-grid">
            <section className="panel application-list">
              <div className="section-heading">
                <div><p className="panel-kicker">TAKİP LİSTESİ</p><h2>Başvurularım</h2></div>
                <div className="application-heading-actions">
                <span className="result-count">{filteredApplications.length} kayıt</span>
                  <button type="button" className="button button-primary" onClick={focusNewApplicationForm}>+ Yeni başvuru</button>
                </div>
              </div>
              <div className="filters">
                <label className="sr-only" htmlFor="application-search">Şirket veya pozisyon ara</label>
                <input id="application-search" type="search" placeholder="Şirket veya pozisyon ara" value={search} onChange={(event) => {
                  setApplicationPage(0);
                  setSearch(event.target.value);
                }} />
                <label className="sr-only" htmlFor="status-filter">Duruma göre filtrele</label>
                <select id="status-filter" value={statusFilter} onChange={(event) => {
                  setApplicationPage(0);
                  setStatusFilter(event.target.value);
                }}>
                  <option value="all">Tüm durumlar</option>
                  {Object.entries(statuses).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                </select>
              </div>
              {filteredApplications.length === 0 ? (
                <p className="empty-state">{applications.length ? "Bu filtreyle eşleşen başvuru yok." : "Henüz başvuru eklemedin."}</p>
              ) : (
                <div className="application-cards">
                  {visibleApplications.map((application) => (
                    <article className="application-card" key={application.id}>
                      <div className="application-card-main">
                        <div className="company-avatar" aria-hidden="true">{application.company.slice(0, 1).toLocaleUpperCase("tr")}</div>
                        <div className="application-info">
                          <h3>{application.company}</h3>
                          <p>{application.role}</p>
                          <small>{application.source ? `${application.source} · ` : ""}{formatDate(application.applied_at)}</small>
                        </div>
                      </div>
                      <span className={`status-badge status-${application.status}`}>{statuses[application.status]}</span>
                      <div className="card-actions">
                        <button type="button" className="button button-quiet" onClick={() => editApplication(application)}>Düzenle</button>
                        <button type="button" className="button button-danger" onClick={() => void deleteApplication(application)}>Sil</button>
                      </div>
                      {application.notes && <p className="application-note">{application.notes}</p>}
                    </article>
                  ))}
                </div>
              )}
              {filteredApplications.length > 0 && (
                <div className="mail-pagination application-pagination">
                  <span>{currentApplicationPage * applicationPageSize + 1}–{Math.min((currentApplicationPage + 1) * applicationPageSize, filteredApplications.length)} / {filteredApplications.length}</span>
                  <div>
                    <button
                      type="button"
                      className="button button-quiet"
                      disabled={currentApplicationPage === 0}
                      onClick={() => setApplicationPage(currentApplicationPage - 1)}
                    >
                      Önceki
                    </button>
                    <button
                      type="button"
                      className="button button-quiet"
                      disabled={currentApplicationPage + 1 >= applicationPageCount}
                      onClick={() => setApplicationPage(currentApplicationPage + 1)}
                    >
                      Sonraki
                    </button>
                  </div>
                </div>
              )}
            </section>

            <form id="application-form" className="panel application-form" onSubmit={(event) => void submitApplication(event)}>
              <p className="panel-kicker">{editingId ? "KAYDI GÜNCELLE" : "YENİ KAYIT"}</p>
              <h2>{editingId ? "Başvuruyu düzenle" : "Yeni başvuru"}</h2>
              <label>Şirket<input name="company" value={company} onChange={(event) => setCompany(event.target.value)} required maxLength={160} /></label>
              <label>Pozisyon<input name="role" value={role} onChange={(event) => setRole(event.target.value)} required maxLength={160} /></label>
              <div className="form-two-columns">
                <label>Durum
                  <select value={applicationStatus} onChange={(event) => {
                    if (isStatus(event.target.value)) setApplicationStatus(event.target.value);
                  }}>
                    {Object.entries(statuses).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                  </select>
                </label>
                <label>Başvuru tarihi<input type="date" value={appliedAt} onChange={(event) => setAppliedAt(event.target.value)} /></label>
              </div>
              <label>Kaynak<input value={source} onChange={(event) => setSource(event.target.value)} maxLength={160} placeholder="Örn. Şirket sitesi" /></label>
              <label>CV sürümü<input value={cvVersion} onChange={(event) => setCvVersion(event.target.value)} maxLength={160} /></label>
              <label>Notlar<textarea value={notes} onChange={(event) => setNotes(event.target.value)} rows={3} maxLength={4000} /></label>
              <div className="form-actions">
                <button type="submit" className="button button-primary">{editingId ? "Güncelle" : "Başvuruyu ekle"}</button>
                {editingId && <button type="button" className="button button-quiet" onClick={resetForm}>Vazgeç</button>}
              </div>
            </form>
          </div>
        )}

        {page === "mails" && (
          <>
            <section className="panel gmail-toolbar">
              <div>
                <p className="panel-kicker">GMAIL EŞİTLEME</p>
                <h2>{gmail.connected ? "Başvuru e-postalarını tara" : "Gmail hesabı bağlı değil"}</h2>
                <p>{gmail.connected ? "Tarama yalnızca başvuru sinyali taşıyan iletileri alır; e-posta göndermeye veya değiştirmeye izin vermez." : "Önerileri görmek için önce Bağlantılar sayfasından Gmail hesabını bağla."}</p>
              </div>
              {gmail.connected && (
                <div className="gmail-actions">
                  <label>Son
                    <select value={syncDays} onChange={(event) => setSyncDays(event.target.value)} disabled={syncRunning}>
                      <option value="30">30 gün</option><option value="90">90 gün</option><option value="180">6 ay</option><option value="365">12 ay</option>
                    </select>
                  </label>
                  <button type="button" className="button button-primary" disabled={syncRunning} onClick={() => void runSync()}>
                    {syncRunning ? "Eşitleniyor…" : "Şimdi eşitle"}
                  </button>
                  <button type="button" className="button button-quiet" disabled={classificationRunning || syncRunning} onClick={() => void classifyMessages()}>
                    {classificationRunning ? "Sınıflandırılıyor…" : "Sınıflandır"}
                  </button>
                </div>
              )}
              {syncStatus && <p className="action-status" role="status">{syncStatus}</p>}
              {classificationStatus && <p className="action-status" role="status">{classificationStatus}</p>}
            </section>
            <p className="data-scope-note">
              Bu tarama seçtiğin tarih aralığındaki başvuru sinyali taşıyan iletileri eşitler; Gmail’deki tüm postaları kapsamaz.
            </p>

            <section className="stats-grid mail-stats" aria-label="Taranan e-posta sayıları">
              <article className="stat-card"><span>Eşitlenen gelen</span><strong>{inboxCount}</strong><small>Başvuru sinyali bulunan</small></article>
              <article className="stat-card"><span>Eşitlenen gönderilen</span><strong>{sentCount}</strong><small>Başvuru sinyali bulunan</small></article>
              <article className="stat-card"><span>Toplam aday ileti</span><strong>{totalMessageCount}</strong><small>Sayfalar halinde görüntülenir</small></article>
            </section>

            <div className="mail-section-switch" role="group" aria-label="E-posta görünümü">
              <button
                type="button"
                className={mailSection === "messages" ? "active" : ""}
                aria-pressed={mailSection === "messages"}
                onClick={() => setMailSection("messages")}
              >
                E-postalar ({totalMessageCount})
              </button>
              <button
                type="button"
                className={mailSection === "matches" ? "active" : ""}
                aria-pressed={mailSection === "matches"}
                onClick={() => setMailSection("matches")}
              >
                Kontrol gereken ({gmailReviews.length})
              </button>
            </div>

            {mailSection === "matches" && <section className="panel email-review">
              <div className="section-heading">
                <div><p className="panel-kicker">EŞLEŞTİRME KONTROLÜ</p><h2>İlişkilendirilecek iletiler</h2></div>
                <span className="result-count">{gmailReviews.length} ileti</span>
              </div>
              <p className="review-evidence">Bunlar mevcut başvuruyla güvenle eşleşmeyen iletilerdir. Başvuru gönderim teyidi kesin ise kayıt otomatik oluşur; belirsiz ileti yeni başvuru oluşturmaz. Bir iletiyi uygun mevcut başvuruyla ilişkilendirebilir veya yok sayabilirsin.</p>
              {gmailReviews.length === 0 ? (
                <p className="empty-state">İlişkilendirme gerektiren ileti yok.</p>
              ) : (
                <div className="review-list">
                  {visibleGmailReviews.map((item) => (
                    <article className="review-card" key={item.id}>
                      <div className="review-confidence">{item.confidence ?? "—"}<small>%</small></div>
                      <div className="review-body">
                        <div className="review-title"><h3>{item.subject || "Konu yok"}</h3><time>{formatDate(item.internal_date)}</time></div>
                        <p className="review-meta">{item.sender || "Gönderen bilinmiyor"}{item.company ? ` · ${item.company}` : ""}{item.role ? ` · ${item.role}` : ""}</p>
                        {item.evidence && <p className="review-evidence">{item.evidence}</p>}
                        {item.snippet && <p className="email-snippet">{item.snippet}</p>}
                        {gmailMessageUrl(item) && (
                          <a className="text-button" href={gmailMessageUrl(item) ?? undefined} target="_blank" rel="noopener noreferrer">
                            Gmail’de aç
                          </a>
                        )}
                        <ReviewActions item={item} applications={applications} statuses={statuses} onDone={refreshAfterReview} />
                      </div>
                      <span className="status-badge status-pending">{item.suggested_status ? statuses[item.suggested_status] : "İncele"}</span>
                    </article>
                  ))}
                </div>
              )}
              {gmailReviews.length > 0 && (
                <div className="mail-pagination">
                  <span>{currentReviewPage * reviewPageSize + 1}–{Math.min((currentReviewPage + 1) * reviewPageSize, gmailReviews.length)} / {gmailReviews.length}</span>
                  <div>
                    <button type="button" className="button button-quiet" disabled={currentReviewPage === 0} onClick={() => setReviewPage(currentReviewPage - 1)}>Önceki</button>
                    <button type="button" className="button button-quiet" disabled={currentReviewPage + 1 >= reviewPageCount} onClick={() => setReviewPage(currentReviewPage + 1)}>Sonraki</button>
                  </div>
                </div>
              )}
            </section>}

            {mailSection === "messages" && <section className="panel scanned-mails">
              <div className="section-heading"><div><p className="panel-kicker">EŞİTLENEN ADAYLAR</p><h2>Başvuruyla ilişkili e-postalar</h2></div><span className="result-count">{totalMessageCount} ileti</span></div>
              {messages.length === 0 ? <p className="empty-state">Henüz taranan mesaj yok.</p> : (
                <>
                  <div className="mail-list">
                    {messages.map((message) => {
                      const gmailUrl = gmailMessageUrl(message);
                      return (
                        <article className="mail-row" key={message.id}>
                          <span className={`folder-badge ${message.folder === "sent" ? "sent" : ""}`}>{message.folder === "sent" ? "Gönderilen" : "Gelen"}</span>
                          <div className="mail-content">
                            <strong>{message.subject || "Konu yok"}</strong>
                            <span>{message.sender || "Gönderen bilinmiyor"}</span>
                            {(message.company || message.role) && <p className="mail-association">{[message.company, message.role].filter(Boolean).join(" · ")}</p>}
                            {message.message_type && <p className="mail-type">{messageTypeLabel(message.message_type)}</p>}
                            {message.snippet && <p>{message.snippet}</p>}
                            {message.application_id && (
                              <button type="button" className="text-button" onClick={() => {
                                if (message.application_id) openApplication(message.application_id);
                              }}>
                                Başvuruyu düzenle
                              </button>
                            )}
                            {gmailUrl && <a className="text-button" href={gmailUrl} target="_blank" rel="noopener noreferrer">Gmail’de aç</a>}
                          </div>
                          <time>{formatDate(message.internal_date)}</time>
                        </article>
                      );
                    })}
                  </div>
                  <div className="mail-pagination">
                    <span>{messageOffset + 1}–{Math.min(messageOffset + messages.length, totalMessageCount)} / {totalMessageCount}</span>
                    <div>
                      <button
                        type="button"
                        className="button button-quiet"
                        disabled={messagePageLoading || messageOffset === 0}
                        onClick={() => void loadMessagePage(Math.max(0, messageOffset - messagePageSize))}
                      >
                        Önceki
                      </button>
                      <button
                        type="button"
                        className="button button-quiet"
                        disabled={messagePageLoading || messageOffset + messages.length >= totalMessageCount}
                        onClick={() => void loadMessagePage(messageOffset + messagePageSize)}
                      >
                        Sonraki
                      </button>
                    </div>
                  </div>
                </>
              )}
            </section>}
          </>
        )}

        {page === "activities" && (
          <section className="panel email-activities">
            <div className="section-heading">
              <div><p className="panel-kicker">BAŞVURU GEÇMİŞİ</p><h2>Aşamalar ve e-posta gelişmeleri</h2></div>
              <div className="activity-controls">
                <span className="result-count">{filteredActivityFeed.length} aktivite</span>
                <label className="sr-only" htmlFor="activity-filter">Aktivite türü</label>
                <select
                  id="activity-filter"
                  value={activityFilter}
                  onChange={(event) => {
                    const value = event.target.value;
                    if (value === "all" || value === "stages" || value === "emails") {
                      setActivityFilter(value);
                      setActivityPage(0);
                    }
                  }}
                >
                  <option value="all">Tüm aktiviteler</option>
                  <option value="stages">Aşama değişiklikleri</option>
                  <option value="emails">E-posta gelişmeleri</option>
                </select>
              </div>
            </div>
            <p className="data-scope-note">Kaydedilmiş aşama değişiklikleri ve son 100 sınıflandırılmış e-posta gelişmesi burada. E-postadaki öneri tek başına başvuru durumunu değiştirmez.</p>
            {filteredActivityFeed.length === 0 ? (
              <p className="empty-state">Başvuru geçmişi veya eşleşen e-posta gelişmesi henüz yok.</p>
            ) : (
              <>
                <ul className="activity-list">{visibleActivityFeed.map(renderActivityItem)}</ul>
                <div className="mail-pagination">
                  <span>{currentActivityPage * activityPageSize + 1}–{Math.min((currentActivityPage + 1) * activityPageSize, filteredActivityFeed.length)} / {filteredActivityFeed.length}</span>
                  <div>
                    <button type="button" className="button button-quiet" disabled={currentActivityPage === 0} onClick={() => setActivityPage(currentActivityPage - 1)}>Önceki</button>
                    <button type="button" className="button button-quiet" disabled={currentActivityPage + 1 >= activityPageCount} onClick={() => setActivityPage(currentActivityPage + 1)}>Sonraki</button>
                  </div>
                </div>
              </>
            )}
          </section>
        )}

        {page === "settings" && (
          <div className="settings-grid">
            <section className="panel settings-card">
              <p className="panel-kicker">E-POSTA HESABI</p>
              <h2>Gmail bağlantısı</h2>
              <p className="settings-description">
                Gmail erişimi yalnızca okuma izni kullanır. Mesaj gönderme, silme veya arşivleme izni istenmez.
              </p>
              {gmail.connected ? (
                <>
                  <div className="connected-account"><span className="connection-dot" />{gmail.account?.provider_email ?? "Gmail bağlı"}</div>
                  <p className="settings-description">
                    Son başarılı eşitleme: {formatDateTime(gmail.sync?.last_success_at ?? null)}
                  </p>
                  {gmail.sync?.error && <p className="sync-error" role="status">{gmail.sync.error}</p>}
                  <a className="button button-primary" href="/api/gmail/connect">Gmail izinlerini yenile</a>
                  <p className="settings-description">Google’da salt okunur erişimi yeniden onayla. Eşitlenmiş e-postalar korunur.</p>
                  <button type="button" className="button button-quiet" onClick={() => void disconnectGmail()}>Gmail bağlantısını kes</button>
                </>
              ) : (
                <a className="button button-primary" href="/api/gmail/connect">Gmail’i bağla</a>
              )}
            </section>
            <section className="panel settings-card danger-zone">
              <p className="panel-kicker">HESAP</p>
              <h2>Verilerin ve gizliliğin</h2>
              <p className="settings-description">Hesabını sildiğinde başvuruların, e-posta kayıtların ve oturumun kalıcı olarak kaldırılır.</p>
              <button type="button" className="button button-danger" onClick={() => void deleteAccount()}>Hesabımı sil</button>
            </section>
          </div>
        )}

        <footer className="content-footer">
          <span>Fyndelis · Find Your Next.</span>
          <button type="button" onClick={() => void logout()}>Oturumu kapat</button>
        </footer>
      </main>
    </div>
  );
}
