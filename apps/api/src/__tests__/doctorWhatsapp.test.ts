/**
 * Doctor WhatsApp: normalization (DR / international), optional + public flag,
 * never public unless ticked (profile, search list, JSON), admin detail + edit (audited, masked).
 */
import assert from "node:assert/strict";
import type { Server } from "node:http";
import { after, before, beforeEach, describe, it } from "node:test";
import { formatWhatsappDisplay, normalizeWhatsapp, toPublicDoctor, whatsappLink, whatsappMessage } from "@doctoresrd/shared";
import { createApp } from "../app";
import { signToken } from "../middleware/auth";
import { getDoctor } from "../data/fake";
import { MemoryAccessLogRepository, resetAccessLogForTests } from "../data/accessLog";
import { resetAllRateLimitsForTests } from "../services/rateLimit";

const admin = signToken({ sub: "admin", role: "admin", email: "admin" });
const doctor = signToken({ sub: "doc-1", role: "doctor", email: "doc-1@example.com" });
let server: Server;
let base = "";
let log: MemoryAccessLogRepository;

async function call(path: string, init: { method?: string; token?: string | null; json?: unknown } = {}) {
  const res = await fetch(`${base}${path}`, {
    method: init.method ?? (init.json !== undefined ? "POST" : "GET"),
    headers: {
      ...(init.json !== undefined ? { "content-type": "application/json" } : {}),
      ...(init.token ? { authorization: `Bearer ${init.token}` } : {}),
    },
    body: init.json !== undefined ? JSON.stringify(init.json) : undefined,
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null, text };
}

before(async () => {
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
beforeEach(() => {
  resetAllRateLimitsForTests();
  log = resetAccessLogForTests() as MemoryAccessLogRepository;
  const d = getDoctor("doc-1")!;
  d.whatsappNumber = undefined;
  d.whatsappPublic = undefined;
});

const save = (json: Record<string, unknown>, token: string | null = doctor) => call("/doctors/me/profile", { token, json });

describe("normalizeWhatsapp", () => {
  const ok: [unknown, string | undefined][] = [
    ["809 555 1234", "18095551234"],
    ["(809) 555-1234", "18095551234"],
    ["829.555.1234", "18295551234"],
    ["849-555-1234", "18495551234"],
    ["1 809 555 1234", "18095551234"],
    ["18095551234", "18095551234"],
    ["+1 (829) 555-1234", "18295551234"],
    ["+18495551234", "18495551234"],
    ["+34 612 345 678", "34612345678"],
    ["0034612345678", "34612345678"],
    ["+52 55 1234 5678", "525512345678"],
    ["+1 212 555 0100", "12125550100"],
    ["  +44 7911 123456 ", "447911123456"],
    ["", undefined],
    ["   ", undefined],
    [null, undefined],
    [undefined, undefined],
  ];
  for (const [input, out] of ok) {
    it(`accepts ${JSON.stringify(input)} → ${out}`, () => assert.deepEqual(normalizeWhatsapp(input), { ok: true, value: out }));
  }
  const bad: unknown[] = [
    "555 1234", // too short, no area code
    "8095551234x",
    "abc",
    "809 555 123", // 9 digits
    "809 555 12345", // 11 digits not starting with 1
    "2125550100", // 10 digits, not DR, no + → we never guess a country
    "+1 809 555 123", // NANP must be 11 digits
    "+0 809 555 1234",
    "+1 009 555 1234", // area code can't start with 0/1
    "+1 119 555 1234",
    "+12345",
    "+1234567890123456", // > 15 digits
    "00",
    "+",
    "++18095551234",
    "809-555-1234 ext 2",
    12345,
    {},
    "x".repeat(40),
    "<script>",
  ];
  for (const input of bad) {
    it(`rejects ${JSON.stringify(input)}`, () => assert.deepEqual(normalizeWhatsapp(input), { ok: false, code: "INVALID_WHATSAPP" }));
  }
  it("display + link", () => {
    assert.equal(formatWhatsappDisplay("18095551234"), "+1 809 555 1234");
    assert.equal(formatWhatsappDisplay("34612345678"), "+34612345678");
    assert.equal(whatsappLink(null), null);
    assert.equal(whatsappLink("abc"), null);
    const link = whatsappLink("18095551234", "Dra. María Fernández")!;
    assert.match(link, /^https:\/\/wa\.me\/18095551234\?text=/);
    assert.ok(decodeURIComponent(link.split("text=")[1]!).includes("DoctoresRD"));
    assert.ok(whatsappMessage("Dra. María").includes("Dra. María"));
    assert.ok(!whatsappMessage().includes("undefined"));
  });
});

describe("toPublicDoctor: WhatsApp only when public", () => {
  it("strips the number unless the flag is true, and always strips the flag", () => {
    assert.deepEqual(toPublicDoctor({ whatsappNumber: "18095551234", whatsappPublic: false } as never), {});
    assert.deepEqual(toPublicDoctor({ whatsappNumber: "18095551234" } as never), {});
    assert.deepEqual(toPublicDoctor({ whatsappNumber: "", whatsappPublic: true } as never), {});
    assert.deepEqual(toPublicDoctor({ whatsappNumber: "18095551234", whatsappPublic: true } as never), { whatsappNumber: "18095551234" });
  });
});

describe("doctor profile API", () => {
  it("saves a normalized number, private by default; /me shows it, the public profile and list don't", async () => {
    const r = await save({ whatsappNumber: "(809) 555-1234" });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.whatsappNumber, "18095551234");
    assert.equal(r.body.whatsappPublic, false);
    const me = await call("/doctors/me", { token: doctor });
    assert.equal(me.body.whatsappNumber, "18095551234");
    const pub = await call("/doctors/doc-1");
    assert.equal(pub.status, 200);
    assert.ok(!pub.text.includes("18095551234"), "private number never in the public profile");
    assert.equal(pub.body.whatsappNumber, undefined);
    assert.equal(pub.body.whatsappPublic, undefined);
    const list = await call("/doctors");
    assert.ok(!list.text.includes("18095551234"));
    assert.ok(!list.text.includes("whatsapp"));
  });

  it("public when ticked: shown in the profile only (never in the search list); unticking hides it again", async () => {
    let r = await save({ whatsappNumber: "+1 829 555 1234", whatsappPublic: true });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.whatsappPublic, true);
    const pub = await call("/doctors/doc-1");
    assert.equal(pub.body.whatsappNumber, "18295551234");
    assert.equal(pub.body.whatsappPublic, undefined, "the flag itself stays private");
    const list = await call("/doctors");
    assert.ok(!list.text.includes("18295551234"), "search cards never carry the number");
    r = await save({ whatsappPublic: false });
    assert.equal(r.body.whatsappNumber, "18295551234", "number kept");
    assert.equal((await call("/doctors/doc-1")).body.whatsappNumber, undefined);
    // Other profile saves don't touch it.
    r = await save({ bio: "Hola" });
    assert.equal(r.body.whatsappNumber, "18295551234");
    assert.equal(r.body.whatsappPublic, false);
  });

  it("clearing the number also unpublishes it; public needs a number", async () => {
    await save({ whatsappNumber: "809 555 1234", whatsappPublic: true });
    const cleared = await save({ whatsappNumber: "" });
    assert.equal(cleared.status, 200);
    assert.equal(cleared.body.whatsappNumber, undefined);
    assert.equal(cleared.body.whatsappPublic, false);
    assert.equal((await call("/doctors/doc-1")).body.whatsappNumber, undefined);
    const need = await save({ whatsappPublic: true });
    assert.equal(need.status, 400);
    assert.equal(need.body.code, "WHATSAPP_REQUIRED");
    assert.equal(getDoctor("doc-1")!.whatsappPublic ?? false, false);
  });

  it("validates: invalid numbers and flags are 400 and change nothing", async () => {
    await save({ whatsappNumber: "809 555 1234" });
    for (const bad of ["12345", "2125550100", "abc", "+1 809 555"]) {
      const r = await save({ whatsappNumber: bad, bio: "no debe guardarse" });
      assert.equal(r.status, 400, bad);
      assert.equal(r.body.code, "INVALID_WHATSAPP");
      assert.equal(r.body.field, "whatsappNumber");
    }
    assert.notEqual(getDoctor("doc-1")!.bio, "no debe guardarse");
    assert.equal(getDoctor("doc-1")!.whatsappNumber, "18095551234");
    const flag = await save({ whatsappPublic: "yes" });
    assert.equal(flag.status, 400);
    assert.equal(flag.body.code, "INVALID_WHATSAPP_PUBLIC");
    assert.equal((await save({ whatsappNumber: "809 555 1234" }, null)).status, 401);
  });

  it("legacy key `whatsapp` is accepted too", async () => {
    const r = await save({ whatsapp: "849 555 1234" });
    assert.equal(r.body.whatsappNumber, "18495551234");
  });
});

describe("admin Usuarios: doctor WhatsApp", () => {
  it("detail shows it; admin can edit number + public flag; audit rows are masked; invalid is rejected", async () => {
    const d = getDoctor("doc-1")!;
    d.whatsappNumber = "18095551234";
    d.whatsappPublic = false;
    const detail = await call("/admin/users/doctor/doc-1", { token: admin });
    assert.equal(detail.status, 200, detail.text);
    assert.equal(detail.body.whatsapp, "18095551234");
    assert.equal(detail.body.whatsappPublic, false);
    assert.ok(detail.body.editable.includes("whatsapp") && detail.body.editable.includes("whatsappPublic"));

    const bad = await call("/admin/users/doctor/doc-1", { method: "PATCH", token: admin, json: { whatsapp: "12345" } });
    assert.equal(bad.status, 400);
    assert.equal(bad.body.code, "INVALID_WHATSAPP");

    const r = await call("/admin/users/doctor/doc-1", { method: "PATCH", token: admin, json: { whatsapp: "+1 829 555 9876", whatsappPublic: true } });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.body.whatsapp, "18295559876");
    assert.equal(r.body.whatsappPublic, true);
    assert.equal((await call("/doctors/doc-1")).body.whatsappNumber, "18295559876");
    const row = log.all().filter((x) => x.action === "admin.user_edit").at(-1)!;
    assert.match(row.entity ?? "", /whatsapp: …1234 → …9876/);
    assert.match(row.entity ?? "", /whatsappPublic: privado → público/);
    assert.ok(!(row.entity ?? "").includes("1829555"), "full number never in the audit log");

    const off = await call("/admin/users/doctor/doc-1", { method: "PATCH", token: admin, json: { whatsapp: "" } });
    assert.equal(off.body.whatsapp, null);
    assert.equal(off.body.whatsappPublic, false);
    assert.equal((await call("/doctors/doc-1")).body.whatsappNumber, undefined);
  });

  it("not editable for other user types; non-admins refused", async () => {
    const r = await call("/admin/users/patient/pat-1", { method: "PATCH", token: admin, json: { whatsapp: "809 555 1234" } });
    assert.equal(r.status, 400);
    assert.equal(r.body.code, "FIELD_NOT_EDITABLE");
    assert.equal((await call("/admin/users/doctor/doc-1", { method: "PATCH", token: doctor, json: { whatsapp: "809 555 1234" } })).status, 403);
  });
});
