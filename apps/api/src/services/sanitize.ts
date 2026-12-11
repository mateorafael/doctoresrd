/**
 * Small input-sanitizing helpers shared by the Auxiliares and Instituciones
 * modules (and anyone else that accepts short free-text fields).
 */

/**
 * Cleans a short single-line text field: strips ASCII control characters and
 * angle brackets (so nothing can smuggle markup or terminal escapes into logs,
 * emails or PDFs), collapses whitespace and trims.
 *
 * @returns the cleaned text, or `null` when the input is not a string, is empty
 *   after cleaning, or is longer than `max` characters.
 */
export function cleanText(v: unknown, max: number): string | null {
  if (typeof v !== "string") return null;
  // Control characters are exactly what we want to remove here.
  // eslint-disable-next-line no-control-regex
  const s = v.replace(/[\u0000-\u001f\u007f<>]/g, "").replace(/\s+/g, " ").trim();
  return s && s.length <= max ? s : null;
}
