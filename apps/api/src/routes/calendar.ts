/**
 * .ics calendar file for a booking.
 */
import { Router } from "express";
import { getPrimaryFrontendUrl } from "../config/origins";
import { consumeOAuthState } from "../data/calendarStore";
import { requireDoctorAuth } from "../middleware/auth";
import {
  buildConnectUrl,
  disconnectCalendar,
  exchangeCodeForTokens,
  fetchGoogleEmail,
  getDoctorCalendarStatus,
  hasCalendarScope,
  isGoogleConfigured,
  saveConnectionFromOAuth,
} from "../services/googleCalendar";
import { recordEvent } from "../observability/events";

/** Calendar routes. */
export const calendarRouter = Router();

/**
 * GET /doctors/me/calendar
 * { connected, email?, connectedAt? } — never includes refresh token.
 */
calendarRouter.get("/me/calendar", requireDoctorAuth, (req, res) => {
  const doctorId = req.auth!.sub;
  res.json(getDoctorCalendarStatus(doctorId));
});

/**
 * GET /doctors/me/calendar/connect
 * Returns { url } for Google OAuth (or fake connect redirect when USE_FAKE_DATA).
 */
calendarRouter.get("/me/calendar/connect", requireDoctorAuth, (req, res) => {
  const doctorId = req.auth!.sub;
  const result = buildConnectUrl(doctorId);
  if (!result.ok) {
    res.status(result.status).json({
      error: result.error,
      code: result.code,
    });
    return;
  }
  res.json({ url: result.url, fake: result.fake ?? false });
});

/**
 * DELETE /doctors/me/calendar
 * Disconnect / revoke.
 */
calendarRouter.delete("/me/calendar", requireDoctorAuth, async (req, res) => {
  const doctorId = req.auth!.sub;
  const status = await disconnectCalendar(doctorId);
  res.json(status);
});

/**
 * GET /auth/google/callback
 * Exchange code, save tokens (server-only), redirect to doctor area.
 * Mounted on auth router — no Bearer (state carries doctorId).
 */
export async function googleCalendarCallbackHandler(
  req: import("express").Request,
  res: import("express").Response
): Promise<void> {
  const frontend = getPrimaryFrontendUrl().replace(/\/$/, "");
  const failRedirect = `${frontend}/doctor?calendar=error`;

  const code = req.query.code ? String(req.query.code) : "";
  const state = req.query.state ? String(req.query.state) : "";
  const oauthError = req.query.error ? String(req.query.error) : "";

  if (oauthError) {
    res.redirect(`${failRedirect}&reason=${encodeURIComponent(oauthError)}`);
    return;
  }

  if (!code || !state) {
    res.redirect(`${failRedirect}&reason=missing_params`);
    return;
  }

  if (!isGoogleConfigured()) {
    res.redirect(`${failRedirect}&reason=not_configured`);
    return;
  }

  const consumed = consumeOAuthState(state);
  if (!consumed) {
    res.redirect(`${failRedirect}&reason=invalid_state`);
    return;
  }

  try {
    const tokens = await exchangeCodeForTokens(code);
    if (!hasCalendarScope(tokens.scope)) {
      // User unticked "See, edit… events" on Google's granular consent screen.
      res.redirect(`${failRedirect}&reason=scope_denied`);
      return;
    }
    if (!tokens.refreshToken) {
      // Google may omit refresh_token on re-consent; still require one for v1.
      res.redirect(`${failRedirect}&reason=no_refresh_token`);
      return;
    }
    const email = await fetchGoogleEmail(tokens.accessToken);
    saveConnectionFromOAuth(consumed.doctorId, tokens.refreshToken, email);
    recordEvent({
      type: "gcal.sync_ok",
      summary: "Google Calendar conectado",
      doctorId: consumed.doctorId,
      details: { step: "oauth_callback" },
    });
    res.redirect(`${frontend}/doctor?calendar=connected`);
  } catch (err) {
    const e = err as { code?: string; status?: number };
    recordEvent({
      type: "gcal.sync_failed",
      summary: "Falló la conexión de Google Calendar (el médico debe intentar de nuevo)",
      doctorId: consumed.doctorId,
      details: { step: "oauth_callback", code: e.code ?? null, httpStatus: e.status ?? null },
    });
    res.redirect(`${failRedirect}&reason=exchange_failed`);
  }
}
