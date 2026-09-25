/** Web mirror of @doctoresrd/shared locationLabels (keep in sync). */
/**
 * Display labels derived from consultorio (practice location) data.
 *
 * Doctors no longer have a standalone "Ciudad" field: the place shown to
 * patients comes from the consultorio(s) — its name, address and optional
 * city part. Every helper returns an empty string / undefined instead of a
 * dangling ", " or "—" when a part is missing.
 */

type LocationLike = {
  id?: string;
  name?: string | null;
  address?: string | null;
  city?: string | null;
};

function clean(v: string | null | undefined): string {
  return typeof v === "string" ? v.trim() : "";
}

/** "Av. Winston Churchill 1099, Santo Domingo" (city part only when present). */
export function locationAddressLine(loc: LocationLike): string {
  return [clean(loc.address), clean(loc.city)].filter(Boolean).join(", ");
}

/** "Clínica del Corazón — Santo Domingo" for selects; name alone without city. */
export function locationOptionLabel(loc: LocationLike): string {
  return [clean(loc.name), clean(loc.city)].filter(Boolean).join(" — ");
}

/**
 * Short place label for one consultorio: "Name · City", falling back to
 * "Name · Address" when the location has no city part.
 */
export function consultorioPlaceLabel(loc: LocationLike): string | undefined {
  const where = clean(loc.city) || clean(loc.address);
  const label = [clean(loc.name), where].filter(Boolean).join(" · ");
  return label || undefined;
}

/**
 * Doctor place label from consultorios: the preferred one (e.g. nearest to the
 * patient) when given, otherwise the primary (first) consultorio.
 * Returns undefined when the doctor has no consultorio.
 */
export function doctorLocationLabel(
  locations: readonly LocationLike[] | null | undefined,
  preferredLocationId?: string
): string | undefined {
  if (!locations || locations.length === 0) return undefined;
  const preferred =
    preferredLocationId !== undefined
      ? locations.find((l) => l.id === preferredLocationId)
      : undefined;
  for (const loc of preferred ? [preferred, ...locations] : locations) {
    const label = consultorioPlaceLabel(loc);
    if (label) return label;
  }
  return undefined;
}
