/**
 * Doctor area: profile, agenda, plan, verification, calendar.
 */
import { PaidBillingPanel } from "../facturacion/PaidBillingPanel";
import { SignupPlanStep } from "../facturacion/SignupPlanStep";
import { DoctorInstituciones } from "../instituciones/DoctorInstituciones";
import { WhatsappFields } from "../components/WhatsappFields";
import { FREE_MODE } from "../utils/freeMode";
import { api, ApiError } from "../api/client";
import { fileToBase64, prepareImageFile } from "../api/emr";
import { ReportProblemButton } from "../components/ReportProblem";
import { StatusMessage } from "../components/StatusMessage";
import { ForgotPasswordForm } from "../components/ForgotPasswordForm";
import { TermsCheckbox } from "../components/TermsCheckbox";
import { ScheduleWeekGrid } from "../components/ScheduleWeekGrid";
import { AgendaPanel } from "../components/AgendaPanel";
import { ScheduleBlocksPanel } from "../components/ScheduleBlocksPanel";
import { BookingsTable } from "../components/BookingsTable";
import { LocationsEditor } from "../components/LocationsEditor";
import { LanguagePicker } from "../components/LanguageCombobox";
import { EducationEditor } from "../components/EducationEditor";
import { ProfileUrlInput } from "../components/ProfileUrlInput";
import { formatDateTime } from "../utils/formatTime";
import { tagLabelKey } from "../utils/reviewTags";
import { ReviewTagList } from "../components/ReviewTag";
import { deriveDoctorAreaView, useDoctorArea } from "./useDoctorArea";
import { DoctorAreaPlanSection } from "./DoctorAreaPlanSection";
import { DoctorAreaCalendarSection } from "./DoctorAreaCalendarSection";
import { DoctorAreaVerificationSection } from "./DoctorAreaVerificationSection";

/** Doctor area page. */
export function DoctorAreaPage() {
  const area = useDoctorArea();
  const { regPlan, setRegPlan, signupPricing, startCheckout } = area;
  const { agendaCell, agendaMsg, bio, blocks, blocksError, blocksLoading, bookings, bookingsError, bookingsLoading, cancelBusy, cancelMsg, cancelReason, cancelTargetId, closeCancel, confirmCancel, coverBusy, coverUrl, doctor, educationErrRow, educationRows, email, focusBooking, forgot, genBusy, genError, genResult, gender, gridReloadKey, instagramUrl, justRegistered, lang, languages, loadBlocks, loadBookings, loadPendingReviews, locations, loginBusy, loginError, logout, mode, moderateReview, name, navigate, onAgendaChanged, onGenerateSlots, onLogin, onRegister, onResetPassword, onSaveProfile, openBookingInCalendar, openCancel, password, pendingBusyId, pendingError, pendingLoading, pendingMsg, pendingReviews, photoBusy, photoUrl, profileBusy, profileErr, profileMsg, publicationsUrl, regAcceptTerms, regName, resetDone, resetPassword, resetToken, setAgendaCell, setAgendaMsg, setBio, setCancelReason, setCoverBusy, setCoverUrl, setDoctor, setEducationErrRow, setEducationRows, setEmail, setForgot, setGender, setGridReloadKey, setInstagramUrl, setLanguages, setLocations, setLoginError, setMode, setName, setPassword, setPhotoBusy, setPhotoUrl, setProfileErr, setProfileMsg, setPublicationsUrl, setRegAcceptTerms, setRegName, setResetPassword, setShowGenerateAdvanced, setSpecialtyId, setSubspecialtyId, setUrlErrors, setWebsiteUrl, setWhatsapp, showGenerateAdvanced, specialties, specialtyId, subspecialtyId, t, token, urlErrors, websiteUrl, whatsapp } = area;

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
          {mode === "register" && <SignupPlanStep value={regPlan} onChange={setRegPlan} pricing={signupPricing} />}
          {mode === "register" && <TermsCheckbox kind="provider" checked={regAcceptTerms} onChange={setRegAcceptTerms} />}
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

  const view = deriveDoctorAreaView(area, token, doctor);
  const { publiclyVisible } = view;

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

      {startCheckout ? <PaidBillingPanel owner="doctor" initialInterval={regPlan} focus /> : null}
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

      <DoctorAreaPlanSection v={view} />
      <section className="card" id="desktop-app" data-testid="desktop-app-downloads">
        <div className="billing-head">
          <h2>{t("desktopAppTitle")}</h2>
        </div>
        <p>{t("desktopAppBody")}</p>
        <div className="row-actions" style={{ display: "flex", gap: "0.75rem", flexWrap: "wrap", alignItems: "center" }}>
          <img
            src="/desktop/ecf/icon.png"
            alt=""
            width={40}
            height={40}
            style={{ borderRadius: 10 }}
          />
          <a className="btn btn-primary" href="/desktop/ecf/DoctoresRD-Facturacion-mac-aarch64.dmg">
            {t("desktopAppDownloadMac")}
          </a>
          <a className="btn btn-secondary" href="/desktop/ecf/DoctoresRD-Facturacion-windows-x64-setup.exe">
            {t("desktopAppDownloadWindows")}
          </a>
        </div>
      </section>
      {startCheckout ? null : <PaidBillingPanel owner="doctor" />}

      <DoctorAreaCalendarSection v={view} />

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

      
      <DoctorAreaVerificationSection v={view} />
      <DoctorInstituciones />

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
