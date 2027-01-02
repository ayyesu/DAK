import { useAtomValue } from "@effect/atom-react";
import {
  ArrowLeftIcon,
  BellIcon,
  ChartNoAxesColumnIcon,
  FrameIcon,
  SettingsIcon,
  TriangleAlertIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { memo, useCallback, useEffect, useState } from "react";
import { useLocation, useNavigate } from "@tanstack/react-router";
import type { ServerProvider } from "@dak/contracts";

import { useEnvironmentIdentificationMode } from "../../hooks/useSettings";
import { undoLatestThreadAction, useThreadUndoNotice } from "../../hooks/showThreadUndoNotice";
import { useNewLayoutEnabled } from "../../hooks/useNewLayout";
import { useDesktopUpdateState } from "../../state/desktopUpdate";
import { primaryServerProvidersAtom } from "../../state/server";
import {
  getArm64IntelBuildWarningDescription,
  shouldShowArm64IntelBuildWarning,
} from "../desktopUpdate.logic";
import { getProviderUpdateSidebarPillView } from "../ProviderUpdateLaunchNotification.logic";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { cn } from "../../lib/utils";
import { usePullRequestsSupported } from "../../state/environments";
import {
  resolveEnvironmentIdentificationPillLabel,
  useEnvironmentStageLabel,
} from "../SidebarStageBackdrop";
import { Badge } from "../ui/badge";
import {
  SidebarFooter,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarTrigger,
  useSidebar,
} from "../ui/sidebar";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { readPullRequestListPreferences } from "../pullRequest/pullRequestListPreferences";
import { isSidebarUtilityPage, useNavigateToMainApp } from "./mainAppLocation";
import { SidebarThreadUndoNotice } from "./SidebarThreadUndoNotice";
import { SidebarProviderUpdatePill } from "./SidebarProviderUpdatePill";
import { SidebarUpdatePill } from "./SidebarUpdatePill";
import { SidebarUpdateArchitectureWarning } from "./SidebarUpdateArchitectureWarning";
import { PullRequestGlyph } from "~/components/pullRequest/pullRequestIcons";

export const SidebarChromeHeader = memo(function SidebarChromeHeader({
  isElectron,
}: {
  isElectron: boolean;
}) {
  const stageLabel = useEnvironmentStageLabel();
  const environmentIdentificationMode = useEnvironmentIdentificationMode();
  const pillLabel =
    environmentIdentificationMode === "pill"
      ? resolveEnvironmentIdentificationPillLabel(stageLabel)
      : null;

  return (
    // The titlebar row, not a padded SidebarHeader: it aligns to the window controls.
    <div
      className={cn(
        "relative flex h-[var(--workspace-topbar-height)] shrink-0 flex-row items-center gap-2 border-b border-border/60 px-3 md:pl-0",
        isElectron && "drag-region",
      )}
    >
      <SidebarTrigger variant="ghost" className="relative top-auto z-10 translate-y-0 md:hidden" />
      {/* One visible line: the pill wraps onto the clipped second line once it no longer fits.
          The padding keeps the brand's focus ring inside the clip. */}
      <div className="relative z-10 flex h-8 min-w-0 flex-1 flex-wrap content-start items-center gap-x-2 overflow-hidden py-0.5">
        {pillLabel ? (
          <div className="flex h-7 items-center">
            <Badge data-environment-identification="pill" size="sm" variant="secondary">
              {pillLabel}
            </Badge>
          </div>
        ) : null}
      </div>
    </div>
  );
});

function SidebarUtilityItem({
  icon,
  label,
  onClick,
}: {
  icon: ReactNode;
  label: string;
  onClick: () => void;
}) {
  return (
    <SidebarMenuItem className="shrink-0">
      <Tooltip>
        <TooltipTrigger
          render={
            <SidebarMenuButton aria-label={label} onClick={onClick} size="icon">
              {icon}
            </SidebarMenuButton>
          }
        />
        <TooltipPopup side="top">{label}</TooltipPopup>
      </Tooltip>
    </SidebarMenuItem>
  );
}

export const SidebarUtilityMenu = memo(function SidebarUtilityMenu() {
  const navigate = useNavigate();
  const navigateToMainApp = useNavigateToMainApp();
  const { isMobile, setOpenMobile } = useSidebar();
  const isOnUtilityPage = useLocation({
    select: (location) => isSidebarUtilityPage(location.pathname),
  });
  const pullRequestsSupported = usePullRequestsSupported();
  const [newLayoutEnabled] = useNewLayoutEnabled();
  const closeMobileSidebar = useCallback(() => {
    if (isMobile) {
      setOpenMobile(false);
    }
  }, [isMobile, setOpenMobile]);
  const handlePullRequestsClick = useCallback(() => {
    closeMobileSidebar();
    void navigate({
      to: "/pull-requests",
      search: readPullRequestListPreferences(),
    });
  }, [closeMobileSidebar, navigate]);
  const handleDesignClick = useCallback(() => {
    closeMobileSidebar();
    void navigate({ to: "/design" });
  }, [closeMobileSidebar, navigate]);
  const handleSettingsClick = useCallback(() => {
    closeMobileSidebar();
    void navigate({ to: "/settings" });
  }, [closeMobileSidebar, navigate]);

  const handleUsageClick = useCallback(() => {
    if (isMobile) {
      setOpenMobile(false);
    }
    void navigate({ to: "/usage" });
  }, [isMobile, navigate, setOpenMobile]);

  const handleBackClick = useCallback(() => {
    closeMobileSidebar();
    void navigateToMainApp();
  }, [closeMobileSidebar, navigateToMainApp]);

  return (
    <SidebarMenu className="flex-row items-center">
      {isOnUtilityPage ? (
        <SidebarMenuItem className="min-w-0 flex-1">
          <SidebarMenuButton onClick={handleBackClick}>
            <ArrowLeftIcon />
            <span>Back</span>
          </SidebarMenuButton>
        </SidebarMenuItem>
      ) : (
        <>
          <SidebarUtilityItem
            icon={<SettingsIcon />}
            label="Settings"
            onClick={handleSettingsClick}
          />
          <SidebarUtilityItem icon={<FrameIcon />} label="Design" onClick={handleDesignClick} />
          {pullRequestsSupported ? (
            <SidebarUtilityItem
              icon={<PullRequestGlyph.pullRequest />}
              label="Pull Requests"
              onClick={handlePullRequestsClick}
            />
          ) : null}
          <SidebarUtilityItem
            icon={<ChartNoAxesColumnIcon />}
            label="Usage"
            onClick={handleUsageClick}
          />
        </>
      )}
      {newLayoutEnabled ? <SidebarNoticesButton /> : null}
      <SidebarUpdatePill />
    </SidebarMenu>
  );
});

/** New-layout notices: one bell beside the update control. Every notice the
 *  stacked rows used to show is an item here, dispatching the same action. */
function SidebarNoticesButton() {
  const navigate = useNavigate();
  const providers = useAtomValue(primaryServerProvidersAtom);
  const notice = useThreadUndoNotice((state) => state.notice);
  const updateState = useDesktopUpdateState();
  const [visibleAfterIso, setVisibleAfterIso] = useState<string | undefined>();
  const latestCheckedAt = providers.reduce<string | undefined>(
    (latest, provider: ServerProvider) =>
      latest === undefined || provider.checkedAt > latest ? provider.checkedAt : latest,
    undefined,
  );
  useEffect(() => {
    if (visibleAfterIso === undefined && latestCheckedAt !== undefined) {
      setVisibleAfterIso(latestCheckedAt);
    }
  }, [latestCheckedAt, visibleAfterIso]);
  const providerView = getProviderUpdateSidebarPillView(providers, {
    ...(visibleAfterIso !== undefined ? { visibleAfterIso } : {}),
    dismissedKeys: EMPTY_DISMISSED_KEYS,
  });
  const archDescription =
    updateState && shouldShowArm64IntelBuildWarning(updateState)
      ? getArm64IntelBuildWarningDescription(updateState)
      : null;
  const hasNotices = notice !== null || providerView !== null || archDescription !== null;
  if (!hasNotices) return null;
  return (
    <Menu>
      <Tooltip>
        <TooltipTrigger
          render={
            <MenuTrigger
              render={
                <SidebarMenuButton
                  size="icon"
                  aria-label="Updates and notices"
                  className="relative"
                >
                  <BellIcon />
                  <span className="absolute top-1.5 right-1.5 size-1.5 rounded-full bg-primary" />
                </SidebarMenuButton>
              }
            />
          }
        />
        <TooltipPopup side="top">Updates &amp; notices</TooltipPopup>
      </Tooltip>
      <MenuPopup side="top" align="end">
        {notice && (
          <MenuItem onClick={() => undoLatestThreadAction()}>
            {notice.action} {notice.count} {notice.count === 1 ? "thread" : "threads"}
            <span className="ms-auto font-medium text-primary">Undo</span>
          </MenuItem>
        )}
        {providerView && (
          <MenuItem onClick={() => void navigate({ to: "/settings/providers" })}>
            Provider update available
            <span className="ms-auto font-medium text-primary">Open Providers</span>
          </MenuItem>
        )}
        {archDescription && (
          <MenuItem disabled>
            <TriangleAlertIcon />
            <span>Intel build on Apple Silicon — {archDescription}</span>
          </MenuItem>
        )}
      </MenuPopup>
    </Menu>
  );
}

const EMPTY_DISMISSED_KEYS: ReadonlySet<string> = new Set();

export const SidebarChromeFooter = memo(function SidebarChromeFooter() {
  const [newLayoutEnabled] = useNewLayoutEnabled();
  if (newLayoutEnabled) {
    // One compact line: utility icons and the update control stay; every
    // transient notice opens from the bell instead of stacking rows.
    return (
      <SidebarFooter>
        <div className="flex min-w-0 items-center justify-end">
          <SidebarUtilityMenu />
        </div>
      </SidebarFooter>
    );
  }
  return (
    <SidebarFooter>
      <SidebarThreadUndoNotice />
      <SidebarProviderUpdatePill />
      <SidebarUpdateArchitectureWarning />
      {/* Every utility entry point (Settings, Design, Pull Requests, Usage, update) stays. */}
      <div className="flex min-w-0 items-center justify-end">
        <SidebarUtilityMenu />
      </div>
    </SidebarFooter>
  );
});
