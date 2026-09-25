import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type Stripe from "stripe";
import {
  BOOST_CHECKOUT_SUBMIT_MESSAGE,
  buildBoostCheckoutParams,
  buildSubscribeCheckoutParams,
  SUBSCRIBE_CHECKOUT_SUBMIT_MESSAGE,
} from "../services/billing";

/** custom_text.submit is "Emptyable" ("" / null clear it), so narrow before reading. */
function submitMessage(params: Stripe.Checkout.SessionCreateParams): string | undefined {
  const submit = params.custom_text?.submit;
  return submit ? submit.message : undefined;
}

const input = {
  priceId: "price_123",
  successUrl: "https://example.com/doctor?billing=success",
  cancelUrl: "https://example.com/doctor?billing=cancel",
  doctorId: "doc-1",
  email: "doc@example.com",
};

describe("Stripe Checkout tells the doctor how each payment renews (item 7)", () => {
  it("subscription Checkout says it is charged every month until cancelled", () => {
    const params = buildSubscribeCheckoutParams(input);
    assert.equal(params.mode, "subscription");
    assert.equal(submitMessage(params), SUBSCRIBE_CHECKOUT_SUBMIT_MESSAGE);
    assert.match(
      SUBSCRIBE_CHECKOUT_SUBMIT_MESSAGE,
      /Plan mensual de RD\$500: se renueva automáticamente cada mes hasta que lo canceles\./
    );
    assert.match(SUBSCRIBE_CHECKOUT_SUBMIT_MESSAGE, /Incluye la verificación de tu exequátur/);
    assert.match(SUBSCRIBE_CHECKOUT_SUBMIT_MESSAGE, /renews automatically every month until you cancel/);
    // Stripe caps custom_text messages at 1200 characters.
    assert.ok(SUBSCRIBE_CHECKOUT_SUBMIT_MESSAGE.length <= 1200);
  });

  it("yearly plan Checkout says it renews every year (RD$5,400)", () => {
    const params = buildSubscribeCheckoutParams({ ...input, plan: "yearly" });
    assert.equal(params.mode, "subscription");
    const msg = submitMessage(params) ?? "";
    assert.match(msg, /Plan anual de RD\$5,400: se renueva automáticamente cada año hasta que lo canceles\./);
    assert.match(msg, /renews automatically every year/);
    assert.ok(msg.length <= 1200);
    assert.deepEqual(params.metadata, { doctorId: "doc-1", kind: "subscribe", plan: "yearly" });
    assert.deepEqual(params.subscription_data, { metadata: { doctorId: "doc-1", plan: "yearly" } });
  });

  it("subscription Checkout keeps its metadata (plan + exequátur for the verification)", () => {
    const params = buildSubscribeCheckoutParams({
      ...input,
      exequatur: { exequaturNumber: "123", specialtyId: "spec-cardiology" },
    });
    assert.deepEqual(params.line_items, [{ price: "price_123", quantity: 1 }]);
    assert.equal(params.client_reference_id, "doc-1");
    assert.equal(params.customer_email, "doc@example.com");
    assert.deepEqual(params.metadata, {
      doctorId: "doc-1",
      kind: "subscribe",
      plan: "monthly",
      exequaturNumber: "123",
      exequaturSpecialtyId: "spec-cardiology",
    });
    assert.deepEqual(params.subscription_data, { metadata: { doctorId: "doc-1", plan: "monthly" } });
    assert.equal(params.success_url, input.successUrl);
    assert.equal(params.cancel_url, input.cancelUrl);
  });

  it("boost Checkout is a one-time payment that does not renew", () => {
    const params = buildBoostCheckoutParams(input);
    assert.equal(params.mode, "payment");
    assert.equal(submitMessage(params), BOOST_CHECKOUT_SUBMIT_MESSAGE);
    assert.match(BOOST_CHECKOUT_SUBMIT_MESSAGE, /Pago único de RD\$500, no se renueva/);
    assert.match(BOOST_CHECKOUT_SUBMIT_MESSAGE, /3 días \(72 horas\)/);
    assert.match(BOOST_CHECKOUT_SUBMIT_MESSAGE, /One-time payment of RD\$500, does not renew/);
    assert.doesNotMatch(BOOST_CHECKOUT_SUBMIT_MESSAGE, /cada mes|every month/);
    assert.deepEqual(params.metadata, { doctorId: "doc-1", kind: "boost" });
    assert.ok(BOOST_CHECKOUT_SUBMIT_MESSAGE.length <= 1200);
  });
});
