"use client";

import { useCallback, useEffect, useSyncExternalStore, useTransition } from "react";
import { useRouter } from "next/navigation";

/**
 * Shared "something is loading" state for the top progress bar.
 *
 * Page changes start it the moment a link is tapped (see NavProgress), so
 * the tap is acknowledged before the next page has arrived. Other waits
 * (switching store or language, filters that reload the page) call
 * `beginLoading()` and the `done` it returns.
 */
type State = { target: string | null; jobs: number };
let state: State = { target: null, jobs: 0 };
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const set = (next: Partial<State>) => { state = { ...state, ...next }; emit(); };

/** A link to `href` was tapped: show the bar and treat that page as current. */
export function startNavigation(href: string) {
  set({ target: href });
}

/** The new page is showing. */
export function finishNavigation() {
  if (state.target !== null) set({ target: null });
}

/** Shows the bar until the returned function is called (calling it twice is fine). */
export function beginLoading(): () => void {
  set({ jobs: state.jobs + 1 });
  let finished = false;
  return () => {
    if (finished) return;
    finished = true;
    set({ jobs: Math.max(0, state.jobs - 1) });
  };
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => { listeners.delete(l); };
}
const getState = () => state;
const serverState: State = { target: null, jobs: 0 };

export function useNavProgress() {
  const s = useSyncExternalStore(subscribe, getState, () => serverState);
  return { loading: s.target !== null || s.jobs > 0, target: s.target };
}

/** Path of the page being opened (without its query), or null. */
export function usePendingPath() {
  const { target } = useNavProgress();
  return target ? target.split(/[?#]/)[0] : null;
}

/** Shows the bar while `pending` is true (e.g. a transition's isPending). */
export function useLoadingWhile(pending: boolean) {
  useEffect(() => (pending ? beginLoading() : undefined), [pending]);
}

/**
 * `router.refresh()` that shows the bar until the refreshed page is in,
 * plus whether it's still going.
 */
export function useRefresh(): [() => void, boolean] {
  const router = useRouter();
  const [pending, start] = useTransition();
  useLoadingWhile(pending);
  return [useCallback(() => start(() => router.refresh()), [router]), pending];
}
