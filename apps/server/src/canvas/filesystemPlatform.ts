// @effect-diagnostics nodeBuiltinImport:off -- Durability and identity helpers need Node platform APIs.
// FILE: filesystemPlatform.ts
// Purpose: Centralizes filesystem operations whose durability or identity semantics differ by OS.
// Layer: Shared platform runtime

import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import { HostProcessPlatform } from "@dak/shared/hostProcess";

const UNSUPPORTED_DIRECTORY_SYNC_CODES = new Set(["EINVAL", "ENOTSUP", "EBADF"]);

export function supportsPosixPermissions(
  platform: NodeJS.Platform = HostProcessPlatform.defaultValue(),
): boolean {
  return platform !== "win32";
}

/** Flushes directory-entry changes where the platform exposes durable directory fsync. */
export async function syncDirectoryEntry(
  directoryPath: string,
  platform: NodeJS.Platform = HostProcessPlatform.defaultValue(),
): Promise<void> {
  if (!supportsPosixPermissions(platform)) return;

  const handle = await NodeFSP.open(
    directoryPath,
    NodeFS.constants.O_RDONLY | NodeFS.constants.O_DIRECTORY | NodeFS.constants.O_NOFOLLOW,
  );
  try {
    await handle.sync().catch((cause) => {
      const code = (cause as NodeJS.ErrnoException).code;
      if (!code || !UNSUPPORTED_DIRECTORY_SYNC_CODES.has(code)) throw cause;
    });
  } finally {
    await handle.close();
  }
}

/**
 * Flushes a regular file created by DAK. Windows FlushFileBuffers requires
 * write access; POSIX additionally retains no-follow protection.
 */
export async function syncRegularFile(
  filePath: string,
  platform: NodeJS.Platform = HostProcessPlatform.defaultValue(),
): Promise<void> {
  const flags = supportsPosixPermissions(platform)
    ? NodeFS.constants.O_RDWR | NodeFS.constants.O_NOFOLLOW
    : NodeFS.constants.O_RDWR;
  const handle = await NodeFSP.open(filePath, flags);
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

/** POSIX inode identity is stable; Windows callers rely on guarded path checks. */
export function sameFileIdentity(
  left: Pick<NodeFS.Stats, "dev" | "ino">,
  right: Pick<NodeFS.Stats, "dev" | "ino">,
  platform: NodeJS.Platform = HostProcessPlatform.defaultValue(),
): boolean {
  return !supportsPosixPermissions(platform) || (left.dev === right.dev && left.ino === right.ino);
}

/**
 * macOS launches an `.app` directory when it is opened, so actions that
 * promise to show one in Finder must reveal it like a file. Other dotted
 * folder names (`next.js`, `v1.2`) are plain folders and still open.
 */
export function isMacAppBundlePath(
  directoryPath: string,
  platform: NodeJS.Platform = HostProcessPlatform.defaultValue(),
): boolean {
  return platform === "darwin" && NodePath.extname(directoryPath).toLowerCase() === ".app";
}
