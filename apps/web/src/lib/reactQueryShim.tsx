import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
  type ReactNode,
} from "react";

type QueryKey = readonly unknown[];

type StructuralSharing = boolean | ((previous: unknown, next: unknown) => unknown);

interface QueryEntry {
  data?: unknown;
  error?: unknown;
  status: "pending" | "success" | "error";
  fetchStatus: "idle" | "fetching";
  version: number;
  /** When the data was last fetched or set; 0 means stale (never loaded, or invalidated). */
  updatedAt: number;
  promise: Promise<unknown> | undefined;
  /** Counts fetches; only the latest one started may write its result. */
  fetchId: number;
  /** What the mounted observer fetches with, so an invalidation can refetch it. */
  queryFn: (() => Promise<unknown>) | undefined;
  enabled: boolean;
  structuralSharing: StructuralSharing | undefined;
  listeners: Set<() => void>;
}

interface QueryOptions<TData> {
  queryKey?: QueryKey | undefined;
  queryFn?: (() => Promise<TData>) | undefined;
  enabled?: boolean | undefined;
  staleTime?: number | undefined;
  gcTime?: number | undefined;
  /**
   * `true` keeps unchanged parts of a refetched value by identity; a function decides the
   * stored value from the previous and the fetched one. Unset stores the fetched value as is.
   */
  structuralSharing?: StructuralSharing | undefined;
  select?: ((data: never) => TData) | undefined;
  placeholderData?: unknown | ((previous: unknown) => unknown) | undefined;
}

export interface UseQueryResult<TData> {
  data: TData | undefined;
  error: unknown;
  status: "pending" | "success" | "error";
  fetchStatus: "idle" | "fetching";
  isPending: boolean;
  isFetching: boolean;
  isLoading: boolean;
  isError: boolean;
  isSuccess: boolean;
  refetch: () => Promise<unknown>;
}

const keyOf = (key: QueryKey | undefined): string => JSON.stringify(key ?? []);

interface QueryFilter {
  queryKey?: QueryKey;
  exact?: boolean;
  predicate?: (query: { queryKey: QueryKey }) => boolean;
}

const matches = (candidate: string, filter: QueryFilter): boolean => {
  const { queryKey, exact } = filter;
  if (filter.predicate && !filter.predicate({ queryKey: JSON.parse(candidate) as QueryKey })) {
    return false;
  }
  if (!queryKey) return true;
  if (exact) return candidate === keyOf(queryKey);
  const prefix = keyOf(queryKey).slice(0, -1);
  return candidate === keyOf(queryKey) || (prefix.startsWith("[") && candidate.startsWith(prefix));
};

/** Returns the previous value when two JSON-serializable values are deeply equal. */
export function replaceEqualDeep<T>(previous: T, next: T): T {
  if (Object.is(previous, next)) return previous;
  const left = JSON.stringify(previous);
  const right = JSON.stringify(next);
  return left === right ? previous : next;
}

/** Placeholder helper used by library pagination. */
export function keepPreviousData<T>(previousData: T | undefined): T | undefined {
  return previousData;
}

export class QueryClient {
  private readonly entries = new Map<string, QueryEntry>();

  private entry(key: string): QueryEntry {
    let entry = this.entries.get(key);
    if (!entry) {
      entry = {
        status: "pending",
        fetchStatus: "idle",
        version: 0,
        updatedAt: 0,
        promise: undefined,
        fetchId: 0,
        queryFn: undefined,
        enabled: false,
        structuralSharing: undefined,
        listeners: new Set(),
      };
      this.entries.set(key, entry);
    }
    return entry;
  }

  private emit(key: string, entry: QueryEntry): void {
    entry.version += 1;
    for (const listener of entry.listeners) listener();
  }

  getVersion(key: string): number {
    return this.entries.get(key)?.version ?? 0;
  }

  subscribe(key: string, listener: () => void): () => void {
    const entry = this.entry(key);
    entry.listeners.add(listener);
    return () => entry.listeners.delete(listener);
  }

  getEntry(key: string): QueryEntry {
    return this.entry(key);
  }

  getQueryData<T>(queryKey: QueryKey): T | undefined {
    return this.entries.get(keyOf(queryKey))?.data as T | undefined;
  }

  setQueryData<T>(
    queryKey: QueryKey,
    updater: T | ((previous: T | undefined) => T),
  ): T | undefined {
    const key = keyOf(queryKey);
    const entry = this.entry(key);
    const previous = entry.data as T | undefined;
    const next =
      typeof updater === "function" ? (updater as (old: T | undefined) => T)(previous) : updater;
    entry.data = next;
    entry.error = undefined;
    entry.status = "success";
    entry.updatedAt = Date.now();
    if (!entry.promise) entry.fetchStatus = "idle";
    this.emit(key, entry);
    return next;
  }

  /**
   * Fetches a query. A fetch already running is shared unless `force` is set; a forced fetch
   * starts anew and the one it replaces can no longer write. A failed fetch keeps the data the
   * query already holds (the status becomes "error") and rejects.
   */
  async fetchQuery<T>(options: {
    queryKey: QueryKey;
    queryFn?: (() => Promise<T>) | undefined;
    structuralSharing?: StructuralSharing | undefined;
    force?: boolean | undefined;
  }): Promise<T | undefined> {
    const key = keyOf(options.queryKey);
    const entry = this.entry(key);
    const queryFn = options.queryFn ?? (entry.queryFn as (() => Promise<T>) | undefined);
    if (!queryFn) return entry.data as T | undefined;
    if (entry.promise && !options.force) return entry.promise as Promise<T>;
    const sharing = options.structuralSharing ?? entry.structuralSharing;
    const id = ++entry.fetchId;
    const promise = queryFn()
      .then((data) => {
        if (entry.fetchId === id) {
          entry.data =
            typeof sharing === "function"
              ? sharing(entry.data, data)
              : sharing === true
                ? replaceEqualDeep(entry.data, data)
                : data;
          entry.error = undefined;
          entry.status = "success";
          entry.updatedAt = Date.now();
        }
        return data;
      })
      .catch((error: unknown) => {
        if (entry.fetchId === id) {
          entry.error = error;
          entry.status = "error";
        }
        throw error;
      })
      .finally(() => {
        if (entry.fetchId !== id) return;
        entry.promise = undefined;
        entry.fetchStatus = "idle";
        this.emit(key, entry);
      });
    entry.promise = promise;
    entry.fetchStatus = "fetching";
    this.emit(key, entry);
    return promise;
  }

  /**
   * Marks matching queries stale and refetches the ones a mounted, enabled observer is
   * watching, so what it shows is replaced rather than dropped. Queries nobody watches load
   * when they next mount. Resolves once the refetches settle; a failed one keeps its old data.
   */
  invalidateQueries(filter: QueryFilter = {}): Promise<void> {
    const refetches: Promise<unknown>[] = [];
    for (const [key, entry] of this.entries) {
      if (!matches(key, filter)) continue;
      entry.updatedAt = 0;
      if (entry.listeners.size > 0 && entry.enabled && entry.queryFn)
        refetches.push(
          this.fetchQuery({ queryKey: JSON.parse(key) as QueryKey, force: true }).catch(() => {}),
        );
    }
    return Promise.all(refetches).then(() => undefined);
  }

  /** Empties matching queries in place, so a mounted observer sees them pending again. */
  removeQueries(filter: QueryFilter = {}): void {
    for (const [key, entry] of this.entries) {
      if (matches(key, filter)) this.reset(key, entry);
    }
  }

  async cancelQueries(filter: QueryFilter = {}): Promise<void> {
    for (const [key, entry] of this.entries) {
      if (!matches(key, filter)) continue;
      entry.promise = undefined;
      entry.fetchStatus = "idle";
      this.emit(key, entry);
    }
  }

  clear(): void {
    for (const [key, entry] of this.entries) this.reset(key, entry);
  }

  private reset(key: string, entry: QueryEntry): void {
    entry.fetchId++;
    entry.data = undefined;
    entry.error = undefined;
    entry.status = "pending";
    entry.fetchStatus = "idle";
    entry.updatedAt = 0;
    entry.promise = undefined;
    this.emit(key, entry);
  }
}

const defaultQueryClient = new QueryClient();
const QueryClientContext = createContext<QueryClient>(defaultQueryClient);

export function QueryClientProvider({
  client,
  children,
}: {
  client?: QueryClient;
  children: ReactNode;
}) {
  return (
    <QueryClientContext.Provider value={client ?? defaultQueryClient}>
      {children}
    </QueryClientContext.Provider>
  );
}

export function useQueryClient(): QueryClient {
  return useContext(QueryClientContext);
}

export function useQuery<TData>(options: QueryOptions<TData>): UseQueryResult<TData> {
  const client = useQueryClient();
  const key = keyOf(options.queryKey);
  const optionsRef = useRef(options);
  optionsRef.current = options;

  const subscribe = useCallback(
    (listener: () => void) => client.subscribe(key, listener),
    [client, key],
  );
  const getSnapshot = useCallback(() => client.getVersion(key), [client, key]);
  useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

  const enabled = options.enabled !== false && options.queryFn !== undefined;
  useEffect(() => {
    const current = optionsRef.current;
    const entry = client.getEntry(key);
    entry.enabled = enabled;
    if (!enabled || !current.queryFn) return;
    entry.queryFn = current.queryFn;
    entry.structuralSharing = current.structuralSharing;
    const stale = entry.updatedAt === 0 || Date.now() - entry.updatedAt > (current.staleTime ?? 0);
    if (entry.promise || !stale) return;
    // A failure shows through the query's status; nothing here awaits it.
    void client
      .fetchQuery({ queryKey: current.queryKey ?? [], queryFn: current.queryFn })
      .catch(() => {});
  }, [client, key, enabled]);

  const entry = client.getEntry(key);
  const previousDataRef = useRef<TData | undefined>(undefined);
  if (entry.status === "success") previousDataRef.current = entry.data as TData;

  const data = useMemo(() => {
    if (entry.data === undefined && options.placeholderData === keepPreviousData) {
      return previousDataRef.current;
    }
    const raw = entry.data as never;
    return options.select ? options.select(raw) : (raw as TData);
  }, [entry.data, entry.status, options.placeholderData, options.select]);

  const refetch = useCallback(
    () =>
      client.fetchQuery({
        queryKey: optionsRef.current.queryKey ?? [],
        queryFn: optionsRef.current.queryFn,
        structuralSharing: optionsRef.current.structuralSharing,
        force: true,
      }),
    [client, key],
  );

  return {
    data,
    error: entry.error,
    status: entry.status,
    fetchStatus: entry.fetchStatus,
    isPending: entry.status === "pending",
    isFetching: entry.fetchStatus === "fetching",
    isLoading: entry.status === "pending" && entry.fetchStatus === "fetching",
    isError: entry.status === "error",
    isSuccess: entry.status === "success",
    refetch,
  };
}

export function useMutation<TData, TVariables>(options: {
  mutationFn: (variables: TVariables) => Promise<TData>;
}) {
  const client = useQueryClient();
  const mutateAsync = useCallback(
    (variables: TVariables) => options.mutationFn(variables),
    [options],
  );
  const mutate = useCallback(
    (variables: TVariables) => {
      void mutateAsync(variables);
    },
    [mutateAsync],
  );
  return { mutate, mutateAsync, client, isPending: false };
}
