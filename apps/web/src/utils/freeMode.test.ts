import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { dict } from "../i18n/dict";
import { FREE_MODE, FREE_PLAN_NOTICE_ES, readFreeMode } from "./freeMode";

describe("free plan (hasta previo aviso)", () => {
  it("is on by default; VITE_FREE_MODE=false/0/off/no turns it off", () => {
    assert.equal(FREE_MODE, true);
    assert.equal(readFreeMode(undefined), true);
    assert.equal(readFreeMode(""), true);
    assert.equal(readFreeMode("true"), true);
    for (const v of ["false", "0", "OFF", "no"]) assert.equal(readFreeMode(v), false, v);
  });

  it("uses Rafael's exact copy and no prices in the free texts", () => {
    assert.equal(FREE_PLAN_NOTICE_ES, "Gratis para Doctores, Laboratorios y Farmacias hasta previo aviso.");
    assert.equal(dict.es.freePlanNotice, FREE_PLAN_NOTICE_ES);
    const freeKeys = Object.keys(dict.es).filter((k) => k.startsWith("free")) as Array<keyof typeof dict.es>;
    assert.ok(freeKeys.length >= 8);
    for (const k of freeKeys) {
      assert.doesNotMatch(String(dict.es[k]), /RD\$|pagar|pago/i, `es.${k}`);
      assert.doesNotMatch(String(dict.en[k]), /RD\$|\bpay\b|payment/i, `en.${k}`);
    }
  });
});
