/** Formats a cédula while typing: keeps up to 11 digits as 000-0000000-0. */
export function formatCedulaTyping(raw: string): string {
  const d = String(raw).replace(/\D/g, "").slice(0, 11);
  if (d.length <= 3) return d;
  if (d.length <= 10) return `${d.slice(0, 3)}-${d.slice(3)}`;
  return `${d.slice(0, 3)}-${d.slice(3, 10)}-${d.slice(10)}`;
}

/** True when the value holds exactly 11 digits (and is not all zeros). */
export function isCompleteCedula(value: string): boolean {
  const d = String(value).replace(/\D/g, "");
  return d.length === 11 && !/^0{11}$/.test(d);
}
