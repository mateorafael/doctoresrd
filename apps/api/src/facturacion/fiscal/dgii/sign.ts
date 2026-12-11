/**
 * Fase 5B — firma XMLDSig enveloped según "Firmado de e-CF" (DGII):
 * Reference URI="", transform enveloped-signature, C14N 20010315, RSA-SHA256, digest SHA-256, X509Certificate en KeyInfo.
 * El certificado (.p12) y su clave vienen de env (DGII_CERT_PATH o DGII_CERT_B64, y DGII_CERT_PASSWORD). Nunca se registran.
 */
import { readFileSync } from "node:fs";
import forge from "node-forge";
import { SignedXml } from "xml-crypto";

/** Private key and certificate (PEM, plus base64 DER) used to sign e-CF XML. */
export type SigningKey = { keyPem: string; certPem: string; certB64: string };

/** Reads a .p12 certificate bundle with its password. */
export function loadP12(buf: Buffer, password: string): SigningKey {
  const p12 = forge.pkcs12.pkcs12FromAsn1(forge.asn1.fromDer(forge.util.createBuffer(buf.toString("binary"))), password);
  const key = (p12.getBags({ bagType: forge.pki.oids.pkcs8ShroudedKeyBag })[forge.pki.oids.pkcs8ShroudedKeyBag] ?? [])[0]?.key
    ?? (p12.getBags({ bagType: forge.pki.oids.keyBag })[forge.pki.oids.keyBag] ?? [])[0]?.key;
  const cert = (p12.getBags({ bagType: forge.pki.oids.certBag })[forge.pki.oids.certBag] ?? [])[0]?.cert;
  if (!key || !cert) throw new Error("DGII_CERT_INVALIDO");
  const certPem = forge.pki.certificateToPem(cert);
  return { keyPem: forge.pki.privateKeyToPem(key), certPem, certB64: certPem.replace(/-----[^-]+-----|\s/g, "") };
}

let cached: SigningKey | null = null;
/** Signing key from the environment (only on the doctor's own machine/desktop setup). */
export function signingKeyFromEnv(): SigningKey {
  if (cached) return cached;
  const path = process.env.DGII_CERT_PATH, pass = process.env.DGII_CERT_PASSWORD;
  // Cloudflare caps each secret at 5 KB: the base64 may be split into DGII_CERT_B64 + DGII_CERT_B64_2.
  const b64 = process.env.DGII_CERT_B64 ? process.env.DGII_CERT_B64 + (process.env.DGII_CERT_B64_2 ?? "") : undefined;
  if ((!path && !b64) || pass == null) throw new Error("DGII_CERT_SIN_CONFIGURAR");
  // DGII_CERT_B64 (el .p12 en base64) sirve en hosts sin archivos secretos; DGII_CERT_PATH tiene prioridad.
  cached = loadP12(path ? readFileSync(path) : Buffer.from(b64!, "base64"), pass);
  return cached;
}

/** Firma el documento completo (elemento raíz). Devuelve el XML firmado y el SignatureValue. */
export function signXml(xml: string, k: SigningKey): { xml: string; signatureValue: string } {
  const sig = new SignedXml({
    privateKey: k.keyPem,
    publicCert: k.certPem,
    signatureAlgorithm: "http://www.w3.org/2001/04/xmldsig-more#rsa-sha256",
    canonicalizationAlgorithm: "http://www.w3.org/TR/2001/REC-xml-c14n-20010315",
  });
  sig.addReference({
    xpath: "/*",
    transforms: ["http://www.w3.org/2000/09/xmldsig#enveloped-signature"],
    digestAlgorithm: "http://www.w3.org/2001/04/xmlenc#sha256",
    uri: "", isEmptyUri: true,
  });
  sig.getKeyInfoContent = () => `<X509Data><X509Certificate>${k.certB64}</X509Certificate></X509Data>`;
  sig.computeSignature(xml, { location: { reference: "/*", action: "append" } });
  const out = sig.getSignedXml();
  const signatureValue = /<SignatureValue>([^<]+)<\/SignatureValue>/.exec(out)?.[1]?.replace(/\s/g, "") ?? "";
  return { xml: out, signatureValue };
}

/** Verificación (pruebas y defensa): firma válida con el certificado embebido. */
export function verifyXml(xml: string, certPem: string): boolean {
  const sig = new SignedXml({ publicCert: certPem });
  const node = /<Signature[\s\S]*<\/Signature>/.exec(xml)?.[0];
  if (!node) return false;
  sig.loadSignature(node);
  try { return sig.checkSignature(xml); } catch { return false; }
}

/**
 * CodigoSeguridad: la DGII indica "los primeros 6 dígitos del hash generado en el SignatureValue".
 * Interpretación adoptada (ambigua en la norma; documentada en fase-5B.md): primeros 6 caracteres del SignatureValue.
 */
export function securityCode(signatureValue: string): string {
  return signatureValue.slice(0, 6);
}
