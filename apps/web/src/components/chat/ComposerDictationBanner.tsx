import { CheckIcon, CircleAlertIcon, MicIcon, RotateCcwIcon, XIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { cn } from "~/lib/utils";
import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";
import { ComposerBanner } from "./ComposerBanner";
import { formatDictationElapsed, formatModelDownloadProgress } from "./ComposerDictation";
import type { DictationProgress } from "./dictationTypes";

export type ComposerDictationPhase = "preparing" | "recording" | "finishing" | "error";

const WAVEFORM_BAR_COUNT = 16;

/**
 * Live level bars driven from an AnalyserNode, written straight to the DOM so
 * recording never re-renders the composer at frame rate.
 */
function DictationWaveform({ stream }: { readonly stream: MediaStream }) {
  const barsRef = useRef<Array<HTMLSpanElement | null>>([]);
  const levelsRef = useRef<Array<number>>(Array.from({ length: WAVEFORM_BAR_COUNT }, () => 0));

  useEffect(() => {
    const AudioContextClass =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioContextClass) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    const context = new AudioContextClass();
    const source = context.createMediaStreamSource(stream);
    const analyser = context.createAnalyser();
    analyser.fftSize = 512;
    source.connect(analyser);
    const samples = new Uint8Array(analyser.fftSize);
    let frame = 0;
    const tick = () => {
      frame = window.requestAnimationFrame(tick);
      analyser.getByteTimeDomainData(samples);
      let sum = 0;
      for (const sample of samples) {
        const centered = (sample - 128) / 128;
        sum += centered * centered;
      }
      const level = Math.min(1, Math.sqrt(sum / samples.length) * 4);
      const levels = levelsRef.current;
      levels.push(level);
      levels.shift();
      for (let index = 0; index < WAVEFORM_BAR_COUNT; index += 1) {
        const bar = barsRef.current[index];
        if (!bar) continue;
        const value = levels[index] ?? 0;
        bar.style.opacity = `${0.25 + value * 0.75}`;
        bar.style.transform = `scaleY(${0.12 + value * 0.88})`;
      }
    };
    frame = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(frame);
      source.disconnect();
      void context.close();
    };
  }, [stream]);

  return (
    <span aria-hidden className="flex h-4 min-w-0 flex-1 items-center gap-0.5 overflow-hidden">
      {Array.from({ length: WAVEFORM_BAR_COUNT }, (_, index) => (
        <span
          // Bars are positional levels, not items: index keys are stable here.
          key={index}
          ref={(node) => {
            barsRef.current[index] = node;
          }}
          className="w-0.5 flex-none rounded-full bg-foreground"
          style={{ height: 16, transform: "scaleY(0.12)", opacity: 0.25 }}
        />
      ))}
    </span>
  );
}

function DictationElapsed() {
  // This mounts only while recording, so its own mount time is the run start;
  // a parent-held timestamp can go stale across fast re-runs and HMR.
  const [startedAt] = useState(() => Date.now());
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const interval = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(interval);
  }, []);
  return (
    <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
      {formatDictationElapsed((now - startedAt) / 1000)}
    </span>
  );
}

interface ComposerDictationBannerProps {
  readonly phase: ComposerDictationPhase;
  readonly progress: DictationProgress | null;
  readonly error: string | null;
  readonly stream: MediaStream | null;
  readonly onFinish: () => void;
  readonly onCancel: () => void;
  readonly onDismissError: () => void;
  readonly onRetry?: () => void;
}

/** The banner row above the composer while dictation runs (or after it fails). */
export function ComposerDictationBanner(props: ComposerDictationBannerProps) {
  const { phase, progress, error, stream } = props;
  const isError = phase === "error";
  const downloading =
    phase === "preparing" &&
    progress &&
    progress.phase === "download" &&
    !progress.cached
      ? formatModelDownloadProgress(progress.loaded, progress.total)
      : null;
  const statusLabel = isError
    ? (error ?? "Voice input failed.")
    : phase === "preparing"
      ? (downloading ?? "Preparing the speech model…")
      : phase === "finishing"
        ? "Finishing transcription…"
        : "Listening…";

  return (
    <ComposerBanner.Row>
      <ComposerBanner.Icon>
        {isError ? (
          <CircleAlertIcon />
        ) : phase === "recording" ? (
          <MicIcon />
        ) : (
          <Spinner />
        )}
      </ComposerBanner.Icon>
      <ComposerBanner.Content>
        {phase === "recording" && stream ? (
          <span className="flex min-w-0 flex-1 items-center gap-2">
            <DictationWaveform stream={stream} />
            <DictationElapsed />
          </span>
        ) : (
          <span
            role={isError ? "alert" : "status"}
            className={cn("truncate", isError && "text-destructive")}
          >
            {statusLabel}
          </span>
        )}
      </ComposerBanner.Content>
      <ComposerBanner.Actions>
        {isError ? (
          <>
            {props.onRetry ? (
              <Button
                size="xs"
                variant="ghost"
                aria-label="Retry voice input"
                onClick={props.onRetry}
              >
                <RotateCcwIcon className="size-3.5" />
                Retry
              </Button>
            ) : null}
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label="Dismiss voice input error"
              onClick={props.onDismissError}
            >
              <XIcon className="size-3.5" />
            </Button>
          </>
        ) : (
          <>
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label={phase === "recording" ? "Cancel dictation" : "Cancel voice input"}
              disabled={phase === "finishing"}
              onClick={props.onCancel}
            >
              <XIcon className="size-3.5" />
            </Button>
            {phase === "recording" ? (
              <Button
                size="icon-xs"
                variant="default"
                aria-label="Finish dictation"
                onClick={props.onFinish}
              >
                <CheckIcon className="size-3.5" />
              </Button>
            ) : null}
          </>
        )}
      </ComposerBanner.Actions>
    </ComposerBanner.Row>
  );
}
