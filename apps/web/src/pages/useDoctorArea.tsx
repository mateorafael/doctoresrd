/** Doctor portal state hook. Split out of DoctorAreaPage.tsx (pure refactor, no behavior change). */
import { whatsappDraftError, whatsappDraftFrom, type WhatsappDraft } from "../components/WhatsappFields";
import { useNavigate } from "react-router-dom";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { api, ApiError } from "../api/client";
import { setAdminToken } from "../auth/adminSession";
import { COOKIE_SESSION, rememberSubject, serverLogout } from "../auth/cookieSession";
import { DOCTOR_SUMMARY_KEY, DOCTOR_TOKEN_KEY, clearDoctorSession, notifyDoctorAuthChanged } from "../auth/doctorSession";
import { type AgendaCell } from "../components/ScheduleWeekGrid";
import { findBlockForCell } from "../utils/scheduleBlocks";
import { SLOT_MINUTES } from "../utils/scheduleGrid";
import { drDateKey, toDrWallClock } from "../utils/drTime";
import { isProfileUrlField, profileUrlDraftsFrom, profileUrlDraftsToSave, profileUrlErrorKey, type ProfileUrlDrafts, type ProfileUrlErrors } from "../utils/profileUrlDraft";
import { draftRowsToEducation, educationErrorMessage, educationToDraftRows, isEducationErrorCode, newEducationRow, type EducationDraftRow } from "../utils/educationDraft";
import { useI18n } from "../i18n/context";
import type { BillingStatus, CalendarStatus, Booking, DoctorSummary, Gender, PracticeLocation, Review, ScheduleBlock, SlotGenerateResult, Specialty } from "../types";
import { calendarErrorKey } from "../utils/calendarReason";
import { billingConflictKey, boostUiState, formatRdDate, msUntilBoostExpires, msUntilSubscriptionEnds, subscriptionUiState, verificationUiState } from "../utils/billingState";
import { sanitizeLanguageList } from "../utils/languagesCatalog";
import { adminLoginErrorMessage } from "../utils/adminLoginError";
import { useSignupPricing } from "../facturacion/SignupPlanStep";
import type { BillingInterval } from "../utils/business";
import { PLAN_AMOUNT_DOP, formatDop, type PlanInterval } from "../utils/planPricing";
import { cancelResultMessageKey, fillTemplate, refreshAfterCancel } from "../utils/bookingCancel";

/** Saved doctor session, if any. */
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

/** All state, effects and handlers of the doctor portal (moved out of DoctorAreaPage, unchanged). */
export function useDoctorArea() {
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
  const [regPlan, setRegPlan] = useState<BillingInterval>("monthly");
  const signupPricing = useSignupPricing();
  /** FREE_MODE apagado + pasarela activa (BILLING_MODE=handypay, o azul latente): tras crear la cuenta se muestra el checkout de inmediato. */
  const [startCheckout, setStartCheckout] = useState(false);

  const persist = (tok: string, doc: DoctorSummary) => {
    setToken(tok);
    setDoctor(doc);
    setName(doc.name);
    setUrlDrafts(profileUrlDraftsFrom(doc));
    setPhotoUrl(doc.photoUrl ?? "");
    setCoverUrl(doc.coverUrl ?? "");
    setGender(doc.gender ?? null);
    try {
      rememberSubject(tok);
      localStorage.setItem(DOCTOR_TOKEN_KEY, COOKIE_SESSION); // JWT is in the httpOnly cookie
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
    serverLogout("session");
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
      const res = await api.doctorRegister(email, password, regName, regPlan);
      if (!res.doctor) {
        setLoginError(t("errorGeneric"));
        return;
      }
      setJustRegistered(true);
      setStartCheckout(!signupPricing.freeMode && (signupPricing.billingMode === "handypay" || signupPricing.billingMode === "azul"));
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


  return { regPlan, setRegPlan, signupPricing, startCheckout, t, lang, navigate, stored, token, setToken, doctor, setDoctor, mode, setMode, forgot, setForgot, regAcceptTerms, setRegAcceptTerms, email, setEmail, password, setPassword, resetToken, resetPassword, setResetPassword, resetDone, setResetDone, regName, setRegName, loginBusy, setLoginBusy, loginError, setLoginError, name, setName, websiteUrl, setWebsiteUrl, publicationsUrl, setPublicationsUrl, instagramUrl, setInstagramUrl, urlErrors, setUrlErrors, whatsapp, setWhatsapp, setUrlDrafts, photoUrl, setPhotoUrl, coverUrl, setCoverUrl, locations, setLocations, showGenerateAdvanced, setShowGenerateAdvanced, bio, setBio, educationRows, setEducationRows, educationErrRow, setEducationErrRow, languages, setLanguages, gender, setGender, specialties, setSpecialties, specialtyId, setSpecialtyId, subspecialtyId, setSubspecialtyId, photoBusy, setPhotoBusy, coverBusy, setCoverBusy, profileMsg, setProfileMsg, profileErr, setProfileErr, profileBusy, setProfileBusy, bookings, setBookings, bookingsLoading, setBookingsLoading, bookingsError, setBookingsError, cancelTargetId, setCancelTargetId, cancelReason, setCancelReason, cancelBusy, setCancelBusy, cancelMsg, setCancelMsg, blocks, setBlocks, blocksLoading, setBlocksLoading, blocksError, setBlocksError, gridReloadKey, setGridReloadKey, agendaCell, setAgendaCell, agendaMsg, setAgendaMsg, focusBookingId, setFocusBookingId, pendingReviews, setPendingReviews, pendingLoading, setPendingLoading, pendingError, setPendingError, pendingMsg, setPendingMsg, pendingBusyId, setPendingBusyId, genResult, setGenResult, genBusy, setGenBusy, genError, setGenError, billing, setBilling, billingBusy, setBillingBusy, billingMsg, setBillingMsg, billingErr, setBillingErr, subCancelOpen, setSubCancelOpen, subChangeBusy, setSubChangeBusy, verifyBusy, setVerifyBusy, verifyMsg, setVerifyMsg, verifyErr, setVerifyErr, nowTick, setNowTick, calendarStatus, setCalendarStatus, calendarBusy, setCalendarBusy, calendarMsg, setCalendarMsg, calendarErr, setCalendarErr, exequaturNumber, setExequaturNumber, exequaturSpecialtyId, setExequaturSpecialtyId, planChoice, setPlanChoice, justRegistered, setJustRegistered, persist, logout, loadBookings, loadBlocks, focusBooking, openBookingInCalendar, scheduleReady, onAgendaChanged, openCancel, closeCancel, confirmCancel, loadPendingReviews, moderateReview, loadBilling, boostExpiryMs, boostExpiryAt, hasDoctor, subEndsMs, subEndsAt, handleBillingError, loadCalendar, onLogin, onResetPassword, onRegister, onSaveProfile, onGenerateSlots, runBilling, changeSubscription, onConnectCalendar, onDisconnectCalendar };
}

/** State and actions of the doctor area. */
export type DoctorArea = ReturnType<typeof useDoctorArea>;

/** Values derived once the doctor is logged in (token and doctor are non-null here). */
export function deriveDoctorAreaView(area: DoctorArea, token: string, doctor: DoctorSummary) {
  const { billing, exequaturNumber, exequaturSpecialtyId, lang, nowTick, setExequaturNumber, setExequaturSpecialtyId, specialties, t } = area;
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
  return { ...area, token, doctor, billingNow, subState, boostState, verifyState, planActive, planOnFile, publiclyVisible, planSummary, exequaturFields };
}

/** Values the doctor area sections render. */
export type DoctorAreaView = ReturnType<typeof deriveDoctorAreaView>;
