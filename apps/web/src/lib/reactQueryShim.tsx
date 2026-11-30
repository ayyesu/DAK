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

interface QueryEntry {
  data?: unknown;
  error?: unknown;
  status: "pending" | "success" | "error";
  fetchStatus: "idle" | "fetching";
  version: number;
  updatedAt: number;
  promise: Promise<unknown> | undefined;
  listeners: Set<() => void>;
}

interface QueryOptions<TData> {
  queryKey?: QueryKey | undefined;
  queryFn?: (() => Promise<TData>) | undefined;
  enabled?: boolean | undefined;
  staleTime?: number | undefined;
  gcTime?: number | undefined;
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
    entry.status = "success";
    if (!entry.promise) entry.fetchStatus = "idle";
    this.emit(key, entry);
    return next;
  }

  async fetchQuery<T>(options: {
    queryKey: QueryKey;
    queryFn?: (() => Promise<T>) | undefined;
  }): Promise<T | undefined> {
    if (!options.queryFn) return this.getQueryData<T>(options.queryKey);
    const key = keyOf(options.queryKey);
    const entry = this.entry(key);
    if (entry.promise) return entry.promise as Promise<T>;
    const promise = options
      .queryFn()
      .then((data) => {
        entry.data = data;
        entry.error = undefined;
        entry.status = "success";
        return data;
      })
      .catch((error: unknown) => {
        entry.error = error;
        entry.status = "error";
        throw error;
      })
      .finally(() => {
        entry.promise = undefined;
        entry.fetchStatus = "idle";
        this.emit(key, entry);
      });
    entry.promise = promise;
    entry.fetchStatus = "fetching";
    this.emit(key, entry);
    return promise;
  }

  invalidateQueries(filter: QueryFilter = {}): Promise<void> {
    for (const [key, entry] of this.entries) {
      if (!matches(key, filter)) continue;
      this.entries.delete(key);
      this.emit(key, entry);
    }
    return Promise.resolve();
  }

  removeQueries(filter: QueryFilter = {}): void {
    void this.invalidateQueries(filter);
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
    for (const [key, entry] of this.entries) {
      this.entries.delete(key);
      this.emit(key, entry);
    }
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

  useEffect(() => {
    const current = optionsRef.current;
    if (current.enabled === false || !current.queryFn) return;
    const entry = client.getEntry(key);
    const stale = entry.updatedAt === 0 || Date.now() - entry.updatedAt > (current.staleTime ?? 0);
    if (entry.promise || !stale) return;
    void client.fetchQuery({ queryKey: current.queryKey ?? [], queryFn: current.queryFn });
    entry.updatedAt = Date.now();
  }, [client, key]);

  const entry = client.getEntry(key);
  const previousDataRef = useRef<TData | undefined>(undefined);
  if (entry.status === "success") previousDataRef.current = entry.data as TData;

  const data = useMemo(() => {
    if (entry.status === "error") return undefined;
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
