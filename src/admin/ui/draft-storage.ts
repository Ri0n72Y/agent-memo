import { create } from 'zustand';
import type { StateStorage } from 'zustand/middleware';

// Separate from the persisted store: reporting a storage failure must not trigger another write.
export const useDraftStorageFailed = create<boolean>(() => false);

// On quota failure only retain drafts that still match the current snapshot.
// The reduced snapshot is no larger than the last successful write.
function retainUnchanged(name:string, value:string) {
  const saved=sessionStorage.getItem(name);
  if (!saved) return;
  const previous=JSON.parse(saved);
  const current=JSON.parse(value);
  for (const group of Object.keys(previous.state)) {
    const drafts=previous.state[group];
    for (const id of Object.keys(drafts)) {
      if (JSON.stringify(drafts[id])!==JSON.stringify(current.state[group]?.[id])) delete drafts[id];
    }
  }
  sessionStorage.setItem(name,JSON.stringify(previous));
}

/** @summary Isolate optional browser storage failures from authoritative memory actions. */
export const draftStorage: StateStorage = {
  getItem(name) {
    if (useDraftStorageFailed.getState()) return null;
    try { return sessionStorage.getItem(name); }
    catch {
      useDraftStorageFailed.setState(true, true);
      return null;
    }
  },
  setItem(name, value) {
    try {
      sessionStorage.setItem(name, value);
      useDraftStorageFailed.setState(false, true);
    } catch {
      useDraftStorageFailed.setState(true, true);
      try { retainUnchanged(name,value); } catch { /* Storage is unavailable. */ }
    }
  },
  removeItem(name) {
    try { sessionStorage.removeItem(name); }
    catch { useDraftStorageFailed.setState(true, true); }
  },
};
