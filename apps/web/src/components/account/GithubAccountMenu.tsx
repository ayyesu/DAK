import { LogInIcon } from "lucide-react";
import { useEffect } from "react";

import {
  currentRoutePath,
  hasGithubAccountConfig,
  refreshGithubAccount,
  signOutGithubAccount,
  startGithubSignIn,
  useGithubAccount,
} from "../../cloud/githubAccount";
import { resolveAccountApiUrl } from "../../cloud/publicConfig";
import { ensureLocalApi } from "../../localApi";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../ui/menu";
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "../ui/sidebar";
import { toastManager } from "../ui/toast";

function initialsFor(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "") + (parts[1]?.[0] ?? "")).toUpperCase() || "DA";
}

/**
 * Settings sidebar account entry, GitHub edition: a sign-in button when this
 * device is signed out, the GitHub avatar when signed in. Sign-in opens the
 * DAK website in the system browser; a browser already signed in there hands
 * straight back.
 */
export function GithubSidebarSignIn() {
  const account = useGithubAccount();
  if (!hasGithubAccountConfig() || account !== null) return null;

  const handleSignIn = () => {
    void startGithubSignIn({ next: currentRoutePath() }).catch((error: unknown) => {
      toastManager.add({
        type: "warning",
        title: "Could not open GitHub sign-in",
        description:
          error instanceof Error ? error.message : "Open dak-code.vercel.app and try again.",
      });
    });
  };

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <SidebarMenuButton onClick={handleSignIn}>
          <LogInIcon />
          <span>Sign in with GitHub</span>
        </SidebarMenuButton>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}

export function GithubSidebarAvatar() {
  const account = useGithubAccount();

  useEffect(() => {
    if (account !== null) void refreshGithubAccount();
    // Validate the stored session once when the avatar first appears.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!hasGithubAccountConfig() || account === null) return null;

  const { user } = account;
  const displayName = user.name || user.email.split("@")[0] || "GitHub account";
  const accountApiUrl = resolveAccountApiUrl();

  return (
    <Menu>
      <MenuTrigger
        render={
          <button
            type="button"
            aria-label={`Account: ${displayName}`}
            className="flex size-7 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-sidebar-row-hover text-xs font-medium hover:bg-sidebar-row-hover"
          />
        }
      >
        {user.image ? (
          <img src={user.image} alt="" className="size-full object-cover" />
        ) : (
          <span aria-hidden="true">{initialsFor(displayName)}</span>
        )}
      </MenuTrigger>
      <MenuPopup align="end">
        <MenuItem disabled>
          <span className="flex flex-col">
            <span>{displayName}</span>
            {user.email ? (
              <span className="text-xs text-muted-foreground">{user.email}</span>
            ) : null}
          </span>
        </MenuItem>
        <MenuSeparator />
        {accountApiUrl === null ? null : (
          <MenuItem
            onClick={() => {
              void ensureLocalApi()
                .shell.openExternal(`${accountApiUrl}/dashboard`)
                .catch(() => undefined);
            }}
          >
            Open account dashboard
          </MenuItem>
        )}
        <MenuItem variant="destructive" onClick={() => signOutGithubAccount()}>
          Sign out
        </MenuItem>
      </MenuPopup>
    </Menu>
  );
}
