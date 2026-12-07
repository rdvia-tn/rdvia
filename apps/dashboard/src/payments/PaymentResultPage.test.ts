import { describe, expect, it } from "vitest";
import { paymentOutcome } from "./PaymentResultPage";

describe("paymentOutcome", () => {
  it("maps the gateway return paths and nothing else", () => {
    expect(paymentOutcome("/paid")).toBe("paid");
    expect(paymentOutcome("/payment-failed")).toBe("failed");
    expect(paymentOutcome("/agenda")).toBeNull();
    expect(paymentOutcome("/paid/x")).toBeNull();
  });
});
