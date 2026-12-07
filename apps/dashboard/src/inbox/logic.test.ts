import { Timestamp } from "firebase/firestore";
import { describe, expect, it } from "vitest";
import { conversationTitle, formatDuration, replyState } from "./logic";

const H = 3_600_000;
const NOW = Date.UTC(2026, 11, 6, 12);

describe("inbox logic", () => {
  it("names a conversation by WhatsApp profile name, else number", () => {
    expect(conversationTitle({ profileName: "Sami", clientPhone: "+21620123456" })).toBe("Sami");
    expect(conversationTitle({ profileName: null, clientPhone: "+21620123456" })).toBe("+21620123456");
    expect(conversationTitle({ profileName: null, clientPhone: null })).toBeNull();
  });

  it("allows free replies only within 24 hours of the client's last message", () => {
    const last = Timestamp.fromMillis(NOW - 23 * H);
    expect(replyState({ clientPhone: "+21620123456", lastInboundAt: last }, NOW)).toEqual({
      kind: "open",
      closesAt: NOW + H,
    });
    expect(replyState({ clientPhone: "+21620123456", lastInboundAt: Timestamp.fromMillis(NOW - 25 * H) }, NOW)).toEqual(
      {
        kind: "closed",
      },
    );
    expect(replyState({ clientPhone: "+21620123456", lastInboundAt: null }, NOW)).toEqual({ kind: "closed" });
    expect(replyState({ clientPhone: null, lastInboundAt: last }, NOW)).toEqual({ kind: "noRecipient" });
  });

  it("formats call durations", () => {
    expect(formatDuration(0)).toBe("0:00");
    expect(formatDuration(65)).toBe("1:05");
    expect(formatDuration(899.6)).toBe("15:00");
    expect(formatDuration(3725)).toBe("1:02:05");
  });
});
