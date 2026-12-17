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
 *
 * An empty answer from the local cache only means the server has not answered yet, so the list keeps loading
 * instead of showing "nothing here" for a moment (same rule and same metadata listening as `useLiveDoc` below).
 * Documents already in the cache are shown at once.
 */
export function useLiveQuery<T>(q: Query | null): Live<Doc<T>[]> {
  const [state, setState] = useState<{ q: Query; data: Doc<T>[]; error: Error | null } | null>(null);
  useEffect(() => {
    if (!q) return;
    return onSnapshot(
      q,
      { includeMetadataChanges: true },
      (snap) => {
        if (snap.empty && snap.metadata.fromCache) return;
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

/**
 * Live document: `null` when the server says it does not exist. A "missing" answer from the local cache only means
 * the server has not answered yet (slow or no connection), so it keeps the document loading instead of showing
 * "not found". Metadata changes are listened to so that the server's own "missing" answer still arrives when it
 * changes nothing but `fromCache`: "By default, no event is raised if only the SnapshotMetadata changed"
 * (https://firebase.google.com/docs/firestore/manage-data/enable-offline).
 */
export function useLiveDoc<T>(ref: DocumentReference | null): Live<Doc<T> | null> {
  const [state, setState] = useState<{ ref: DocumentReference; data: Doc<T> | null; error: Error | null } | null>(null);
  useEffect(() => {
    if (!ref) return;
    return onSnapshot(
      ref,
      { includeMetadataChanges: true },
      (snap) => {
        if (!snap.exists() && snap.metadata.fromCache) return;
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
