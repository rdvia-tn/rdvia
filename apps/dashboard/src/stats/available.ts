/**
 * The statistics page runs on sample data until the backend `business.stats` command exists (issue #29). Made-up
 * numbers must never reach a real owner, so the page (route and menu entry) exists only where sample data is fine: a
 * dev build, or a build made on purpose with `VITE_STATS_SAMPLE=true` (a preview to show the design). Once the
 * command exists, this goes away with `SAMPLE_DATA`.
 */
export function statsAvailable(env: { DEV: boolean; VITE_STATS_SAMPLE?: string | undefined }): boolean {
  return env.DEV || env.VITE_STATS_SAMPLE === "true";
}

export const STATS_AVAILABLE = statsAvailable(import.meta.env);
