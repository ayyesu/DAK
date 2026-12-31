# Voice input

Transcription edits a composer draft. It does not submit an agent turn. Audio is
temporary client input, and only normal message submission sends the resulting
text. Mobile transcribes locally on supported iOS devices; web and desktop
dictate with [TinyASR](https://github.com/dkaraush/tinyasr) in the browser.
Environment-backed transcription is not implemented on either surface.

On web and desktop the recognizer is `tinyasr-webgpu`, code-split behind a
dynamic import in the composer's dictation block
([`dictationEngine.ts`](../../apps/web/src/components/chat/dictationEngine.ts)):
the worker and WASM build load on first use, then the language pack for the
browser locale downloads from the published model files into Cache Storage.
WebGPU runs the encoder where available (desktop CSP already allows
`'wasm-unsafe-eval'` and blob workers); otherwise recognition falls back to
the WASM build. Streaming is live rather than record-then-transcribe: interim
words replace the selection captured at dictation start through a guarded
range replacement, so an edit made while speaking stops dictation instead of
being overwritten, and cancelling restores the replaced selection. Enter
while recording finishes dictation instead of submitting interim text.

The [shared controller](../../packages/client-runtime/src/voice-input/controller.ts)
owns the operation while the client supplies capture and transcription. Preparation
binds the transcriber and resolved locale for the whole recording. Draft ownership,
text, and revision are captured before recording and checked before insertion, so
a late transcript cannot overwrite a draft that was edited or replaced.

Cancellation invalidates a result immediately, but resources stay owned until the
underlying work settles. Apple's native transcription call cannot be interrupted
once started. Releasing the session or deleting its recording when the abort signal
fires would race that work. The [transcription contract](../../packages/client-runtime/src/voice-input/transcription.ts)
therefore requires implementations to settle only after their work has stopped;
the [Apple binding](../../apps/mobile/src/native/voiceTranscription.ios.ts) checks
cancellation between native calls and discards late results.
