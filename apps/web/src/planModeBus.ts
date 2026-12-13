// Tiny event bus letting the command palette and the chat.plan key command
// toggle Plan First without owning its React state, mirroring goalModeBus.
const PLAN_ENTRY_TOGGLE_EVENT = "dak:toggle-plan-entry";

export function togglePlanEntry(): void {
  window.dispatchEvent(new CustomEvent(PLAN_ENTRY_TOGGLE_EVENT));
}

export function onTogglePlanEntry(listener: () => void): () => void {
  window.addEventListener(PLAN_ENTRY_TOGGLE_EVENT, listener);
  return () => window.removeEventListener(PLAN_ENTRY_TOGGLE_EVENT, listener);
}
