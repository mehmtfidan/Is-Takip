import { useState } from "react";

type Props = {
  item: {
    id: string;
    company?: string | null;
    role?: string | null;
    suggested_status?: string | null;
    application_id?: string | null;
  };
  applications: { id: string; company: string; role: string }[];
  statuses: Record<string, string>;
  onDone: () => Promise<void>;
};

export function ReviewActions({ item, applications, statuses, onDone }: Props) {
  const [applicationId, setApplicationId] = useState(item.application_id ?? "");
  const [updateStatus, setUpdateStatus] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const selected = applications.some((application) => application.id === applicationId) ? applicationId : "";

  async function send(action: "approve" | "dismiss") {
    if (action === "approve" && !selected) {
      setError("İlişkilendirmek için mevcut bir başvuru seç.");
      return;
    }

    setBusy(true);
    setError("");
    try {
      const body = action === "dismiss"
        ? {}
        : {
          applicationId: selected,
          status: updateStatus ? item.suggested_status ?? undefined : undefined,
        };
      const response = await fetch(`/api/gmail/review/${encodeURIComponent(item.id)}/${action}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!response.ok) {
        const result = await response.json().catch(() => null) as { error?: string } | null;
        throw new Error(result?.error ?? "İşlem tamamlanamadı.");
      }
      await onDone();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "İşlem tamamlanamadı.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="review-actions">
      <label className="sr-only" htmlFor={`application-${item.id}`}>Bağlanacak başvuru</label>
      <select
        id={`application-${item.id}`}
        value={selected}
        onChange={(event) => setApplicationId(event.target.value)}
        disabled={busy}
      >
        <option value="">Mevcut başvuruyu seç</option>
        {applications.map((application) => (
          <option key={application.id} value={application.id}>
            {application.company} · {application.role}
          </option>
        ))}
      </select>
      {selected && item.suggested_status && (
        <label className="review-status-option">
          <input
            type="checkbox"
            checked={updateStatus}
            onChange={(event) => setUpdateStatus(event.target.checked)}
            disabled={busy}
          />
          Durumu “{statuses[item.suggested_status] ?? item.suggested_status}” yap
        </label>
      )}
      {!applications.length && (
        <p className="review-help">Kesin başvuru teyitleri otomatik kaydedilir. Belirsiz e-posta yeni başvuru oluşturmaz.</p>
      )}
      <div className="review-buttons">
        <button type="button" className="button button-primary" disabled={busy || !selected} onClick={() => void send("approve")}>
          Başvuruyla ilişkilendir
        </button>
        <button type="button" className="button button-quiet" disabled={busy} onClick={() => void send("dismiss")}>
          Yok say
        </button>
      </div>
      {error && <small className="form-error" role="alert">{error}</small>}
    </div>
  );
}
