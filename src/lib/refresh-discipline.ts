"use client";

/**
 * One refresh discipline for the whole app (BIN-03): an own mutation already
 * updates the screen through its action response (revalidatePath) or one
 * explicit router.refresh, so the Realtime echo of that same write must not
 * trigger another full re-render. Actions mark themselves here on success;
 * LiveRefresh ignores realtime refreshes for a short window afterwards.
 * Trade-off: another user's change landing in that same ~2s window waits
 * for the next event / wake-up / interval refresh instead of appearing
 * instantly. Own data is never stale: the action response already landed.
 */
let ownMutationUntil = 0;

export function markOwnMutation() {
  ownMutationUntil = Date.now() + 2000;
}

export function ownMutationRecent() {
  return Date.now() < ownMutationUntil;
}
