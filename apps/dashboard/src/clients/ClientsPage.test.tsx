import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import i18next from "i18next";
import type * as Firestore from "firebase/firestore";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type * as Api from "../lib/api";
import { ClientsPage } from "./ClientsPage";

interface FakeClient {
  id: string;
  name: string;
  phone: string;
  preferredLanguage: "en" | "fr" | "ar";
}
interface FakeQuery {
  path: string;
  constraints: { type: string; n?: number }[];
}

const mocks = vi.hoisted(() => ({
  clients: [] as unknown[],
  /** Appointments to come of the client being deleted; undefined = the answer has not arrived yet. */
  upcoming: [] as { status: string }[] | undefined,
  /** Simulates the first moments of a bigger query: its data is `undefined`, as with the real live hook. */
  holdMore: false,
  failLoading: false,
  run: vi.fn(),
  /** The live hook gives the same array until the data changes: so does this fake (a new one each render would loop). */
  noData: [] as unknown[],
  answers: new WeakMap<object, Map<number, unknown[]>>(),
}));
vi.mock("../business/BusinessProvider", () => ({ useLoadedBusiness: () => ({ businessId: "b1" }) }));
vi.mock("../lib/api", async (original) => ({ ...(await original<typeof Api>()), run: mocks.run }));
vi.mock("../lib/firebase", () => ({ services: () => ({ db: {} }) }));
// A tiny Firestore: a query is its path and constraints; the live hook answers like Firestore would.
vi.mock("firebase/firestore", async (original) => ({
  ...(await original<typeof Firestore>()),
  collection: (_db: unknown, ...path: string[]) => ({ path: path.join("/"), constraints: [] }),
  query: (base: FakeQuery, ...constraints: FakeQuery["constraints"]) => ({ path: base.path, constraints }),
  orderBy: () => ({ type: "orderBy" }),
  where: () => ({ type: "where" }),
  limit: (n: number) => ({ type: "limit", n }),
}));
vi.mock("../lib/live", () => ({
  useLiveQuery: (q: FakeQuery) => {
    if (q.path.endsWith("appointments")) return { data: mocks.upcoming, error: null };
    if (mocks.failLoading) return { data: mocks.noData, error: new Error("denied") };
    const n = q.constraints.find((c) => c.type === "limit")?.n ?? Infinity;
    if (mocks.holdMore && n > 51) return { data: undefined, error: null };
    const byLimit = mocks.answers.get(mocks.clients) ?? new Map<number, unknown[]>();
    mocks.answers.set(mocks.clients, byLimit);
    const answer = byLimit.get(n) ?? mocks.clients.slice(0, n);
    byLimit.set(n, answer);
    return { data: answer, error: null };
  },
}));

const makeClients = (count: number): FakeClient[] =>
  Array.from({ length: count }, (_, i) => {
    const n = String(i + 1).padStart(3, "0");
    return { id: `c${n}`, name: `Client ${n}`, phone: `+21620${n}000`, preferredLanguage: "fr" };
  });

const rows = () => screen.queryAllByRole("listitem");
const row = (i: number) => {
  const r = rows()[i];
  if (!r) throw new Error(`no row ${String(i)}`);
  return r;
};
const showMore = () => screen.getByRole("button", { name: "Show more clients" });
const dialog = () => screen.getByRole("dialog", { name: "Delete this client?" });
const deleteButtonOf = (name: string) => screen.getByRole("button", { name: `Delete: ${name}` });

let downloaded: string[] = [];

beforeAll(() => {
  // jsdom has no modal <dialog>, no blob URLs and does not follow a download link.
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
  URL.createObjectURL = () => "blob:test";
  URL.revokeObjectURL = () => undefined;
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function click(this: HTMLAnchorElement) {
    downloaded.push(this.download);
  });
});

beforeEach(() => {
  downloaded = [];
  mocks.clients = makeClients(3);
  mocks.upcoming = [];
  mocks.holdMore = false;
  mocks.failLoading = false;
  mocks.run
    .mockReset()
    .mockResolvedValue({ client: { id: "c001" }, appointmentsAnonymised: 2, conversationsDeleted: 1 });
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("the client list", () => {
  it("lists the clients with their phone and language", () => {
    render(<ClientsPage />);
    expect(rows()).toHaveLength(3);
    expect(within(row(0)).getByText("Client 001")).toBeInTheDocument();
    expect(within(row(0)).getByText("+21620001000")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Show more clients" })).not.toBeInTheDocument();
  });

  it("shows only the first 50 of a long list, and 50 more each time it is asked", async () => {
    mocks.clients = makeClients(120);
    render(<ClientsPage />);
    expect(rows()).toHaveLength(50);

    await userEvent.click(showMore());
    expect(rows()).toHaveLength(100);

    await userEvent.click(showMore());
    expect(rows()).toHaveLength(120);
    expect(screen.queryByRole("button", { name: "Show more clients" })).not.toBeInTheDocument();
  });

  it("does not offer more when the list is exactly one page", () => {
    mocks.clients = makeClients(50);
    render(<ClientsPage />);
    expect(rows()).toHaveLength(50);
    expect(screen.queryByRole("button", { name: "Show more clients" })).not.toBeInTheDocument();
  });

  it("keeps the list and the search while the next page loads", async () => {
    mocks.clients = makeClients(120);
    const { rerender } = render(<ClientsPage />);
    await userEvent.type(screen.getByRole("searchbox"), "Client");

    mocks.holdMore = true;
    await userEvent.click(showMore());
    expect(screen.getByRole("searchbox")).toHaveValue("Client");
    expect(rows()).toHaveLength(50);
    expect(screen.getByRole("button", { name: "Loading…" })).toBeDisabled();

    mocks.holdMore = false;
    rerender(<ClientsPage />);
    expect(await screen.findByRole("button", { name: "Show more clients" })).toBeEnabled();
    expect(rows()).toHaveLength(100);
  });

  it("searches the clients shown, ignoring case and accents, and by part of the phone", async () => {
    mocks.clients = [
      { id: "h", name: "Hélène Ben Salah", phone: "+21620123456", preferredLanguage: "fr" },
      { id: "k", name: "Karim", phone: "+21699111222", preferredLanguage: "en" },
    ];
    render(<ClientsPage />);
    await userEvent.type(screen.getByRole("searchbox"), "helene");
    expect(rows()).toHaveLength(1);

    await userEvent.clear(screen.getByRole("searchbox"));
    await userEvent.type(screen.getByRole("searchbox"), "99 111");
    expect(within(row(0)).getByText("Karim")).toBeInTheDocument();

    await userEvent.clear(screen.getByRole("searchbox"));
    await userEvent.type(screen.getByRole("searchbox"), "zzz");
    expect(screen.getByText("No client matches this search.")).toBeInTheDocument();
  });

  it("says the search only covers the clients shown when there are more", async () => {
    mocks.clients = makeClients(120);
    render(<ClientsPage />);
    expect(screen.queryByText(/only covers/)).not.toBeInTheDocument(); // nothing typed yet

    await userEvent.type(screen.getByRole("searchbox"), "Client");
    expect(
      screen.getByText("The search only covers the 50 clients shown. Show more to look further."),
    ).toBeInTheDocument();
  });

  it("does not say so when every client is shown", async () => {
    render(<ClientsPage />);
    await userEvent.type(screen.getByRole("searchbox"), "Client");
    expect(screen.queryByText(/only covers/)).not.toBeInTheDocument();
  });

  it("explains when there is no client yet", () => {
    mocks.clients = [];
    render(<ClientsPage />);
    expect(screen.getByText("No clients yet")).toBeInTheDocument();
    expect(screen.getByText("A client is added with their first booking.")).toBeInTheDocument();
    expect(screen.queryByRole("searchbox")).not.toBeInTheDocument();
  });

  it("tells the owner when the clients cannot be loaded", () => {
    mocks.failLoading = true;
    render(<ClientsPage />);
    expect(screen.getByRole("alert")).toHaveTextContent("The clients could not be loaded.");
  });
});

describe("exporting a client", () => {
  it("downloads the file named after the client id and the date, then says what to do next", async () => {
    render(<ClientsPage />);
    await userEvent.click(screen.getByRole("button", { name: "Export data: Client 002" }));

    await waitFor(() => {
      expect(mocks.run).toHaveBeenCalledWith({ type: "client.export", businessId: "b1", clientId: "c002" });
    });
    await waitFor(() => {
      expect(downloaded).toHaveLength(1);
    });
    expect(downloaded[0]).toMatch(/^rdvia-client-c002-\d{4}-\d{2}-\d{2}\.json$/);
    expect(await screen.findByRole("status")).toHaveTextContent("Send it to the client who asked for it.");
    expect(screen.getByRole("button", { name: "Export data: Client 002" })).toBeEnabled();
  });

  it("downloads nothing and shows the error when the export fails", async () => {
    mocks.run.mockRejectedValue({ code: "functions/internal", details: { correlationId: "ref-42" } });
    render(<ClientsPage />);
    await userEvent.click(screen.getByRole("button", { name: "Export data: Client 001" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("ref-42");
    expect(downloaded).toHaveLength(0);
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });
});

describe("deleting a client", () => {
  it("asks first, naming the client and the phone, and nothing is deleted until confirmed", async () => {
    render(<ClientsPage />);
    await userEvent.click(deleteButtonOf("Client 002"));

    const d = dialog();
    expect(d).toHaveAccessibleDescription(/Deletes Client 002 \(\+21620002000\)/);
    expect(mocks.run).not.toHaveBeenCalled();
  });

  it("shows the name and the phone each in their own direction, so the surrounding text cannot scramble them", async () => {
    render(<ClientsPage />);
    await userEvent.click(deleteButtonOf("Client 002"));

    const intro = within(dialog());
    expect(intro.getByText("+21620002000", { selector: "bdi" })).toHaveAttribute("dir", "ltr");
    expect(intro.getByText("Client 002", { selector: "bdi" })).toBeInTheDocument();
  });

  it("does the same in Arabic, where the sentence runs right to left", async () => {
    await i18next.changeLanguage("ar");
    try {
      render(<ClientsPage />);
      const deleteButton = within(row(1)).getAllByRole("button").at(-1); // Delete is the last button of a row
      if (!deleteButton) throw new Error("no button in the row");
      await userEvent.click(deleteButton);

      const intro = within(screen.getByRole("dialog"));
      expect(intro.getByText("+21620002000", { selector: "bdi" })).toHaveAttribute("dir", "ltr");
      expect(intro.getByText("Client 002", { selector: "bdi" })).toBeInTheDocument();
    } finally {
      await i18next.changeLanguage("en");
    }
  });

  it("shows a name that looks like markup as plain text", async () => {
    mocks.clients = [{ id: "x", name: "<b>Bold</b> Sami", phone: "+21620123456", preferredLanguage: "fr" }];
    render(<ClientsPage />);
    await userEvent.click(deleteButtonOf("<b>Bold</b> Sami"));

    const d = dialog();
    expect(within(d).getByText("<b>Bold</b> Sami", { selector: "bdi" })).toBeInTheDocument();
    expect(d.querySelector("b")).toBeNull();
  });

  it("Cancel deletes nothing and gives the focus back to that client's Delete button", async () => {
    render(<ClientsPage />);
    await userEvent.click(deleteButtonOf("Client 002"));
    await userEvent.click(within(dialog()).getByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(deleteButtonOf("Client 002")).toHaveFocus();
    expect(mocks.run).not.toHaveBeenCalled();
  });

  it("warns when the client still has an appointment to come", async () => {
    mocks.upcoming = [{ status: "cancelled" }, { status: "confirmed" }];
    render(<ClientsPage />);
    await userEvent.click(deleteButtonOf("Client 001"));

    expect(within(dialog()).getByRole("status")).toHaveTextContent("still has upcoming appointments");
  });

  it("does not warn when the appointments to come are all cancelled, done or missed, or there are none", async () => {
    for (const upcoming of [[], [{ status: "cancelled" }, { status: "completed" }, { status: "no_show" }]]) {
      mocks.upcoming = upcoming;
      const { unmount } = render(<ClientsPage />);
      await userEvent.click(deleteButtonOf("Client 001"));
      expect(within(dialog()).queryByRole("status")).not.toBeInTheDocument();
      unmount();
    }
  });

  it("cannot be confirmed before the appointments to come are known", async () => {
    mocks.upcoming = undefined;
    render(<ClientsPage />);
    await userEvent.click(deleteButtonOf("Client 001"));

    expect(within(dialog()).getByRole("button", { name: "Delete the client" })).toBeDisabled();
  });

  it("deletes after the confirmation, then moves the focus to the confirmation message", async () => {
    render(<ClientsPage />);
    await userEvent.click(deleteButtonOf("Client 001"));
    await userEvent.click(within(dialog()).getByRole("button", { name: "Delete the client" }));

    await waitFor(() => {
      expect(mocks.run).toHaveBeenCalledWith({ type: "client.delete", businessId: "b1", clientId: "c001" });
    });
    const message = await screen.findByText(
      "Client deleted. Appointments made anonymous: 2. Conversations deleted: 1.",
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await waitFor(() => {
      expect(message.closest("[tabindex='-1']")).toHaveFocus();
    });
  });

  it("cannot be closed while the deletion runs", async () => {
    let finish: (v: unknown) => void = () => undefined;
    mocks.run.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    render(<ClientsPage />);
    await userEvent.click(deleteButtonOf("Client 001"));
    await userEvent.click(within(dialog()).getByRole("button", { name: "Delete the client" }));

    expect(within(dialog()).getByRole("button", { name: "Deleting…" })).toBeDisabled();
    expect(within(dialog()).getByRole("button", { name: "Cancel" })).toBeDisabled();
    expect(within(dialog()).getByRole("button", { name: "Close" })).toBeDisabled();

    finish({ appointmentsAnonymised: 0, conversationsDeleted: 0 });
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
  });

  it("keeps the dialog open with the error when the deletion fails, and the client can be tried again", async () => {
    mocks.run.mockRejectedValue({ code: "functions/internal", details: { correlationId: "ref-7" } });
    render(<ClientsPage />);
    await userEvent.click(deleteButtonOf("Client 001"));
    await userEvent.click(within(dialog()).getByRole("button", { name: "Delete the client" }));

    expect(await within(dialog()).findByRole("alert")).toHaveTextContent("ref-7");
    expect(within(dialog()).getByRole("button", { name: "Delete the client" })).toBeEnabled();
  });

  it("says nothing was deleted when the call recordings could not be deleted", async () => {
    mocks.run.mockRejectedValue({ code: "functions/failed-precondition", details: { code: "recording_unavailable" } });
    render(<ClientsPage />);
    await userEvent.click(deleteButtonOf("Client 001"));
    await userEvent.click(within(dialog()).getByRole("button", { name: "Delete the client" }));

    expect(await within(dialog()).findByRole("alert")).toHaveTextContent("so nothing was deleted");
  });
});
