import type { ComponentProps } from "react";
import { CHAT_MAIN_CONTENT_SURFACE_CLASS_NAME } from "./chat/composerPickerStyles";
import { SidebarInset } from "./ui/sidebar";

type RouteInsetSurfaceProps = ComponentProps<typeof SidebarInset> & {
  /** Source-app hook for the inner card surface; DAK's inset owns its own surface. */
  surfaceClassName?: string;
};

export function RouteInsetSurface({
  className,
  surfaceClassName: _surfaceClassName,
  ...props
}: RouteInsetSurfaceProps) {
  return <SidebarInset className={className ?? CHAT_MAIN_CONTENT_SURFACE_CLASS_NAME} {...props} />;
}
