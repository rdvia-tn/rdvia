import { onSnapshot, type DocumentReference, type Query } from "firebase/firestore";
import { useEffect, useState } from "react";

export type Doc<T> = T & { id: string };

export interface Live<T> {
  /** `undefined` while the first snapshot is loading. */
  data: T | undefined;
  error: Error | null;
}

/**
 * Live query results. Pass a memoised query (useMemo): a new query object restarts the listener. Documents are
 * written only by the functions (validated with the shared zod schemas), so they are typed by cast.
 */
export function useLiveQuery<T>(q: Query | null): Live<Doc<T>[]> {
  const [state, setState] = useState<{ q: Query; data: Doc<T>[]; error: Error | null } | null>(null);
  useEffect(() => {
    if (!q) return;
    return onSnapshot(
      q,
      (snap) => {
        setState({ q, data: snap.docs.map((d) => ({ ...(d.data() as T), id: d.id })), error: null });
      },
      (error) => {
        setState({ q, data: [], error });
      },
    );
  }, [q]);
  if (!q) return { data: [], error: null };
  return state?.q === q ? { data: state.data, error: state.error } : { data: undefined, error: null };
}

/** Live document: `null` when it does not exist. */
export function useLiveDoc<T>(ref: DocumentReference | null): Live<Doc<T> | null> {
  const [state, setState] = useState<{ ref: DocumentReference; data: Doc<T> | null; error: Error | null } | null>(null);
  useEffect(() => {
    if (!ref) return;
    return onSnapshot(
      ref,
      (snap) => {
        setState({ ref, data: snap.exists() ? { ...(snap.data() as T), id: snap.id } : null, error: null });
      },
      (error) => {
        setState({ ref, data: null, error });
      },
    );
  }, [ref]);
  if (!ref) return { data: null, error: null };
  return state?.ref === ref ? { data: state.data, error: state.error } : { data: undefined, error: null };
}
