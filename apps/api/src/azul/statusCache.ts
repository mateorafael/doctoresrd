/** Per-process cache; every committed AZUL subscription write invalidates its owner. */
export const suspensionCache = new Map<string, { status: string; at: number }>();
export function clearSuspensionCache(doctorId?: string): void {
  if (doctorId) suspensionCache.delete(doctorId);
  else suspensionCache.clear();
}
