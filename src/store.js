import { emptyState, validateState } from "./domain.js";

export const PENDING_KEY = "timely.pending.v1";
const RETRY_MS = 5000;

// Keeps the UI instant while the server remains the source of truth. Unsaved
// work is mirrored to localStorage so a dropped connection cannot lose it.
export function createStore({
  request = (...args) => fetch(...args),
  storage = localStorage,
  onUnauthorized = () => location.assign("/login"),
  setTimer = setTimeout,
} = {}) {
  let revision = 0;
  let dirty = false;
  let flushing = null;
  let retry = null;
  const listeners = new Set();
  let snapshot = { state: emptyState(), status: "saved", conflict: null };

  const emit = (patch) => {
    snapshot = { ...snapshot, ...patch };
    listeners.forEach((listener) => listener());
  };
  const persist = () =>
    storage.setItem(
      PENDING_KEY,
      JSON.stringify({ revision, state: snapshot.state }),
    );
  const clearPending = () => storage.removeItem(PENDING_KEY);

  async function fetchServer() {
    const response = await request("/api/state", {
      credentials: "same-origin",
      cache: "no-store",
    });
    if (response.status === 401) {
      onUnauthorized();
      throw new Error("Sign in required.");
    }
    if (!response.ok) throw new Error("The server could not load your data.");
    const body = await response.json();
    return { revision: body.revision, state: validateState(body.state) };
  }

  function scheduleRetry() {
    if (retry) return;
    retry = setTimer(() => {
      retry = null;
      flush();
    }, RETRY_MS);
  }

  function flush() {
    if (flushing) return flushing;
    if (!dirty || snapshot.conflict) return Promise.resolve();
    flushing = sendChanges().finally(() => {
      flushing = null;
    });
    return flushing;
  }

  async function sendChanges() {
    emit({ status: "saving" });
    try {
      while (dirty && !snapshot.conflict) {
        const sending = snapshot.state;
        const response = await request("/api/state", {
          method: "PUT",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ revision, state: sending }),
        });
        if (response.status === 401) {
          onUnauthorized();
          return;
        }
        if (response.status === 409) {
          const server = await response.json();
          emit({
            status: "conflict",
            conflict: {
              revision: server.revision,
              state: validateState(server.state),
            },
          });
          return;
        }
        if (response.status >= 400 && response.status < 500) {
          const body = await response.json().catch(() => ({}));
          emit({ status: "error", error: body.error || "Save was rejected." });
          return;
        }
        if (!response.ok) throw new Error("Server unavailable.");
        ({ revision } = await response.json());
        if (snapshot.state === sending) {
          dirty = false;
          clearPending();
        } else persist();
      }
      emit({ status: "saved", error: null });
    } catch {
      emit({ status: "offline" });
      scheduleRetry();
    }
  }

  function readJson(key) {
    const raw = storage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  }

  function adoptLocal(state) {
    dirty = true;
    emit({ state });
    persist();
    flush();
  }

  async function start() {
    const server = await fetchServer();
    revision = server.revision;
    emit({ state: server.state });
    let pending = null;
    try {
      pending = readJson(PENDING_KEY);
      if (pending) pending.state = validateState(pending.state);
    } catch {
      clearPending();
      pending = null;
    }
    if (!pending) return;
    if (pending.revision === server.revision) adoptLocal(pending.state);
    else if (JSON.stringify(pending.state) === JSON.stringify(server.state))
      clearPending();
    else
      emit({
        state: pending.state,
        status: "conflict",
        conflict: server,
      });
  }

  // Backups act on server data, so local edits must reach it first.
  async function settle() {
    await flush();
    if (dirty || snapshot.conflict)
      throw new Error(
        "Some changes are not saved to the server yet. Reconnect and try again.",
      );
  }

  async function postRestore(csv, range, dryRun) {
    const response = await request("/api/restore", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ csv, range, dryRun }),
    });
    if (response.status === 401) {
      onUnauthorized();
      throw new Error("Sign in required.");
    }
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error || "Restore failed.");
    return body;
  }

  return {
    start,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getSnapshot: () => snapshot,
    commit(state) {
      if (snapshot.conflict)
        throw new Error("Choose which copy to keep before making changes.");
      dirty = true;
      emit({ state });
      persist();
      flush();
    },
    async refresh() {
      if (dirty) return flush();
      if (snapshot.conflict) return;
      try {
        const server = await fetchServer();
        if (!dirty && !snapshot.conflict && server.revision !== revision) {
          revision = server.revision;
          emit({ state: server.state, status: "saved" });
        }
      } catch {
        // The next focus or poll tries again.
      }
    },
    resolveConflict(choice) {
      const { conflict } = snapshot;
      if (!conflict) return;
      revision = conflict.revision;
      if (choice === "server") {
        dirty = false;
        clearPending();
        emit({ state: conflict.state, conflict: null, status: "saved" });
      } else {
        dirty = true;
        emit({ conflict: null });
        persist();
        flush();
      }
    },
    settle,
    async previewRestore(csv, range) {
      await settle();
      return postRestore(csv, range, true);
    },
    async restore(csv, range) {
      await settle();
      const result = await postRestore(csv, range, false);
      revision = result.revision;
      emit({ state: validateState(result.state), status: "saved" });
      return result;
    },
    dismissError: () => emit({ error: null }),
  };
}
