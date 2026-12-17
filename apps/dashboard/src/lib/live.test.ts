import { act, renderHook } from "@testing-library/react";
import type { DocumentReference } from "firebase/firestore";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useLiveDoc } from "./live";

interface FakeSnap {
  id: string;
  exists: () => boolean;
  data: () => unknown;
  metadata: { fromCache: boolean };
}
type Next = (snap: FakeSnap) => void;
interface Listener {
  next: Next | null;
  options: unknown;
}

const listener = vi.hoisted((): Listener => ({ next: null, options: null }));

vi.mock("firebase/firestore", () => ({
  onSnapshot: (_ref: unknown, options: unknown, next: Next) => {
    listener.options = options;
    listener.next = next;
    return () => undefined;
  },
}));

// onSnapshot is mocked: the hook only passes the reference through.
const ref = Object.create(null) as DocumentReference;

function snap(exists: boolean, fromCache: boolean): FakeSnap {
  return { id: "b1", exists: () => exists, data: () => ({ name: "Salon" }), metadata: { fromCache } };
}

function emit(s: FakeSnap) {
  act(() => {
    listener.next?.(s);
  });
}

describe("useLiveDoc", () => {
  beforeEach(() => {
    listener.next = null;
    listener.options = null;
  });

  it("listens to metadata changes, so the server's answer arrives after a cached one", () => {
    renderHook(() => useLiveDoc(ref));
    expect(listener.options).toEqual({ includeMetadataChanges: true });
  });

  it("keeps loading when only the cache says the document is missing (slow connection)", () => {
    const { result } = renderHook(() => useLiveDoc(ref));
    emit(snap(false, true));
    expect(result.current.data).toBeUndefined();
  });

  it("says missing once the server confirms it", () => {
    const { result } = renderHook(() => useLiveDoc(ref));
    emit(snap(false, true));
    emit(snap(false, false));
    expect(result.current.data).toBeNull();
  });

  it("shows a document found in the cache or on the server", () => {
    const { result } = renderHook(() => useLiveDoc(ref));
    emit(snap(true, true));
    expect(result.current.data).toEqual({ name: "Salon", id: "b1" });
    emit(snap(true, false));
    expect(result.current.data).toEqual({ name: "Salon", id: "b1" });
  });

  it("is null without a reference", () => {
    const { result } = renderHook(() => useLiveDoc(null));
    expect(result.current.data).toBeNull();
  });
});
