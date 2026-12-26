import { create } from 'zustand';
import type { StateStorage } from 'zustand/middleware';

// Separate from the persisted store: reporting a storage failure must not trigger another write.
export const useDraftStorageFailed = create<boolean>(() => false);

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
      // A stale snapshot could resurrect a discarded or submitted draft.
      try { sessionStorage.removeItem(name); } catch { /* Storage is unavailable. */ }
    }
  },
  removeItem(name) {
    try { sessionStorage.removeItem(name); }
    catch { useDraftStorageFailed.setState(true, true); }
  },
};
