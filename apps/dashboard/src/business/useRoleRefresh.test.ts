import type { Role } from "@rdvia/shared";
import { renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useRoleRefresh } from "./useRoleRefresh";

interface Roles {
  recorded: Role | null | undefined;
  claimed: Role | null;
}

/** Mount the hook with a `refreshRoles` spy: what the rest of the app can see is the calls to it, over time. */
function mount(initial: Roles, refreshRoles = vi.fn<() => Promise<void>>().mockResolvedValue(undefined)) {
  const hook = renderHook(
    (roles: Roles) => {
      useRoleRefresh(roles.recorded, roles.claimed, refreshRoles);
    },
    { initialProps: initial },
  );
  return { refreshRoles, ...hook };
}

const advance = (ms: number) => vi.advanceTimersByTimeAsync(ms);

describe("useRoleRefresh", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("asks for a new token at once when the members record says owner and the token says staff", async () => {
    const { refreshRoles } = mount({ recorded: "owner", claimed: "staff" });
    await advance(0);
    expect(refreshRoles).toHaveBeenCalledTimes(1);
  });

  it("does nothing while the record loads, when the roles agree, or when the token has no role", async () => {
    for (const roles of [
      { recorded: undefined, claimed: "staff" },
      { recorded: "owner", claimed: "owner" },
      { recorded: "owner", claimed: null },
    ] satisfies Roles[]) {
      const { refreshRoles, unmount } = mount(roles);
      await advance(60_000);
      expect(refreshRoles).not.toHaveBeenCalled();
      unmount();
    }
  });

  it("keeps asking with growing waits while the token still has the old role, then gives up", async () => {
    // The server sets the claim just after it commits the members record: the first token can still be stale.
    const { refreshRoles } = mount({ recorded: "owner", claimed: "staff" });
    await advance(0);
    expect(refreshRoles).toHaveBeenCalledTimes(1);

    await advance(999);
    expect(refreshRoles).toHaveBeenCalledTimes(1);
    await advance(1); // 1 s
    expect(refreshRoles).toHaveBeenCalledTimes(2);
    await advance(2_000);
    expect(refreshRoles).toHaveBeenCalledTimes(3);
    await advance(4_000);
    expect(refreshRoles).toHaveBeenCalledTimes(4);
    await advance(8_000);
    expect(refreshRoles).toHaveBeenCalledTimes(5);

    await advance(120_000); // bounded: no sixth attempt
    expect(refreshRoles).toHaveBeenCalledTimes(5);
  });

  it("stops asking as soon as the token has the new role", async () => {
    const { refreshRoles, rerender } = mount({ recorded: "owner", claimed: "staff" });
    await advance(0);
    expect(refreshRoles).toHaveBeenCalledTimes(1);

    rerender({ recorded: "owner", claimed: "owner" }); // the refreshed token arrived
    await advance(120_000);
    expect(refreshRoles).toHaveBeenCalledTimes(1);
  });

  it("asks for a new token when the member's record was deleted (the member was removed)", async () => {
    const { refreshRoles } = mount({ recorded: null, claimed: "staff" });
    await advance(0);
    expect(refreshRoles).toHaveBeenCalledTimes(1);
  });

  it("logs a failed refresh and tries again later", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const refreshRoles = vi
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue(undefined);
    mount({ recorded: "owner", claimed: "staff" }, refreshRoles);

    await advance(0);
    expect(refreshRoles).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledTimes(1);

    await advance(1_000);
    expect(refreshRoles).toHaveBeenCalledTimes(2);
  });

  it("tries at once when the connection comes back, and starts the waits again from there", async () => {
    const { refreshRoles } = mount({ recorded: "owner", claimed: "staff" });
    await advance(0);
    expect(refreshRoles).toHaveBeenCalledTimes(1);

    await advance(500);
    window.dispatchEvent(new Event("online"));
    await advance(0);
    expect(refreshRoles).toHaveBeenCalledTimes(2);

    // The attempt that was waiting (due at 1 s) no longer fires: the next one is 1 s after the new start.
    await advance(999);
    expect(refreshRoles).toHaveBeenCalledTimes(2);
    await advance(1);
    expect(refreshRoles).toHaveBeenCalledTimes(3);
  });

  it("stops everything when the app is left", async () => {
    const { refreshRoles, unmount } = mount({ recorded: "owner", claimed: "staff" });
    await advance(0);
    unmount();

    await advance(120_000);
    window.dispatchEvent(new Event("online"));
    await advance(120_000);
    expect(refreshRoles).toHaveBeenCalledTimes(1);
  });
});
