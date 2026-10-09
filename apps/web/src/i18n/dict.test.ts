import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { dict } from "./dict";

describe("admin password reset copy", () => {
  it("no 'fake'/'resetUrl' wording; says the link is emailed", () => {
    for (const lang of ["es", "en"] as const) {
      const d = dict[lang];
      for (const k of ["adminPasswordResetHint", "adminSendReset", "adminResetSent", "adminResetEmailed", "adminResetLinkLabel"] as const) {
        assert.ok(d[k], `${lang}.${k}`);
        assert.doesNotMatch(d[k], /fake|resetUrl/i, `${lang}.${k}`);
      }
      assert.match(d.adminResetEmailed, /\{email\}/);
    }
    assert.match(dict.es.adminPasswordResetHint, /Se enviará un enlace para restablecer la contraseña al correo del usuario/);
  });
});
