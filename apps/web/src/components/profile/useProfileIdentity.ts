export interface ProfileIdentityDraft {
  readonly name: string;
  readonly handle: string;
  readonly avatarColor: string;
  readonly avatarImage?: string | null;
}

function initialsOf(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");
}

/**
 * Minimal local identity seam for the copied canvas comments. DAK's account-backed
 * profile is route-level state, so this shim only supplies display identity.
 */
export function useProfileIdentity(defaults: { name: string; handle: string }) {
  const name = defaults.name.trim().length > 0 ? defaults.name.trim() : "You";
  const handle = defaults.handle.startsWith("@") ? defaults.handle : `@${defaults.handle}`;

  return {
    name,
    initials: initialsOf(name),
    handle,
    avatarColor: "var(--primary)",
    avatarImage: null,
    ssoImage: null,
    accountProfile: null,
    publicProfileAvailable: false,
    canEdit: false,
    save: async (_next: ProfileIdentityDraft): Promise<void> => undefined,
    uploadAvatarPhoto: async (_dataUrl: string): Promise<void> => undefined,
    removeUploadedAvatar: async (): Promise<void> => undefined,
  } as const;
}
