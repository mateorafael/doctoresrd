import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  countReviewTags,
  featuredReviewTags,
  sanitizeReviewTags,
} from "@doctoresrd/shared";
import {
  approvedReviews,
  getDoctor,
  nextId,
  recountApprovedRatings,
  reviews,
} from "../data/fake";
import express from "express";
import type { Server } from "node:http";
import { signToken } from "../middleware/auth";
import { reviewsRouter } from "../routes/reviews";
import { doctorsRouter } from "../routes/doctors";
import {
  doctorLoginIpHashes,
  hashClientIp,
  recordDoctorLoginIp,
  toPublicReview,
} from "../services/reviewSecurity";

describe("review moderation visibility", () => {
  it("public approvedReviews hides pending and rejected", () => {
    const publicDoc1 = approvedReviews("doc-1");
    assert.ok(publicDoc1.every((r) => r.status === "approved"));
    assert.ok(
      reviews.some((r) => r.doctorId === "doc-1" && r.status === "pending"),
      "seed should include pending reviews for doc-1"
    );
    assert.ok(
      reviews.some((r) => r.doctorId === "doc-1" && r.status === "rejected"),
      "seed should include a rejected review for doc-1"
    );
    assert.ok(
      !publicDoc1.some((r) => r.status === "pending" || r.status === "rejected")
    );
  });

  it("featured tags only count approved reviews", () => {
    const approved = approvedReviews("doc-1");
    const featured = featuredReviewTags(approved);
    assert.ok(featured.length >= 1);
    assert.ok(featured.every((t) => t.count >= 5));

    const pendingOnly = reviews.filter(
      (r) => r.doctorId === "doc-1" && r.status === "pending"
    );
    assert.ok(pendingOnly.length >= 1);
    const pendingCounts = countReviewTags(pendingOnly);
    const approvedCounts = countReviewTags(approved);
    for (const p of pendingCounts) {
      const a = approvedCounts.find((x) => x.id === p.id);
      assert.ok(
        !featured.some((f) => f.id === p.id && f.count === p.count && !a),
        "pending-only tags must not be featured"
      );
    }
  });

  it("accept publishes; decline stays hidden", () => {
    const doctorId = "doc-1";
    const pendingId = nextId("rev");
    reviews.push({
      id: pendingId,
      doctorId,
      comment: "Test pending for accept",
      patientDisplayName: "Test A.",
      createdAt: new Date().toISOString(),
      tags: sanitizeReviewTags(["amable"]),
      status: "pending",
    });

    assert.ok(!approvedReviews(doctorId).some((r) => r.id === pendingId));

    const toAccept = reviews.find((r) => r.id === pendingId)!;
    toAccept.status = "approved";
    recountApprovedRatings(doctorId);
    assert.ok(approvedReviews(doctorId).some((r) => r.id === pendingId));
    const doc = getDoctor(doctorId)!;
    assert.equal(doc.ratingsCount, approvedReviews(doctorId).length);

    const declineId = nextId("rev");
    reviews.push({
      id: declineId,
      doctorId,
      comment: "Test pending for decline",
      patientDisplayName: "Test D.",
      createdAt: new Date().toISOString(),
      tags: sanitizeReviewTags(["puntualidad"]),
      status: "pending",
    });
    const toDecline = reviews.find((r) => r.id === declineId)!;
    toDecline.status = "rejected";
    recountApprovedRatings(doctorId);
    assert.ok(!approvedReviews(doctorId).some((r) => r.id === declineId));
    assert.equal(toDecline.status, "rejected");
  });

  it("new review defaults conceptually to pending (not in public list)", () => {
    const doctorId = "doc-2";
    const before = approvedReviews(doctorId).length;
    const id = nextId("rev");
    reviews.push({
      id,
      doctorId,
      comment: "Brand new patient review",
      patientDisplayName: "Nuevo P.",
      createdAt: new Date().toISOString(),
      tags: ["recomendado"],
      status: "pending",
    });
    recountApprovedRatings(doctorId);
    assert.equal(approvedReviews(doctorId).length, before);
    assert.ok(!approvedReviews(doctorId).some((r) => r.id === id));
  });
});

async function withApp(
  mount: (app: express.Express) => void,
  run: (base: string) => Promise<void>
): Promise<void> {
  const app = express();
  // Same as createApp(): one trusted proxy, so X-Forwarded-For simulates client IPs.
  app.set("trust proxy", 1);
  app.use(express.json());
  mount(app);
  const server: Server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const addr = server.address();
  if (!addr || typeof addr === "string") {
    server.close();
    throw new Error("no address");
  }
  const base = `http://127.0.0.1:${addr.port}`;
  try {
    await run(base);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  }
}

describe("doctor cannot create reviews", () => {
  it("rejects POST /reviews with doctor JWT (403 DOCTOR_CANNOT_REVIEW)", async () => {
    const token = signToken({
      sub: "doc-1",
      role: "doctor",
      email: "maria.fernandez@example.com",
    });
    await withApp(
      (app) => {
        app.use("/reviews", reviewsRouter);
      },
      async (base) => {
        const res = await fetch(`${base}/reviews`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            doctorId: "doc-2",
            comment: "Intentando reseñar como médico",
            patientDisplayName: "Fake Patient",
          }),
        });
        assert.equal(res.status, 403);
        const body = (await res.json()) as { code?: string; error?: string };
        assert.equal(body.code, "DOCTOR_CANNOT_REVIEW");
        assert.ok(body.error && /médicos/i.test(body.error));
      }
    );
  });

  it("rejects anonymous POST /reviews (401 PATIENT_LOGIN_REQUIRED); existing anonymous reviews stay public", async () => {
    const legacyId = nextId("rev");
    reviews.push({
      id: legacyId,
      doctorId: "doc-1",
      comment: "Reseña anónima antigua",
      patientDisplayName: "Paciente Anon",
      createdAt: new Date().toISOString(),
      tags: ["amable"],
      status: "approved",
    });
    await withApp(
      (app) => {
        app.use("/reviews", reviewsRouter);
        app.use("/doctors", doctorsRouter);
      },
      async (base) => {
        const before = reviews.length;
        const res = await fetch(`${base}/reviews`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-Forwarded-For": "203.0.113.51" },
          body: JSON.stringify({ doctorId: "doc-1", comment: "Reseña anónima", patientDisplayName: "Anon", tags: ["amable"] }),
        });
        assert.equal(res.status, 401);
        const body = (await res.json()) as { code?: string; error?: string };
        assert.equal(body.code, "PATIENT_LOGIN_REQUIRED");
        assert.match(body.error ?? "", /Inicia sesión como paciente/);
        assert.equal(reviews.length, before);
        // A token for a patient that doesn't exist is refused too.
        const ghost = signToken({ sub: "pat-no-existe", role: "patient", email: "ghost@example.com" });
        const res2 = await fetch(`${base}/reviews`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${ghost}` },
          body: JSON.stringify({ doctorId: "doc-1", comment: "x", patientDisplayName: "x" }),
        });
        assert.equal(res2.status, 401);
        // The older anonymous review is still displayed.
        const pub = (await (await fetch(`${base}/doctors/doc-1/reviews`)).json()) as { id: string }[];
        assert.ok(pub.some((r) => r.id === legacyId));
      }
    );
    reviews.splice(reviews.findIndex((r) => r.id === legacyId), 1);
    recountApprovedRatings("doc-1");
  });

  it("allows a logged-in patient POST /reviews as pending without exposing IP", async () => {
    const token = signToken({ sub: "pat-1", role: "patient", email: "paciente@example.com" });
    await withApp(
      (app) => {
        app.use("/reviews", reviewsRouter);
      },
      async (base) => {
        const res = await fetch(`${base}/reviews`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
            "X-Forwarded-For": "203.0.113.50",
          },
          body: JSON.stringify({
            doctorId: "doc-1",
            comment: "Reseña de paciente de prueba",
            patientDisplayName: "Paciente P.",
            tags: ["amable"],
          }),
        });
        assert.equal(res.status, 201);
        const body = (await res.json()) as Record<string, unknown>;
        assert.equal(body.status, "pending");
        assert.equal(body.submitterIpHash, undefined);
        assert.equal(body.submitterFingerprint, undefined);
        assert.equal(body.patientId, undefined);
        const stored = reviews.find((r) => r.id === body.id);
        assert.ok(stored?.submitterIpHash);
        assert.equal(stored!.submitterIpHash, hashClientIp("203.0.113.50"));
        assert.equal(stored!.patientId, "pat-1");
      }
    );
  });
});

describe("self-review IP block on accept", () => {
  it("blocks accept when submitter IP matches accepting doctor request IP", async () => {
    const doctorId = "doc-1";
    const token = signToken({
      sub: doctorId,
      role: "doctor",
      email: "maria.fernandez@example.com",
    });
    const sharedIp = "198.51.100.77";
    const pendingId = nextId("rev");
    reviews.push({
      id: pendingId,
      doctorId,
      comment: "Auto-reseña sospechosa",
      patientDisplayName: "Yo Mismo",
      createdAt: new Date().toISOString(),
      tags: ["recomendado"],
      status: "pending",
      submitterIpHash: hashClientIp(sharedIp),
    });

    await withApp(
      (app) => {
        app.use("/doctors", doctorsRouter);
      },
      async (base) => {
        const res = await fetch(
          `${base}/doctors/me/reviews/${pendingId}/accept`,
          {
            method: "POST",
            headers: {
              Authorization: `Bearer ${token}`,
              "Content-Type": "application/json",
              "X-Forwarded-For": sharedIp,
            },
            body: "{}",
          }
        );
        assert.equal(res.status, 403);
        const body = (await res.json()) as {
          code?: string;
          review?: { status?: string; submitterIpHash?: string };
        };
        assert.equal(body.code, "SELF_REVIEW_BLOCKED");
        assert.equal(body.review?.status, "rejected");
        assert.equal(body.review?.submitterIpHash, undefined);
        const stored = reviews.find((r) => r.id === pendingId)!;
        assert.equal(stored.status, "rejected");
      }
    );
  });

  it("blocks accept when submitter IP matches recent doctor login IP", async () => {
    const doctorId = "doc-1";
    const token = signToken({
      sub: doctorId,
      role: "doctor",
      email: "maria.fernandez@example.com",
    });
    const loginIp = "203.0.113.200";
    doctorLoginIpHashes.delete(doctorId);
    recordDoctorLoginIp(doctorId, loginIp);

    const pendingId = nextId("rev");
    reviews.push({
      id: pendingId,
      doctorId,
      comment: "Escrita deslogueado desde la misma IP de login",
      patientDisplayName: "Alias",
      createdAt: new Date().toISOString(),
      tags: ["profesional"],
      status: "pending",
      submitterIpHash: hashClientIp(loginIp),
    });

    await withApp(
      (app) => {
        app.use("/doctors", doctorsRouter);
      },
      async (base) => {
        const res = await fetch(
          `${base}/doctors/me/reviews/${pendingId}/accept`,
          {
            method: "POST",
            headers: {
              Authorization: `Bearer ${token}`,
              "Content-Type": "application/json",
              // Different current IP — still blocked via login history
              "X-Forwarded-For": "203.0.113.9",
            },
            body: "{}",
          }
        );
        assert.equal(res.status, 403);
        const body = (await res.json()) as { code?: string };
        assert.equal(body.code, "SELF_REVIEW_BLOCKED");
      }
    );
  });

  it("toPublicReview strips IP fields", () => {
    const pub = toPublicReview({
      id: "x",
      status: "pending",
      submitterIpHash: "abc",
      submitterFingerprint: "fp",
      comment: "hi",
    });
    assert.equal((pub as { submitterIpHash?: string }).submitterIpHash, undefined);
    assert.equal(
      (pub as { submitterFingerprint?: string }).submitterFingerprint,
      undefined
    );
    assert.equal((pub as { comment?: string }).comment, "hi");
  });
});
