import type { AccountView } from "@takeback/core";
import { createContext, useCallback, useContext, useEffect, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import type { Client } from "./types";

const ClientContext = createContext<Client | null>(null);
export const ClientProvider = ClientContext.Provider;

export function useClient(): Client {
  const client = useContext(ClientContext);
  if (!client) throw new Error("useClient needs a ClientProvider");
  return client;
}

export function useView(): AccountView {
  const client = useClient();
  const view = useSyncExternalStore(
    (listener) => client.subscribe(listener),
    () => client.view(),
  );
  if (!view) throw new Error("The view is not loaded yet");
  return view;
}

/** Loads something and keeps it fresh whenever the account changes. */
export function useLoaded<T>(load: () => Promise<T>, deps: unknown[]): { data: T | null; error: string | null; reload: () => void } {
  const client = useClient();
  const [state, setState] = useState<{ data: T | null; error: string | null }>({ data: null, error: null });
  const [turn, setTurn] = useState(0);
  // The caller lists what `load` depends on, the same way as for an effect.
  const run = useCallback(load, deps);
  useEffect(() => client.subscribe(() => setTurn((n) => n + 1)), [client]);
  useEffect(() => setState({ data: null, error: null }), [run]);
  useEffect(() => {
    let current = true;
    run().then(
      (data) => current && setState({ data, error: null }),
      (error: unknown) => current && setState((old) => ({ data: old.data, error: error instanceof Error ? error.message : "Something went wrong." })),
    );
    return () => void (current = false);
  }, [run, turn]);
  return { ...state, reload: () => setTurn((n) => n + 1) };
}

/** Runs a click's work once at a time, and says what went wrong in plain words. */
export function useWork(): [boolean, (work: () => Promise<unknown>) => Promise<boolean>] {
  const [busy, setBusy] = useState(false);
  const run = useCallback(async (work: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await work();
      return true;
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Something went wrong.");
      return false;
    } finally {
      setBusy(false);
    }
  }, []);
  return [busy, run];
}
