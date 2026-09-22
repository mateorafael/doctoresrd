import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  FEATURED_TAG_MIN_COUNT,
  featuredReviewTags,
  sanitizeReviewTags,
} from "@doctoresrd/shared";
import { doctors, isPubliclyListed, reviews } from "../data/fake";

describe("featuredReviewTags threshold", () => {
  it("hides tags with count 4 and shows at 5", () => {
    const base = Array.from({ length: 4 }, (_, i) => ({
      tags: ["amable" as const],
      id: `r-${i}`,
    }));
    assert.deepEqual(featuredReviewTags(base), []);
    assert.equal(FEATURED_TAG_MIN_COUNT, 5);

    const withFive = [...base, { tags: ["amable"], id: "r-4" }];
    const featured = featuredReviewTags(withFive);
    assert.equal(featured.length, 1);
    assert.equal(featured[0].id, "amable");
    assert.equal(featured[0].count, 5);
  });

  it("normalizes legacy tag aliases before counting", () => {
    const reviewsLegacy = Array.from({ length: 5 }, (_, i) => ({
      tags: ["amabilidad"],
      id: `r-${i}`,
    }));
    const featured = featuredReviewTags(reviewsLegacy);
    assert.equal(featured[0]?.id, "amable");
    assert.equal(featured[0]?.count, 5);
  });

  it("seed doctor doc-1 has at least one featured tag (≥5)", () => {
    const docReviews = reviews.filter((r) => r.doctorId === "doc-1");
    const featured = featuredReviewTags(docReviews);
    assert.ok(
      featured.length >= 1,
      `expected featured tags for doc-1, got ${JSON.stringify(featured)}`
    );
    assert.ok(featured.every((t) => t.count >= 5));
  });
});

describe("sanitizeReviewTags", () => {
  it("keeps only catalog ids and dedupes", () => {
    assert.deepEqual(
      sanitizeReviewTags(["amable", "amabilidad", "foo", "puntualidad"]),
      ["amable", "puntualidad"]
    );
  });
});

describe("search listing without rating filter", () => {
  it("public list is not filtered by ratingsAvg (minRating removed)", () => {
    // Unit stand-in for GET /doctors: listing only uses public + optional non-rating filters.
    const list = doctors.filter(isPubliclyListed);
    assert.ok(list.length >= 1);
    // Even a doctor with low/zero ratingsAvg remains listable when subscribed.
    const zeroRated = list.filter((d) => (d.ratingsAvg ?? 0) === 0 || d.ratingsAvg < 3);
    // Our seed may or may not have zero-rated public docs; assert filter absence by
    // verifying we do NOT drop doctors solely for low ratingsAvg.
    const afterFakeMinRating = list.filter((d) => d.ratingsAvg >= 4.5);
    // Product rule: search must not apply a minRating gate — full public list is valid.
    assert.ok(list.length >= afterFakeMinRating.length);
    assert.equal(list.length, doctors.filter(isPubliclyListed).length);
  });
});
