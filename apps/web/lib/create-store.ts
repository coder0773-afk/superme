/** Browser storage key for the unfinished create flow: the story and draft state (create-flow.tsx). */
export const CREATE_FLOW_KEY = 'sm.create.v1';

/**
 * Forgets the unfinished create flow on this browser. Called on sign-out (SM-030): on a shared device the next person
 * must not find the previous user's story. Publishing and account deletion clear it too.
 */
export function clearCreateFlow(): void {
  try { localStorage.removeItem(CREATE_FLOW_KEY); } catch { /* storage unavailable: nothing kept */ }
}
