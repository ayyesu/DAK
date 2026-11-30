// Execution storage keeps browser state separated by the environment a window controls.
// DAK windows publish their context before stores hydrate; until then this module keeps the
// unscoped keys so bootstrap can still read the storage it needs.

interface ExecutionEnvironmentDescriptor {
  readonly environmentId: string;
}

interface RemoteExecutionScope {
  readonly accountAuthority: string;
  readonly userId: string;
  readonly organizationId: string;
}

export interface WindowExecutionContext {
  readonly controller: ExecutionEnvironmentDescriptor;
  readonly execution: ExecutionEnvironmentDescriptor;
  readonly remoteHostId?: string;
  readonly remote: RemoteExecutionScope | null;
}

let context: WindowExecutionContext | undefined;

export function initializeExecutionContext(value: WindowExecutionContext): void {
  if (context) throw new Error("Execution context cannot change without reloading the window");
  context = Object.freeze(value);
}

export function readExecutionContext(): WindowExecutionContext | undefined {
  return context;
}

export function executionNamespace(): string | undefined {
  if (!context) return undefined;
  const remote = context.remote;
  return JSON.stringify(
    remote
      ? [
          "remote",
          remote.accountAuthority,
          remote.userId,
          remote.organizationId,
          context.execution.environmentId,
        ]
      : ["local", context.execution.environmentId],
  );
}

export function executionKey(key: string): string {
  const namespace = executionNamespace();
  return namespace ? `dak:execution:${encodeURIComponent(namespace)}:${key}` : key;
}

/** A legacy origin belongs to the first verified local environment only. */
export function claimLegacyExecutionStorage(storage: Storage): boolean {
  if (readExecutionContext()?.remote !== null) return false;
  const ownerKey = "dak:legacy-execution-owner:v1";
  const prefix = executionKey("");
  if (storage.getItem(ownerKey) === null) storage.setItem(ownerKey, prefix);
  return storage.getItem(ownerKey) === prefix;
}

/** A captured storage scope; no replacement of the browser's Storage globals. */
export function createExecutionStorage(storage: Storage): Storage {
  const prefix = executionKey("");
  const local = claimLegacyExecutionStorage(storage);
  const physical = (key: string) => `${prefix}${key}`;
  const marker = (key: string) => `${prefix}migration:${key}`;
  const markedKeys = new Set<string>();
  const ensureMarked = (key: string) => {
    if (!prefix || !local || markedKeys.has(key)) return;
    storage.setItem(marker(key), "copied");
    markedKeys.add(key);
  };
  const keys = () =>
    Array.from({ length: storage.length }, (_, i) => storage.key(i)).filter(
      (key): key is string =>
        key !== null && key.startsWith(prefix) && !key.startsWith(`${prefix}migration:`),
    );
  return {
    get length() {
      return keys().length;
    },
    key: (index) => keys()[index]?.slice(prefix.length) ?? null,
    getItem: (key) => {
      const value = storage.getItem(physical(key));
      if (value !== null) return value;
      if (!prefix || !local) return value;
      if (markedKeys.has(key) || storage.getItem(marker(key)) !== null) {
        markedKeys.add(key);
        return value;
      }
      const legacy = storage.getItem(key);
      if (legacy !== null) storage.setItem(physical(key), legacy);
      ensureMarked(key);
      return legacy;
    },
    setItem: (key, value) => {
      storage.setItem(physical(key), value);
      ensureMarked(key);
    },
    removeItem: (key) => {
      ensureMarked(key);
      storage.removeItem(physical(key));
    },
    clear: () => {
      for (const key of keys()) {
        ensureMarked(key.slice(prefix.length));
        storage.removeItem(key);
      }
    },
  };
}
const storageAdapters = new WeakMap<Storage, Storage>();
// Resolve lazily: bootstrap must verify the environment before stores hydrate.
export const executionStorage: Storage = {
  get length() {
    return local().length;
  },
  key: (i) => local().key(i),
  getItem: (key) => local().getItem(key),
  setItem: (key, value) => local().setItem(key, value),
  removeItem: (key) => local().removeItem(key),
  clear: () => local().clear(),
};
export const executionSessionStorage: Storage = {
  get length() {
    return session().length;
  },
  key: (i) => session().key(i),
  getItem: (key) => session().getItem(key),
  setItem: (key, value) => session().setItem(key, value),
  removeItem: (key) => session().removeItem(key),
  clear: () => session().clear(),
};
function adapter(storage: Storage | undefined): Storage {
  if (!storage) throw new Error("Browser storage is unavailable");
  let scoped = storageAdapters.get(storage);
  if (!scoped) {
    scoped = createExecutionStorage(storage);
    storageAdapters.set(storage, scoped);
  }
  return scoped;
}
function local(): Storage {
  return adapter(globalThis.localStorage ?? globalThis.window?.localStorage);
}
function session(): Storage {
  return adapter(globalThis.sessionStorage ?? globalThis.window?.sessionStorage);
}

/** Resolve inside Zustand's storage factory so SSR can use its in-memory fallback. */
export function getExecutionStorage(): Storage {
  return local();
}
