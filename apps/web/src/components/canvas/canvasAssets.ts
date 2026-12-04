// FILE: canvasAssets.ts
// Purpose: Work assets arrive as metadata; their bytes load once per content hash through
//          `canvas.getAsset`, then become blob URLs (images) or registered faces (fonts).
// Layer: Canvas data
// Exports: loadCanvasAsset, loadCanvasAssets, useCanvasAssetUrls, useCanvasFonts,
//          useCanvasPreviewContext

import type { CanvasAsset } from "@dak/contracts";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  acquireAssetUrl,
  designFontFamily,
  designFontMap,
  isDesignFontRegistered,
  registerDesignFont,
  releaseAssetUrl,
  type DesignRenderContext,
  type LoadedCanvasAsset,
} from "~/lib/designCanvas";
import { ensureNativeApi } from "~/nativeApi";

/** Base64 bytes by SHA-256. Content-addressed, so an entry never goes stale. */
const loaded = new Map<string, { data: Promise<string>; bytes: number }>();
const MAX_CACHED_BYTES = 64 * 1024 * 1024;

function evict() {
  let total = 0;
  for (const entry of loaded.values()) total += entry.bytes;
  for (const [hash, entry] of loaded) {
    if (total <= MAX_CACHED_BYTES) break;
    loaded.delete(hash);
    total -= entry.bytes;
  }
}

/** One asset's bytes, fetched once per content hash and shared by every work that has it. */
export function loadCanvasAsset(workId: string, asset: CanvasAsset): Promise<LoadedCanvasAsset> {
  let entry = loaded.get(asset.sha256);
  if (entry) {
    // Most recently used last, so eviction drops the oldest.
    loaded.delete(asset.sha256);
  } else {
    const data = ensureNativeApi()
      .canvas.getAsset({ workId, assetId: asset.id })
      .then((result) => {
        if (result.sha256 !== asset.sha256) throw new Error("Design asset changed.");
        return result.data;
      });
    entry = { data, bytes: asset.sizeBytes };
    const current = entry;
    data.catch(() => {
      if (loaded.get(asset.sha256) === current) loaded.delete(asset.sha256);
    });
  }
  loaded.set(asset.sha256, entry);
  evict();
  return entry.data.then((data) => ({ ...asset, data }));
}

/** Every asset that could be loaded; a missing one renders as absent, as before. */
export async function loadCanvasAssets(
  workId: string,
  assets: readonly CanvasAsset[] | undefined,
): Promise<LoadedCanvasAsset[]> {
  const settled = await Promise.allSettled(
    (assets ?? []).map((asset) => loadCanvasAsset(workId, asset)),
  );
  return settled.flatMap((result) => (result.status === "fulfilled" ? [result.value] : []));
}

/** A failed image load is tried again after these delays, then the image renders as absent. */
const ASSET_RETRY_DELAYS_MS = [1_000, 3_000, 8_000] as const;

/**
 * Blob URLs for a work's images; the resolver changes as each image arrives, so one slow or
 * missing image never holds back the rest. A URL stays acquired for as long as its asset is in
 * the work (not only while the effect that loaded it lives), so a work update that adds an
 * asset never revokes the URLs the frames are still showing. A failed load is retried.
 */
export function useCanvasAssetUrls(workId: string, assets: readonly CanvasAsset[] | undefined) {
  const images = useMemo(
    () => (assets ?? []).filter((asset) => asset.mimeType !== "font/woff2"),
    [assets],
  );
  const [urls, setUrls] = useState<ReadonlyMap<string, string>>(() => new Map());
  /** The assets whose URL this hook holds, by asset ID. */
  const held = useRef(new Map<string, CanvasAsset>());

  useEffect(() => {
    let active = true;
    const timers = new Set<ReturnType<typeof setTimeout>>();
    const wanted = new Map(images.map((asset) => [asset.id, asset]));
    // Let go of assets the work no longer has, or whose bytes changed.
    const dropped = [...held.current].filter(
      ([id, asset]) => wanted.get(id)?.sha256 !== asset.sha256,
    );
    for (const [id, asset] of dropped) {
      held.current.delete(id);
      releaseAssetUrl(asset);
    }
    if (dropped.length > 0)
      setUrls((current) => {
        const next = new Map(current);
        for (const [id] of dropped) next.delete(id);
        return next;
      });
    const load = (asset: CanvasAsset, attempt: number) => {
      loadCanvasAsset(workId, asset).then(
        (ready) => {
          if (!active || held.current.has(asset.id)) return;
          held.current.set(asset.id, asset);
          const url = acquireAssetUrl(ready);
          setUrls((current) =>
            current.get(asset.id) === url ? current : new Map(current).set(asset.id, url),
          );
        },
        () => {
          const delay = ASSET_RETRY_DELAYS_MS[attempt];
          if (!active || delay === undefined) return;
          const timer = setTimeout(() => {
            timers.delete(timer);
            load(asset, attempt + 1);
          }, delay);
          timers.add(timer);
        },
      );
    };
    for (const asset of wanted.values()) if (!held.current.has(asset.id)) load(asset, 0);
    return () => {
      active = false;
      for (const timer of timers) clearTimeout(timer);
    };
  }, [images, workId]);

  // The URLs are released only when the hook goes away.
  useEffect(
    () => () => {
      for (const asset of held.current.values()) releaseAssetUrl(asset);
      held.current.clear();
    },
    [],
  );
  return useMemo(() => (id: string) => urls.get(id) ?? null, [urls]);
}

/** The design-name mapping of a work's fonts; each face registers once its bytes arrive. */
export function useCanvasFonts(workId: string, assets: readonly CanvasAsset[] | undefined) {
  const fonts = useMemo(() => designFontMap(assets ?? []), [assets]);
  useEffect(() => {
    for (const asset of assets ?? []) {
      if (asset.mimeType !== "font/woff2") continue;
      const family = fonts.get(designFontFamily(asset).toLowerCase())!;
      if (!isDesignFontRegistered(asset, family))
        void loadCanvasAsset(workId, asset).then(
          (loaded) => registerDesignFont(loaded, family),
          () => {
            /* A font that cannot load falls back to the next family in the stack. */
          },
        );
    }
  }, [assets, fonts, workId]);
  return fonts;
}

/**
 * What a thumbnail outside the editor (a chat turn card) needs to draw a work's frames as the
 * canvas does: its fonts registered and named, its images as URLs.
 */
export function useCanvasPreviewContext(
  workId: string,
  assets: readonly CanvasAsset[] | undefined,
): DesignRenderContext {
  const fonts = useCanvasFonts(workId, assets);
  const assetUrl = useCanvasAssetUrls(workId, assets);
  return useMemo(() => ({ fonts, assetUrl }), [assetUrl, fonts]);
}
