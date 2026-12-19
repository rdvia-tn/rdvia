import type { Role } from "@rdvia/shared";
import { useEffect } from "react";

/** Waits before each new attempt, in ms. The first attempt is immediate, so there are 5 attempts at most per change. */
export const REFRESH_RETRY_DELAYS_MS = [1_000, 2_000, 4_000, 8_000] as const;

/**
 * True when the members document and the token disagree about the user's role in the business.
 * `recorded` is undefined while the document loads (nothing to compare yet), null when it does not exist (the member
 * was removed), else the role it holds. `claimed` is the role in the token, null when it has none for this business.
 */
export function roleNeedsRefresh(recorded: Role | null | undefined, claimed: Role | null): boolean {
  if (recorded === undefined || claimed === null) return false;
  return recorded !== claimed;
}

/**
 * The role lives in the sign-in token (a custom claim), which refreshes by itself only about every hour. The server
 * commits the members document first and sets the claim right after, so a refresh asked for as soon as the document
 * changes can still return the old role. Keep asking, with growing waits, until the claim catches up (the effect then
 * re-runs with the new role and stops). A failed refresh is logged and retried, and the connection coming back
 * restarts the attempts at once.
 */
export function useRoleRefresh(
  recorded: Role | null | undefined,
  claimed: Role | null,
  refreshRoles: () => Promise<void>,
): void {
  useEffect(() => {
    if (!roleNeedsRefresh(recorded, claimed)) return;
    let run = 0; // a new run (connection back) makes the pending attempts of the old one stop
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;

    const attempt = (n: number, mine: number) => {
      void refreshRoles()
        .catch((err: unknown) => {
          console.warn("Could not refresh the sign-in token", err);
        })
        .then(() => {
          if (stopped || mine !== run) return;
          const wait = REFRESH_RETRY_DELAYS_MS[n];
          if (wait !== undefined) {
            timer = setTimeout(() => {
              attempt(n + 1, mine);
            }, wait);
          }
        });
    };
    const onOnline = () => {
      clearTimeout(timer);
      run += 1;
      attempt(0, run);
    };

    attempt(0, run);
    window.addEventListener("online", onOnline);
    return () => {
      stopped = true;
      clearTimeout(timer);
      window.removeEventListener("online", onOnline);
    };
  }, [recorded, claimed, refreshRoles]);
}
