import type { ModelName, ProgressInfo, TinyAsr, Word } from "tinyasr-webgpu";

import { resolveDictationPack, type ResolvedDictationPack } from "./ComposerDictation";

/**
 * The language pack covering `locale`, resolved against the engine's own
 * catalog. Importing the catalog lazily keeps the recognizer out of the
 * composer's initial bundle.
 */
export async function resolveDictationPackForLocale(
  locale: string,
): Promise<ResolvedDictationPack | null> {
  const { MODELS } = await import("tinyasr-webgpu");
  const resolved = resolveDictationPack(locale, MODELS);
  return resolved ? { model: resolved.model, language: resolved.language } : null;
}

export interface DictationEngine {
  readonly asr: TinyAsr;
  readonly wordsToText: (words: readonly Word[]) => string;
}

export interface DictationLoadOptions {
  readonly onProgress?: (progress: ProgressInfo) => void;
  readonly signal?: AbortSignal;
}

let active: { readonly model: string; readonly promise: Promise<DictationEngine> } | null = null;

/**
 * Loads (once per language pack) the on-device TinyASR recognizer. The heavy
 * package — worker, WASM and shaders — is a dynamic import so it never enters
 * the composer's initial bundle; the ~30–40 MB model downloads from
 * Hugging Face on first use and then lives in Cache Storage.
 */
export function loadDictationEngine(
  model: string,
  options: DictationLoadOptions = {},
): Promise<DictationEngine> {
  if (active?.model === model) {
    return active.promise;
  }
  const previous = active;
  const promise = (async (): Promise<DictationEngine> => {
    const loaded = await import("tinyasr-webgpu");
    const capabilities = await loaded.getCapabilities();
    if (!capabilities.webgpu.available && !capabilities.wasm.simd) {
      throw new Error(
        "Voice input needs WebGPU or WebAssembly SIMD, which this browser does not offer.",
      );
    }
    options.signal?.throwIfAborted();
    const asr = await loaded.TinyAsr.create({
      model: model as ModelName,
      backend: "auto",
      ...(options.onProgress ? { onProgress: options.onProgress } : {}),
      ...(options.signal ? { signal: options.signal } : {}),
    });
    return { asr, wordsToText: loaded.wordsToText };
  })();
  active = { model, promise };
  // A failed or cancelled load must not poison later attempts.
  promise.catch(() => {
    if (active?.promise === promise) active = null;
  });
  void previous?.promise
    .then((engine) => engine.asr.dispose())
    .catch(() => undefined);
  return promise;
}

/** User-facing copy for a dictation failure, keyed off the engine's error codes. */
export function dictationErrorMessage(error: unknown): string {
  if (error instanceof Error && error.name === "AbortError") {
    return "Voice input was cancelled.";
  }
  // getUserMedia failures are DOMExceptions raised before the engine loads.
  if (error instanceof DOMException) {
    switch (error.name) {
      case "NotAllowedError":
      case "SecurityError":
        return "Microphone access was blocked. Allow the microphone for this site and try again.";
      case "NotFoundError":
      case "OverconstrainedError":
        return "No microphone was found. Connect one and try again.";
      case "NotReadableError":
        return "The microphone is busy in another app. Close it there and try again.";
      default:
        break;
    }
  }
  const code =
    typeof error === "object" && error !== null && "code" in error
      ? String((error as { code?: unknown }).code)
      : null;
  switch (code) {
    case "MODEL_DOWNLOAD":
      return "Couldn't download the speech model. Check your connection and try again.";
    case "MODEL_INTEGRITY":
    case "MODEL_FORMAT":
      return "The downloaded speech model was corrupted. Try again.";
    case "MICROPHONE":
      return "Microphone access is required for voice input.";
    case "WASM_UNAVAILABLE":
    case "WEBGPU_UNAVAILABLE":
    case "WEBGPU_DEVICE_LOST":
    case "WEBGPU_ERROR":
      return "Voice input isn't supported in this browser.";
    case "LANGUAGE":
      return "Voice input is not available for this language.";
    default:
      return error instanceof Error && error.message
        ? error.message
        : "Voice input failed. Try again.";
  }
}
