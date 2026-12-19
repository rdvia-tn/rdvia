import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { Alert, Avatar, EmptyState, initials, Segmented, Switch, TextField, toneIndex } from "./ui";

describe("initials", () => {
  it("takes the first letter of the first and of the last word", () => {
    expect(initials("Salon Yasmine")).toBe("SY");
    expect(initials("Mohamed Ali Ben Salah")).toBe("MS");
  });

  it("takes one letter of a single word", () => {
    expect(initials("Sami")).toBe("S");
  });

  it("reads an email up to the @", () => {
    expect(initials("amina.ben-salah@example.tn")).toBe("AS");
    expect(initials("ops@example.tn")).toBe("O");
  });

  it("keeps Arabic letters whole", () => {
    expect(initials("ياسمين بن علي")).toBe("يع");
  });

  it("is empty for an empty name", () => {
    expect(initials("  ")).toBe("");
  });
});

describe("Avatar", () => {
  it("gives a name the same colour every time", () => {
    const { container, rerender } = render(<Avatar name="Salon Yasmine" />);
    const first = container.firstElementChild?.className;
    rerender(<Avatar name="Salon Yasmine" />);
    expect(container.firstElementChild?.className).toBe(first);
    expect(container).toHaveTextContent("SY");
  });

  it("shows a question mark when there is no name", () => {
    const { container } = render(<Avatar name="" />);
    expect(container).toHaveTextContent("?");
  });

  it("spreads names over the colours", () => {
    const names = ["Salon Yasmine", "Clinique Carthage", "Sami", "Leila", "Karim", "Nour", "Hedi", "Ines"];
    const tones = new Set(names.map((name) => toneIndex(name, 6)));
    expect(tones.size).toBeGreaterThan(2);
    for (const tone of tones) expect(tone).toBeGreaterThanOrEqual(0);
    for (const tone of tones) expect(tone).toBeLessThan(6);
  });
});

describe("TextField", () => {
  it("shows and hides a password with the eye button", async () => {
    render(<TextField label="Password" type="password" defaultValue="secret123" />);
    const field = screen.getByLabelText("Password");
    const eye = screen.getByRole("button", { name: "Show password" });
    expect(field).toHaveAttribute("type", "password");
    expect(eye).toHaveAttribute("aria-pressed", "false");
    await userEvent.click(eye);
    expect(field).toHaveAttribute("type", "text");
    expect(eye).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(eye);
    expect(field).toHaveAttribute("type", "password");
  });

  it("has no eye on other inputs", () => {
    render(<TextField label="Email" type="email" />);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});

describe("Alert", () => {
  it("announces an error at once, with the server reference", () => {
    render(<Alert reference="abc-123">It failed.</Alert>);
    expect(screen.getByRole("alert")).toHaveTextContent("It failed.");
    expect(screen.getByRole("alert")).toHaveTextContent("Reference: abc-123");
  });

  it("announces the other tones politely", () => {
    render(<Alert tone="success">Saved.</Alert>);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Saved.");
  });
});

describe("Segmented", () => {
  it("marks the current choice as pressed and reports the one picked", async () => {
    const onChange = vi.fn();
    render(
      <Segmented
        label="View"
        value="day"
        onChange={onChange}
        options={[
          { value: "day", label: "Day" },
          { value: "week", label: "Week" },
        ]}
      />,
    );
    const group = screen.getByRole("group", { name: "View" });
    expect(group).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Day" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Week" })).toHaveAttribute("aria-pressed", "false");
    await userEvent.click(screen.getByRole("button", { name: "Week" }));
    expect(onChange).toHaveBeenCalledWith("week");
  });
});

describe("Switch", () => {
  it("is a checkbox named by its label", async () => {
    const onChange = vi.fn();
    render(<Switch label="Answer calls" checked={false} onChange={onChange} />);
    const box = screen.getByRole("checkbox", { name: "Answer calls" });
    expect(box).not.toBeChecked();
    await userEvent.click(box);
    expect(onChange).toHaveBeenCalledOnce();
  });
});

describe("EmptyState", () => {
  it("says what is missing and offers the way to start", () => {
    render(
      <EmptyState title="No services yet" action={<button type="button">Add a service</button>}>
        Add the first thing clients can book.
      </EmptyState>,
    );
    expect(screen.getByText("No services yet")).toBeInTheDocument();
    expect(screen.getByText("Add the first thing clients can book.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add a service" })).toBeInTheDocument();
  });
});
