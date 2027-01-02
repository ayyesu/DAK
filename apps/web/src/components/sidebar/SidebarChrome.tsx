import { useAtomValue } from "@effect/atom-react";
import {
  ArrowLeftIcon,
  BellIcon,
  ChartNoAxesColumnIcon,
  ChevronDownIcon,
  Clock3Icon,
  FolderIcon,
  FrameIcon,
  HouseIcon,
  MoonIcon,
  PanelLeftIcon,
  SettingsIcon,
  SunIcon,
  TriangleAlertIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { Fragment, memo, useCallback, useEffect, useState } from "react";
import { useLocation, useNavigate } from "@tanstack/react-router";
import type { ServerProvider } from "@dak/contracts";

import { useEnvironmentIdentificationMode } from "../../hooks/useSettings";
import { useTheme } from "../../hooks/useTheme";
import { undoLatestThreadAction, useThreadUndoNotice } from "../../hooks/showThreadUndoNotice";
import { useDesktopUpdateState } from "../../state/desktopUpdate";
import { primaryServerProvidersAtom } from "../../state/server";
import {
  getArm64IntelBuildWarningDescription,
  shouldShowArm64IntelBuildWarning,
} from "../desktopUpdate.logic";
import { getProviderUpdateSidebarPillView } from "../ProviderUpdateLaunchNotification.logic";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { cn } from "../../lib/utils";
import {
  useConnectedEnvironmentIds,
  usePrimaryEnvironmentId,
  usePullRequestsSupported,
} from "../../state/environments";
import { useThreadShells } from "../../state/entities";
import { classifySidebarThreadSection } from "../Sidebar.logic";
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
  useSidebar,
} from "../ui/sidebar";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { readPullRequestListPreferences } from "../pullRequest/pullRequestListPreferences";
import { isSidebarUtilityPage, useNavigateToMainApp } from "./mainAppLocation";
import { SidebarUpdatePill } from "./SidebarUpdatePill";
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
  const envLabel = pillLabel ?? stageLabel;
  const { resolvedTheme, setAppearanceMode } = useTheme();
  const { toggleSidebar, isMobile, setOpenMobile, state: sidebarState } = useSidebar();
  const threads = useThreadShells();
  const needsYouCount = threads.filter(
    (thread) => classifySidebarThreadSection(thread) === "needs-you",
  ).length;

  if (!isMobile && sidebarState === "collapsed") {
    // Icon rail header: brand diamond carrying the Needs-you count, then theme
    // and expand. Clicking the diamond re-expands the sidebar.
    return (
      <div className="relative flex shrink-0 flex-col items-center gap-1 px-2 pt-14">
        <Tooltip>
          <TooltipTrigger
            render={
              <button
                type="button"
                className="relative grid size-9 place-items-center rounded-xl bg-primary text-primary-foreground transition-transform hover:scale-105"
                aria-label={
                  needsYouCount > 0
                    ? `${needsYouCount} threads need you. Expand sidebar`
                    : "Expand sidebar"
                }
                onClick={toggleSidebar}
              >
                <span className="rotate-45 text-sm font-extrabold">D</span>
                {needsYouCount > 0 ? (
                  <span className="absolute -top-1 -right-1 grid h-4 min-w-4 place-items-center rounded-full bg-warning px-1 text-3xs font-bold text-warning-foreground">
                    {needsYouCount}
                  </span>
                ) : null}
              </button>
            }
          />
          <TooltipPopup side="right">Expand sidebar</TooltipPopup>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger
            render={
              <button
                type="button"
                className="grid size-9 place-items-center rounded-lg text-sidebar-muted-foreground transition-colors hover:bg-sidebar-row-hover hover:text-sidebar-foreground"
                aria-label={
                  resolvedTheme === "dark" ? "Switch to light theme" : "Switch to dark theme"
                }
                onClick={() => setAppearanceMode(resolvedTheme === "dark" ? "light" : "dark")}
              >
                {resolvedTheme === "dark" ? (
                  <SunIcon className="size-4" />
                ) : (
                  <MoonIcon className="size-4" />
                )}
              </button>
            }
          />
          <TooltipPopup side="right">
            {resolvedTheme === "dark" ? "Light theme" : "Dark theme"}
          </TooltipPopup>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger
            render={
              <button
                type="button"
                className="grid size-9 place-items-center rounded-lg text-sidebar-muted-foreground transition-colors hover:bg-sidebar-row-hover hover:text-sidebar-foreground"
                aria-label="Expand sidebar"
                onClick={toggleSidebar}
              >
                <PanelLeftIcon className="size-4" />
              </button>
            }
          />
          <TooltipPopup side="right">Expand sidebar</TooltipPopup>
        </Tooltip>
      </div>
    );
  }

  return (
    // Brand row: wordmark, environment pill, theme and collapse. The fixed
    // window hamburger owns the far-left slot on desktop, hence the left inset.
    <div
      className={cn(
        "relative flex h-12 shrink-0 flex-row items-center gap-1.5 px-2 pr-1.5 pl-11",
        isElectron && "drag-region",
      )}
    >
      <span className="text-xl leading-none font-extrabold tracking-tight text-sidebar-foreground select-none">
        DAK
      </span>
      {envLabel ? (
        <Badge data-environment-identification="pill" size="sm" variant="secondary">
          {envLabel}
        </Badge>
      ) : null}
      <span className="flex-1" />
      <Tooltip>
        <TooltipTrigger
          render={
            <button
              type="button"
              className="grid size-8 place-items-center rounded-lg text-sidebar-muted-foreground transition-colors hover:bg-sidebar-row-hover hover:text-sidebar-foreground"
              aria-label={
                resolvedTheme === "dark" ? "Switch to light theme" : "Switch to dark theme"
              }
              onClick={() => setAppearanceMode(resolvedTheme === "dark" ? "light" : "dark")}
            >
              {resolvedTheme === "dark" ? (
                <SunIcon className="size-4" />
              ) : (
                <MoonIcon className="size-4" />
              )}
            </button>
          }
        />
        <TooltipPopup side="bottom">
          {resolvedTheme === "dark" ? "Light theme" : "Dark theme"}
        </TooltipPopup>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger
          render={
            <button
              type="button"
              className="grid size-8 place-items-center rounded-lg text-sidebar-muted-foreground transition-colors hover:bg-sidebar-row-hover hover:text-sidebar-foreground"
              aria-label="Collapse sidebar"
              onClick={() => (isMobile ? setOpenMobile(false) : toggleSidebar())}
            >
              <PanelLeftIcon className="size-4" />
            </button>
          }
        />
        <TooltipPopup side="bottom">Collapse sidebar</TooltipPopup>
      </Tooltip>
    </div>
  );
});

type SidebarNavItem = {
  key: string;
  label: string;
  to: string;
  icon: ReactNode;
  active: (pathname: string) => boolean;
};

const UTILITY_PREFIXES = ["/pull-requests", "/usage", "/design", "/settings"];

/** Graphite primary navigation: six evenly spaced icon-and-label entries. */
export const SidebarNavGrid = memo(function SidebarNavGrid() {
  const navigate = useNavigate();
  const pathname = useLocation({ select: (location) => location.pathname });
  const { isMobile, setOpenMobile, state: sidebarState } = useSidebar();
  const collapsed = !isMobile && sidebarState === "collapsed";

  const items: SidebarNavItem[] = [
    {
      key: "home",
      label: "Home",
      to: "/",
      icon: <HouseIcon className="size-[18px]" />,
      active: (path) => !UTILITY_PREFIXES.some((prefix) => path.startsWith(prefix)),
    },
    {
      key: "prs",
      label: "PRs",
      to: "/pull-requests",
      icon: <PullRequestGlyph.pullRequest />,
      active: (path) => path.startsWith("/pull-requests"),
    },
    {
      key: "scheduled",
      label: "Sched.",
      to: "/settings/scheduled-tasks",
      icon: <Clock3Icon className="size-[18px]" />,
      active: (path) => path.startsWith("/settings/scheduled-tasks"),
    },
    {
      key: "usage",
      label: "Usage",
      to: "/usage",
      icon: <ChartNoAxesColumnIcon className="size-[18px]" />,
      active: (path) => path.startsWith("/usage"),
    },
    {
      key: "design",
      label: "Design",
      to: "/design",
      icon: <FrameIcon className="size-[18px]" />,
      active: (path) => path.startsWith("/design"),
    },
    {
      key: "projects",
      label: "Projects",
      to: "/settings/projects",
      icon: <FolderIcon className="size-[18px]" />,
      active: (path) => path.startsWith("/settings/projects"),
    },
  ];

  return (
    <nav
      className={cn(
        "grid gap-0.5 pb-1",
        collapsed ? "grid-cols-1 justify-items-center px-2" : "grid-cols-6 px-2",
      )}
      aria-label="Main navigation"
    >
      {items.map((item) => {
        const active = item.active(pathname);
        const button = (
          <button
            type="button"
            data-active={active}
            aria-current={active ? "page" : undefined}
            aria-label={collapsed ? item.label : undefined}
            onClick={() => {
              if (isMobile) setOpenMobile(false);
              if (item.key === "prs") {
                void navigate({ to: item.to, search: readPullRequestListPreferences() });
              } else {
                void navigate({ to: item.to });
              }
            }}
            className={cn(
              "relative flex min-w-0 items-center text-sidebar-muted-foreground transition-colors hover:bg-sidebar-row-hover hover:text-sidebar-foreground data-[active=true]:text-primary",
              collapsed
                ? "size-10 justify-center rounded-xl data-[active=true]:bg-sidebar-row-selected"
                : "flex-col gap-1 rounded-lg py-1.5 text-3xs leading-none font-medium tracking-tight whitespace-nowrap",
            )}
          >
            <span className="grid size-5 place-items-center [&_svg]:size-[18px]">{item.icon}</span>
            {collapsed ? null : <span>{item.label}</span>}
            {collapsed ? null : (
              <span className="absolute -bottom-0.5 h-0.5 w-5 rounded-full bg-primary opacity-0 transition-opacity data-[active=true]:opacity-100" />
            )}
          </button>
        );
        return collapsed ? (
          <Tooltip key={item.key}>
            <TooltipTrigger render={button} />
            <TooltipPopup side="right">{item.label}</TooltipPopup>
          </Tooltip>
        ) : (
          <Fragment key={item.key}>{button}</Fragment>
        );
      })}
    </nav>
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
      <SidebarNoticesButton />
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

function MachineChip({ collapsed = false }: { collapsed?: boolean }) {
  const stageLabel = useEnvironmentStageLabel();
  const label = stageLabel ?? "This Mac";
  const initial = label.trim().charAt(0).toUpperCase() || "D";
  const navigate = useNavigate();
  return (
    <button
      type="button"
      onClick={() => void navigate({ to: "/settings/connections" })}
      className={cn(
        "flex min-w-0 items-center rounded-lg transition-colors hover:bg-sidebar-row-hover",
        collapsed ? "justify-center p-1" : "flex-1 gap-2 px-1.5 py-1 text-left",
      )}
      aria-label={`Environment: ${label}. Open connection settings`}
    >
      <span className="grid size-6 shrink-0 place-items-center rounded-full bg-primary text-2xs font-bold text-primary-foreground">
        {initial}
      </span>
      {collapsed ? null : (
        <>
          <span className="min-w-0 flex-1 truncate text-xs font-medium text-sidebar-foreground">
            {label}
          </span>
          <ChevronDownIcon className="size-3.5 shrink-0 text-sidebar-muted-foreground" />
        </>
      )}
    </button>
  );
}

export const SidebarChromeFooter = memo(function SidebarChromeFooter() {
  const navigate = useNavigate();
  const connectedEnvironmentIds = useConnectedEnvironmentIds();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const { isMobile, state: sidebarState } = useSidebar();
  const collapsed = !isMobile && sidebarState === "collapsed";
  const connected =
    primaryEnvironmentId === null || connectedEnvironmentIds.includes(primaryEnvironmentId);
  // One compact line (rail: one column): Settings, the machine chip, notices
  // and the update control. Other destinations live in the nav grid above.
  return (
    <SidebarFooter>
      <div
        className={cn(
          "flex min-w-0 border-t border-sidebar-border/60 pt-1.5",
          collapsed ? "flex-col items-center gap-1" : "items-center gap-0.5",
        )}
      >
        <Tooltip>
          <TooltipTrigger
            render={
              <button
                type="button"
                className="grid size-8 shrink-0 place-items-center rounded-lg text-sidebar-muted-foreground transition-colors hover:bg-sidebar-row-hover hover:text-sidebar-foreground"
                aria-label="Settings"
                onClick={() => void navigate({ to: "/settings/general" })}
              >
                <SettingsIcon className="size-[18px]" />
              </button>
            }
          />
          <TooltipPopup side="top">Settings</TooltipPopup>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger
            render={
              <span
                className={cn(
                  "size-2 shrink-0 rounded-full",
                  connected ? "bg-success" : "bg-sidebar-muted-foreground/50",
                )}
                aria-label={connected ? "Connected to this environment" : "Not connected"}
              />
            }
          />
          <TooltipPopup side="top">{connected ? "Connected" : "Not connected"}</TooltipPopup>
        </Tooltip>
        <MachineChip collapsed={collapsed} />
        <SidebarNoticesButton />
        <SidebarUpdatePill />
      </div>
    </SidebarFooter>
  );
});
