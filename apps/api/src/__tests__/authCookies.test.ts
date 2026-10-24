/** httpOnly cookie sessions: login sets the cookie, cookie auths, Bearer→cookie transition, CSRF, logout, revocation. */
import assert from "node:assert/strict";
import type { Server } from "node:http";
import { after, before, describe, it } from "node:test";
import { createApp } from "../app";
import { signToken } from "../middleware/auth";
import { parseCookies } from "../middleware/authCookies";
import { resetAllRateLimitsForTests } from "../services/rateLimit";

let server: Server;
let base = "";
const ORIGIN = "http://localhost:5173";

before(async () => {
  resetAllRateLimitsForTests();
  const app = createApp();
  server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("no address");
  base = `http://127.0.0.1:${addr.port}`;
});
after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

function cookieOf(res: Response, name: string): string | null {
  for (const c of res.headers.getSetCookie()) {
    if (c.startsWith(`${name}=`)) return c;
  }
  return null;
}

describe("auth cookies", () => {
  it("parseCookies", () => {
    assert.deepEqual(parseCookies("a=1; drd_session=x%20y"), { a: "1", drd_session: "x y" });
  });

  it("admin login sets httpOnly SameSite=Lax drd_admin; cookie authenticates; logout clears", async () => {
    const res = await fetch(`${base}/auth/admin/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: ORIGIN },
      body: JSON.stringify({ username: "admin", password: "ColegioDuarte1!" }),
    });
    assert.equal(res.status, 200);
    const c = cookieOf(res, "drd_admin");
    assert.ok(c, "cookie set");
    assert.match(c!, /HttpOnly/i);
    assert.match(c!, /SameSite=Lax/i);
    const pair = c!.split(";")[0]!;
    const list = await fetch(`${base}/admin/doctors`, { headers: { Cookie: pair } });
    assert.equal(list.status, 200);
    assert.equal(res.headers.get("access-control-allow-credentials"), "true");

    // CSRF: cookie-only cross-site POST is rejected; with the custom header ok.
    const cross = await fetch(`${base}/auth/logout`, { method: "POST", headers: { Cookie: pair, "Sec-Fetch-Site": "cross-site" } });
    assert.equal(cross.status, 403);
    assert.equal((await cross.json()).code, "CSRF_REJECTED");
    const evil = await fetch(`${base}/auth/logout`, { method: "POST", headers: { Cookie: pair, Origin: "https://evil.example" } });
    assert.equal(evil.status, 403);
    const same = await fetch(`${base}/admin/doctors`, { headers: { Cookie: pair, Origin: "https://evil.example" } });
    assert.equal(same.status, 200, "GET is not CSRF-checked (no side effects)");
    const out = await fetch(`${base}/auth/logout`, { method: "POST", headers: { Cookie: pair, "X-DRD-CSRF": "1" } });
    assert.equal(out.status, 200);
    assert.match(cookieOf(out, "drd_admin") ?? "", /Expires=Thu, 01 Jan 1970/);
  });

  it("transition: a valid Bearer token gets the matching cookie", async () => {
    const tok = signToken({ sub: "admin", role: "admin", email: "" });
    const res = await fetch(`${base}/admin/doctors`, { headers: { Authorization: `Bearer ${tok}` } });
    assert.equal(res.status, 200);
    assert.ok(cookieOf(res, "drd_admin")?.startsWith(`drd_admin=${tok}`));
    const bad = await fetch(`${base}/admin/doctors`, { headers: { Authorization: "Bearer nope" } });
    assert.equal(bad.status, 401);
    assert.equal(cookieOf(bad, "drd_admin"), null);
  });

  it("an invalid cookie is 401 (no session)", async () => {
    const res = await fetch(`${base}/admin/doctors`, { headers: { Cookie: "drd_admin=garbage" } });
    assert.equal(res.status, 401);
  });
});
