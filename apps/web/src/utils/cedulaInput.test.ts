import { test } from "node:test";
import assert from "node:assert/strict";
import { formatCedulaTyping, isCompleteCedula } from "./cedulaInput";

test("formats cédula while typing", () => {
  assert.equal(formatCedulaTyping("001"), "001");
  assert.equal(formatCedulaTyping("0011"), "001-1");
  assert.equal(formatCedulaTyping("0011234567"), "001-1234567");
  assert.equal(formatCedulaTyping("00112345678"), "001-1234567-8");
  assert.equal(formatCedulaTyping("001-1234567-89999"), "001-1234567-8");
  assert.equal(formatCedulaTyping("abc"), "");
});

test("validates 11 digits", () => {
  assert.equal(isCompleteCedula("001-1234567-8"), true);
  assert.equal(isCompleteCedula("001-1234567"), false);
  assert.equal(isCompleteCedula("000-0000000-0"), false);
});
