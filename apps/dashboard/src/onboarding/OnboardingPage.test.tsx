import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { OnboardingPage } from "./OnboardingPage";

interface Item {
  id: string;
  active: boolean;
  serviceIds?: string[];
}
interface FakeBusiness {
  businessId: string | null;
  services: Item[];
  staff: Item[];
}
const business = vi.hoisted((): FakeBusiness => ({ businessId: "b1", services: [], staff: [] }));

vi.mock("../business/BusinessProvider", () => ({
  useBusiness: () => business,
  useLoadedBusiness: () => business,
}));
vi.mock("../auth/AuthProvider", () => ({
  useAuth: () => ({ state: { status: "signedIn", user: { uid: "u1" }, platformAdmin: false }, signOut: vi.fn() }),
}));
vi.mock("../settings/ServicesEditor", () => ({ ServicesEditor: () => <p>services editor</p> }));
vi.mock("../settings/StaffEditor", () => ({ StaffEditor: () => <p>staff editor</p> }));
vi.mock("../settings/HoursForm", () => ({ HoursForm: () => <p>hours form</p> }));
vi.mock("./ProfileForm", () => ({ ProfileForm: () => <p>profile form</p> }));

const page = (url: string) => (
  <MemoryRouter initialEntries={[url]}>
    <OnboardingPage />
  </MemoryRouter>
);

describe("OnboardingPage", () => {
  beforeEach(() => {
    business.businessId = "b1";
    business.services = [];
    business.staff = [];
  });

  it("opens on the first step still to do when the URL names none", () => {
    business.services = [{ id: "s1", active: true }];
    render(page("/onboarding"));
    expect(screen.getByText("staff editor")).toBeInTheDocument();
    expect(screen.getByText("Step 3 of 4")).toBeInTheDocument();
  });

  it("stays on the step it opened when the first service is saved: Next moves on, not the save", () => {
    const view = render(page("/onboarding"));
    expect(screen.getByText("services editor")).toBeInTheDocument();
    business.services = [{ id: "s1", active: true }];
    view.rerender(page("/onboarding"));
    expect(screen.getByText("services editor")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Next" })).toBeEnabled();
  });

  it("follows the step named in the URL", () => {
    business.services = [{ id: "s1", active: true }];
    business.staff = [{ id: "m1", active: true, serviceIds: ["s1"] }];
    render(page("/onboarding?step=services"));
    expect(screen.getByText("services editor")).toBeInTheDocument();
  });

  it("starts with the business profile when there is no business yet", () => {
    business.businessId = null;
    render(page("/onboarding"));
    expect(screen.getByText("profile form")).toBeInTheDocument();
  });
});
