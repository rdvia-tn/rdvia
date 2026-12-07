import { fireEvent, render, screen } from "@testing-library/react-native";
import { Timestamp } from "firebase/firestore";
import i18next from "i18next";
import { initI18n } from "../lib/i18n";
import type { Service, Staff } from "../lib/business";
import { AppointmentRow } from "./AppointmentRow";
import { LanguagePicker } from "./LanguagePicker";

beforeEach(async () => {
  await initI18n("en");
});

const start = Date.UTC(2026, 11, 7, 8, 30); // 09:30 in Tunis
const services = [{ id: "s1", name: { fr: "Coupe", en: "Haircut", ar: "قص" } }] as unknown as Service[];
const staff = [{ id: "st1", name: "Amira" }] as unknown as Staff[];

function appointment(createdBy: { type: "ai" } | { type: "member"; uid: string }) {
  return {
    id: "a1",
    clientId: "c1",
    clientName: "Sami",
    serviceId: "s1",
    staffId: "st1",
    startAt: Timestamp.fromMillis(start),
    endAt: Timestamp.fromMillis(start + 30 * 60_000),
    blockedUntil: Timestamp.fromMillis(start + 30 * 60_000),
    status: "confirmed" as const,
    reasonCategory: "haircut" as const,
    channel: "whatsapp" as const,
    createdBy,
    lockIds: [],
    createdAt: Timestamp.fromMillis(start),
    updatedAt: Timestamp.fromMillis(start),
  };
}

describe("AppointmentRow", () => {
  it("shows the local time, client, service, staff and status, and opens on press", async () => {
    const onPress = jest.fn();
    await render(
      <AppointmentRow
        appointment={appointment({ type: "ai" })}
        services={services}
        staff={staff}
        zone="Africa/Tunis"
        onPress={onPress}
      />,
    );
    expect(screen.getByText("09:30–10:00")).toBeOnTheScreen();
    expect(screen.getByText("Sami")).toBeOnTheScreen();
    expect(screen.getByText("Haircut · Amira")).toBeOnTheScreen();
    expect(screen.getByText("Confirmed")).toBeOnTheScreen();
    expect(screen.getByText("Booked by the assistant")).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole("button"));
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it("does not mark bookings made by the team", async () => {
    await render(
      <AppointmentRow
        appointment={appointment({ type: "member", uid: "u1" })}
        services={services}
        staff={staff}
        zone="Africa/Tunis"
        onPress={jest.fn()}
      />,
    );
    expect(screen.queryByText("Booked by the assistant")).toBeNull();
  });
});

describe("LanguagePicker", () => {
  it("switches the app language", async () => {
    await render(<LanguagePicker />);
    expect(screen.getByRole("radio", { name: "English" })).toBeChecked();
    await fireEvent.press(screen.getByRole("radio", { name: "العربية" }));
    expect(i18next.language).toBe("ar");
    expect(screen.getByRole("radio", { name: "العربية" })).toBeChecked();
  });
});
