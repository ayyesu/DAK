export const DAK_PLAN_SECTION_ID = "settings-dak-plan";

/** No-op navigation hook retained for copied-editor import compatibility. */
export function useOpenDakPlan(): () => void {
  return () => undefined;
}

export function useDakPlan(): { readonly granted: boolean; readonly open: () => void } | null {
  return null;
}

/** Minimal placeholder panel; billing is not wired into this copied canvas preview. */
export function BillingSettingsPanel() {
  return (
    <section id={DAK_PLAN_SECTION_ID} className="rounded-lg border border-border p-4">
      <h2 className="text-sm font-medium text-foreground">Plan</h2>
      <p className="mt-1 text-sm text-muted-foreground">Billing settings are unavailable here.</p>
    </section>
  );
}
