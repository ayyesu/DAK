import { describe, expect, it, vi } from "vite-plus/test";

import { QueryClient } from "./reactQueryShim";

const key = ["canvas-library", "work", "w1"] as const;
const keyString = JSON.stringify(key);

/** Marks a query as watched by a mounted, enabled observer, as `useQuery` does. */
function observe<T>(client: QueryClient, queryFn: () => Promise<T>) {
  const entry = client.getEntry(keyString);
  entry.queryFn = queryFn;
  entry.enabled = true;
  return client.subscribe(keyString, () => {});
}

const deferred = <T>() => {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
};

describe("QueryClient.invalidateQueries", () => {
  it("refetches a watched query and keeps its data meanwhile", async () => {
    const client = new QueryClient();
    let count = 0;
    const queryFn = vi.fn(async () => ({ count: ++count }));
    await client.fetchQuery({ queryKey: key, queryFn });
    observe(client, queryFn);

    const refetch = client.invalidateQueries({ queryKey: key, exact: true });
    expect(client.getQueryData(key)).toEqual({ count: 1 });
    await refetch;
    expect(client.getQueryData(key)).toEqual({ count: 2 });
    expect(queryFn).toHaveBeenCalledTimes(2);
  });

  it("only marks an unwatched query stale", async () => {
    const client = new QueryClient();
    const queryFn = vi.fn(async () => "value");
    await client.fetchQuery({ queryKey: key, queryFn });
    await client.invalidateQueries({ queryKey: key, exact: true });
    expect(queryFn).toHaveBeenCalledTimes(1);
    expect(client.getQueryData(key)).toBe("value");
    expect(client.getEntry(keyString).updatedAt).toBe(0);
  });

  it("keeps the data when the refetch fails", async () => {
    const client = new QueryClient();
    await client.fetchQuery({ queryKey: key, queryFn: async () => "value" });
    const failing = async (): Promise<string> => {
      throw new Error("offline");
    };
    observe(client, failing);
    await client.invalidateQueries({ queryKey: key, exact: true });
    expect(client.getQueryData(key)).toBe("value");
    expect(client.getEntry(keyString).status).toBe("error");
  });
});

describe("QueryClient.fetchQuery", () => {
  it("lets a structuralSharing function keep a newer value over an older fetch", async () => {
    const client = new QueryClient();
    const newest = (previous: unknown, next: unknown) =>
      (previous as { at: number } | undefined) &&
      (next as { at: number }).at < (previous as { at: number }).at
        ? previous
        : next;
    client.setQueryData(key, { at: 5 });
    await client.fetchQuery({
      queryKey: key,
      queryFn: async () => ({ at: 3 }),
      structuralSharing: newest,
    });
    expect(client.getQueryData(key)).toEqual({ at: 5 });
  });

  it("shares a running fetch unless forced, and a forced one replaces it", async () => {
    const client = new QueryClient();
    const slow = deferred<string>();
    const first = client.fetchQuery({ queryKey: key, queryFn: () => slow.promise });
    const shared = client.fetchQuery({ queryKey: key, queryFn: async () => "other" });
    expect(await Promise.race([shared, Promise.resolve("pending")])).toBe("pending");

    const forced = await client.fetchQuery({
      queryKey: key,
      queryFn: async () => "fresh",
      force: true,
    });
    expect(forced).toBe("fresh");
    slow.resolve("stale");
    await first;
    expect(client.getQueryData(key)).toBe("fresh");
    expect(client.getEntry(keyString).fetchStatus).toBe("idle");
  });

  it("rejects a failed fetch without dropping the data", async () => {
    const client = new QueryClient();
    client.setQueryData(key, "value");
    await expect(
      client.fetchQuery({
        queryKey: key,
        queryFn: async () => {
          throw new Error("offline");
        },
      }),
    ).rejects.toThrow("offline");
    expect(client.getQueryData(key)).toBe("value");
  });
});

describe("QueryClient.removeQueries", () => {
  it("empties a query in place, so a watcher sees it pending", () => {
    const client = new QueryClient();
    client.setQueryData(key, "value");
    const listener = vi.fn();
    client.subscribe(keyString, listener);
    client.removeQueries({ queryKey: key, exact: true });
    expect(client.getQueryData(key)).toBeUndefined();
    expect(client.getEntry(keyString).status).toBe("pending");
    expect(listener).toHaveBeenCalled();
  });
});
