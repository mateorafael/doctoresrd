/**
 * Background hero video (bg-hero.mp4 ≈1.6 MB): only on wider screens and when the
 * browser hasn't asked to save data; otherwise the poster image is shown (QA I-13).
 */
export const HERO_VIDEO_MIN_WIDTH_QUERY = "(min-width: 768px)";
export const HERO_POSTER = "/bg-hero-poster.jpg";

type EnvLike = {
  matchMedia?: (q: string) => { matches: boolean };
  navigator?: { connection?: { saveData?: boolean } };
};

export function shouldLoadHeroVideo(env: EnvLike | undefined): boolean {
  if (!env || typeof env.matchMedia !== "function") return false;
  if (env.navigator?.connection?.saveData === true) return false;
  return env.matchMedia(HERO_VIDEO_MIN_WIDTH_QUERY).matches;
}
