import { act, renderHook } from "@testing-library/react";
import type { DocumentReference, Query } from "firebase/firestore";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useLiveDoc, useLiveQuery } from "./live";

interface FakeSnap {
  id: string;
  exists: () => boolean;
  data: () => unknown;
  metadata: { fromCache: boolean };
}
interface FakeQuerySnap {
  empty: boolean;
  docs: { id: string; data: () => unknown }[];
  metadata: { fromCache: boolean };
}
type Next = (snap: FakeSnap | FakeQuerySnap) => void;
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

function querySnap(names: string[], fromCache: boolean): FakeQuerySnap {
  return {
    empty: names.length === 0,
    docs: names.map((name, i) => ({ id: `s${String(i)}`, data: () => ({ name }) })),
    metadata: { fromCache },
  };
}

function emit(s: FakeSnap | FakeQuerySnap) {
  act(() => {
    listener.next?.(s);
  });
}

beforeEach(() => {
  listener.next = null;
  listener.options = null;
});

describe("useLiveQuery", () => {
  // onSnapshot is mocked: the hook only passes the query through.
  const q = Object.create(null) as Query;

  it("listens to metadata changes, so the server's empty answer arrives after a cached one", () => {
    renderHook(() => useLiveQuery(q));
    expect(listener.options).toEqual({ includeMetadataChanges: true });
  });

  it("keeps loading when only the cache says the list is empty (slow connection)", () => {
    const { result } = renderHook(() => useLiveQuery(q));
    emit(querySnap([], true));
    expect(result.current.data).toBeUndefined();
  });

  it("says empty once the server confirms it", () => {
    const { result } = renderHook(() => useLiveQuery(q));
    emit(querySnap([], true));
    emit(querySnap([], false));
    expect(result.current.data).toEqual([]);
  });

  it("shows documents found in the cache at once, then the server's", () => {
    const { result } = renderHook(() => useLiveQuery(q));
    emit(querySnap(["Cut"], true));
    expect(result.current.data).toEqual([{ name: "Cut", id: "s0" }]);
    emit(querySnap(["Cut", "Color"], false));
    expect(result.current.data).toEqual([
      { name: "Cut", id: "s0" },
      { name: "Color", id: "s1" },
    ]);
  });

  it("is an empty list without a query", () => {
    const { result } = renderHook(() => useLiveQuery(null));
    expect(result.current.data).toEqual([]);
  });
});

describe("useLiveDoc", () => {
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
