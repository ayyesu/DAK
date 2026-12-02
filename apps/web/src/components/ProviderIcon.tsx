import type { ReactNode, SVGProps } from "react";
import {
  AntigravityIcon,
  ClaudeAI,
  CursorIcon,
  GrokIcon,
  OpenCodeIcon,
  OpenAI,
  type Icon,
} from "./Icons";
import { cn } from "~/lib/utils";

export type ProviderIconTone = "default" | "muted" | "accent";

export function providerIconToneClassName(_provider: string, tone: ProviderIconTone): string {
  return tone === "muted" ? "text-muted-foreground" : tone === "accent" ? "text-primary" : "";
}

/** Provider glyphs available in DAK; unknown providers fall back to the caller's node. */
export const PROVIDER_ICON_COMPONENT_BY_PROVIDER: Record<string, Icon> = {
  antigravity: AntigravityIcon,
  claude: ClaudeAI,
  "claude-code": ClaudeAI,
  codex: OpenAI,
  cursor: CursorIcon,
  grok: GrokIcon,
  opencode: OpenCodeIcon,
  openai: OpenAI,
};

export type ProviderIconProps = Omit<SVGProps<SVGSVGElement>, "ref"> & {
  readonly provider: string | null | undefined;
  readonly fallback?: ReactNode;
  readonly tone?: ProviderIconTone;
};

export function ProviderIcon({
  provider,
  fallback = null,
  tone = "default",
  className,
  ...svgProps
}: ProviderIconProps) {
  if (provider == null) return fallback;
  const Glyph = PROVIDER_ICON_COMPONENT_BY_PROVIDER[provider.toLowerCase()];
  if (!Glyph) return fallback;
  return (
    <Glyph
      aria-hidden
      {...svgProps}
      className={cn(providerIconToneClassName(provider, tone), className)}
    />
  );
}

export function ProviderOptionLabel({
  provider,
  label,
  className,
  iconClassName,
}: {
  provider: string;
  label: ReactNode;
  className?: string;
  iconClassName?: string;
}) {
  return (
    <span className={cn("flex min-w-0 items-center gap-2", className)}>
      <ProviderIcon provider={provider} className={cn("size-3.5", iconClassName)} />
      <span className="min-w-0 truncate">{label}</span>
    </span>
  );
}
