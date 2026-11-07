/** Shared generation fence for non-abortable work (e.g. geolocation). */
export function beginLatestRequest(generation: { current: number }): () => boolean {
  const own = ++generation.current;
  return () => own === generation.current;
}
