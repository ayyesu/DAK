import * as Schema from "effect/Schema";

/**
 * Anonymous install-funnel events a client may report. Names are fixed on
 * purpose: clients can never attach free-form properties (paths, names,
 * account identifiers) to telemetry. The server records the event against
 * the existing hashed installation identity only.
 */
export const InstallFunnelEventName = Schema.Literals([
  "onboarding_completed",
  "account_skipped",
  "account_signed_in",
]);
export type InstallFunnelEventName = typeof InstallFunnelEventName.Type;

export const InstallFunnelEventInput = Schema.Struct({
  event: InstallFunnelEventName,
  /** Whether this build was configured with a Clerk publishable key. */
  identityConfigured: Schema.Boolean,
});
export type InstallFunnelEventInput = typeof InstallFunnelEventInput.Type;

export const InstallFunnelEventResult = Schema.Struct({
  recorded: Schema.Boolean,
});
export type InstallFunnelEventResult = typeof InstallFunnelEventResult.Type;
