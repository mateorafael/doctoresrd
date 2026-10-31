/**
 * Auxiliares B2 — staff portal (own entry, own login, visually distinct from the
 * professionals' portal). Mounted at /auxiliares/* only when VITE_AUXILIARES_ENABLED.
 */
import { useEffect, useState, type CSSProperties, type FormEvent, type ReactNode } from "react";
import { Link, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { ApiError } from "../../api/client";
import { PermisosView } from "../PermisosPage";
import { ApprovalsPanel, MyActionRequests } from "../ApprovalsPanel";
import { FirmasView, PrepararView } from "../FirmasPage";
import { myPermsApi, type PermDef } from "../permApi";
import { formatDr } from "../api";
import { billingEnabled } from "../../facturacion/flag";
import { FacturacionView } from "../../facturacion/FacturacionPage";
import {
  errorText,
  LEGAL_ORDER,
  passwordHint,
  photoSrc,
  readFileAsDataUrl,
  staffApi,
  tokenFromHash,
  type ActivationInfo,
  type LegalDoc,
  type SessionItem,
  type StaffMe,
} from "../staffApi";

const C = { bg: "#f3f0fa", brand: "#5b3fa6", ink: "#1f1640", card: "#fff" };
const st: Record<string, CSSProperties> = {
  shell: { minHeight: "100vh", background: C.bg, color: C.ink, fontFamily: "system-ui, sans-serif" },
  bar: { background: C.brand, color: "#fff", padding: "10px 20px", display: "flex", alignItems: "center", gap: 12 },
  main: { maxWidth: 720, margin: "24px auto", padding: "0 16px" },
  card: { background: C.card, borderRadius: 12, padding: 20, boxShadow: "0 1px 4px rgba(0,0,0,.08)", marginBottom: 16 },
  input: { display: "block", width: "100%", padding: 8, margin: "4px 0 12px", borderRadius: 6, border: "1px solid #c9c2de", boxSizing: "border-box" },
  btn: { background: C.brand, color: "#fff", border: 0, borderRadius: 8, padding: "10px 16px", cursor: "pointer" },
  ghost: { background: "transparent", color: C.brand, border: `1px solid ${C.brand}`, borderRadius: 8, padding: "6px 12px", cursor: "pointer" },
  err: { color: "#b3261e" },
  avatar: { width: 40, height: 40, borderRadius: "50%", objectFit: "cover", background: "#ddd" },
  legal: { background: "#faf9fd", border: "1px solid #e4def3", borderRadius: 8, padding: 10, maxHeight: 160, overflow: "auto", fontSize: 14 },
};

function Shell({ me, children }: { me?: StaffMe | null; children: ReactNode }) {
  const nav = useNavigate();
  return (
    <div style={st.shell} data-portal="auxiliares">
      <header style={st.bar}>
        <strong>DoctoresRD · Portal de auxiliares</strong>
        {me ? (
          <span style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: 10 }}>
            {photoSrc(me.user.photoUrl) ? <img style={st.avatar} src={photoSrc(me.user.photoUrl)!} alt="" /> : null}
            <span data-testid="staff-display">{me.display}</span>
            <Link to="/auxiliares/seguridad" style={{ color: "#fff" }}>Seguridad</Link>
            <button style={{ ...st.ghost, color: "#fff", borderColor: "#fff" }} onClick={() => void staffApi.logout().finally(() => nav("/auxiliares/entrar"))}>Salir</button>
          </span>
        ) : null}
      </header>
      <main style={st.main}>{children}</main>
    </div>
  );
}
const Err = ({ m }: { m: string | null }) => (m ? <p role="alert" style={st.err}>{m}</p> : null);

/** Minimal, safe rendering of the Compliance markdown (headings, bold, paragraphs; /terminos as a link). No HTML injection. */
export function LegalText({ text }: { text: string }) {
  const inline = (line: string, k: string) =>
    line.split(/(\*\*[^*]+\*\*|\/terminos\b)/g).map((part, i) =>
      part.startsWith("**") && part.endsWith("**") ? <strong key={`${k}-${i}`}>{part.slice(2, -2)}</strong> : part === "/terminos" ? <a key={`${k}-${i}`} href="/terminos" target="_blank" rel="noopener">/terminos</a> : part,
    );
  return (
    <>
      {text.split("\n").map((line, i) => {
        const h = /^(#{1,3})\s+(.*)$/.exec(line);
        if (h) return <p key={i} style={{ fontWeight: 700, margin: "6px 0" }}>{inline(h[2]!, String(i))}</p>;
        return line.trim() ? <p key={i} style={{ margin: "4px 0" }}>{inline(line, String(i))}</p> : null;
      })}
    </>
  );
}

function LegalChecks({ docs, value, onChange }: { docs: LegalDoc[]; value: Record<string, boolean>; onChange: (v: Record<string, boolean>) => void }) {
  const ordered = [...docs].sort((a, b) => LEGAL_ORDER.indexOf(a.document) - LEGAL_ORDER.indexOf(b.document));
  return (
    <>
      {ordered.map((d) => (
        <div key={d.document} style={{ marginBottom: 12 }}>
          <h4 style={{ margin: "8px 0 4px" }}>{d.title} <small>(versión {d.version})</small></h4>
          <div style={st.legal}><LegalText text={d.text} /></div>
          <label><input type="checkbox" checked={Boolean(value[d.document])} onChange={(e) => onChange({ ...value, [d.document]: e.target.checked })} /> He leído y acepto: {d.title}</label>
          {d.document === "terminos" ? <p style={{ margin: "4px 0" }}><small>Consulta también los <a href="/terminos" target="_blank" rel="noopener">Términos de Servicio generales</a>.</small></p> : null}
        </div>
      ))}
    </>
  );
}

function LoginPage() {
  const nav = useNavigate();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [needsTotp, setNeedsTotp] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    try {
      const r = await staffApi.login(email, password, needsTotp ? code : undefined);
      if (r.needsTotp) return setNeedsTotp(true);
      nav(r.needsContext ? "/auxiliares/contexto" : "/auxiliares");
    } catch (x) {
      setErr(errorText(x));
    }
  }
  return (
    <Shell>
      <form style={st.card} onSubmit={submit}>
        <h2>Entrar como auxiliar</h2>
        <p>¿Eres médico, farmacia o laboratorio? <Link to="/login">Entra al portal de profesionales</Link>.</p>
        <label>Correo<input style={st.input} type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required /></label>
        <label>Contraseña<input style={st.input} type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required /></label>
        {needsTotp ? <label>Código de verificación (o código de recuperación)<input style={st.input} inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} required /></label> : null}
        <Err m={err} />
        <button style={st.btn} type="submit">Entrar</button> <Link to="/auxiliares/recuperar">Olvidé mi contraseña</Link>
      </form>
    </Shell>
  );
}

function ContextPage() {
  const nav = useNavigate();
  const [me, setMe] = useState<StaffMe | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => void staffApi.me().then(setMe, () => nav("/auxiliares/entrar")), [nav]);
  return (
    <Shell>
      <div style={st.card}>
        <h2>¿Con quién vas a trabajar ahora?</h2>
        <p>Todo lo que hagas quedará registrado dentro del contexto que elijas.</p>
        {me?.contexts.map((c) => (
          <p key={c.membershipId}>
            <button style={st.btn} onClick={() => staffApi.chooseContext(c.membershipId).then(() => nav("/auxiliares"), (x) => setErr(errorText(x)))}>{c.ownerName ?? "Entidad"}</button>
          </p>
        ))}
        <Err m={err} />
      </div>
    </Shell>
  );
}

function ActivatePage() {
  const nav = useNavigate();
  const token = tokenFromHash(useLocation().hash);
  const [cedula, setCedula] = useState("");
  const [info, setInfo] = useState<ActivationInfo | null>(null);
  const [password, setPassword] = useState("");
  const [password2, setPassword2] = useState("");
  const [accept, setAccept] = useState<Record<string, boolean>>({});
  const [confirmed, setConfirmed] = useState(false);
  const [photo, setPhoto] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  if (!token) return <Shell><div style={st.card}><Err m="El enlace no es válido o venció." /></div></Shell>;
  async function check(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    try {
      setInfo(await staffApi.activateCheck(token!, cedula));
    } catch (x) {
      setErr(errorText(x));
    }
  }
  async function complete(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    if (info?.needsPassword && password !== password2) return setErr("Las contraseñas no coinciden.");
    try {
      await staffApi.activateComplete({ token: token!, cedula, password, accept, profileConfirmed: confirmed, photo });
      setDone(true);
    } catch (x) {
      setErr(errorText(x));
    }
  }
  if (done) return <Shell><div style={st.card}><h2>¡Listo! Tu acceso está activo.</h2><button style={st.btn} onClick={() => nav("/auxiliares/entrar")}>Entrar</button></div></Shell>;
  return (
    <Shell>
      {!info ? (
        <form style={st.card} onSubmit={check}>
          <h2>Activar tu acceso · Paso 1 de 4</h2>
          <label>Confirma tu cédula<input style={st.input} inputMode="numeric" autoComplete="off" value={cedula} onChange={(e) => setCedula(e.target.value)} required /></label>
          <Err m={err} />
          <button style={st.btn} type="submit">Continuar</button>
        </form>
      ) : (
        <form style={st.card} onSubmit={complete}>
          <h2>Activar tu acceso como auxiliar de {info.context.ownerName}</h2>
          <h3>Paso 2 · {info.needsPassword ? "Crea tu contraseña" : "Confirma tu contraseña actual"}</h3>
          <label>Contraseña<input style={st.input} type="password" autoComplete={info.needsPassword ? "new-password" : "current-password"} value={password} onChange={(e) => setPassword(e.target.value)} required /></label>
          {info.needsPassword ? (
            <>
              <small>{passwordHint(password) ?? "Evita contraseñas comunes o con tu nombre o cédula."}</small>
              <label>Repite la contraseña<input style={st.input} type="password" autoComplete="new-password" value={password2} onChange={(e) => setPassword2(e.target.value)} required /></label>
            </>
          ) : null}
          <h3>Paso 3 · Documentos (acepta cada uno por separado)</h3>
          <LegalChecks docs={info.legal} value={accept} onChange={setAccept} />
          <h3>Paso 4 · Confirma tu perfil y foto</h3>
          <p>{info.profile.title} {info.profile.firstNames} {info.profile.lastNames}{info.profile.profession ? ` · ${info.profile.profession}` : ""}</p>
          {photo || photoSrc(info.profile.photoUrl) ? <img style={{ ...st.avatar, width: 96, height: 96 }} src={photo ?? photoSrc(info.profile.photoUrl)!} alt="Tu foto" /> : null}
          <label>Foto (JPG, PNG o WebP, máx. 5 MB)<input style={st.input} type="file" accept="image/jpeg,image/png,image/webp" onChange={(e) => e.target.files?.[0] && readFileAsDataUrl(e.target.files[0]).then(setPhoto, (x) => setErr(errorText(x)))} /></label>
          <label><input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} /> Confirmo que mi perfil y mi foto son correctos</label>
          <Err m={err} />
          <p><button style={st.btn} type="submit">Activar mi acceso</button></p>
        </form>
      )}
    </Shell>
  );
}

function ForgotPage() {
  const [email, setEmail] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <Shell>
      <form style={st.card} onSubmit={(e) => { e.preventDefault(); void staffApi.forgot(email).then((r) => setMsg(r.message), (x) => setMsg(errorText(x))); }}>
        <h2>Recuperar contraseña</h2>
        <label>Correo<input style={st.input} type="email" value={email} onChange={(e) => setEmail(e.target.value)} required /></label>
        {msg ? <p role="status">{msg}</p> : null}
        <button style={st.btn} type="submit">Enviar enlace</button>
      </form>
    </Shell>
  );
}

function ResetPage() {
  const token = tokenFromHash(useLocation().hash);
  const [pw, setPw] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [ok, setOk] = useState(false);
  return (
    <Shell>
      <form style={st.card} onSubmit={(e) => { e.preventDefault(); void staffApi.reset(token ?? "", pw).then(() => setOk(true), (x) => setMsg(errorText(x))); }}>
        <h2>Nueva contraseña</h2>
        {ok ? <p role="status">Contraseña cambiada. Se cerraron tus sesiones. <Link to="/auxiliares/entrar">Entrar</Link></p> : (
          <>
            <label>Contraseña nueva<input style={st.input} type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} required /></label>
            <small>{passwordHint(pw) ?? ""}</small>
            <Err m={msg} />
            <p><button style={st.btn} type="submit">Guardar</button></p>
          </>
        )}
      </form>
    </Shell>
  );
}

function ConfirmEmailPage() {
  const token = tokenFromHash(useLocation().hash);
  const [msg, setMsg] = useState("Confirmando…");
  useEffect(() => void staffApi.confirmEmail(token ?? "").then(() => setMsg("Tu nuevo correo quedó confirmado."), (x) => setMsg(errorText(x))), [token]);
  return <Shell><div style={st.card}><p role="status">{msg}</p><Link to="/auxiliares/entrar">Entrar</Link></div></Shell>;
}

/** Loads /me and routes to whatever is still pending (context, legal re-acceptance, required 2FA). */
function useMe() {
  const nav = useNavigate();
  const [me, setMe] = useState<StaffMe | null>(null);
  const reload = () =>
    staffApi.me().then(
      (m) => {
        setMe(m);
        if (m.needsContext) nav("/auxiliares/contexto");
      },
      (e) => {
        if (e instanceof ApiError && e.status === 401) nav("/auxiliares/entrar");
      }
    );
  useEffect(() => void reload(), []); // eslint-disable-line react-hooks/exhaustive-deps
  return { me, reload };
}

function LegalGate({ me, reload }: { me: StaffMe; reload: () => void }) {
  const [accept, setAccept] = useState<Record<string, boolean>>({});
  const [err, setErr] = useState<string | null>(null);
  return (
    <div style={st.card}>
      <h2>Documentos actualizados</h2>
      <p>Para continuar debes aceptar la nueva versión de estos documentos.</p>
      <LegalChecks docs={me.needsLegal} value={accept} onChange={setAccept} />
      <Err m={err} />
      <button style={st.btn} onClick={() => staffApi.acceptLegal(accept).then(reload, (x) => setErr(errorText(x)))}>Aceptar y continuar</button>
    </div>
  );
}

function MyPermissions() {
  const [d, setD] = useState<Awaited<ReturnType<typeof myPermsApi.get>> | null>(null);
  const [perm, setPerm] = useState("");
  const [reason, setReason] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const load = () => void myPermsApi.get().then(setD, (e) => setMsg(errorText(e)));
  useEffect(load, []);
  if (!d) return <p aria-busy="true">{msg}</p>;
  const name = (k: string) => d.permissions.find((p: PermDef) => p.key === k)?.name ?? k;
  const held = new Set(d.granted.map((g) => g.permission));
  const askable = d.permissions.filter((p) => !held.has(p.key) && !d.requests.some((r) => r.status === "pendiente" && r.permission === p.key));
  async function ask(e: FormEvent) {
    e.preventDefault();
    try {
      await myPermsApi.ask(perm, reason);
      setMsg("Solicitud enviada a tu supervisor.");
      setPerm("");
      setReason("");
      load();
    } catch (x) {
      setMsg(errorText(x));
    }
  }
  return (
    <div>
      {msg ? <p role="status">{msg}</p> : null}
      <h3>Mis permisos</h3>
      {d.granted.length ? (
        <ul>{d.granted.map((g) => <li key={g.permission}>{name(g.permission)}{g.mode === "con_aprobacion" ? " (con aprobación del profesional)" : ""}{g.expiresAt ? ` (vence ${formatDr(g.expiresAt)})` : ""}</li>)}</ul>
      ) : <p>Tu supervisor aún no te ha asignado permisos. Cuando lo haga, tus tareas aparecerán aquí.</p>}
      {held.has("gestionar_auxiliares") ? <p><Link to="/auxiliares/equipo">Gestionar permisos del equipo</Link></p> : null}
      {billingEnabled() && [...held].some((k) => k.startsWith("fact_")) ? <p><Link to="/auxiliares/facturacion">Facturación</Link></p> : null}
      {askable.length ? (
        <form onSubmit={ask}>
          <h3>Solicitar acceso</h3>
          <label>Permiso <select value={perm} onChange={(e) => setPerm(e.target.value)} required><option value="">Elige…</option>{askable.map((p) => <option key={p.key} value={p.key}>{p.name}</option>)}</select></label>
          <label> Motivo <input value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} required placeholder="Explica para qué lo necesitas (máx. 300)" /></label>
          <p><small>No escribas datos de pacientes en el motivo.</small></p>
          <button type="submit">Enviar solicitud</button>
        </form>
      ) : null}
      {d.requests.length ? <><h3>Mis solicitudes</h3><ul>{d.requests.map((r) => <li key={r.id}>{name(r.permission)}: {r.status} ({formatDr(r.createdAt)})</li>)}</ul></> : null}
    </div>
  );
}

function TeamPage() {
  const { me } = useMe();
  if (!me) return <Shell><div aria-busy="true" /></Shell>;
  return (
    <Shell me={me}>
      <div style={st.card}>
        <h2>Permisos del equipo</h2>
        <PermisosView kind="staff" />
      </div>
    </Shell>
  );
}

function DocsPage() {
  const { me } = useMe();
  if (!me) return <Shell><div aria-busy="true" /></Shell>;
  return (
    <Shell me={me}>
      <div style={st.card}><h2>Documentos por firmar</h2><FirmasView kind="staff" /></div>
      <div style={st.card}><PrepararView /></div>
    </Shell>
  );
}

function HomePage() {
  const { me, reload } = useMe();
  if (!me) return <Shell><div aria-busy="true" /></Shell>;
  return (
    <Shell me={me}>
      {me.needsLegal.length ? <LegalGate me={me} reload={() => void reload()} /> : me.needsTotpSetup ? (
        <div style={st.card}><h2>Verificación en dos pasos requerida</h2><p>Tu supervisor exige la verificación en dos pasos. <Link to="/auxiliares/seguridad">Actívala aquí</Link>.</p></div>
      ) : (
        <div style={st.card}>
          <h2>Hola, {me.user.firstNames}</h2>
          <p>Estás trabajando como auxiliar de <strong>{me.context?.ownerName}</strong>.</p>
          <ApprovalsPanel kind="staff" />
          <MyPermissions />
          <MyActionRequests />
          <p><Link to="/auxiliares/documentos">Documentos</Link></p>
          {me.contexts.length > 1 ? <Link to="/auxiliares/contexto">Cambiar de contexto</Link> : null}
        </div>
      )}
    </Shell>
  );
}

function SecurityPage() {
  const { me, reload } = useMe();
  const [sessions, setSessions] = useState<SessionItem[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const [cur, setCur] = useState("");
  const [pw, setPw] = useState("");
  const [setup, setSetup] = useState<{ secret: string; otpauthUri: string } | null>(null);
  const [code, setCode] = useState("");
  const [codes, setCodes] = useState<string[] | null>(null);
  const [newEmail, setNewEmail] = useState("");
  const loadSessions = () => staffApi.sessions().then((r) => setSessions(r.items), () => setSessions([]));
  useEffect(() => void loadSessions(), []);
  const run = (p: Promise<unknown>, ok: string) => p.then(() => { setMsg(ok); void reload(); void loadSessions(); }, (x) => setMsg(errorText(x)));
  if (!me) return <Shell><div aria-busy="true" /></Shell>;
  if (me.needsLegal.length) return <Shell me={me}><LegalGate me={me} reload={() => void reload()} /></Shell>;
  return (
    <Shell me={me}>
      {msg ? <p role="status">{msg}</p> : null}
      <section style={st.card}>
        <h2>Mi perfil</h2>
        <p>{me.user.title} {me.user.firstNames} {me.user.lastNames} · Cédula {me.user.cedula} · {me.user.email}</p>
      </section>
      <section style={st.card}>
        <h2>Cambiar contraseña</h2>
        <p>Al cambiarla se cierran todas tus otras sesiones.</p>
        <input style={st.input} type="password" placeholder="Contraseña actual" autoComplete="current-password" value={cur} onChange={(e) => setCur(e.target.value)} />
        <input style={st.input} type="password" placeholder="Contraseña nueva" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} />
        <button style={st.btn} onClick={() => run(staffApi.changePassword(cur, pw), "Contraseña cambiada. Cerramos tus otras sesiones.")}>Cambiar</button>
      </section>
      <section style={st.card}>
        <h2>Verificación en dos pasos</h2>
        {codes ? (
          <div><p><strong>Guarda estos códigos de recuperación.</strong> Cada uno sirve una sola vez y no se volverán a mostrar.</p><pre>{codes.join("\n")}</pre></div>
        ) : me.user.totpEnabled ? (
          <>
            <p>Activa. Te quedan {me.user.recoveryCodesLeft} códigos de recuperación.</p>
            <input style={st.input} type="password" placeholder="Contraseña" value={cur} onChange={(e) => setCur(e.target.value)} />
            <input style={st.input} placeholder="Código actual" value={code} onChange={(e) => setCode(e.target.value)} />
            <button style={st.ghost} onClick={() => run(staffApi.totpDisable(cur, code), "Verificación en dos pasos desactivada.")}>Desactivar</button>
          </>
        ) : setup ? (
          <>
            <p>Agrega esta clave en tu app de autenticación (Google Authenticator, Authy, etc.):</p>
            <code style={{ wordBreak: "break-all" }}>{setup.secret}</code>
            <input style={st.input} inputMode="numeric" placeholder="Código de 6 dígitos" value={code} onChange={(e) => setCode(e.target.value)} />
            <button style={st.btn} onClick={() => staffApi.totpEnable(code).then((r) => { setCodes(r.recoveryCodes); setSetup(null); void reload(); }, (x) => setMsg(errorText(x)))}>Activar</button>
          </>
        ) : (
          <>
            <input style={st.input} type="password" placeholder="Contraseña" value={cur} onChange={(e) => setCur(e.target.value)} />
            <button style={st.btn} onClick={() => staffApi.totpSetup(cur).then(setSetup, (x) => setMsg(errorText(x)))}>Configurar</button>
          </>
        )}
      </section>
      {!me.needsTotpSetup ? (
        <>
          <section style={st.card}>
            <h2>Cambiar correo</h2>
            <input style={st.input} type="email" placeholder="Correo nuevo" value={newEmail} onChange={(e) => setNewEmail(e.target.value)} />
            <input style={st.input} type="password" placeholder="Contraseña" value={cur} onChange={(e) => setCur(e.target.value)} />
            <button style={st.btn} onClick={() => run(staffApi.changeEmail(cur, newEmail), "Te enviamos un enlace de confirmación al nuevo correo.")}>Enviar enlace</button>
          </section>
          <section style={st.card}>
            <h2>Sesiones activas</h2>
            <ul>
              {sessions.map((s) => (
                <li key={s.id}>
                  {s.userAgent ?? "Navegador"} · desde {formatDr(s.createdAt)} · último uso {formatDr(s.lastSeenAt)} {s.current ? <strong>(esta)</strong> : <button style={st.ghost} onClick={() => run(staffApi.revokeSession(s.id), "Sesión cerrada.")}>Cerrar</button>}
                </li>
              ))}
            </ul>
          </section>
        </>
      ) : null}
    </Shell>
  );
}

export function StaffPortal() {
  return (
    <Routes>
      <Route index element={<HomePage />} />
      <Route path="entrar" element={<LoginPage />} />
      <Route path="contexto" element={<ContextPage />} />
      <Route path="activar" element={<ActivatePage />} />
      <Route path="recuperar" element={<ForgotPage />} />
      <Route path="restablecer" element={<ResetPage />} />
      <Route path="confirmar-correo" element={<ConfirmEmailPage />} />
      <Route path="seguridad" element={<SecurityPage />} />
      <Route path="equipo" element={<TeamPage />} />
      {billingEnabled() ? <Route path="facturacion" element={<FacturacionView kind="staff" />} /> : null}
      <Route path="documentos" element={<DocsPage />} />
      <Route path="*" element={<LoginPage />} />
    </Routes>
  );
}
