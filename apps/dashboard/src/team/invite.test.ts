import { describe, expect, it } from "vitest";
import { inviteLink, parseInviteFragment } from "./invite";

const ref = { businessId: "biz_1", invitationId: "inv-2", token: "a".repeat(43) };

describe("invitation links", () => {
  it("round-trips through the URL fragment", () => {
    const link = inviteLink("https://rdvia.tn/app/", ref);
    expect(link.startsWith("https://rdvia.tn/app/join#")).toBe(true);
    expect(new URL(link).search).toBe("");
    expect(parseInviteFragment(new URL(link).hash)).toEqual(ref);
  });

  it("rejects incomplete or malformed fragments", () => {
    expect(parseInviteFragment("")).toBeNull();
    expect(parseInviteFragment("#b=biz&i=inv")).toBeNull();
    expect(parseInviteFragment(`#b=biz&i=inv&t=short`)).toBeNull();
    expect(parseInviteFragment(`#b=../x&i=inv&t=${"a".repeat(43)}`)).toBeNull();
  });
});
