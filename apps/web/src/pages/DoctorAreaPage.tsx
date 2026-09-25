import { useNavigate } from "react-router-dom";
import { Fragment, useCallback, useEffect, useState, type FormEvent } from "react";
import { api, ApiError } from "../api/client";
import { setAdminToken } from "../auth/adminSession";
import {
  DOCTOR_SUMMARY_KEY,
  DOCTOR_TOKEN_KEY,
  clearDoctorSession,
  notifyDoctorAuthChanged,
} from "../auth/doctorSession";
import { ReportProblemButton } from "../components/ReportProblem";
import { StatusMessage } from "../components/StatusMessage";
import { ScheduleWeekGrid } from "../components/ScheduleWeekGrid";
import { ScheduleBlocksPanel } from "../components/ScheduleBlocksPanel";
import { LocationsEditor } from "../components/LocationsEditor";
import { LanguagePicker } from "../components/LanguageCombobox";
import { EducationEditor } from "../components/EducationEditor";
import { ProfileUrlInput } from "../components/ProfileUrlInput";
import {
  isProfileUrlField,
  profileUrlDraftsFrom,
  profileUrlDraftsToSave,
  profileUrlErrorKey,
  type ProfileUrlDrafts,
  type ProfileUrlErrors,
} from "../utils/profileUrlDraft";
import {
  draftRowsToEducation,
  educationErrorMessage,
  educationToDraftRows,
  isEducationErrorCode,
  newEducationRow,
  type EducationDraftRow,
} from "../utils/educationDraft";
import { useI18n } from "../i18n/context";
import {
  BoostPaymentNotice,
  SubscriptionRenewalNotice,
  VerificationPaymentNotice,
} from "../components/BillingNotices";
import { formatDateTime } from "../utils/formatTime";
import { tagLabelKey } from "../utils/reviewTags";
import type {
  BillingStatus,
  CalendarStatus,
  Booking,
  DoctorSummary,
  Gender,
  PracticeLocation,
  Review,
  ScheduleBlock,
  SlotGenerateResult,
  Specialty,
} from "../types";
import { calendarErrorKey } from "../utils/calendarReason";
import {
  billingConflictKey,
  boostUiState,
  formatRdDate,
  formatRdDateTime,
  msUntilBoostExpires,
  msUntilSubscriptionEnds,
  subscriptionStatusKey,
  subscriptionUiState,
  verificationUiState,
} from "../utils/billingState";
import { sanitizeLanguageList } from "../utils/languagesCatalog";
import {
  bookingStatusKey,
  cancelResultMessageKey,
  fillTemplate,
  isBookingCancellable,
} from "../utils/bookingCancel";


function loadStored(): { token: string; doctor: DoctorSummary } | null {
  try {
    const token = localStorage.getItem(DOCTOR_TOKEN_KEY);
    const raw = localStorage.getItem(DOCTOR_SUMMARY_KEY);
    if (!token || !raw) return null;
    return { token, doctor: JSON.parse(raw) as DoctorSummary };
  } catch {
    return null;
  }
}

export function DoctorAreaPage() {
  const { t, lang } = useI18n();
  const navigate = useNavigate();
  const stored = loadStored();
  const [token, setToken] = useState<string | null>(stored?.token ?? null);
  const [doctor, setDoctor] = useState<DoctorSummary | null>(
    stored?.doctor ?? null
  );

  const [mode, setMode] = useState<"login" | "register">("login");
  const [email, setEmail] = useState("maria.fernandez@example.com");
  const [password, setPassword] = useState("password123");
  const [regName, setRegName] = useState("");
  const [loginBusy, setLoginBusy] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);

  const [name, setName] = useState(doctor?.name ?? "");
  // Link inputs hold what the doctor types ("miclinica.com", "@usuario"); saved as full URLs.
  const [websiteUrl, setWebsiteUrl] = useState(() => profileUrlDraftsFrom(doctor).websiteUrl);
  const [publicationsUrl, setPublicationsUrl] = useState(() => profileUrlDraftsFrom(doctor).publicationsUrl);
  const [instagramUrl, setInstagramUrl] = useState(() => profileUrlDraftsFrom(doctor).instagramUrl);
  const [urlErrors, setUrlErrors] = useState<ProfileUrlErrors>({});
  const setUrlDrafts = (d: ProfileUrlDrafts) => {
    setWebsiteUrl(d.websiteUrl);
    setPublicationsUrl(d.publicationsUrl);
    setInstagramUrl(d.instagramUrl);
    setUrlErrors({});
  };
  const [photoUrl, setPhotoUrl] = useState(doctor?.photoUrl ?? "");
  const [coverUrl, setCoverUrl] = useState(doctor?.coverUrl ?? "");
  const [locations, setLocations] = useState<PracticeLocation[]>([]);
  const [showGenerateAdvanced, setShowGenerateAdvanced] = useState(false);
  const [bio, setBio] = useState("");
  const [educationRows, setEducationRows] = useState<EducationDraftRow[]>(() => [newEducationRow()]);
  const [educationErrRow, setEducationErrRow] = useState<number | null>(null);
  const [languages, setLanguages] = useState<string[]>([]);
  const [gender, setGender] = useState<Gender | null>(doctor?.gender ?? null);
  const [specialties, setSpecialties] = useState<Specialty[]>([]);
  const [specialtyId, setSpecialtyId] = useState(doctor?.specialtyId ?? "");
  const [subspecialtyId, setSubspecialtyId] = useState(doctor?.subspecialtyId ?? "");
  const [photoBusy, setPhotoBusy] = useState(false);
  const [coverBusy, setCoverBusy] = useState(false);
  const [profileMsg, setProfileMsg] = useState<string | null>(null);
  const [profileErr, setProfileErr] = useState<string | null>(null);
  const [profileBusy, setProfileBusy] = useState(false);

  const [bookings, setBookings] = useState<Booking[] | null>(null);
  const [bookingsLoading, setBookingsLoading] = useState(false);
  const [bookingsError, setBookingsError] = useState<string | null>(null);
  const [cancelTargetId, setCancelTargetId] = useState<string | null>(null);
  const [cancelReason, setCancelReason] = useState("");
  const [cancelBusy, setCancelBusy] = useState(false);
  const [cancelMsg, setCancelMsg] = useState<{ kind: "success" | "error"; text: string } | null>(null);

  const [blocks, setBlocks] = useState<ScheduleBlock[] | null>(null);
  const [blocksLoading, setBlocksLoading] = useState(false);
  const [blocksError, setBlocksError] = useState<string | null>(null);
  /** Bumped to make the week grid reload (e.g. bookings cancelled from a block). */
  const [gridReloadKey, setGridReloadKey] = useState(0);

  const [pendingReviews, setPendingReviews] = useState<Review[] | null>(null);
  const [pendingLoading, setPendingLoading] = useState(false);
  const [pendingError, setPendingError] = useState<string | null>(null);
  const [pendingMsg, setPendingMsg] = useState<string | null>(null);
  const [pendingBusyId, setPendingBusyId] = useState<string | null>(null);

  const [genResult, setGenResult] = useState<SlotGenerateResult | null>(null);
  const [genBusy, setGenBusy] = useState(false);
  const [genError, setGenError] = useState<string | null>(null);

  const [billing, setBilling] = useState<BillingStatus | null>(null);
  const [billingBusy, setBillingBusy] = useState(false);
  const [billingMsg, setBillingMsg] = useState<string | null>(null);
  const [billingErr, setBillingErr] = useState<string | null>(null);
  /** Cancel-subscription confirm step open (item 6). */
  const [subCancelOpen, setSubCancelOpen] = useState(false);
  const [subChangeBusy, setSubChangeBusy] = useState(false);
  const [verifyBusy, setVerifyBusy] = useState(false);
  const [verifyMsg, setVerifyMsg] = useState<string | null>(null);
  const [verifyErr, setVerifyErr] = useState<string | null>(null);
  /** Re-render clock so the boost button comes back when the boost expires. */
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [calendarStatus, setCalendarStatus] = useState<CalendarStatus | null>(null);
  const [calendarBusy, setCalendarBusy] = useState(false);
  const [calendarMsg, setCalendarMsg] = useState<string | null>(null);
  const [calendarErr, setCalendarErr] = useState<string | null>(null);
  const [exequaturNumber, setExequaturNumber] = useState("");
  const [exequaturSpecialtyId, setExequaturSpecialtyId] = useState("");

  const persist = (tok: string, doc: DoctorSummary) => {
    setToken(tok);
    setDoctor(doc);
    setName(doc.name);
    setUrlDrafts(profileUrlDraftsFrom(doc));
    setPhotoUrl(doc.photoUrl ?? "");
    setCoverUrl(doc.coverUrl ?? "");
    setGender(doc.gender ?? null);
    try {
      localStorage.setItem(DOCTOR_TOKEN_KEY, tok);
      localStorage.setItem(DOCTOR_SUMMARY_KEY, JSON.stringify(doc));
    notifyDoctorAuthChanged();
    } catch {
      /* ignore */
    }
  };

  const logout = () => {
    setToken(null);
    setDoctor(null);
    setBookings(null);
    setBlocks(null);
    setBlocksError(null);
    setCancelTargetId(null);
    setCancelMsg(null);
    setPendingReviews(null);
    setPendingMsg(null);
    setPendingError(null);
    setGenResult(null);
    setBilling(null);
    setBillingMsg(null);
    setBillingErr(null);
    setSubCancelOpen(false);
    setVerifyMsg(null);
    setVerifyErr(null);
    setCalendarStatus(null);
    setCalendarMsg(null);
    setCalendarErr(null);
    setLocations([]);
    clearDoctorSession();
  };

  const loadBookings = useCallback(
    async (tok: string) => {
      setBookingsLoading(true);
      setBookingsError(null);
      try {
        const list = await api.getMyBookings(tok);
        setBookings(list);
      } catch (e) {
        setBookingsError(e instanceof ApiError ? e.message : t("errorGeneric"));
      } finally {
        setBookingsLoading(false);
      }
    },
    [t]
  );

  const loadBlocks = useCallback(
    async (tok: string) => {
      setBlocksLoading(true);
      setBlocksError(null);
      try {
        setBlocks(await api.getMyBlocks(tok));
      } catch (e) {
        setBlocksError(e instanceof ApiError ? e.message : t("errorGeneric"));
      } finally {
        setBlocksLoading(false);
      }
    },
    [t]
  );

  function openCancel(bookingId: string) {
    setCancelTargetId(bookingId);
    setCancelReason("");
    setCancelMsg(null);
  }

  function closeCancel() {
    setCancelTargetId(null);
    setCancelReason("");
  }

  async function confirmCancel(b: Booking) {
    if (!token) return;
    setCancelBusy(true);
    setCancelMsg(null);
    try {
      const res = await api.cancelMyBooking(b.id, cancelReason.trim(), token);
      setBookings((prev) =>
        prev ? prev.map((x) => (x.id === res.booking.id ? res.booking : x)) : prev
      );
      const text = fillTemplate(t(cancelResultMessageKey(res)), {
        email: b.email,
        phone: b.phone,
      });
      setCancelMsg({ kind: res.emailSent ? "success" : "error", text });
      closeCancel();
      void loadBlocks(token);
    } catch (e) {
      setCancelMsg({
        kind: "error",
        text: e instanceof ApiError ? e.message : t("errorGeneric"),
      });
    } finally {
      setCancelBusy(false);
    }
  }

  const loadPendingReviews = useCallback(
    async (tok: string) => {
      setPendingLoading(true);
      setPendingError(null);
      try {
        const list = await api.getPendingReviews(tok);
        setPendingReviews(list);
      } catch (e) {
        setPendingError(e instanceof ApiError ? e.message : t("errorGeneric"));
      } finally {
        setPendingLoading(false);
      }
    },
    [t]
  );

  async function moderateReview(reviewId: string, action: "accept" | "decline") {
    if (!token) return;
    setPendingBusyId(reviewId);
    setPendingMsg(null);
    setPendingError(null);
    try {
      if (action === "accept") {
        await api.acceptReview(reviewId, token);
        setPendingMsg(t("reviewAccepted"));
      } else {
        await api.declineReview(reviewId, token);
        setPendingMsg(t("reviewDeclined"));
      }
      await loadPendingReviews(token);
    } catch (e) {
      setPendingError(e instanceof ApiError ? e.message : t("errorGeneric"));
    } finally {
      setPendingBusyId(null);
    }
  }

  const loadBilling = useCallback(
    async (tok: string) => {
      try {
        const status = await api.getBillingStatus(tok);
        setBilling(status);
        setDoctor((prev) =>
          prev
            ? {
                ...prev,
                subscriptionStatus:
                  status.subscriptionStatus as DoctorSummary["subscriptionStatus"],
                isBoosted: status.isBoosted,
                boostExpiresAt: status.boostExpiresAt,
                ...(status.verificationStatus
                  ? {
                      verificationStatus: status.verificationStatus,
                      licenseVerifiedUntil: status.licenseVerifiedUntil ?? null,
                    }
                  : {}),
              }
            : prev
        );
        setNowTick(Date.now());
      } catch {
        /* optional */
      }
    },
    []
  );

  // When the boost ends, bring the "buy boost" button back (and refresh from the API).
  const boostExpiryMs = msUntilBoostExpires(
    boostUiState(
      billing?.isBoosted ?? doctor?.isBoosted,
      billing ? billing.boostExpiresAt : doctor?.boostExpiresAt ?? null,
      new Date(nowTick)
    ),
    new Date(nowTick)
  );
  const boostExpiryAt =
    boostExpiryMs === null ? null : billing?.boostExpiresAt ?? doctor?.boostExpiresAt ?? null;
  useEffect(() => {
    if (!boostExpiryAt) return;
    const wait = Math.max(0, new Date(boostExpiryAt).getTime() - Date.now()) + 500;
    const id = window.setTimeout(() => {
      setNowTick(Date.now());
      if (token) void loadBilling(token);
    }, Math.min(wait, 2_147_483_647));
    return () => window.clearTimeout(id);
  }, [boostExpiryAt, token, loadBilling]);

  // When a canceled subscription reaches its end date, show it as ended (subscribe
  // button returns) and refresh from the API, which hides the profile.
  const subEndsMs = msUntilSubscriptionEnds(
    subscriptionUiState(
      billing?.subscriptionStatus ?? doctor?.subscriptionStatus,
      billing?.subscriptionRenewsAt ?? null,
      new Date(nowTick),
      {
        cancelAtPeriodEnd: billing?.subscriptionCancelAtPeriodEnd,
        endsAt: billing?.subscriptionEndsAt ?? null,
      }
    ),
    new Date(nowTick)
  );
  const subEndsAt = subEndsMs === null ? null : billing?.subscriptionEndsAt ?? null;
  useEffect(() => {
    if (!subEndsAt) return;
    const wait = Math.max(0, new Date(subEndsAt).getTime() - Date.now()) + 500;
    const id = window.setTimeout(() => {
      setNowTick(Date.now());
      if (token) void loadBilling(token);
    }, Math.min(wait, 2_147_483_647));
    return () => window.clearTimeout(id);
  }, [subEndsAt, token, loadBilling]);

  /** Show a friendly message for 409 "already paid" errors and resync state. */
  function handleBillingError(
    err: unknown,
    setErr: (msg: string) => void = setBillingErr
  ) {
    if (err instanceof ApiError && err.status === 409) {
      const key = billingConflictKey(err.code);
      setErr(key ? t(key) : err.message);
      if (token) void loadBilling(token);
      return;
    }
    setErr(err instanceof ApiError ? err.message : t("errorGeneric"));
  }

  const loadCalendar = useCallback(async (tok: string) => {
    try {
      const status = await api.getCalendarStatus(tok);
      setCalendarStatus(status);
    } catch {
      /* optional */
    }
  }, []);

  useEffect(() => {
    void api.getSpecialties().then(setSpecialties).catch(() => undefined);
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const cal = params.get("calendar");
    if (!cal) return;
    if (cal === "connected") {
      setCalendarMsg(t("calendarConnectOk"));
      if (token) void loadCalendar(token);
    } else if (cal === "error") {
      setCalendarErr(t(calendarErrorKey(params.get("reason"))));
    }
    params.delete("calendar");
    params.delete("reason");
    const next = params.toString();
    const url = next ? `${window.location.pathname}?${next}` : window.location.pathname;
    window.history.replaceState({}, "", url);
  }, [token, loadCalendar, t]);

  useEffect(() => {
    if (token) {
      void loadBookings(token);
      void loadBlocks(token);
      void loadPendingReviews(token);
      void loadBilling(token);
      void loadCalendar(token);
      void api.getMyProfile(token).then((full) => {
        setBio(full.bio ?? "");
        setEducationRows(educationToDraftRows(full.education));
        setLanguages(sanitizeLanguageList(full.languages ?? []));
        setPhotoUrl(full.photoUrl ?? "");
        setCoverUrl(full.coverUrl ?? "");
        setUrlDrafts(profileUrlDraftsFrom(full));
        setGender(full.gender ?? null);
        setName(full.name);
        setSpecialtyId(full.specialtyId ?? "");
        setSubspecialtyId(full.subspecialtyId ?? "");
        setLocations(full.locations ?? []);
      }).catch(() => undefined);
    }
  }, [token, loadBookings, loadBlocks, loadPendingReviews, loadBilling, loadCalendar]);

  async function onLogin(e: FormEvent) {
    e.preventDefault();
    setLoginBusy(true);
    setLoginError(null);
    try {
      // Same portal: if credentials match admin, go to /admin (not doctor session).
      try {
        const adminRes = await api.adminLogin(email.trim(), password);
        clearDoctorSession();
        setAdminToken(adminRes.token);
        navigate("/admin", { replace: true });
        return;
      } catch {
        /* not admin — continue as doctor login */
      }

      const res = await api.doctorLogin(email, password);
      if (!res.doctor) {
        setLoginError(t("errorGeneric"));
        return;
      }
      persist(res.token, res.doctor);
    } catch (err) {
      setLoginError(err instanceof ApiError ? err.message : t("errorGeneric"));
    } finally {
      setLoginBusy(false);
    }
  }

  async function onRegister(e: FormEvent) {
    e.preventDefault();
    setLoginBusy(true);
    setLoginError(null);
    try {
      const res = await api.doctorRegister(email, password, regName);
      if (!res.doctor) {
        setLoginError(t("errorGeneric"));
        return;
      }
      persist(res.token, res.doctor);
    } catch (err) {
      setLoginError(err instanceof ApiError ? err.message : t("errorGeneric"));
    } finally {
      setLoginBusy(false);
    }
  }

  async function onSaveProfile(e: FormEvent) {
    e.preventDefault();
    if (!token) return;
    setProfileErr(null);
    setProfileMsg(null);
    const edu = draftRowsToEducation(educationRows);
    if (!edu.ok) {
      setEducationErrRow(edu.rowIndex ?? null);
      setProfileErr(educationErrorMessage(edu.code, edu.rowIndex, t));
      return;
    }
    setEducationErrRow(null);
    const links = profileUrlDraftsToSave({ websiteUrl, publicationsUrl, instagramUrl });
    if (!links.ok) {
      setUrlErrors(links.errors);
      setProfileErr(t(profileUrlErrorKey(links.firstField)));
      document.getElementById(`profile-url-${links.firstField}`)?.focus();
      return;
    }
    setUrlErrors({});
    setProfileBusy(true);
    try {
      const updated = await api.updateMyProfile(
        { name, ...links.values, bio, gender, education: edu.entries, languages, specialtyId, subspecialtyId },
        token
      );
      setDoctor(updated);
      setUrlDrafts(profileUrlDraftsFrom(updated));
      setEducationRows(educationToDraftRows(updated.education));
      try {
        localStorage.setItem(DOCTOR_SUMMARY_KEY, JSON.stringify(updated));
        notifyDoctorAuthChanged();
      } catch {
        /* ignore */
      }
      setProfileMsg(t("profileSaved"));
    } catch (err) {
      if (err instanceof ApiError && isEducationErrorCode(err.code)) {
        setEducationErrRow(err.index ?? null);
        setProfileErr(educationErrorMessage(err.code, err.index, t));
        return;
      }
      if (err instanceof ApiError && err.code === "INVALID_URL" && isProfileUrlField(err.field)) {
        const field = err.field;
        setUrlErrors({ [field]: true });
        setProfileErr(t(profileUrlErrorKey(field)));
        return;
      }
      setProfileErr(err instanceof ApiError ? err.message : t("errorGeneric"));
    } finally {
      setProfileBusy(false);
    }
  }

  async function onGenerateSlots() {
    if (!token) return;
    setGenBusy(true);
    setGenError(null);
    setGenResult(null);
    try {
      const result = await api.generateSlots(token, { days: 14 });
      setGenResult(result);
    } catch (err) {
      setGenError(err instanceof ApiError ? err.message : t("errorGeneric"));
    } finally {
      setGenBusy(false);
    }
  }

  async function runBilling(
    action: "subscribe" | "boost"
  ) {
    if (!token) return;
    setBillingBusy(true);
    setBillingErr(null);
    setBillingMsg(null);
    try {
      const result =
        action === "subscribe"
          ? await api.subscribe(token)
          : await api.buyBoost(token);
      if (result.mode === "stripe") {
        setBillingMsg(t("billingStripeRedirect"));
        window.location.href = result.checkoutUrl;
        return;
      }
      setBilling(result.status);
      setDoctor((prev) =>
        prev
          ? {
              ...prev,
              subscriptionStatus: result.status
                .subscriptionStatus as DoctorSummary["subscriptionStatus"],
              isBoosted: result.status.isBoosted,
              boostExpiresAt: result.status.boostExpiresAt,
            }
          : prev
      );
      setNowTick(Date.now());
      setBillingMsg(result.message || t("billingFakeOk"));
    } catch (err) {
      handleBillingError(err);
    } finally {
      setBillingBusy(false);
    }
  }

  /** Cancel at period end, or undo that (item 6). */
  async function changeSubscription(action: "cancel" | "reactivate") {
    if (!token) return;
    setSubChangeBusy(true);
    setBillingErr(null);
    setBillingMsg(null);
    try {
      const result =
        action === "cancel"
          ? await api.cancelSubscription(token)
          : await api.reactivateSubscription(token);
      setBilling(result.status);
      setDoctor((prev) =>
        prev
          ? {
              ...prev,
              subscriptionStatus: result.status
                .subscriptionStatus as DoctorSummary["subscriptionStatus"],
            }
          : prev
      );
      setNowTick(Date.now());
      setSubCancelOpen(false);
      if (action === "cancel") {
        const endsAt = result.status.subscriptionEndsAt;
        setBillingMsg(
          endsAt
            ? fillTemplate(t("subscriptionCanceledOk"), { date: formatRdDate(endsAt, lang) })
            : t("subscriptionCanceledOkNoDate")
        );
      } else {
        setBillingMsg(t("subscriptionReactivatedOk"));
      }
    } catch (err) {
      setSubCancelOpen(false);
      handleBillingError(err);
    } finally {
      setSubChangeBusy(false);
    }
  }

  async function onConnectCalendar() {
    if (!token) return;
    setCalendarBusy(true);
    setCalendarErr(null);
    setCalendarMsg(null);
    try {
      const result = await api.connectCalendar(token);
      if (result.fake) {
        // Demo mode: server already stored a simulated connection.
        setCalendarMsg(t("calendarConnectOk"));
        await loadCalendar(token);
      } else if (result.url) {
        // Real OAuth: go to Google; callback returns to /doctor?calendar=…
        window.location.assign(result.url);
        return;
      } else {
        setCalendarErr(t("calendarErrGeneric"));
      }
    } catch (err) {
      const msg =
        err instanceof ApiError && err.code === "GOOGLE_NOT_CONFIGURED"
          ? t("calendarNotConfigured")
          : err instanceof ApiError
            ? err.message
            : t("calendarErrGeneric");
      setCalendarErr(msg);
      if (err instanceof ApiError && err.code === "GOOGLE_NOT_CONFIGURED") {
        setCalendarStatus((prev) => ({ ...(prev ?? { connected: false }), configured: false }));
      }
    } finally {
      setCalendarBusy(false);
    }
  }

  async function onDisconnectCalendar() {
    if (!token) return;
    setCalendarBusy(true);
    setCalendarErr(null);
    setCalendarMsg(null);
    try {
      const status = await api.disconnectCalendar(token);
      setCalendarStatus(status);
      setCalendarMsg(t("calendarDisconnectOk"));
    } catch (err) {
      setCalendarErr(err instanceof ApiError ? err.message : t("errorGeneric"));
    } finally {
      setCalendarBusy(false);
    }
  }

  if (!token || !doctor) {
    return (
      <div className="page">
        <h1>{mode === "login" ? t("doctorLogin") : t("registerTitle")}</h1>
        <form
          className="card stack-form narrow"
          onSubmit={mode === "login" ? onLogin : onRegister}
        >
          {mode === "register" && (
            <label>
              {t("fullName")}
              <input
                required
                value={regName}
                onChange={(e) => setRegName(e.target.value)}
                autoComplete="name"
              />
            </label>
          )}
          <label>
            {t("email")}
            <input
              type={mode === "login" ? "text" : "email"}
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="username"
            />
          </label>
          <label>
            {t("password")}
            <input
              type="password"
              required
              minLength={8}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete={
                mode === "login" ? "current-password" : "new-password"
              }
            />
          </label>
          {loginError && (
            <StatusMessage kind="error">{loginError}</StatusMessage>
          )}
          <button type="submit" className="btn btn-primary" disabled={loginBusy}>
            {loginBusy
              ? t("loading")
              : mode === "login"
                ? t("login")
                : t("register")}
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => {
              setMode(mode === "login" ? "register" : "login");
              setLoginError(null);
            }}
          >
            {mode === "login" ? t("needAccount") : t("haveAccount")}
          </button>
          <p className="muted small">{t("demoHint")}</p>
        </form>
      </div>
    );
  }

  const billingNow = new Date(nowTick);
  const subState = subscriptionUiState(
    billing?.subscriptionStatus ?? doctor.subscriptionStatus,
    billing?.subscriptionRenewsAt ?? null,
    billingNow,
    {
      cancelAtPeriodEnd: billing?.subscriptionCancelAtPeriodEnd,
      endsAt: billing?.subscriptionEndsAt ?? null,
    }
  );
  const boostState = boostUiState(
    billing?.isBoosted ?? doctor.isBoosted,
    billing ? billing.boostExpiresAt : doctor.boostExpiresAt ?? null,
    billingNow
  );
  const verifyState = verificationUiState(
    doctor.verificationStatus ?? "none",
    doctor.licenseVerifiedUntil ?? null,
    billingNow
  );

  return (
    <div className="page">
      <div className="page-head">
        <h1>{t("doctorPortal")}</h1>
        <div className="page-head-actions">
          <ReportProblemButton />
          <button type="button" className="btn btn-secondary" onClick={logout}>
            {t("logout")}
          </button>
        </div>
      </div>
      <p className="muted">
        {doctor.name} · {doctor.email ?? email}
      </p>

      <section className="card">
        <h2>{t("billing")}</h2>
        <div className="billing-states">
          <div className="billing-state">
            <h3>{t("subscription")}</h3>
            {subState.kind === "active" ? (
              <>
                <p className="billing-state-on">
                  <strong>✓ {t("subscriptionActive")}</strong>
                  {subState.renewsAt ? (
                    <span className="muted small">
                      {" · "}
                      {fillTemplate(t("subscriptionRenewsOn"), {
                        date: formatRdDate(subState.renewsAt, lang),
                      })}
                    </span>
                  ) : null}
                </p>
                <SubscriptionRenewalNotice state={subState} t={t} />
                {!subCancelOpen ? (
                  <button
                    type="button"
                    className="btn btn-danger"
                    disabled={subChangeBusy || billingBusy}
                    onClick={() => {
                      setBillingMsg(null);
                      setBillingErr(null);
                      setSubCancelOpen(true);
                    }}
                  >
                    {t("cancelSubscription")}
                  </button>
                ) : (
                  <div
                    className="cancel-booking-panel subscription-cancel-panel"
                    role="group"
                    aria-label={t("cancelSubscription")}
                  >
                    <p>
                      <strong>{t("cancelSubscriptionConfirmTitle")}</strong>
                    </p>
                    <p className="small">
                      {subState.renewsAt
                        ? fillTemplate(t("cancelSubscriptionConfirmBody"), {
                            date: formatRdDate(subState.renewsAt, lang),
                          })
                        : t("cancelSubscriptionConfirmBodyNoDate")}
                    </p>
                    <p className="muted small">{t("cancelSubscriptionConfirmUndo")}</p>
                    <div className="cancel-booking-actions">
                      <button
                        type="button"
                        className="btn btn-danger-solid"
                        disabled={subChangeBusy}
                        onClick={() => void changeSubscription("cancel")}
                      >
                        {subChangeBusy ? t("cancellingSubscription") : t("confirmCancelSubscription")}
                      </button>
                      <button
                        type="button"
                        className="btn btn-secondary"
                        disabled={subChangeBusy}
                        onClick={() => setSubCancelOpen(false)}
                      >
                        {t("keepSubscription")}
                      </button>
                    </div>
                  </div>
                )}
              </>
            ) : subState.kind === "canceling" ? (
              <>
                <p className="billing-state-canceling">
                  <strong>{t("subscriptionCanceledPending")}</strong>
                  {subState.endsAt ? (
                    <span className="small">
                      {" · "}
                      {fillTemplate(t("subscriptionActiveUntil"), {
                        date: formatRdDate(subState.endsAt, lang),
                      })}
                    </span>
                  ) : null}
                </p>
                <p className="muted small">
                  {subState.endsAt ? t("subscriptionCanceledHint") : t("subscriptionCanceledHintNoDate")}
                </p>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={subChangeBusy}
                  onClick={() => void changeSubscription("reactivate")}
                >
                  {subChangeBusy ? t("reactivatingSubscription") : t("reactivateSubscription")}
                </button>
              </>
            ) : (
              <>
                <p className="muted small">
                  <strong>{t(subscriptionStatusKey(subState))}</strong>
                </p>
                <StatusMessage kind="error">{t("profileNotPublic")}</StatusMessage>
                <p className="muted small">{t("subscribeHint")}</p>
                <SubscriptionRenewalNotice state={subState} t={t} />
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={billingBusy}
                  onClick={() => void runBilling("subscribe")}
                >
                  {billingBusy ? t("loading") : t("subscribe")}
                </button>
              </>
            )}
          </div>
          <div className="billing-state">
            <h3>{t("boostStatus")}</h3>
            {boostState.kind === "active" ? (
              <>
                <p className="billing-state-on">
                  <strong>
                    ✓{" "}
                    {boostState.expiresAt
                      ? fillTemplate(t("boostActiveUntil"), {
                          date: formatRdDateTime(boostState.expiresAt, lang),
                        })
                      : t("boostActive")}
                  </strong>
                </p>
                <p className="muted small">{t("boostActiveHint")}</p>
              </>
            ) : (
              <>
                <p className="muted small">
                  <strong>{t("boostInactive")}</strong>
                </p>
                <p className="muted small">{t("boostHint")}</p>
                <BoostPaymentNotice state={boostState} t={t} />
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={billingBusy}
                  onClick={() => void runBilling("boost")}
                >
                  {billingBusy ? t("loading") : t("buyBoost")}
                </button>
              </>
            )}
          </div>
        </div>
        {billing?.mode ? <p className="muted small">mode={billing.mode}</p> : null}
        {billingErr && <StatusMessage kind="error">{billingErr}</StatusMessage>}
        {billingMsg && (
          <StatusMessage kind="success">{billingMsg}</StatusMessage>
        )}
      </section>

      <section className="card">
        <h2>{t("calendarTitle")}</h2>
        <p className="muted small">{t("calendarHint")}</p>
        <p className="muted small">
          {calendarStatus?.connected ? (
            <>
              {t("calendarConnectedAs")}: <strong>{calendarStatus.email}</strong>
            </>
          ) : (
            t("calendarNotConnected")
          )}
        </p>
        {calendarStatus?.configured === false && !calendarStatus.connected && (
          <StatusMessage kind="error">{t("calendarNotConfigured")}</StatusMessage>
        )}
        {calendarStatus?.fake && (
          <p className="muted small">{t("calendarFakeNote")}</p>
        )}
        <div className="row-actions" style={{ display: "flex", gap: "0.75rem", flexWrap: "wrap" }}>
          {!calendarStatus?.connected ? (
            <button
              type="button"
              className="btn btn-primary"
              disabled={calendarBusy || calendarStatus?.configured === false}
              onClick={() => void onConnectCalendar()}
            >
              {calendarBusy ? t("calendarBusy") : t("calendarConnect")}
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-secondary"
              disabled={calendarBusy}
              onClick={() => void onDisconnectCalendar()}
            >
              {calendarBusy ? t("loading") : t("calendarDisconnect")}
            </button>
          )}
        </div>
        {calendarErr && <StatusMessage kind="error">{calendarErr}</StatusMessage>}
        {calendarMsg && (
          <StatusMessage kind="success">{calendarMsg}</StatusMessage>
        )}
      </section>

      <section className="card">
        <h2>{t("myProfile")}</h2>
        <form className="stack-form" onSubmit={onSaveProfile}>
          <label>
            {t("patientName")}
            <input value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <ProfileUrlInput
            field="websiteUrl"
            label={t("labelWebsite")}
            value={websiteUrl}
            onChange={setWebsiteUrl}
            invalid={!!urlErrors.websiteUrl}
            onValidityChange={(bad) => setUrlErrors((prev) => ({ ...prev, websiteUrl: bad }))}
          />
          <ProfileUrlInput
            field="publicationsUrl"
            label={t("labelPublications")}
            value={publicationsUrl}
            onChange={setPublicationsUrl}
            invalid={!!urlErrors.publicationsUrl}
            onValidityChange={(bad) => setUrlErrors((prev) => ({ ...prev, publicationsUrl: bad }))}
          />
          <ProfileUrlInput
            field="instagramUrl"
            label={t("labelInstagram")}
            value={instagramUrl}
            onChange={setInstagramUrl}
            invalid={!!urlErrors.instagramUrl}
            onValidityChange={(bad) => setUrlErrors((prev) => ({ ...prev, instagramUrl: bad }))}
          />
          <p className="muted small url-field__hint">{t("urlHint")}</p>
          <label>
            {t("specialty")}
            <select
              value={specialtyId}
              onChange={(e) => {
                setSpecialtyId(e.target.value);
                setSubspecialtyId("");
              }}
              required
            >
              <option value="">{t("allSpecialties")}</option>
              {specialties.map((s) => (
                <option key={s.id} value={s.id}>
                  {lang === "es" ? s.nameEs : s.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t("subspecialty")}
            <select
              value={subspecialtyId}
              onChange={(e) => setSubspecialtyId(e.target.value)}
              disabled={!specialties.find((s) => s.id === specialtyId)?.subspecialties.length}
            >
              <option value="">{t("allSpecialties")}</option>
              {(specialties.find((s) => s.id === specialtyId)?.subspecialties ?? []).map((sub) => (
                <option key={sub.id} value={sub.id}>
                  {lang === "es" ? sub.nameEs : sub.name}
                </option>
              ))}
            </select>
          </label>
          <div className="photo-upload">
            {photoUrl ? (
              <img className="photo-preview" src={photoUrl} alt="" />
            ) : null}
            <label className="btn btn-secondary file-btn">
              {photoBusy ? t("loading") : photoUrl ? t("changePhoto") : t("uploadPhoto")}
              <input
                type="file"
                accept="image/*"
                hidden
                disabled={!token || photoBusy}
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (!file || !token) return;
                  setPhotoBusy(true);
                  setProfileErr(null);
                  try {
                    const dataBase64 = await new Promise<string>((resolve, reject) => {
                      const reader = new FileReader();
                      reader.onload = () => resolve(String(reader.result || ""));
                      reader.onerror = () => reject(new Error("read failed"));
                      reader.readAsDataURL(file);
                    });
                    const res = await api.uploadMyPhoto(token, {
                      mimeType: file.type || "image/jpeg",
                      dataBase64,
                      filename: file.name,
                    });
                    setPhotoUrl(res.photoUrl);
                    setDoctor((prev) => (prev ? { ...prev, photoUrl: res.photoUrl } : prev));
                    setProfileMsg(t("profileSaved"));
                  } catch (err) {
                    setProfileErr(err instanceof ApiError ? err.message : t("errorGeneric"));
                  } finally {
                    setPhotoBusy(false);
                  }
                }}
              />
            </label>
          </div>
          <div className="cover-upload">
            {coverUrl ? (
              <img className="cover-preview" src={coverUrl} alt="" />
            ) : (
              <div className="cover-preview" aria-hidden />
            )}
            <label className="btn btn-secondary file-btn">
              {coverBusy ? t("loading") : coverUrl ? t("changeCover") : t("uploadCover")}
              <input
                type="file"
                accept="image/*"
                hidden
                disabled={!token || coverBusy}
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (!file || !token) return;
                  setCoverBusy(true);
                  setProfileErr(null);
                  try {
                    const dataBase64 = await new Promise<string>((resolve, reject) => {
                      const reader = new FileReader();
                      reader.onload = () => resolve(String(reader.result || ""));
                      reader.onerror = () => reject(new Error("read failed"));
                      reader.readAsDataURL(file);
                    });
                    const res = await api.uploadMyCover(token, {
                      mimeType: file.type || "image/jpeg",
                      dataBase64,
                      filename: file.name,
                    });
                    setCoverUrl(res.coverUrl);
                    setDoctor((prev) => (prev ? { ...prev, coverUrl: res.coverUrl } : prev));
                    setProfileMsg(t("profileSaved"));
                  } catch (err) {
                    setProfileErr(err instanceof ApiError ? err.message : t("errorGeneric"));
                  } finally {
                    setCoverBusy(false);
                  }
                }}
              />
            </label>
          </div>
          <label>
            {t("gender")}
            <select
              value={gender ?? ""}
              onChange={(e) => setGender(e.target.value === "male" ? "male" : e.target.value === "female" ? "female" : null)}
            >
              {gender === null && (
                <option value="" disabled>
                  {t("genderSelect")}
                </option>
              )}
              <option value="female">{t("genderFemale")}</option>
              <option value="male">{t("genderMale")}</option>
            </select>
          </label>
          <label>
            {t("about")}
            <textarea rows={3} value={bio} onChange={(e) => setBio(e.target.value)} />
          </label>
          <EducationEditor
            rows={educationRows}
            onChange={(rows) => {
              setEducationRows(rows);
              if (educationErrRow !== null) setEducationErrRow(null);
            }}
            errorRow={educationErrRow}
          />
          <div className="field">
            <label htmlFor="profile-languages">{t("languages")}</label>
            <LanguagePicker
              inputId="profile-languages"
              value={languages}
              onChange={setLanguages}
            />
            <span className="muted small field-hint">{t("languagesHint")}</span>
          </div>
          {profileErr && (
            <StatusMessage kind="error">{profileErr}</StatusMessage>
          )}
          {profileMsg && (
            <StatusMessage kind="success">{profileMsg}</StatusMessage>
          )}
          <button
            type="submit"
            className="btn btn-primary"
            disabled={profileBusy}
          >
            {profileBusy ? t("loading") : t("saveProfile")}
          </button>
        </form>
        {/* Outside the profile form: consultorios save on their own, and a
            nested form swallowed "Agregar consultorio" (page reload, nothing saved). */}
        <LocationsEditor
          token={token}
          locations={locations}
          onChange={(locs) => {
            if (locs.length < locations.length) void loadBlocks(token);
            setLocations(locs);
          }}
        />
      </section>

      
      <section className="card">
        <h2>{t("verifyLicense")}</h2>
        {verifyState.canPay && <p className="muted small">{t("exequaturFee")}</p>}
        {verifyState.kind === "verified" ? (
          <>
            <p className="billing-state-on">
              <strong>✓ {t("verificationVerified")}</strong>
              {verifyState.verifiedUntil ? (
                <span className="muted small">
                  {` · ${t("verifiedUntil")}: ${formatRdDate(verifyState.verifiedUntil, lang)}`}
                </span>
              ) : null}
            </p>
            <VerificationPaymentNotice state={verifyState} t={t} />
          </>
        ) : verifyState.kind === "pending" ? (
          <div className="billing-state-review">
            <p>
              <strong>⏳ {t("verificationInReview")}</strong>
            </p>
            <p className="muted small">{t("verificationInReviewHint")}</p>
          </div>
        ) : (
          <>
            {verifyState.kind === "rejected" && (
              <StatusMessage kind="error">{t("verificationRejected")}</StatusMessage>
            )}
            {verifyState.kind === "expired" && (
              <StatusMessage kind="error">{t("verificationExpired")}</StatusMessage>
            )}
            <form
              className="stack-form"
              onSubmit={async (e) => {
                e.preventDefault();
                if (!token) return;
                setVerifyBusy(true);
                setVerifyErr(null);
                setVerifyMsg(null);
                try {
                  const res = await api.verifyExequatur(token, {
                    exequaturNumber: exequaturNumber.trim(),
                    specialtyId: exequaturSpecialtyId || doctor.specialtyId,
                  });
                  setDoctor((prev) =>
                    prev
                      ? {
                          ...prev,
                          verificationStatus: res.verificationStatus as DoctorSummary["verificationStatus"],
                          exequaturNumber: res.exequaturNumber,
                          exequaturSpecialtyId: res.exequaturSpecialtyId,
                        }
                      : prev
                  );
                  setVerifyMsg(res.message || t("verifyLicenseOk"));
                } catch (err) {
                  handleBillingError(err, setVerifyErr);
                } finally {
                  setVerifyBusy(false);
                }
              }}
            >
              <label>
                {t("exequaturNumber")}
                <input
                  required
                  value={exequaturNumber}
                  onChange={(e) => setExequaturNumber(e.target.value)}
                  placeholder="12345"
                />
              </label>
              <label>
                {t("exequaturSpecialty")}
                <select
                  required
                  value={exequaturSpecialtyId || doctor.specialtyId || ""}
                  onChange={(e) => setExequaturSpecialtyId(e.target.value)}
                >
                  <option value="">{t("allSpecialties")}</option>
                  {specialties.map((s) => (
                    <option key={s.id} value={s.id}>
                      {lang === "es" ? s.nameEs : s.name}
                    </option>
                  ))}
                </select>
              </label>
              <p className="muted small exequatur-disclaimer">{t("exequaturDisclaimer")}</p>
              <VerificationPaymentNotice state={verifyState} t={t} />
              <button type="submit" className="btn btn-primary" disabled={verifyBusy}>
                {verifyBusy ? t("loading") : t("submitVerification")}
              </button>
            </form>
          </>
        )}
        {verifyMsg && verifyState.kind === "pending" && (
          <StatusMessage kind="success">{verifyMsg}</StatusMessage>
        )}
        {verifyErr && <StatusMessage kind="error">{verifyErr}</StatusMessage>}
      </section>

<section className="card" id="doctor-schedule">
        <h2>{t("scheduleTitle")}</h2>
        <ScheduleWeekGrid
          mode="edit"
          token={token}
          locations={locations}
          blocks={blocks ?? []}
          reloadKey={gridReloadKey}
        />
        {locations.length > 0 && (
          <ScheduleBlocksPanel
            token={token}
            locations={locations}
            blocks={blocks}
            loading={blocksLoading}
            error={blocksError}
            onReload={() => void loadBlocks(token)}
            onChanged={({ bookingsChanged }) => {
              void loadBlocks(token);
              if (bookingsChanged) {
                void loadBookings(token);
                setGridReloadKey((k) => k + 1);
              }
            }}
          />
        )}
        <div className="schedule-advanced">
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => setShowGenerateAdvanced((v) => !v)}
          >
            {showGenerateAdvanced ? t("cancel") : t("generateSlotsSecondary")}
          </button>
          {showGenerateAdvanced && (
            <div className="schedule-advanced-body">
              <p className="muted small">{t("generateSlotsHint")}</p>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => void onGenerateSlots()}
                disabled={genBusy}
              >
                {genBusy ? t("loading") : t("generateSlots")}
              </button>
              {genError && <StatusMessage kind="error">{genError}</StatusMessage>}
              {genResult && (
                <StatusMessage kind="success">
                  {t("slotsGenerated")}: {genResult.created} {t("created")},{" "}
                  {genResult.openCount} {t("openSlots")}, {genResult.skippedOverlapping}{" "}
                  {t("skipped")}
                </StatusMessage>
              )}
            </div>
          )}
        </div>
      </section>

      <section className="card" id="pending-reviews">
        <div className="row-between">
          <h2>{t("pendingReviews")}</h2>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={pendingLoading || !token}
            onClick={() => token && void loadPendingReviews(token)}
          >
            {pendingLoading ? t("loading") : t("retry")}
          </button>
        </div>
        <p className="muted small">{t("pendingReviewsHint")}</p>
        {pendingLoading && (
          <StatusMessage kind="loading">{t("loading")}</StatusMessage>
        )}
        {pendingError && (
          <StatusMessage
            kind="error"
            onRetry={() => token && void loadPendingReviews(token)}
          >
            {pendingError}
          </StatusMessage>
        )}
        {pendingMsg && (
          <StatusMessage kind="success">{pendingMsg}</StatusMessage>
        )}
        {!pendingLoading && !pendingError && pendingReviews && pendingReviews.length === 0 && (
          <StatusMessage kind="empty">{t("noPendingReviews")}</StatusMessage>
        )}
        {!pendingLoading && pendingReviews && pendingReviews.length > 0 && (
          <ul className="review-moderation-list">
            {pendingReviews.map((r) => (
              <li key={r.id} className="review-moderation-item">
                <div className="review-head">
                  <strong>{r.patientDisplayName}</strong>
                  <span className="muted small">
                    {formatDateTime(r.createdAt, lang)}
                  </span>
                </div>
                <p>{r.comment}</p>
                {r.tags && r.tags.length > 0 ? (
                  <ul className="review-tag-list">
                    {r.tags.map((tag) => (
                      <li key={tag} className="review-tag-chip">
                        {t(tagLabelKey(tag))}
                      </li>
                    ))}
                  </ul>
                ) : null}
                <div className="row-actions" style={{ display: "flex", gap: "0.75rem", flexWrap: "wrap" }}>
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={pendingBusyId === r.id}
                    onClick={() => void moderateReview(r.id, "accept")}
                  >
                    {pendingBusyId === r.id ? t("loading") : t("acceptReview")}
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={pendingBusyId === r.id}
                    onClick={() => void moderateReview(r.id, "decline")}
                  >
                    {pendingBusyId === r.id ? t("loading") : t("declineReview")}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

<section className="card">
        <div className="page-head">
          <h2>{t("myBookings")}</h2>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => token && void loadBookings(token)}
          >
            {t("retry")}
          </button>
        </div>
        {bookingsLoading && (
          <StatusMessage kind="loading">{t("loading")}</StatusMessage>
        )}
        {bookingsError && (
          <StatusMessage
            kind="error"
            onRetry={() => token && void loadBookings(token)}
            retryLabel={t("retry")}
          >
            {bookingsError}
          </StatusMessage>
        )}
        {!bookingsLoading && !bookingsError && bookings && bookings.length === 0 && (
          <StatusMessage kind="empty">{t("noResults")}</StatusMessage>
        )}
        {cancelMsg && (
          <StatusMessage kind={cancelMsg.kind}>{cancelMsg.text}</StatusMessage>
        )}
        {!bookingsLoading && bookings && bookings.length > 0 && (
          <div className="table-wrap">
            <table className="data-table data-table--cards">
              <thead>
                <tr>
                  <th>{t("when")}</th>
                  <th>{t("patient")}</th>
                  <th>{t("status")}</th>
                  <th>{t("actions")}</th>
                </tr>
              </thead>
              <tbody>
                {bookings.map((b) => {
                  const isCancelled = b.status === "cancelled";
                  const statusKey = bookingStatusKey(b.status);
                  const cancellable = isBookingCancellable(b);
                  const confirming = cancelTargetId === b.id;
                  return (
                    <Fragment key={b.id}>
                      <tr className={isCancelled ? "booking-row-cancelled" : undefined}>
                        <td data-label={t("when")}>{formatDateTime(b.start, lang)}</td>
                        <td data-label={t("patient")}>
                          <div>
                            {b.patientName}
                            <br />
                            <span className="muted small">{b.phone}</span>
                            <br />
                            <span className="muted small">{b.email}</span>
                          </div>
                        </td>
                        <td data-label={t("status")}>
                          <div>
                            <span className={`badge ${isCancelled ? "badge-cancelled" : "badge-booking"}`}>
                              {statusKey ? t(statusKey) : b.status}
                            </span>
                            {isCancelled && b.cancellationReason ? (
                              <div className="muted small">
                                {t("cancellationReasonPrefix")} {b.cancellationReason}
                              </div>
                            ) : null}
                          </div>
                        </td>
                        <td className={cancellable && !confirming ? "td-actions" : "td-actions td-empty"}>
                          {cancellable && !confirming ? (
                            <button
                              type="button"
                              className="btn btn-danger"
                              disabled={cancelBusy}
                              onClick={() => openCancel(b.id)}
                            >
                              {t("cancelBooking")}
                            </button>
                          ) : null}
                        </td>
                      </tr>
                      {confirming && (
                        <tr className="booking-cancel-row">
                          <td colSpan={4}>
                            <div className="cancel-booking-panel" role="group" aria-label={t("cancelBooking")}>
                              <p>
                                <strong>
                                  {fillTemplate(t("cancelBookingConfirmTitle"), { name: b.patientName })}
                                </strong>
                              </p>
                              <p className="muted small">
                                {formatDateTime(b.start, lang)} ·{" "}
                                {fillTemplate(t("cancelBookingConfirmHint"), { email: b.email })}
                              </p>
                              <label>
                                {t("cancelReasonLabel")}
                                <textarea
                                  value={cancelReason}
                                  maxLength={1000}
                                  placeholder={t("cancelReasonPlaceholder")}
                                  onChange={(e) => setCancelReason(e.target.value)}
                                  disabled={cancelBusy}
                                />
                              </label>
                              <div className="cancel-booking-actions">
                                <button
                                  type="button"
                                  className="btn btn-danger-solid"
                                  disabled={cancelBusy}
                                  onClick={() => void confirmCancel(b)}
                                >
                                  {cancelBusy ? t("cancellingBooking") : t("confirmCancelBooking")}
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-secondary"
                                  disabled={cancelBusy}
                                  onClick={closeCancel}
                                >
                                  {t("keepBooking")}
                                </button>
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
