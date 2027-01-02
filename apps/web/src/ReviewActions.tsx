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
  const [company, setCompany] = useState(item.company ?? "");
  const [role, setRole] = useState(item.role ?? "");
  const [applicationId, setApplicationId] = useState(item.application_id ?? "");
  const [updateStatus, setUpdateStatus] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const selected = applications.some((application) => application.id === applicationId) ? applicationId : "";

  async function send(action: "approve" | "dismiss") {
    if (action === "approve" && !selected && (!company.trim() || !role.trim())) {
      setError("Şirket ve pozisyon gerekli.");
      return;
    }

    setBusy(true);
    setError("");
    try {
      const body = action === "dismiss"
        ? {}
        : selected
          ? {
            applicationId: selected,
            status: updateStatus ? item.suggested_status ?? undefined : undefined,
          }
          : { company: company.trim(), role: role.trim() };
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
        <option value="">Yeni başvuru oluştur</option>
        {applications.map((application) => (
          <option key={application.id} value={application.id}>
            {application.company} · {application.role}
          </option>
        ))}
      </select>
      {!selected && (
        <div className="review-new-fields">
          <label className="sr-only" htmlFor={`company-${item.id}`}>Şirket</label>
          <input
            id={`company-${item.id}`}
            placeholder="Şirket"
            value={company}
            onChange={(event) => setCompany(event.target.value)}
            disabled={busy}
          />
          <label className="sr-only" htmlFor={`role-${item.id}`}>Pozisyon</label>
          <input
            id={`role-${item.id}`}
            placeholder="Pozisyon"
            value={role}
            onChange={(event) => setRole(event.target.value)}
            disabled={busy}
          />
        </div>
      )}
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
      <div className="review-buttons">
        <button type="button" className="button button-primary" disabled={busy} onClick={() => void send("approve")}>
          Onayla
        </button>
        <button type="button" className="button button-quiet" disabled={busy} onClick={() => void send("dismiss")}>
          Yok say
        </button>
      </div>
      {error && <small className="form-error" role="alert">{error}</small>}
    </div>
  );
}
