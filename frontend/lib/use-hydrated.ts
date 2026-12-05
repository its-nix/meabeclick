import { useSyncExternalStore } from 'react';

// Hydration happens once and never reverses, so there is nothing to subscribe to:
// this deliberately never notifies.
const subscribe = () => () => {};

/** False in the server render and until React hydrates the component, then true. */
export function useHydrated() {
  return useSyncExternalStore(subscribe, () => true, () => false);
}
