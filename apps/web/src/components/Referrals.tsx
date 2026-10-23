/**
 * Doctor-to-doctor referrals (UI). The API is the authority on who may refer / see;
 * these components only hide what the API would refuse anyway.
 */
import { ModalPortal } from "./ModalPortal";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { ApiError, request, requestBlob } from "../api/client";
import { saveBlob, tokenSubject } from "../api/emr";
import { getSessionRole } from "../auth/accountSession";
import { getDoctorToken } from "../auth/doctorSession";
import { useI18n } from "../i18n/context";
import { formatDateTime } from "../utils/formatTime";
import {
  normalizeCedula,
  REFERRAL_NOTE_MAX,
  type CreateReferralInput,
  type ReferralDetail,
  type ReferralInbox,
  type ReferralSummary,
} from "../utils/emr";
import { StatusMessage } from "./StatusMessage";

type Lang = "es" | "en";

export const REFERRAL_STRINGS = {
  es: {
    button: "Referir paciente",
    title: "Referir paciente a {name}",
    intro: "Solo puedes referir pacientes cuyo historial ya consultaste. Al enviar, {name} podrá abrir el historial del paciente y quedará registrado en su bitácora de accesos.",
    cedula: "Cédula del paciente",
    note: "Nota para el médico",
    notePh: "Motivo de la referencia, hallazgos relevantes y lo que esperas de la consulta.",
    signature: "Firma",
    signHint: "Firma con el dedo o el ratón dentro del recuadro.",
    clear: "Borrar",
    reuse: "Usando tu última firma.",
    signAgain: "Firmar de nuevo",
    signerName: "Nombre impreso",
    exequatur: "Exequátur",
    send: "Enviar referencia",
    sending: "Enviando…",
    cancel: "Cancelar",
    sent: "Referencia enviada. Le avisamos a {name} por correo.",
    sentNoEmail: "Referencia enviada. {name} la verá en «Pacientes referidos».",
    errCedula: "La cédula debe tener 11 dígitos.",
    errNote: "Escribe una nota (mínimo 10 caracteres).",
    errSignature: "Falta la firma.",
    errSigner: "Escribe tu nombre y tu exequátur.",
    tabReceived: "Pacientes referidos",
    tabSent: "Referidos enviados",
    emptyReceived: "Todavía no te han referido pacientes.",
    emptySent: "Todavía no has referido pacientes.",
    unread: "Nuevo",
    colDate: "Fecha",
    colFrom: "Referido por",
    colTo: "Referido a",
    colPatient: "Paciente",
    open: "Ver",
    back: "Volver a la lista",
    openRecord: "Abrir historial (nueva pestaña)",
    signedBy: "Firmado por",
    pdf: "Descargar PDF",
    readOnly: "Solo lectura: la referencia no se puede editar una vez enviada.",
  },
  en: {
    button: "Refer patient",
    title: "Refer a patient to {name}",
    intro: "You can only refer patients whose record you have already opened. Once sent, {name} can open the patient's record and it is logged in the patient's access log.",
    cedula: "Patient cédula",
    note: "Note for the doctor",
    notePh: "Reason for the referral, relevant findings and what you expect from the visit.",
    signature: "Signature",
    signHint: "Sign with your finger or mouse inside the box.",
    clear: "Clear",
    reuse: "Using your last signature.",
    signAgain: "Sign again",
    signerName: "Printed name",
    exequatur: "Exequátur",
    send: "Send referral",
    sending: "Sending…",
    cancel: "Cancel",
    sent: "Referral sent. We emailed {name}.",
    sentNoEmail: "Referral sent. {name} will see it under “Referred patients”.",
    errCedula: "The cédula must have 11 digits.",
    errNote: "Write a note (at least 10 characters).",
    errSignature: "The signature is missing.",
    errSigner: "Enter your name and exequátur.",
    tabReceived: "Referred patients",
    tabSent: "Sent referrals",
    emptyReceived: "No patients have been referred to you yet.",
    emptySent: "You haven't referred any patients yet.",
    unread: "New",
    colDate: "Date",
    colFrom: "Referred by",
    colTo: "Referred to",
    colPatient: "Patient",
    open: "View",
    back: "Back to the list",
    openRecord: "Open record (new tab)",
    signedBy: "Signed by",
    pdf: "Download PDF",
    readOnly: "Read-only: a referral can't be edited once sent.",
  },
} satisfies Record<Lang, Record<string, string>>;
export type ReferralKey = keyof (typeof REFERRAL_STRINGS)["es"];

export function useReferralT() {
  const { lang } = useI18n();
  const l: Lang = lang === "en" ? "en" : "es";
  return { l, rt: (k: ReferralKey, vars: Record<string, string> = {}) => REFERRAL_STRINGS[l][k].replace(/\{(\w+)\}/g, (_, v) => vars[v] ?? "") };
}

/** Only a logged-in doctor looking at someone else's profile (the API re-checks). */
export function canShowReferButton(role: string | null, viewerId: string | null, doctorId: string): boolean {
  return role === "doctor" && !!viewerId && viewerId !== doctorId;
}

export const referralsApi = {
  canRefer: (token: string, doctorId: string) =>
    request<{ canRefer: boolean }>(`/referrals/can-refer/${encodeURIComponent(doctorId)}`, {}, token),
  signature: (token: string) =>
    request<{ signatureDataUrl: string | null; signerName: string | null; signerExequatur: string | null }>("/referrals/signature", {}, token),
  create: (token: string, body: CreateReferralInput) =>
    request<ReferralDetail & { emailSent: boolean }>("/referrals", { method: "POST", body: JSON.stringify(body) }, token),
  received: (token: string) => request<ReferralInbox>("/referrals/received", {}, token),
  unread: (token: string) => request<{ unread: number }>("/referrals/received/unread", {}, token),
  sent: (token: string) => request<{ items: ReferralSummary[] }>("/referrals/sent", {}, token),
  get: (token: string, id: string) => request<ReferralDetail>(`/referrals/${encodeURIComponent(id)}`, {}, token),
  pdf: (token: string, id: string) => requestBlob(`/referrals/${encodeURIComponent(id)}/pdf`, token),
};

/** Canvas signature pad → PNG data URL (null while empty). */
export function SignaturePad({ onChange, label }: { onChange: (png: string | null) => void; label: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const dirty = useRef(false);
  const { rt } = useReferralT();

  useEffect(() => {
    const c = ref.current;
    const ctx = c?.getContext("2d");
    if (!c || !ctx) return;
    ctx.lineWidth = 2.2;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = "#0f2a5c";
  }, []);

  const pos = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const c = ref.current!;
    const r = c.getBoundingClientRect();
    return { x: ((e.clientX - r.left) * c.width) / r.width, y: ((e.clientY - r.top) * c.height) / r.height };
  };
  const clear = () => {
    const c = ref.current;
    c?.getContext("2d")?.clearRect(0, 0, c.width, c.height);
    dirty.current = false;
    onChange(null);
  };
  return (
    <div className="signature-pad">
      <canvas
        ref={ref}
        width={560}
        height={180}
        aria-label={label}
        data-testid="signature-canvas"
        style={{ width: "100%", maxWidth: 560, height: "auto", aspectRatio: "560 / 180", border: "1px dashed #93b4f5", borderRadius: 10, background: "#fff", touchAction: "none", cursor: "crosshair" }}
        onPointerDown={(e) => {
          const ctx = ref.current?.getContext("2d");
          if (!ctx) return;
          drawing.current = true;
          ref.current!.setPointerCapture(e.pointerId);
          const p = pos(e);
          ctx.beginPath();
          ctx.moveTo(p.x, p.y);
          ctx.lineTo(p.x + 0.1, p.y + 0.1);
          ctx.stroke();
          dirty.current = true;
        }}
        onPointerMove={(e) => {
          if (!drawing.current) return;
          const ctx = ref.current?.getContext("2d");
          const p = pos(e);
          ctx?.lineTo(p.x, p.y);
          ctx?.stroke();
        }}
        onPointerUp={() => {
          drawing.current = false;
          if (dirty.current) onChange(ref.current!.toDataURL("image/png"));
        }}
      />
      <div className="row-between">
        <span className="muted small">{rt("signHint")}</span>
        <button type="button" className="btn btn-secondary btn-small" onClick={clear}>
          {rt("clear")}
        </button>
      </div>
    </div>
  );
}

/** Public doctor profile: "Referir paciente" (+ modal form). Renders nothing for anyone else. */
export function ReferPatientButton({ doctorId, doctorName }: { doctorId: string; doctorName: string }) {
  const token = getDoctorToken();
  const role = getSessionRole();
  const viewer = tokenSubject(token);
  const show = canShowReferButton(role, viewer, doctorId);
  const [allowed, setAllowed] = useState(false);
  const [open, setOpen] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const { rt } = useReferralT();

  useEffect(() => {
    if (!show || !token) return;
    referralsApi.canRefer(token, doctorId).then((r) => setAllowed(r.canRefer), () => setAllowed(false));
  }, [show, token, doctorId]);

  if (!show || !allowed || !token) return null;
  return (
    <div className="refer-patient">
      <button type="button" className="btn btn-primary" data-testid="refer-patient-button" onClick={() => { setDone(null); setOpen(true); }}>
        {rt("button")}
      </button>
      {done && <StatusMessage kind="success">{done}</StatusMessage>}
      {open && (
        <ModalPortal>
        <div className="modal-backdrop" role="presentation" onClick={() => setOpen(false)}>
          <div className="modal card" role="dialog" aria-modal="true" aria-labelledby="refer-title" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 640, width: "100%", maxHeight: "92vh", overflow: "auto" }}>
            <ReferralForm
              token={token}
              doctorId={doctorId}
              doctorName={doctorName}
              onCancel={() => setOpen(false)}
              onSent={(emailSent) => {
                setOpen(false);
                setDone(rt(emailSent ? "sent" : "sentNoEmail", { name: doctorName }));
              }}
            />
          </div>
        </div>
        </ModalPortal>
      )}
    </div>
  );
}

export function referralDraftError(d: { cedula: string; note: string; signature: string | null; signerName: string; signerExequatur: string }): ReferralKey | null {
  if (!normalizeCedula(d.cedula)) return "errCedula";
  if (d.note.trim().length < 10) return "errNote";
  if (!d.signature) return "errSignature";
  if (!d.signerName.trim() || !d.signerExequatur.trim()) return "errSigner";
  return null;
}

export function ReferralForm({ token, doctorId, doctorName, onCancel, onSent }: { token: string; doctorId: string; doctorName: string; onCancel: () => void; onSent: (emailSent: boolean) => void }) {
  const { rt } = useReferralT();
  const [cedula, setCedula] = useState("");
  const [note, setNote] = useState("");
  const [signerName, setSignerName] = useState("");
  const [signerExequatur, setSignerExequatur] = useState("");
  const [lastSignature, setLastSignature] = useState<string | null>(null);
  const [reuse, setReuse] = useState(false);
  const [drawn, setDrawn] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    referralsApi.signature(token).then(
      (s) => {
        if (s.signatureDataUrl) {
          setLastSignature(s.signatureDataUrl);
          setReuse(true);
        }
        if (s.signerName) setSignerName(s.signerName);
        if (s.signerExequatur) setSignerExequatur(s.signerExequatur);
      },
      () => undefined
    );
  }, [token]);

  const signature = reuse ? lastSignature : drawn;
  async function submit(e: FormEvent) {
    e.preventDefault();
    const err = referralDraftError({ cedula, note, signature, signerName, signerExequatur });
    if (err) return setError(rt(err));
    setBusy(true);
    setError(null);
    try {
      const r = await referralsApi.create(token, { toDoctorId: doctorId, cedula, note: note.trim(), signaturePng: signature!, signerName: signerName.trim(), signerExequatur: signerExequatur.trim() });
      onSent(r.emailSent);
    } catch (x) {
      setError(x instanceof ApiError ? x.message : String(x));
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={submit} className="emr-form" data-testid="referral-form">
      <h2 id="refer-title">{rt("title", { name: doctorName })}</h2>
      <p className="muted small">{rt("intro", { name: doctorName })}</p>
      <label>
        {rt("cedula")}
        <input inputMode="numeric" autoComplete="off" placeholder="001-1234567-8" value={cedula} onChange={(e) => setCedula(e.target.value)} required />
      </label>
      <label>
        {rt("note")}
        <textarea rows={5} maxLength={REFERRAL_NOTE_MAX} placeholder={rt("notePh")} value={note} onChange={(e) => setNote(e.target.value)} required />
      </label>
      <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
        <legend>{rt("signature")}</legend>
        {reuse && lastSignature ? (
          <div className="signature-reuse">
            <img src={lastSignature} alt={rt("signature")} style={{ maxWidth: 280, background: "#fff", border: "1px solid #dbe6fb", borderRadius: 8 }} />
            <div className="row-between">
              <span className="muted small">{rt("reuse")}</span>
              <button type="button" className="btn btn-secondary btn-small" onClick={() => setReuse(false)}>
                {rt("signAgain")}
              </button>
            </div>
          </div>
        ) : (
          <SignaturePad label={rt("signature")} onChange={setDrawn} />
        )}
      </fieldset>
      <div className="form-row" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(200px,1fr))", gap: 12 }}>
        <label>
          {rt("signerName")}
          <input value={signerName} onChange={(e) => setSignerName(e.target.value)} required />
        </label>
        <label>
          {rt("exequatur")}
          <input value={signerExequatur} onChange={(e) => setSignerExequatur(e.target.value)} required />
        </label>
      </div>
      {error && <StatusMessage kind="error">{error}</StatusMessage>}
      <div className="row-between" style={{ marginTop: 12 }}>
        <button type="button" className="btn btn-secondary" onClick={onCancel}>
          {rt("cancel")}
        </button>
        <button type="submit" className="btn btn-primary" disabled={busy} data-testid="referral-submit">
          {busy ? rt("sending") : rt("send")}
        </button>
      </div>
    </form>
  );
}

/** Opens the record in a new tab (the referral already granted access). */
export const recordDeepLink = (patientId: string) => `/buscar-paciente?paciente=${encodeURIComponent(patientId)}`;

export function ReferralList({ items, mode, onOpen }: { items: ReferralSummary[]; mode: "received" | "sent"; onOpen: (id: string) => void }) {
  const { rt, l } = useReferralT();
  if (items.length === 0) return <StatusMessage kind="empty">{rt(mode === "received" ? "emptyReceived" : "emptySent")}</StatusMessage>;
  return (
    <table className="access-log-table referral-list" data-testid={`referrals-${mode}`}>
      <thead>
        <tr>
          <th>{rt("colDate")}</th>
          <th>{rt(mode === "received" ? "colFrom" : "colTo")}</th>
          <th>{rt("colPatient")}</th>
          <th />
        </tr>
      </thead>
      <tbody>
        {items.map((r) => {
          const who = mode === "received" ? r.from : r.to;
          return (
            <tr key={r.id} className={mode === "received" && !r.readAt ? "is-unread" : ""}>
              <td data-label={rt("colDate")}>{formatDateTime(r.createdAt, l)}</td>
              <td data-label={rt(mode === "received" ? "colFrom" : "colTo")}>
                <strong>{who.name}</strong>
                {mode === "received" && !r.readAt && <span className="badge badge-boost" style={{ marginLeft: 6 }}>{rt("unread")}</span>}
              </td>
              <td data-label={rt("colPatient")}>
                {r.patientName}
                <div className="muted small">{r.patientCedulaMasked}</div>
              </td>
              <td>
                <button type="button" className="btn btn-small btn-secondary" onClick={() => onOpen(r.id)}>
                  {rt("open")}
                </button>
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

export function ReferralDetailView({ detail, mode, onBack, onPdf }: { detail: ReferralDetail; mode: "received" | "sent"; onBack: () => void; onPdf?: () => void }) {
  const { rt, l } = useReferralT();
  const other = mode === "received" ? detail.from : detail.to;
  return (
    <article className="card referral-detail" data-testid="referral-detail">
      <button type="button" className="linkish" onClick={onBack}>
        ← {rt("back")}
      </button>
      <p className="muted small">{formatDateTime(detail.createdAt, l)}</p>
      <h2>
        {rt(mode === "received" ? "colFrom" : "colTo")}:{" "}
        <a href={other.profilePath} target="_blank" rel="noopener noreferrer" data-testid="referral-doctor-link">
          {other.name}
        </a>
      </h2>
      {other.specialty && <p className="muted">{other.specialty}</p>}
      <p>
        <strong>{rt("colPatient")}:</strong> {detail.patientName} ·{" "}
        {mode === "received" && detail.patientCedula ? (
          <a href={recordDeepLink(detail.patientId)} target="_blank" rel="noopener noreferrer" data-testid="referral-record-link" title={rt("openRecord")}>
            {detail.patientCedula}
          </a>
        ) : (
          detail.patientCedulaMasked
        )}
      </p>
      <h3>{rt("note")}</h3>
      <p style={{ whiteSpace: "pre-wrap" }}>{detail.note}</p>
      <div className="referral-signature">
        <img src={detail.signatureDataUrl} alt={rt("signature")} style={{ maxWidth: 260, background: "#fff", border: "1px solid #dbe6fb", borderRadius: 8 }} />
        <p className="small">
          {rt("signedBy")} <strong>{detail.signerName}</strong> · {rt("exequatur")} {detail.signerExequatur}
        </p>
      </div>
      {mode === "sent" && <p className="muted small">{rt("readOnly")}</p>}
      {onPdf && (
        <button type="button" className="btn btn-primary" onClick={onPdf} data-testid="referral-pdf">
          {rt("pdf")}
        </button>
      )}
    </article>
  );
}

/** "Pacientes referidos" (received) or "Referidos enviados" (sent) panel. */
export function ReferralsPanel({ token, mode, onUnread }: { token: string; mode: "received" | "sent"; onUnread?: (n: number) => void }) {
  const [items, setItems] = useState<ReferralSummary[] | null>(null);
  const [detail, setDetail] = useState<ReferralDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { rt } = useReferralT();
  const load = useCallback(async () => {
    setError(null);
    try {
      if (mode === "received") {
        const r = await referralsApi.received(token);
        setItems(r.items);
        onUnread?.(r.unread);
      } else setItems((await referralsApi.sent(token)).items);
    } catch (x) {
      setError(x instanceof ApiError ? x.message : String(x));
    }
  }, [token, mode, onUnread]);
  useEffect(() => void load(), [load]);

  async function openOne(id: string) {
    try {
      setDetail(await referralsApi.get(token, id));
      if (mode === "received") void load();
    } catch (x) {
      setError(x instanceof ApiError ? x.message : String(x));
    }
  }
  async function pdf() {
    if (!detail) return;
    try {
      const { blob, fileName } = await referralsApi.pdf(token, detail.id);
      saveBlob(blob, fileName ?? `referencia-${detail.id}.pdf`);
    } catch (x) {
      setError(x instanceof ApiError ? x.message : String(x));
    }
  }
  return (
    <section className="card" aria-label={rt(mode === "received" ? "tabReceived" : "tabSent")}>
      {error && <StatusMessage kind="error">{error}</StatusMessage>}
      {detail ? (
        <ReferralDetailView detail={detail} mode={mode} onBack={() => setDetail(null)} onPdf={pdf} />
      ) : items ? (
        <ReferralList items={items} mode={mode} onOpen={(id) => void openOne(id)} />
      ) : (
        !error && <StatusMessage kind="loading">…</StatusMessage>
      )}
      {mode === "sent" && !detail && <p className="muted small"><Link to="/">{rt("button")} →</Link></p>}
    </section>
  );
}
