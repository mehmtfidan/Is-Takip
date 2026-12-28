import { useEffect, useState } from "react";
import type { FormEvent } from "react";

type Application = {
  id: string;
  company: string;
  role: string;
  source: string | null;
  applied_at: string | null;
  status: string;
  cv_version: string | null;
  notes: string | null;
};

type GmailMessage = {
  id: string;
  provider_message_id: string;
  sender: string | null;
  recipients: string | null;
  subject: string | null;
  internal_date: string | null;
  snippet: string | null;
  folder: "inbox" | "sent";
};

type GmailReview = {
  id: string;
  sender: string | null;
  subject: string | null;
  snippet: string | null;
  folder: "inbox" | "sent";
  internal_date: string | null;
  message_type: string | null;
  confidence: number | null;
  suggested_status: string | null;
  evidence: string | null;
  company: string | null;
  role: string | null;
  application_id?: string | null;
};

const statuses: Record<string, string> = {
  applied: "Başvuruldu",
  in_review: "Değerlendiriliyor",
  action_required: "Aksiyon gerekli",
  interview: "Mülakat",
  offer: "Teklif",
  rejected: "Ret",
  withdrawn: "Çekildi",
};

export function App() {
  type Page = "dashboard" | "applications" | "inbox" | "activities" | "mails" | "connections";
  const [applications, setApplications] = useState<Application[]>([]);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("all");
  const [company, setCompany] = useState("");
  const [role, setRole] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [authenticated, setAuthenticated] = useState<boolean | null>(null);
  const [userEmail, setUserEmail] = useState("");
  const [gmailConnected, setGmailConnected] = useState(false);
  const [gmailEmail, setGmailEmail] = useState("");
  const [syncDays, setSyncDays] = useState(30);
  const [syncStatus, setSyncStatus] = useState("");
  const [syncLimitReached, setSyncLimitReached] = useState(false);
  const [gmailInboxCount, setGmailInboxCount] = useState(0);
  const [gmailSentCount, setGmailSentCount] = useState(0);
  const [gmailMessages, setGmailMessages] = useState<GmailMessage[]>([]);
  const [gmailReviews, setGmailReviews] = useState<GmailReview[]>([]);
  const [gmailActivities, setGmailActivities] = useState<GmailReview[]>([]);
  const [classificationStatus, setClassificationStatus] = useState("");
  const [page, setPage] = useState<Page>("dashboard");

  function navigate(nextPage: Page) {
    window.location.hash = nextPage;
  }

  useEffect(() => {
    const readPage = () => {
      const hash = window.location.hash.slice(1);
      if (["dashboard", "applications", "inbox", "activities", "mails", "connections"].includes(hash)) {
        setPage(hash as Page);
      } else {
        setPage("dashboard");
      }
    };
    readPage();
    window.addEventListener("hashchange", readPage);
    return () => window.removeEventListener("hashchange", readPage);
  }, []);

  async function loadApplications() {
    try {
      const response = await fetch("/api/applications");
      if (!response.ok) throw new Error("Başvurular yüklenemedi");
      const data = await response.json() as { applications: Application[] };
      setApplications(data.applications);
      setError("");
    } catch {
      setError("API/D1 bağlantısı bulunamadı.");
    }
  }

  async function loadGmailMessages() {
    const response = await fetch("/api/gmail/messages");
    if (!response.ok) return;
    const data = await response.json() as {
      inboxCount: number;
      sentCount: number;
      messages: GmailMessage[];
    };
    setGmailInboxCount(data.inboxCount);
    setGmailSentCount(data.sentCount);
    setGmailMessages(data.messages);
  }

  async function loadGmailReview() {
    const response = await fetch("/api/gmail/review");
    if (!response.ok) return;
    const data = await response.json() as { messages: GmailReview[] };
    setGmailReviews(data.messages);
  }

  async function loadGmailActivities() {
    const response = await fetch("/api/gmail/activities");
    if (!response.ok) return;
    const data = await response.json() as { messages: GmailReview[] };
    setGmailActivities(data.messages);
  }

  async function classifyGmail() {
    setClassificationStatus("Sınıflandırılıyor...");
    const response = await fetch("/api/gmail/classify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ force: true }),
    });
    if (!response.ok) {
      setClassificationStatus("Sınıflandırma tamamlanamadı.");
      return;
    }
    const data = await response.json() as { classified: number };
    setClassificationStatus(`${data.classified} mesaj sınıflandırıldı.`);
    await loadGmailReview();
    await loadGmailActivities();
  }

  useEffect(() => {
    const controller = new AbortController();
    void fetch("/api/auth/me", { signal: controller.signal })
      .then(async (response) => {
        if (response.status === 401) return { authenticated: false as const };
        return response.json() as Promise<{ authenticated: boolean; user?: { email: string } }>;
      })
      .then(async (data) => {
        setAuthenticated(data.authenticated);
        setUserEmail(data.authenticated ? data.user?.email ?? "" : "");
        if (!data.authenticated) return;
        const applicationsResponse = await fetch("/api/applications", { signal: controller.signal });
        if (!applicationsResponse.ok) throw new Error("Başvurular yüklenemedi");
        const applicationsData = await applicationsResponse.json() as { applications: Application[] };
        setApplications(applicationsData.applications);
        const gmailResponse = await fetch("/api/gmail/status", { signal: controller.signal });
        if (gmailResponse.ok) {
          const gmailData = await gmailResponse.json() as { connected: boolean; account?: { provider_email: string } };
          setGmailConnected(gmailData.connected);
          setGmailEmail(gmailData.account?.provider_email ?? "");
          if (gmailData.connected) {
            await loadGmailMessages();
            await loadGmailReview();
            await loadGmailActivities();
          }
        }
        setError("");
      })
      .catch((caught: unknown) => {
        if (caught instanceof DOMException && caught.name === "AbortError") return;
        setAuthenticated(false);
        setError("API/D1 bağlantısı bulunamadı.");
      });
    return () => controller.abort();
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const payload = {
      company: company || String(form.get("company") ?? ""),
      role: role || String(form.get("role") ?? ""),
      status: String(form.get("status") ?? "applied"),
      source: String(form.get("source") ?? ""),
      applied_at: String(form.get("applied_at") ?? ""),
      cv_version: String(form.get("cv_version") ?? ""),
      notes: String(form.get("notes") ?? ""),
    };
    const response = await fetch(editingId ? `/api/applications/${editingId}` : "/api/applications", {
      method: editingId ? "PATCH" : "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!response.ok) {
      setError("Başvuru kaydedilemedi.");
      return;
    }
    setEditingId(null);
    setCompany("");
    setRole("");
    event.currentTarget.reset();
    await loadApplications();
  }

  async function remove(id: string) {
    await fetch(`/api/applications/${id}`, { method: "DELETE" });
    await loadApplications();
  }

  async function syncGmail() {
    setSyncStatus("Taranıyor...");
    setSyncLimitReached(false);
    let foundTotal = 0;
    let storedTotal = 0;
    let duplicateTotal = 0;
    for (let batch = 0; batch < 20; batch += 1) {
      const response = await fetch("/api/gmail/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ days: syncDays }),
      });
      if (!response.ok) {
        setSyncStatus("Tarama tamamlanamadı.");
        return;
      }
      const result = await response.json() as { folder: string; found: number; stored: number; duplicates: number; complete: boolean };
      foundTotal += result.found;
      storedTotal += result.stored;
      duplicateTotal += result.duplicates;
      setSyncStatus(`${result.folder}: toplam ${foundTotal} aday, ${storedTotal} kaydedildi, ${duplicateTotal} tekrar${result.complete ? " · tarama tamamlandı" : " · devam ediyor"}`);
      if (result.complete) {
        await loadGmailMessages();
        return;
      }
      await new Promise((resolve) => window.setTimeout(resolve, 250));
    }
    setSyncLimitReached(true);
    setSyncStatus("Tarama güvenlik sınırına ulaştı. Devam etmek için 'Devam et'e basın.");
    await loadGmailMessages();
  }

  function edit(application: Application) {
    setEditingId(application.id);
    setCompany(application.company);
    setRole(application.role);
  }

  const visible = applications.filter((application) =>
    (status === "all" || application.status === status) &&
    `${application.company} ${application.role}`.toLocaleLowerCase("tr")
      .includes(search.toLocaleLowerCase("tr")),
  );

  return (
    <main className="app-shell">
      <aside className="sidebar">
        <div className="brand"><span>İ</span><strong>İşKanka</strong></div>
        <nav>
          <button className={page === "dashboard" ? "active" : ""} onClick={() => navigate("dashboard")}>Genel Bakış</button>
          <button className={page === "applications" ? "active" : ""} onClick={() => navigate("applications")}>Başvurularım</button>
          <button className={page === "inbox" ? "active" : ""} onClick={() => navigate("inbox")}>E-posta Gelenleri</button>
          <button className={page === "activities" ? "active" : ""} onClick={() => navigate("activities")}>Başvuru Aktiviteleri</button>
          <button className={page === "mails" ? "active" : ""} onClick={() => navigate("mails")}>Taranan E-postalar</button>
          <button className={page === "connections" ? "active" : ""} onClick={() => navigate("connections")}>Bağlantılar</button>
        </nav>
      </aside>
      <section className="content">
        <header className="topbar">
          <div><p>İş takip paneli</p><h1>{{
            dashboard: "Genel Bakış",
            applications: "Başvurularım",
            inbox: "E-posta Gelenleri",
            activities: "Başvuru Aktiviteleri",
            mails: "Taranan E-postalar",
            connections: "Bağlantılar",
          }[page]}</h1></div>
          {authenticated && <div className="account"><span>{userEmail}</span><button onClick={() => void fetch("/api/auth/logout", { method: "POST" }).then(() => window.location.reload())}>Çıkış</button></div>}
        </header>
        {error && <div className="notice" role="alert">{error}</div>}
        {authenticated === true && page === "connections" && (
          <section className="gmail-panel">
            <div>
              <strong>Gmail bağlantısı</strong>
              <span>{gmailConnected ? gmailEmail : "Bağlı değil"}</span>
            </div>
            {gmailConnected ? (
              <div className="gmail-actions">
                <select aria-label="Gmail tarama aralığı" value={syncDays} onChange={(event) => setSyncDays(Number(event.target.value))}>
                  <option value={30}>Son 30 gün</option>
                  <option value={60}>Son 60 gün</option>
                  <option value={90}>Son 90 gün</option>
                </select>
                <button onClick={() => void syncGmail()}>{syncLimitReached ? "Devam et" : "Şimdi senkronize et"}</button>
                <button onClick={() => void classifyGmail()}>Mesajları sınıflandır</button>
                <button onClick={() => void fetch("/api/gmail/disconnect", { method: "POST" }).then(() => window.location.reload())}>Bağlantıyı kes</button>
              </div>
            ) : (
              <button onClick={() => { window.location.href = "/api/gmail/connect"; }}>Gmail'i bağla</button>
            )}
            {syncStatus && <small className="sync-status">{syncStatus}</small>}
            {classificationStatus && <small className="sync-status">{classificationStatus}</small>}
          </section>
        )}
        {authenticated === true && gmailConnected && page === "mails" && (
          <>
            <section className="mailbox-stats" aria-label="Gmail kutu sayıları">
              <article><strong>{gmailInboxCount}</strong><span>Gelen kutusu</span></article>
              <article><strong>{gmailSentCount}</strong><span>Gönderilenler</span></article>
              <article><strong>{gmailInboxCount + gmailSentCount}</strong><span>Taranan mesaj</span></article>
            </section>
            <section className="scanned-mails">
              <div className="section-heading"><h2>Taranan e-postalar</h2><span>Son 50 aday mesaj</span></div>
              {gmailMessages.map((message) => (
                <article className="mail-row" key={message.id}>
                  <div className={`mail-folder ${message.folder}`}>{message.folder === "inbox" ? "Gelen" : "Gönderilen"}</div>
                  <div className="mail-content">
                    <strong>{message.subject ?? "(Konu yok)"}</strong>
                    <span>{message.folder === "sent" ? message.recipients : message.sender}</span>
                    {message.snippet && <p>{message.snippet}</p>}
                  </div>
                  {message.internal_date && <time>{new Date(message.internal_date).toLocaleDateString("tr-TR")}</time>}
                </article>
              ))}
              {gmailMessages.length === 0 && <p className="empty">Henüz taranan aday mesaj yok.</p>}
            </section>
          </>
        )}
        {authenticated === true && gmailConnected && page === "inbox" && (
          <section className="email-review">
            <div className="section-heading"><h2>E-posta Gelenleri</h2><span>{gmailReviews.length} inceleme önerisi</span></div>
            {gmailReviews.map((review) => (
              <article className="review-row" key={review.id}>
                <div className="review-confidence">{review.confidence ?? 0}%</div>
                <div className="review-content">
                  <strong>{review.subject ?? "(Konu yok)"}</strong>
                  <span>{review.company ? `${review.company} · ` : ""}{review.message_type}</span>
                  {review.evidence && <p>{review.evidence}</p>}
                  {review.snippet && <small>{review.snippet}</small>}
                </div>
                <div className="review-status">{review.suggested_status ?? "İnceleme"}</div>
              </article>
            ))}
            {gmailReviews.length === 0 && <p className="empty">Sınıflandırılmış inceleme önerisi yok.</p>}
          </section>
        )}
        {authenticated === true && gmailConnected && page === "activities" && (
          <section className="email-activities">
            <div className="section-heading"><h2>Başvuru Aktiviteleri</h2><span>{gmailActivities.length} takip olayı</span></div>
            {gmailActivities.map((activity) => (
              <article className="review-row" key={activity.id}>
                <div className="review-confidence">{activity.confidence ?? 0}%</div>
                <div className="review-content">
                  <strong>{activity.subject ?? "(Konu yok)"}</strong>
                  <span>{activity.company ? `${activity.company} · ` : ""}{activity.message_type}</span>
                  {activity.evidence && <p>{activity.evidence}</p>}
                  {activity.snippet && <small>{activity.snippet}</small>}
                </div>
                <div className="review-status">{activity.application_id ? "Başvuruyla ilişkili" : "Başvuru kaydı gerekli"}</div>
              </article>
            ))}
            {gmailActivities.length === 0 && <p className="empty">Görüntülenme, mülakat veya sonuç etkinliği yok.</p>}
          </section>
        )}
        {authenticated === false && (
          <section className="login-panel">
            <h2>Google ile giriş yapın</h2>
            <p>Bu uygulama yalnızca davetli hesaplara açıktır.</p>
            <button onClick={() => { window.location.href = "/api/auth/google"; }}>Google ile devam et</button>
          </section>
        )}
        {authenticated !== true ? null : (
          <>
        {page === "dashboard" && <section id="dashboard" className="stats">
          <article><strong>{applications.length + gmailReviews.length}</strong><span>Toplam başvuru (onaylı + öneri)</span></article>
          <article><strong>{gmailReviews.length}</strong><span>E-posta başvuru önerisi</span></article>
          <article><strong>{gmailActivities.length}</strong><span>Başvuru aktivitesi</span></article>
          <article><strong>{gmailInboxCount + gmailSentCount}</strong><span>Taranan mesaj</span></article>
        </section>}
        {page === "applications" && <section className="workspace">
          <section className="application-counts" aria-label="Başvuru sayıları">
            <article><strong>{applications.length}</strong><span>Onaylı başvuru</span></article>
            <article><strong>{gmailReviews.length}</strong><span>E-posta önerisi</span></article>
            <article><strong>{applications.length + gmailReviews.length}</strong><span>Toplam görünüm</span></article>
          </section>
          {gmailReviews.length > 0 && (
            <section className="gmail-proposals">
              <h2>E-posta başvuru önerileri</h2>
              {gmailReviews.slice(0, 20).map((proposal) => (
                <article className="gmail-proposal" key={proposal.id}>
                  <strong>{proposal.company ?? proposal.subject ?? "Şirket bilgisi yok"}</strong>
                  <span>{proposal.role ?? proposal.subject ?? "Pozisyon bilgisi yok"}</span>
                  <small>{proposal.evidence}</small>
                </article>
              ))}
            </section>
          )}
          <form className="application-form" onSubmit={submit}>
            <h2>{editingId ? "Başvuruyu düzenle" : "Yeni başvuru"}</h2>
            <label>Şirket<input name="company" value={company} onChange={(event) => setCompany(event.target.value)} required /></label>
            <label>Pozisyon<input name="role" value={role} onChange={(event) => setRole(event.target.value)} required /></label>
            <div className="form-grid">
              <label>Durum<select name="status" defaultValue="applied">{Object.entries(statuses).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
              <label>Başvuru tarihi<input name="applied_at" type="date" /></label>
            </div>
            <label>Kaynak<input name="source" /></label>
            <label>CV sürümü<input name="cv_version" /></label>
            <label>Notlar<textarea name="notes" rows={3} /></label>
            <button type="submit">{editingId ? "Güncelle" : "Başvuruyu ekle"}</button>
          </form>
          <section id="applications" className="application-list">
            <div className="filters">
              <input aria-label="Başvurularda ara" placeholder="Şirket veya pozisyon ara" value={search} onChange={(event) => setSearch(event.target.value)} />
              <select aria-label="Duruma göre filtrele" value={status} onChange={(event) => setStatus(event.target.value)}>
                <option value="all">Tüm durumlar</option>
                {Object.entries(statuses).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
              </select>
            </div>
            {visible.map((application) => (
              <article className="application-card" key={application.id}>
                <div><h3>{application.company}</h3><p>{application.role}</p></div>
                <span className={`status ${application.status}`}>{statuses[application.status]}</span>
                <div className="card-actions"><button onClick={() => edit(application)}>Düzenle</button><button className="danger" onClick={() => void remove(application.id)}>Sil</button></div>
              </article>
            ))}
            {visible.length === 0 && <p className="empty">Gösterilecek başvuru yok.</p>}
          </section>
        </section>}
          </>
        )}
      </section>
    </main>
  );
}
