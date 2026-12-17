import { describe, expect, it } from "vitest";
import { paymentOutcome } from "./PaymentResultPage";

describe("paymentOutcome", () => {
  it("maps the gateway return paths under the app's base and nothing else", () => {
    expect(paymentOutcome("/app/paid", "/app")).toBe("paid");
    expect(paymentOutcome("/app/payment-failed", "/app")).toBe("failed");
    expect(paymentOutcome("/app/agenda", "/app")).toBeNull();
    expect(paymentOutcome("/app/paid/x", "/app")).toBeNull();
    expect(paymentOutcome("/paid", "/app")).toBeNull();
  });

  it("works for an app served at the root", () => {
    expect(paymentOutcome("/paid", "")).toBe("paid");
    expect(paymentOutcome("/payment-failed", "")).toBe("failed");
  });
});
