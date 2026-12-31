import type { ProgressInfo } from "tinyasr-webgpu";

/** One dictation model's download/load progress, as shown in the banner. */
export type DictationProgress = Pick<ProgressInfo, "phase" | "loaded" | "total" | "cached">;
