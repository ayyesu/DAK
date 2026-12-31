import { useEffect, useState } from "react";

import {
  siAtlassian,
  siClickhouse,
  siCloudflare,
  siGithub,
  siGmail,
  siGoogle,
  siGooglecalendar,
  siGooglechat,
  siGoogleclassroom,
  siGoogledocs,
  siGoogledrive,
  siGooglesheets,
  siGoogleslides,
  siGoogletasks,
  siLinear,
  siNotion,
  siRender,
  siSentry,
  siSlack,
  siStripe,
  siSupabase,
  siVercel,
  type SimpleIcon,
} from "simple-icons";

import { cn } from "../../lib/utils";
import { connectorImageUrl, connectorLogoKey } from "./McpConnectorsSettings.logic";

const PRESET_ICONS: Readonly<Record<string, SimpleIcon>> = {
  atlassian: siAtlassian,
  clickhouse: siClickhouse,
  cloudflare: siCloudflare,
  github: siGithub,
  gmail: siGmail,
  google: siGoogle,
  googlecalendar: siGooglecalendar,
  googlechat: siGooglechat,
  googleclassroom: siGoogleclassroom,
  googledocs: siGoogledocs,
  googledrive: siGoogledrive,
  googlesheets: siGooglesheets,
  googleslides: siGoogleslides,
  googletasks: siGoogletasks,
  linear: siLinear,
  notion: siNotion,
  render: siRender,
  sentry: siSentry,
  slack: siSlack,
  stripe: siStripe,
  supabase: siSupabase,
  vercel: siVercel,
};

/** Brand colors for letter-tile fallbacks whose vendor has no simple-icons entry. */
const FALLBACK_TILE_COLORS: Readonly<Record<string, string>> = {
  context7: "#4f5bd5",
  neon: "#00a97c",
};

/** sRGB relative luminance; near-black brand marks would vanish in dark themes. */
const relativeLuminance = (hex: string): number => {
  const channel = (start: number) => {
    const value = Number.parseInt(hex.slice(start, start + 2), 16) / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(0) + 0.7152 * channel(2) + 0.0722 * channel(4);
};

/**
 * Brand mark for a connector. Known vendors render their real logo glyph in
 * the vendor's brand color on a matching translucent tile; near-black brands
 * (GitHub, Notion, Vercel, Render) fall back to the theme foreground, which is
 * how those marks actually ship in light/dark themes. Anything else gets a
 * tinted letter tile.
 */
export function McpConnectorLogo({
  presetId,
  url,
  name,
  logoUrl,
  size = "md",
}: {
  readonly presetId: string | null;
  readonly url: string;
  readonly name: string;
  /** Server-declared icon URL; used only when there is no catalog brand glyph. */
  readonly logoUrl?: string | null | undefined;
  readonly size?: "sm" | "md";
}) {
  const key = connectorLogoKey(presetId, url);
  const icon = key === null ? undefined : PRESET_ICONS[key];
  const imageUrl = icon === undefined ? connectorImageUrl(url, logoUrl) : undefined;
  const [imageFailed, setImageFailed] = useState(false);
  useEffect(() => {
    setImageFailed(false);
  }, [imageUrl]);
  const initial =
    name
      .trim()
      .match(/[a-z0-9]/i)?.[0]
      ?.toUpperCase() ?? "M";
  const brandHex =
    icon !== undefined ? icon.hex : key === null ? undefined : FALLBACK_TILE_COLORS[key];
  const colored = brandHex !== undefined && relativeLuminance(brandHex) > 0.12;
  const tileStyle = colored
    ? { backgroundColor: `color-mix(in srgb, #${brandHex} 16%, transparent)` }
    : undefined;
  const showImage = imageUrl !== undefined && !imageFailed;
  return (
    <span
      aria-hidden="true"
      style={tileStyle}
      className={cn(
        "grid shrink-0 place-items-center overflow-hidden rounded-md",
        colored || showImage ? undefined : "bg-muted/50 text-foreground",
        size === "sm" ? "size-5" : "size-8",
      )}
    >
      {icon !== undefined ? (
        <svg
          viewBox="0 0 24 24"
          className={size === "sm" ? "size-3" : "size-4"}
          fill={colored ? `#${brandHex}` : "currentColor"}
        >
          <path d={icon.path} />
        </svg>
      ) : showImage ? (
        <img
          src={imageUrl}
          alt=""
          loading="lazy"
          onError={() => setImageFailed(true)}
          className={cn("size-full object-contain", size === "sm" ? "p-0.5" : "p-1")}
        />
      ) : (
        <span
          style={colored ? { color: `#${brandHex}` } : undefined}
          className={size === "sm" ? "text-3xs font-semibold" : "text-xs font-semibold"}
        >
          {initial}
        </span>
      )}
    </span>
  );
}
