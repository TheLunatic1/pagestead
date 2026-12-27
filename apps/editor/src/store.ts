import { useCallback, useRef, useSyncExternalStore } from "react";

export interface Store<T> {
  get(): T;
  set(update: Partial<T> | ((state: T) => Partial<T>)): void;
  subscribe(listener: () => void): () => void;
}

export function createStore<T extends object>(initial: T): Store<T> {
  let state = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => state,
    set(update) {
      const patch = typeof update === "function" ? update(state) : update;
      let changed = false;
      for (const key of Object.keys(patch) as (keyof T)[])
        if (!Object.is(state[key], patch[key])) changed = true;
      if (!changed) return;
      state = { ...state, ...patch };
      for (const listener of [...listeners]) listener();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

export function shallowEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  if (ka.length !== Object.keys(b).length) return false;
  for (const key of ka)
    if (!Object.is((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]))
      return false;
  return true;
}

/**
 * Subscribe to a slice of an external source. The component re-renders only when
 * the selected value changes (shallowly), so an edit to one node does not redraw
 * everything that reads the document.
 */
export function useSelector<S, R>(
  subscribe: (listener: () => void) => () => void,
  getState: () => S,
  selector: (state: S) => R,
): R {
  const cache = useRef<{ state: S; selector: (state: S) => R; value: R } | null>(null);
  const read = useCallback(() => {
    const state = getState();
    const hit = cache.current;
    if (hit && hit.state === state && hit.selector === selector) return hit.value;
    const next = selector(state);
    const value = hit && shallowEqual(hit.value, next) ? hit.value : next;
    cache.current = { state, selector, value };
    return value;
  }, [getState, selector]);
  return useSyncExternalStore(subscribe, read, read);
}
