/**
 * Path the app is served under, without the trailing slash: "/app" (vite.config.ts `base`, ADR-0018). The landing
 * page owns the rest of the site.
 */
export const basePath = import.meta.env.BASE_URL.replace(/\/$/, "");

/** Absolute URL of the app's root on this origin, with a trailing slash: "https://<host>/app/". */
export function appUrl(origin: string): string {
  return `${origin}${basePath}/`;
}
