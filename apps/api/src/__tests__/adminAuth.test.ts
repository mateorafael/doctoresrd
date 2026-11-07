import assert from "node:assert/strict";
import { describe, it, after } from "node:test";
import {
  DEFAULT_ADMIN_PASSWORD,
  DEFAULT_ADMIN_USERNAME,
  createPasswordReset,
  getAdminPassword,
  getAdminUsername,
  updateDoctorEmail,
  validateAdminLogin,
  doctorCredentials,
} from "../data/authStore";
import { doctors, getDoctor, toSummary } from "../data/fake";
import { paymentEvents } from "../data/billingStore";
import { adminResolveVerification } from "../services/billing";

describe("admin env credentials", () => {
  const prevUser = process.env.ADMIN_USERNAME;
  const prevPass = process.env.ADMIN_PASSWORD;

  after(() => {
    if (prevUser === undefined) delete process.env.ADMIN_USERNAME;
    else process.env.ADMIN_USERNAME = prevUser;
    if (prevPass === undefined) delete process.env.ADMIN_PASSWORD;
    else process.env.ADMIN_PASSWORD = prevPass;
  });

  it("defaults match v1/fake username/password", () => {
    delete process.env.ADMIN_USERNAME;
    delete process.env.ADMIN_PASSWORD;
    assert.equal(getAdminUsername(), DEFAULT_ADMIN_USERNAME);
    assert.equal(getAdminPassword(), DEFAULT_ADMIN_PASSWORD);
    assert.equal(DEFAULT_ADMIN_USERNAME, "admin");
    assert.equal(DEFAULT_ADMIN_PASSWORD, "ColegioDuarte1!");
    assert.equal(validateAdminLogin("admin", "ColegioDuarte1!"), true);
    assert.equal(validateAdminLogin("admin", "wrong"), false);
    assert.equal(validateAdminLogin("nope", "ColegioDuarte1!"), false);
  });

  it("respects ADMIN_USERNAME / ADMIN_PASSWORD overrides", () => {
    process.env.ADMIN_USERNAME = "rail-admin";
    process.env.ADMIN_PASSWORD = "RailSecret99!";
    assert.equal(getAdminUsername(), "rail-admin");
    assert.equal(getAdminPassword(), "RailSecret99!");
    assert.equal(validateAdminLogin("rail-admin", "RailSecret99!"), true);
    assert.equal(validateAdminLogin("admin", "ColegioDuarte1!"), false);
  });

  it("username is case-insensitive (phone keyboards type 'Admin'); password stays exact", () => {
    delete process.env.ADMIN_USERNAME;
    delete process.env.ADMIN_PASSWORD;
    assert.equal(validateAdminLogin("Admin", "ColegioDuarte1!"), true);
    assert.equal(validateAdminLogin(" ADMIN ", "ColegioDuarte1!"), true);
    assert.equal(validateAdminLogin("Admin", "colegioduarte1!"), false);
    process.env.ADMIN_USERNAME = "Rail-Admin";
    process.env.ADMIN_PASSWORD = "RailSecret99!";
    assert.equal(validateAdminLogin("rail-admin", "RailSecret99!"), true);
    assert.equal(validateAdminLogin("rail-admin", "railsecret99!"), false);
  });
});

describe("admin verification resolve", () => {
  it("approve moves pending → verified", () => {
    const pending = doctors.find((d) => d.verificationStatus === "pending");
    assert.ok(pending, "seed should include a pending verification");
    const id = pending.id;
    const doc = adminResolveVerification(id, "approve");
    assert.equal(doc.verificationStatus, "verified");
    assert.ok(doc.licenseVerifiedUntil);
    doc.verificationStatus = "pending";
    doc.licenseVerifiedUntil = undefined;
  });

  it("resolved decisions cannot be approved/rejected again; manual no-exequátur review remains intentional", () => {
    const target = doctors.find((d) => d.id === "doc-3")!;
    const before = { status: target.verificationStatus, number: target.exequaturNumber, until: target.licenseVerifiedUntil };
    try {
      for (const status of ["verified", "rejected", "none"] as const) {
        target.verificationStatus = status;
        target.exequaturNumber = "999";
        const count = paymentEvents.length;
        for (const action of ["approve", "reject"] as const)
          assert.throws(() => adminResolveVerification(target.id, action), (e: { code?: string }) => e.code === "VERIFICATION_NOT_PENDING");
        assert.equal(target.verificationStatus, status);
        assert.equal(paymentEvents.length, count);
      }
      // PR #98 intentionally lets admins review the "Sin exequátur" queue.
      target.verificationStatus = "none";
      target.exequaturNumber = undefined;
      assert.equal(adminResolveVerification(target.id, "approve").verificationStatus, "verified");
    } finally {
      target.verificationStatus = before.status;
      target.exequaturNumber = before.number;
      target.licenseVerifiedUntil = before.until;
    }
  });

  it("reject sets rejected", () => {
    const target = doctors.find((d) => d.id === "doc-3")!;
    const prev = target.verificationStatus;
    target.verificationStatus = "pending";
    target.exequaturNumber = "999";
    const doc = adminResolveVerification("doc-3", "reject");
    assert.equal(doc.verificationStatus, "rejected");
    target.verificationStatus = prev;
    target.exequaturNumber = undefined;
  });
});

describe("admin email + password reset", () => {
  it("updateDoctorEmail enforces uniqueness", () => {
    const other = doctors.find((d) => d.email)?.email;
    assert.ok(other);
    assert.throws(
      () => updateDoctorEmail("doc-4", other!),
      (err: { code?: string }) => err.code === "EMAIL_TAKEN"
    );
    const target = doctors.find((d) => d.id === "doc-4")!;
    const prev = target.email;
    const updated = updateDoctorEmail("doc-4", "carlos.nuevo@example.com");
    assert.equal(updated.email, "carlos.nuevo@example.com");
    const cred = doctorCredentials.find((c) => c.doctorId === "doc-4");
    assert.equal(cred?.email, "carlos.nuevo@example.com");
    if (prev) updateDoctorEmail("doc-4", prev);
  });

  it("createPasswordReset returns resetUrl in fake mode", () => {
    const result = createPasswordReset("doc-1");
    assert.ok(result.resetUrl.includes("resetToken="));
    assert.ok(result.token.length >= 32);
    assert.ok(result.expiresAt);
  });

  it("toSummary exposes verification fields for admin table", () => {
    const s = toSummary(getDoctor("doc-2")!);
    assert.equal(s.verificationStatus, "pending");
    assert.ok(s.exequaturNumber);
  });
});
