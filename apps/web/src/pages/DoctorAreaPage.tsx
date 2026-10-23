import { WhatsappFields, whatsappDraftError, whatsappDraftFrom, type WhatsappDraft } from "../components/WhatsappFields";
import { Link, useNavigate } from "react-router-dom";
import { FREE_MODE } from "../utils/freeMode";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { api, ApiError } from "../api/client";
import { fileToBase64, prepareImageFile } from "../api/emr";
import { setAdminToken } from "../auth/adminSession";
import {
  DOCTOR_SUMMARY_KEY,
  DOCTOR_TOKEN_KEY,
  clearDoctorSession,
  notifyDoctorAuthChanged,
} from "../auth/doctorSession";
import { ReportProblemButton } from "../components/ReportProblem";
import { StatusMessage } from "../components/StatusMessage";
import { ForgotPasswordForm } from "../components/ForgotPasswordForm";
import { TermsCheckbox } from "../components/TermsCheckbox";
import { ScheduleWeekGrid, type AgendaCell } from "../components/ScheduleWeekGrid";
import { AgendaPanel } from "../components/AgendaPanel";
import { findBlockForCell } from "../utils/scheduleBlocks";
import { SLOT_MINUTES } from "../utils/scheduleGrid";
import { drDateKey, toDrWallClock } from "../utils/drTime";
import { ScheduleBlocksPanel } from "../components/ScheduleBlocksPanel";
import { BookingsTable } from "../components/BookingsTable";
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
import { ReviewTagList } from "../components/ReviewTag";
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
  VERIFICATION_REJECTION_REASON_KEYS,
  verificationSubmitLabelKey,
  verificationUiState,
} from "../utils/billingState";
import { sanitizeLanguageList } from "../utils/languagesCatalog";
import { adminLoginErrorMessage } from "../utils/adminLoginError";
import {
  PLAN_AMOUNT_DOP,
  formatDop,
  type PlanInterval,
} from "../utils/planPricing";
import { cancelResultMessageKey, fillTemplate, refreshAfterCancel } from "../utils/bookingCancel";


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
  const [forgot, setForgot] = useState(false);
  const [regAcceptTerms, setRegAcceptTerms] = useState(false);
  // Demo credentials are only pre-filled in local dev builds, never in production.
  const [email, setEmail] = useState(import.meta.env.DEV ? "maria.fernandez@example.com" : "");
  const [password, setPassword] = useState(import.meta.env.DEV ? "password123" : "");
  // Admin-generated reset link: /doctor?resetToken=… (read once, then removed from the URL).
  const [resetToken] = useState<string | null>(() => {
    try {
      const v = new URLSearchParams(window.location.search).get("resetToken");
      if (v) {
        const url = new URL(window.location.href);
        url.searchParams.delete("resetToken");
        window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
      }
      return v;
    } catch {
      return null;
    }
  });
  const [resetPassword, setResetPassword] = useState("");
  const [resetDone, setResetDone] = useState(false);
  const [regName, setRegName] = useState("");
  const [loginBusy, setLoginBusy] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);

  const [name, setName] = useState(doctor?.name ?? "");
  // Link inputs hold what the doctor types ("miclinica.com", "@usuario"); saved as full URLs.
  const [websiteUrl, setWebsiteUrl] = useState(() => profileUrlDraftsFrom(doctor).websiteUrl);
  const [publicationsUrl, setPublicationsUrl] = useState(() => profileUrlDraftsFrom(doctor).publicationsUrl);
  const [instagramUrl, setInstagramUrl] = useState(() => profileUrlDraftsFrom(doctor).instagramUrl);
  const [urlErrors, setUrlErrors] = useState<ProfileUrlErrors>({});
  const [whatsapp, setWhatsapp] = useState<WhatsappDraft>(() => whatsappDraftFrom(doctor));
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
  /** Inline calendar: the half hour open in the side panel. */
  const [agendaCell, setAgendaCell] = useState<AgendaCell | null>(null);
  const [agendaMsg, setAgendaMsg] = useState<string | null>(null);
  /** Deep link (?cita=<id>) or "Ver en calendario": the booking to jump to. */
  const [focusBookingId, setFocusBookingId] = useState<string | null>(() => {
    if (typeof window === "undefined") return null;
    return new URLSearchParams(window.location.search).get("cita");
  });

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
  // Item 20: plan picked in the chooser, and "just signed up" (onboarding prompt).
  const [planChoice, setPlanChoice] = useState<PlanInterval>("monthly");
  const [justRegistered, setJustRegistered] = useState(false);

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

  const focusBooking = focusBookingId ? bookings?.find((b) => b.id === focusBookingId) ?? null : null;

  /** Open the side panel for one booking (deep link or "Ver en calendario"). */
  const openBookingInCalendar = useCallback(
    (b: Booking) => {
      setFocusBookingId(b.id);
      const end = new Date(new Date(b.start).getTime() + SLOT_MINUTES * 60000).toISOString();
      setAgendaCell({
        start: new Date(b.start).toISOString(),
        end,
        day: drDateKey(b.start),
        label: toDrWallClock(b.start).time,
        state: "booked",
        locationId: b.locationId,
        slotId: b.slotId,
        booking: b,
        block: blocks ? findBlockForCell(blocks, b.locationId, new Date(b.start).toISOString(), SLOT_MINUTES) : undefined,
        toggleAvailability: async () => undefined,
      });
      document.getElementById("doctor-schedule")?.scrollIntoView({ behavior: "smooth", block: "start" });
    },
    [blocks]
  );

  useEffect(() => {
    if (!focusBooking || agendaCell) return;
    const params = new URLSearchParams(window.location.search);
    if (params.get("cita") !== focusBooking.id) return;
    openBookingInCalendar(focusBooking);
    // Opened once from the URL; drop the param so a reload doesn't reopen it.
    params.delete("cita");
    const q = params.toString();
    window.history.replaceState(null, "", `${window.location.pathname}${q ? `?${q}` : ""}#doctor-schedule`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusBooking]);

  // #doctor-schedule (redirected calendar URLs): scroll to the calendar once it renders.
  const scheduleReady = Boolean(token && doctor && locations.length);
  useEffect(() => {
    if (!scheduleReady || window.location.hash !== "#doctor-schedule") return;
    const id = window.setTimeout(() => document.getElementById("doctor-schedule")?.scrollIntoView({ block: "start" }), 300);
    return () => window.clearTimeout(id);
  }, [scheduleReady]);

  function onAgendaChanged({ message, focus }: { message: string; focus?: Booking }) {
    if (!token) return;
    setAgendaMsg(message);
    setAgendaCell(null);
    setFocusBookingId(focus?.id ?? null);
    void loadBookings(token);
    void loadBlocks(token);
    setGridReloadKey((k) => k + 1);
  }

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
      refreshAfterCancel({
        reloadBlocks: () => void loadBlocks(token),
        bumpGridReloadKey: () => setGridReloadKey((k) => k + 1),
      });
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
  // Links like /doctor#verification (Buscar Paciente → "Agregar mi exequátur"): the
  // section only exists once the profile has loaded, so scroll to it then.
  const hasDoctor = !!doctor;
  useEffect(() => {
    if (!hasDoctor || typeof window === "undefined" || window.location.hash !== "#verification") return;
    const id = window.setTimeout(() => document.getElementById("verification")?.scrollIntoView({ block: "start" }), 50);
    return () => window.clearTimeout(id);
  }, [hasDoctor]);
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

  // Back from Stripe Checkout: the webhook may take a few seconds to activate the plan.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const result = params.get("billing");
    if (!result) return;
    params.delete("billing");
    const next = params.toString();
    window.history.replaceState({}, "", next ? `${window.location.pathname}?${next}` : window.location.pathname);
    if ((result === "success" || result === "boost-success") && token) {
      setBillingMsg(t("billingStripeReturnOk"));
      void loadBilling(token);
      const id = window.setTimeout(() => void loadBilling(token), 4000);
      return () => window.clearTimeout(id);
    }
  }, [token, loadBilling, t]);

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
        setExequaturNumber((prev) => prev || full.exequaturNumber || "");
        setExequaturSpecialtyId((prev) => prev || full.exequaturSpecialtyId || "");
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
      } catch (adminErr) {
        // No "@": it can only be the admin username — show the admin error (incl.
        // a lockout) instead of a confusing doctor "wrong email" message.
        if (!email.includes("@")) {
          setLoginError(adminErr instanceof ApiError ? adminLoginErrorMessage(adminErr, t) : t("errorGeneric"));
          return;
        }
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

  async function onResetPassword(e: FormEvent) {
    e.preventDefault();
    if (!resetToken) return;
    setLoginBusy(true);
    setLoginError(null);
    try {
      await api.doctorPasswordReset(resetToken, resetPassword);
      setResetDone(true);
      setResetPassword("");
    } catch (err) {
      setLoginError(err instanceof ApiError ? err.message : t("errorGeneric"));
    } finally {
      setLoginBusy(false);
    }
  }

  async function onRegister(e: FormEvent) {
    e.preventDefault();
    if (!regAcceptTerms) {
      setLoginError(t("termsRequired"));
      return;
    }
    setLoginBusy(true);
    setLoginError(null);
    try {
      const res = await api.doctorRegister(email, password, regName);
      if (!res.doctor) {
        setLoginError(t("errorGeneric"));
        return;
      }
      setJustRegistered(true);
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
    const waErr = whatsappDraftError(whatsapp);
    if (waErr) {
      setProfileErr(t(waErr));
      document.getElementById("profile-whatsapp")?.focus();
      return;
    }
    setProfileBusy(true);
    try {
      const updated = await api.updateMyProfile(
        { name, ...links.values, whatsappNumber: whatsapp.number.trim(), whatsappPublic: whatsapp.isPublic && Boolean(whatsapp.number.trim()), bio, gender, education: edu.entries, languages, specialtyId, subspecialtyId },
        token
      );
      setDoctor(updated);
      setWhatsapp(whatsappDraftFrom(updated));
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
          ? await api.subscribe(token, {
              plan: planChoice,
              ...(exequaturNumber.trim()
                ? {
                    exequaturNumber: exequaturNumber.trim(),
                    specialtyId: exequaturSpecialtyId || doctor?.specialtyId || undefined,
                  }
                : {}),
            })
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
              ...(result.status.verificationStatus
                ? {
                    verificationStatus: result.status.verificationStatus,
                    licenseVerifiedUntil: result.status.licenseVerifiedUntil ?? null,
                  }
                : {}),
            }
          : prev
      );
      setNowTick(Date.now());
      if (action === "subscribe") setJustRegistered(false);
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

  if ((!token || !doctor) && resetToken && !resetDone) {
    return (
      <div className="page">
        <h1>{t("resetPasswordTitle")}</h1>
        <form className="card stack-form narrow" onSubmit={onResetPassword}>
          <label>
            {t("resetPasswordNew")}
            <input
              type="password"
              required
              minLength={10}
              maxLength={128}
              value={resetPassword}
              onChange={(e) => setResetPassword(e.target.value)}
              autoComplete="new-password"
            />
          </label>
          <p className="muted small">{t("passwordPolicyHint")}</p>
          {loginError && <StatusMessage kind="error">{loginError}</StatusMessage>}
          <button type="submit" className="btn btn-primary" disabled={loginBusy}>
            {loginBusy ? t("loading") : t("resetPasswordSubmit")}
          </button>
        </form>
      </div>
    );
  }

  if ((!token || !doctor) && forgot) {
    return (
      <div className="page">
        <h1>{t("doctorLogin")}</h1>
        <ForgotPasswordForm accountType="doctor" initialEmail={email.includes("@") ? email : ""} onBack={() => setForgot(false)} />
      </div>
    );
  }

  if (!token || !doctor) {
    return (
      <div className="page">
        <h1>{mode === "login" ? t("doctorLogin") : t("registerTitle")}</h1>
        <button type="button" className="btn btn-secondary btn-small role-back" onClick={() => navigate("/login")}>
          ← {t("roleBack")}
        </button>
        {resetDone && <StatusMessage kind="success">{t("resetPasswordDone")}</StatusMessage>}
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
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
            />
          </label>
          <label>
            {t("password")}
            <input
              type="password"
              required
              minLength={mode === "register" ? 10 : undefined}
              maxLength={128}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete={
                mode === "login" ? "current-password" : "new-password"
              }
            />
          </label>
          {mode === "register" && <p className="muted small">{t("passwordPolicyHint")}</p>}
          {mode === "register" && <TermsCheckbox checked={regAcceptTerms} onChange={setRegAcceptTerms} />}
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
          {mode === "login" && (
            <button
              type="button"
              className="link-button small"
              onClick={() => {
                setLoginError(null);
                setForgot(true);
              }}
            >
              {t("forgotLink")}
            </button>
          )}
          {import.meta.env.DEV && <p className="muted small">{t("demoHint")}</p>}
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
  // Item 20: one plan (monthly/yearly). Public only while the plan is active (or in
  // the payment grace period); the API's publiclyVisible is the source of truth.
  const planActive = subState.kind === "active" || subState.kind === "canceling";
  const planOnFile: PlanInterval | null =
    billing?.plan ?? (planActive ? "monthly" : null);
  const publiclyVisible =
    billing?.publiclyVisible ?? (planActive || doctor.subscriptionStatus === "active");
  const planSummary = (p: PlanInterval) =>
    fillTemplate(t("planActiveSummary"), {
      plan: (p === "yearly" ? t("planYearlyLabel") : t("planMonthlyLabel")).toLowerCase(),
      price: `${formatDop(PLAN_AMOUNT_DOP[p])}/${p === "yearly" ? t("perYear") : t("perMonth")}`,
    });
  /** Exequátur number + specialty (sent with the plan, or resubmitted for free). */
  const exequaturFields = (prefix: string) => (
    <>
      <label>
        {t("exequaturNumber")}
        <input
          id={`${prefix}-exequatur-number`}
          required
          value={exequaturNumber}
          onChange={(e) => setExequaturNumber(e.target.value)}
          placeholder="12345"
          maxLength={40}
        />
      </label>
      <label>
        {t("exequaturSpecialty")}
        <select
          id={`${prefix}-exequatur-specialty`}
          required
          value={exequaturSpecialtyId || doctor.specialtyId || ""}
          onChange={(e) => setExequaturSpecialtyId(e.target.value)}
        >
          <option value="">{t("allSpecialties")}</option>
          {specialties.map((sp) => (
            <option key={sp.id} value={sp.id}>
              {lang === "es" ? sp.nameEs : sp.name}
            </option>
          ))}
        </select>
      </label>
    </>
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

      {!publiclyVisible && (
        <div className="plan-inactive-banner" role="alert" data-testid="plan-inactive-banner">
          <p className="plan-inactive-title">
            <strong>{t(FREE_MODE ? "freeBannerTitle" : "inactiveBannerTitle")}</strong>
          </p>
          {justRegistered ? <p>{t(FREE_MODE ? "freeOnboardingWelcome" : "onboardingWelcome")}</p> : null}
          <p className="small">{t(FREE_MODE ? "freeBannerBody" : "inactiveBannerBody")}</p>
          <a className="btn btn-primary" href={FREE_MODE ? "#verification" : "#plan"}>
            {t(FREE_MODE ? "freeBannerCta" : "inactiveBannerCta")}
          </a>
        </div>
      )}

      <section className="card" id="plan">
        <div className="billing-head">
          <h2>{t(FREE_MODE ? "freePlanTitle" : "billing")}</h2>
          <Link to={`/doctors/${doctor.id}`} className="btn btn-secondary btn-small">
            {t("viewMyProfile")}
          </Link>
        </div>
        {FREE_MODE ? (
          <div className="billing-free" data-testid="free-plan-notice">
            <p>
              <strong>{t("freePlanNotice")}</strong>
            </p>
            <p className={publiclyVisible ? "billing-state-on" : "muted small"}>
              {publiclyVisible ? `✓ ${t("freePublicYes")}` : t("freePublicNo")}
            </p>
          </div>
        ) : (
        <div className="billing-states">
          <div className="billing-state billing-plan">
            <h3>{t("subscription")}</h3>
            {subState.kind === "active" ? (
              <>
                <p className="billing-state-on">
                  <strong>✓ {t("subscriptionActive")}</strong>
                  {planOnFile ? <span className="small">{` · ${planSummary(planOnFile)}`}</span> : null}
                  {subState.renewsAt ? (
                    <span className="muted small">
                      {" · "}
                      {fillTemplate(t("subscriptionRenewsOn"), {
                        date: formatRdDate(subState.renewsAt, lang),
                      })}
                    </span>
                  ) : null}
                </p>
                <p className="muted small">✓ {t("planIncludesVerification")}</p>
                <SubscriptionRenewalNotice state={subState} t={t} plan={planOnFile} />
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
                  {planOnFile ? <span className="small">{` · ${planSummary(planOnFile)}`}</span> : null}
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
              <form
                className="stack-form plan-chooser"
                onSubmit={(e) => {
                  e.preventDefault();
                  void runBilling("subscribe");
                }}
              >
                <p className="muted small">
                  <strong>{t(subscriptionStatusKey(subState))}</strong>
                </p>
                {subState.kind === "past_due" && billing?.paymentGraceUntil && publiclyVisible ? (
                  <StatusMessage kind="error">
                    {fillTemplate(t("pastDueGraceNotice"), {
                      date: formatRdDate(billing.paymentGraceUntil, lang),
                    })}
                  </StatusMessage>
                ) : subState.kind === "past_due" ? (
                  <StatusMessage kind="error">{t("pastDueInactiveNotice")}</StatusMessage>
                ) : (
                  <StatusMessage kind="error">{t("profileNotPublic")}</StatusMessage>
                )}
                <p className="muted small">{t("subscribeHint")}</p>
                <fieldset className="plan-options">
                  <legend>{t("planChooseTitle")}</legend>
                  {(["monthly", "yearly"] as const).map((p) => (
                    <label
                      key={p}
                      className={`plan-option${planChoice === p ? " is-selected" : ""}`}
                    >
                      <input
                        type="radio"
                        name="plan-interval"
                        value={p}
                        checked={planChoice === p}
                        onChange={() => setPlanChoice(p)}
                      />
                      <span className="plan-option-body">
                        <span className="plan-option-name">
                          {p === "yearly" ? t("planYearlyLabel") : t("planMonthlyLabel")}
                        </span>
                        <span className="plan-option-price">
                          {p === "yearly" ? t("planYearlyPrice") : t("planMonthlyPrice")}
                        </span>
                        {p === "yearly" ? (
                          <>
                            <span className="plan-option-badge">{t("planYearlySavings")}</span>
                            <span className="muted small">{t("planYearlyEquivalent")}</span>
                          </>
                        ) : null}
                      </span>
                    </label>
                  ))}
                </fieldset>
                <p className="plan-includes">✓ {t("planIncludesVerification")}</p>
                {verifyState.canPay ? (
                  <>
                    <p className="muted small">{t("planExequaturHint")}</p>
                    {exequaturFields("plan")}
                  </>
                ) : (
                  <p className="muted small">
                    {fillTemplate(t("planExequaturOnFile"), {
                      status:
                        verifyState.kind === "verified"
                          ? t("verificationVerified")
                          : t("verificationInReview"),
                    })}
                  </p>
                )}
                <SubscriptionRenewalNotice state={subState} t={t} plan={planChoice} />
                <button type="submit" className="btn btn-primary" disabled={billingBusy}>
                  {billingBusy
                    ? t("loading")
                    : planChoice === "yearly"
                      ? t("planPayYearly")
                      : t("planPayMonthly")}
                </button>
              </form>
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
                {!planActive ? <p className="muted small">{t("boostNeedsPlan")}</p> : null}
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={billingBusy || !planActive}
                  onClick={() => void runBilling("boost")}
                >
                  {billingBusy ? t("loading") : t("buyBoost")}
                </button>
              </>
            )}
          </div>
        </div>
        )}
        {billing?.mode === "fake" && !FREE_MODE && billing?.freeMode !== true ? (
          <p className="muted small">{t("billingTestModeNote")}</p>
        ) : null}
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
          <WhatsappFields value={whatsapp} onChange={setWhatsapp} />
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
                    const prepared = await prepareImageFile(file, 1600);
                    const dataBase64 = await fileToBase64(prepared, 1600);
                    const res = await api.uploadMyPhoto(token, {
                      mimeType: prepared.type || "image/jpeg",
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
                    const prepared = await prepareImageFile(file, 1600);
                    const dataBase64 = await fileToBase64(prepared, 1600);
                    const res = await api.uploadMyCover(token, {
                      mimeType: prepared.type || "image/jpeg",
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

      
      <section className="card" id="verification">
        <h2>{t("verifyLicense")}</h2>
        <p className="muted small">{t(FREE_MODE ? "freeExequaturFee" : "exequaturFee")}</p>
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
            {!FREE_MODE && <VerificationPaymentNotice state={verifyState} t={t} />}
            {!(doctor.exequaturNumber ?? "").trim() && (
              // Approved without an exequátur (admin "Sin exequátur"): adding the number
              // keeps the doctor verified and published; it unlocks Buscar Paciente.
              <form
                className="stack-form"
                data-testid="exequatur-add-verified"
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!token) return;
                  setVerifyBusy(true);
                  setVerifyErr(null);
                  setVerifyMsg(null);
                  try {
                    const res = await api.resubmitVerification(token, {
                      exequaturNumber: exequaturNumber.trim(),
                      specialtyId: exequaturSpecialtyId || doctor.specialtyId,
                    });
                    setDoctor((prev) =>
                      prev
                        ? {
                            ...prev,
                            verificationStatus: res.verificationStatus as DoctorSummary["verificationStatus"],
                            exequaturNumber: res.exequaturNumber ?? undefined,
                            exequaturSpecialtyId: res.exequaturSpecialtyId ?? undefined,
                          }
                        : prev
                    );
                    setVerifyMsg(t("exequaturAddedOk"));
                  } catch (err) {
                    handleBillingError(err, setVerifyErr);
                  } finally {
                    setVerifyBusy(false);
                  }
                }}
              >
                <StatusMessage kind="error">{t("exequaturMissingVerified")}</StatusMessage>
                {exequaturFields("add")}
                <button type="submit" className="btn btn-primary" disabled={verifyBusy}>
                  {verifyBusy ? t("loading") : t("exequaturAddSubmit")}
                </button>
              </form>
            )}
            {verifyMsg && <StatusMessage kind="success">{verifyMsg}</StatusMessage>}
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
              <div className="billing-state-review" data-testid="verification-rejected">
                <StatusMessage kind="error">{t("verificationRejectedTitle")}</StatusMessage>
                <p className="muted small">{t("verificationRejectedHint")}</p>
                <ul className="muted small">
                  {VERIFICATION_REJECTION_REASON_KEYS.map((k) => (
                    <li key={k}>{t(k)}</li>
                  ))}
                </ul>
              </div>
            )}
            {verifyState.kind === "expired" && (
              <StatusMessage kind="error">{t("verificationExpired")}</StatusMessage>
            )}
            {planActive || FREE_MODE ? (
              <form
                className="stack-form"
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!token) return;
                  setVerifyBusy(true);
                  setVerifyErr(null);
                  setVerifyMsg(null);
                  try {
                    const body = {
                      exequaturNumber: exequaturNumber.trim(),
                      specialtyId: exequaturSpecialtyId || doctor.specialtyId,
                    };
                    // Free plan on an API that predates FREE_MODE (no `freeMode` in its
                    // billing status): it only accepts the exequátur with a plan, and in
                    // fake billing the plan costs nothing — so send it that way.
                    if (FREE_MODE && !planActive && billing?.freeMode !== true && billing?.mode === "fake") {
                      const sub = await api.subscribe(token, { plan: "monthly", ...body });
                      if (sub.mode === "fake") {
                        setBilling(sub.status);
                        setDoctor((prev) =>
                          prev
                            ? {
                                ...prev,
                                subscriptionStatus: sub.status.subscriptionStatus as DoctorSummary["subscriptionStatus"],
                                verificationStatus: (sub.status.verificationStatus ?? "pending") as DoctorSummary["verificationStatus"],
                                exequaturNumber: body.exequaturNumber,
                                exequaturSpecialtyId: body.specialtyId ?? undefined,
                              }
                            : prev
                        );
                        setJustRegistered(false);
                        setVerifyMsg(t("verifyLicenseOk"));
                        return;
                      }
                    }
                    const res = await api.resubmitVerification(token, body);
                    setDoctor((prev) =>
                      prev
                        ? {
                            ...prev,
                            verificationStatus: res.verificationStatus as DoctorSummary["verificationStatus"],
                            exequaturNumber: res.exequaturNumber ?? undefined,
                            exequaturSpecialtyId: res.exequaturSpecialtyId ?? undefined,
                          }
                        : prev
                    );
                    setVerifyMsg(t("verifyLicenseOk"));
                  } catch (err) {
                    handleBillingError(err, setVerifyErr);
                  } finally {
                    setVerifyBusy(false);
                  }
                }}
              >
                {exequaturFields("verify")}
                <p className="muted small exequatur-disclaimer">{t("exequaturDisclaimer")}</p>
                {!FREE_MODE && <VerificationPaymentNotice state={verifyState} t={t} />}
                <button type="submit" className="btn btn-primary" disabled={verifyBusy}>
                  {verifyBusy ? t("loading") : t(verificationSubmitLabelKey(verifyState.kind))}
                </button>
              </form>
            ) : (
              <>
                <p className="muted small">{t("verificationNeedsPlan")}</p>
                <p className="muted small exequatur-disclaimer">{t("exequaturDisclaimer")}</p>
                <a className="btn btn-secondary" href="#plan">
                  {t("inactiveBannerCta")}
                </a>
              </>
            )}
          </>
        )}
        {verifyMsg && verifyState.kind === "pending" && (
          <StatusMessage kind="success">{verifyMsg}</StatusMessage>
        )}
        {verifyErr && <StatusMessage kind="error">{verifyErr}</StatusMessage>}
      </section>

<section className="card" id="doctor-schedule">
        <h2>{t("scheduleTitle")}</h2>
        {agendaMsg && <StatusMessage kind="success">{agendaMsg}</StatusMessage>}
        <ScheduleWeekGrid
          mode="edit"
          token={token}
          locations={locations}
          blocks={blocks ?? []}
          reloadKey={gridReloadKey}
          bookings={bookings ?? []}
          onCellAction={(cell) => {
            setAgendaMsg(null);
            setAgendaCell(cell);
          }}
          focusStart={focusBooking?.start ?? null}
          focusLocationId={focusBooking?.locationId ?? null}
          selectedKey={agendaCell?.start ?? (focusBooking ? new Date(focusBooking.start).toISOString() : null)}
        />
        {agendaCell && (
          <AgendaPanel
            token={token}
            cell={agendaCell}
            locations={locations}
            onClose={() => setAgendaCell(null)}
            onChanged={onAgendaChanged}
          />
        )}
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
            retryLabel={t("retry")}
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
                <ReviewTagList
                  tags={(r.tags ?? []).map((id) => ({ id }))}
                  labelFor={(id) => t(tagLabelKey(id))}
                />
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
          <BookingsTable
            bookings={bookings}
            cancelTargetId={cancelTargetId}
            cancelReason={cancelReason}
            cancelBusy={cancelBusy}
            onOpenCancel={openCancel}
            onCloseCancel={closeCancel}
            onCancelReasonChange={setCancelReason}
            onConfirmCancel={(b) => void confirmCancel(b)}
            onOpenInCalendar={openBookingInCalendar}
          />
        )}
      </section>
    </div>
  );
}
