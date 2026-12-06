import {
  siAtlassian,
  siClickhouse,
  siCloudflare,
  siGithub,
  siLinear,
  siNeon,
  siSentry,
  siStripe,
  siSupabase,
  siVercel,
  type SimpleIcon,
} from "simple-icons";

import { cn } from "../../lib/utils";
import { connectorLogoKey } from "./McpConnectorsSettings.logic";

const PRESET_ICONS: Readonly<Record<string, SimpleIcon>> = {
  atlassian: siAtlassian,
  clickhouse: siClickhouse,
  cloudflare: siCloudflare,
  github: siGithub,
  linear: siLinear,
  neon: siNeon,
  sentry: siSentry,
  stripe: siStripe,
  supabase: siSupabase,
  vercel: siVercel,
};

/**
 * Brand mark for a connector. Known vendors render their real logo glyph
 * (currentColor, so the mark stays legible in both themes); anything else,
 * including Context7 which has no simple-icons entry, gets a letter tile.
 */
export function McpConnectorLogo({
  presetId,
  url,
  name,
  size = "md",
}: {
  readonly presetId: string | null;
  readonly url: string;
  readonly name: string;
  readonly size?: "sm" | "md";
}) {
  const key = connectorLogoKey(presetId, url);
  const icon = key === null ? undefined : PRESET_ICONS[key];
  const initial =
    name
      .trim()
      .match(/[a-z0-9]/i)?.[0]
      ?.toUpperCase() ?? "M";
  return (
    <span
      aria-hidden="true"
      className={cn(
        "grid shrink-0 place-items-center rounded-md bg-muted/50 text-foreground",
        size === "sm" ? "size-5" : "size-8",
      )}
    >
      {icon === undefined ? (
        <span className={size === "sm" ? "text-3xs font-semibold" : "text-xs font-semibold"}>
          {initial}
        </span>
      ) : (
        <svg
          viewBox="0 0 24 24"
          className={size === "sm" ? "size-3" : "size-4"}
          fill="currentColor"
        >
          <path d={icon.path} />
        </svg>
      )}
    </span>
  );
}
