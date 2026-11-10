# Planning Changelog

## 2026-11-10

- Game hotkey suspension no longer polls `active-window` every 2 s, which started a helper process and a conhost each time (60 process starts per idle minute). One long-lived `watch-foreground` helper reports the foreground window on `EVENT_SYSTEM_FOREGROUND`, so suspension reacts at once and idle process starts drop to 0 (`scripts/measure-process-starts.ps1`).

## 2026-10-14

- Replaced fullscreen-app dictation hotkey suspension with game detection: the Windows helper's `active-window` reports `isGame` when the foreground executable is listed in Xbox Game Bar's `HKCU\System\GameConfigStore\Children`. Fullscreen matched every maximized window on a display with an auto-hidden taskbar and could not tell a game from a browser or video player.
- Replaced the per-app Never suspend checkbox with a "Dictation hotkeys in this app" choice of Auto, Always suspend, or Never suspend. Always and Never apply regardless of the global "Suspend dictation hotkeys in games" setting; Auto follows it. Existing settings migrate automatically.

## 2026-07-05

- Implemented Phase 1 of the local Parakeet engine (`planning/parakeet-phase1-plan.md`): NVIDIA Parakeet TDT 0.6B v3 (INT8) as a new local, offline, batch dictation engine alongside Whisper, driven by the external `sherpa-onnx-offline.exe` CLI the same way the app already shells out to whisper.cpp.
- Added parallel model and runtime catalogs (`src/shared/sherpa-models.ts`, `src/shared/sherpa-runtimes.ts`) plus services (`sherpa-model-service.ts`, `sherpa-runtime-service.ts`, `parakeet-asr-provider.ts`); pinned sherpa-onnx `v1.13.3` runtime binaries (CPU shared-MT + CUDA 12.x/cuDNN 9.x) and the Parakeet v3 int8 bundle after verifying the release asset names against GitHub.
- Kept CUDA decoupled from Whisper's hardware auto-selection and left decode-time hotwords behind an experimental toggle that stays disabled unless the downloaded bundle actually ships `bpe.vocab` (it does not today), so dictionary support flows through the existing `applyCorrections` post-processing.
- Added a `local.parakeet` dictation mode surfaced through the unified Models list (the Parakeet bundle downloads/activates like any other model row) plus the experimental hotwords toggle, over a dedicated `sherpa-models:*` / `sherpa-runtime:*` IPC surface. `.tar.bz2` bundles are extracted with the Windows built-in `tar.exe`.
- Verified on NVIDIA hardware that the sherpa CUDA build is not self-contained (`onnxruntime_providers_cuda.dll` needs the CUDA Toolkit 12.x + cuDNN 9.x DLLs on PATH), so the CPU/CUDA selector was pulled from the UI — Parakeet runs CPU-only from the front end (`sherpaRuntimeBackend` stays `cpu`; CUDA remains a settings-only escape hatch). `formatParakeetError` now detects the missing-DLL failure and returns a short, actionable message.

## 2026-07-04

- Diagnosed weird transcript cuts around longer pauses in local dictation: the Handy-parity `SmoothedVad` rewrite dropped the preserved-pause behavior, so `vadPreservedPauseMs` was ignored and every pause beyond the hangover window was butt-spliced out of the audio Whisper decodes.
- Restored bounded pause preservation in the native `SmoothedVad`: silence frames are buffered (capped at `vadPreservedPauseMs`, default 2 s) and flushed when speech resumes, giving local Whisper natural pause cues while the existing local-Whisper silence compaction still guards against sparse files.

## 2026-05-29

- Clarified that the old dense interface is the Debug view, while developer mode means the local developer/preview build state.
- Updated recording planning so capture mode is honored outside the Debug view, while disabling local VAD remains limited to developer builds.
- Added detailed GitHub Release note generation from PR `## Release Notes` sections, with GitHub generated notes retained as the fallback.

## 2026-05-27

- Audited VoxType's native Silero VAD against Handy and captured the pre-fix parity gaps: per-recording helper process startup, timeout-based readiness, stop draining without an end-of-stream sentinel, silent frame drops on VAD errors, and modified hangover/pause smoothing.
- Implemented the Handy-parity direction for shared capture: warmed helper session, explicit ready/start/stop/shutdown commands, exact `SmoothedVad` behavior, VAD-error frame pass-through, and stop-drain sentinel behavior.
- Resolved the capture-mode question: shared CPAL capture is the default Handy-parity path, while WASAPI exclusive capture remains a separate coordination feature.
- Diagnosed a long-pause hallucination case from a saved 280-second WAV: stale hidden release-mode settings had VAD disabled, so packaged release-mode recording now forces local VAD on.
- Diagnosed the latest re-transcription as the same old sparse 280-second WAV being decoded again, then added local Whisper audio preparation that trims/caps silence before decoding and passes `--language auto` for the user-facing auto setting.

## 2026-05-21

- Added a realtime Cloud Dictation idea to insert already-final Live Preview turns immediately on stop when no provisional tail remains.
- Refreshed the Cloud Dictation implementation status and selected
  metadata-only realtime recording diagnostics as the next implementation
  slice.
- Updated the Cloud Dictation implementation status after adding native
  recording diagnostics, leaving realtime app-path reproduction as the next
  debugging step.
- Added the next ten-point Cloud Dictation implementation plan covering
  explicit realtime PCM capture, realtime Prompt Pack verification, realtime
  VAD capability checks, copy cleanup, verification, and final status refresh.
- Updated Cloud Dictation status after completing the ten-point implementation
  pass: explicit realtime PCM capture flagging, realtime Prompt Pack and server
  VAD limitations, Cloud settings copy cleanup, and static verification.
- Corrected the realtime Cloud Dictation status after a live API check showed
  `gpt-realtime-whisper` rejects the transcription `prompt` parameter, and
  noted the native realtime PCM fix from 16 kHz invalid chunks to 24 kHz
  OpenAI-ready chunks.
- Recorded `gpt-realtime-whisper` Prompt Pack and server VAD as known current
  model limitations, keeping realtime sessions on manual commit with
  `turn_detection: null`.
- Added local realtime dictation as a serious future model direction, using
  native PCM capture, rolling Whisper windows, VAD, and local-agreement style
  stable-prefix commits.

## 2026-05-20

- Added a Cloud Dictation implementation status handoff summarizing what is implemented, what is partial, what is missing, and the next realtime debugging milestone.
- Added the Cloud Dictation implementation status document to the planning index.
- Clarified the Cloud Dictation release UI: Dictation Mode belongs on Home, while cloud-only setup and safety controls live on a Cloud page hidden by Offline Mode.
- Added a technical backlog idea to refactor source files over 1,000 lines into deeper renderer, Electron main, and native helper modules.
- Clarified the renderer refactor shape: `App.tsx` owns lifecycle/action wiring, while release/dev view projections moved behind `app-derived-state.ts` and shared state shape lives in `app-state.ts`.

## 2026-05-15

- Clarified the native Silero VAD direction around preserving internal thinking pauses up to a cap so resumed speech and first words remain available to Whisper.
- Added an open question about future VAD presets for natural dictation, low latency, and noisy-room trimming.
- Added the Context Engine as the next dictionary/context integration layer, with glossary language, architecture placement, and roadmap direction.
- Sequenced the first Context Engine slice around post-ASR correction quality before prompt ranking.
- Defined Context Engine correction confidence bands and limited first-version auto-apply behavior to high-confidence corrections.
- Clarified storage cleanup behavior for managed Whisper runtime archives, OCR screenshots, and in-app update installers.
- Added startup cleanup planning for disposable Electron cache folders, partial download/temp files, native recording leftovers, and orphaned transcript audio.

## 2026-05-10

- Added automatic update-check planning: configurable startup/hourly checks, with startup updates allowed to reveal the window despite Start minimized.
- Clarified that unpackaged development and preview builds ignore Start minimized while packaged release builds continue to honor it.

## 2026-05-09

- Captured the product design direction as beginner-friendly first, with a calm, secure, and capable personality.
- Clarified that VoxType should avoid macOS-clone styling while staying Windows-first and approachable.
- Updated dictation hotkey planning so one key handles both tap-to-toggle and hold-to-dictate with a 700 ms hold threshold.

## 2026-05-05

- Added the current single-instance behavior to architecture planning.
- Recorded the decision to rely on Electron's single-instance lock only, without legacy process-name scanning while development builds are maintainer-only.
- Added a recording input device selector that defaults to the current Windows default microphone and uses a selected microphone for future recordings.

## 2026-05-01

- Added short recording start/stop audio cues, ordered around system-audio mute/unmute so the cues remain audible.
- Changed in-app updates to launch the normal one-click NSIS installer instead of silent mode so the installed app can start after the installer finishes.
- Added fullscreen-app dictation hotkey suspension as an accepted Settings behavior.
- Clarified that per-app Never suspend overrides only appear when fullscreen hotkey suspension is enabled.
- Moved the per-app Never suspend control into each app profile instead of listing all profiles under the Settings toggle.

## 2026-04-29

- Clarified that the release Dictionary page should show every latest OCR term in a bounded, scrollable side panel.
- Split the release UI Settings entry into a real Settings page and kept Start with Windows/Start minimized on Home.
- Added Windows login startup as an accepted settings behavior backed by Electron main-process startup integration.
- Made the release sidebar Stable pill a manual update-check action with a cooldown to prevent repeated clicks.
- Added hold-to-dictate planning, including the native helper release-detection approach.
- Clarified that right-clicking hotkey controls clears and unregisters the corresponding shortcut.
- Added hotkey capture behavior that suspends registered global shortcuts and rejects duplicate assignments.
- Added an open release-strategy question about whether VoxType should keep Release Please/Conventional Commits or switch to a T3-style tag-driven workflow.
- Replaced the Release Please/Conventional Commits release plan with a stable-only manual GitHub Actions release workflow using GitHub generated notes grouped by PR labels.
- Updated agent/release planning guidance so public release notes come from PR titles and labels rather than commit messages.
- Made stable GitHub Releases draft by default and added a manual release-notes path for patch releases without enough PR history for useful generated notes.

## 2026-04-27

- Added managed CUDA runtime selection for official `whisper.cpp` v1.8.4 CUDA 12.4 and CUDA 11.8 Windows archives.
- Added a backend preference direction for `auto`, `cpu`, `cuda`, and `vulkan`, with custom Vulkan runtime support until a managed Vulkan archive exists.
- Clarified that custom `whisperExecutablePath` remains the highest-priority override above managed runtime selection.
- Moved the dense current interface behind a Debug view switch and added a simpler default dictation home for release-readiness.
- Added first-run NVIDIA CUDA auto-install as the next release-readiness direction.
- Implemented first-run CUDA setup in the developer runtime UI, including NVIDIA detection, CUDA 12.4/11.8 runtime selection, managed install, and `auto` backend selection.
- Added an always-on-top recording/transcribing overlay with live input level updates from the native recorder.
- Clarified that the developer dictionary panel supports editing entries by clicking them.
- Added TeamViewer insertion limitations and a future remote companion receiver option for cases where clipboard and keyboard forwarding are both unsafe.
- Added Windows Messaging as a planned insertion strategy, including `EM_REPLACESEL`, `WM_SETTEXT`, and TeamViewer-focused `WM_CHAR`/`WM_UNICHAR` experiments.
- Implemented `windowsMessaging` as a selectable insertion mode with native helper `message-text` strategies for focused controls and remote-control character messages.
- Added `remoteClipboard` insertion for TeamViewer/RDP-style targets with clipboard synchronization delay before paste and delayed clipboard restoration after paste.
- Added a developer settings control for `remoteClipboardPasteDelayMs` to tune remote clipboard synchronization timing.
- Moved paste insertion clipboard writes from the native helper to Electron so TeamViewer sees the same clipboard update path as manual copy.
- Added TeamViewer toolbar clipboard actions as the next remote insertion direction: one-time Send Clipboard and Paste clipboard as keystrokes.
- Parked TeamViewer toolbar automation and Windows Messaging for remote dictation; `chunked` remains the default for TeamViewer, AnyDesk, and Remote Desktop.
- Moved remote application defaults back to `chunked` typing while keeping `remoteClipboard` available for manual testing.
- Added developer diagnostics for the Windows helper executable build timestamp and a latest-transcript re-transcribe action that reuses saved audio.
- Normalized `whisper-cli` text output so segment line breaks do not leak into the final visible transcript.
- Defined the default release UI around General, Hotkeys, and Models tabs, with no in-app record button and dense controls kept in the Debug view.
- Clarified main UI defaults: VAD enabled by default, `exclusiveCapturePreferred` as the preferred exposed capture mode, and highest-quality compatible model/runtime choices with automatic fallback.
- Added Models tab requirements for multilingual/non-English Whisper variants and a three-second two-click Confirm delete flow.
- Added a release History tab direction for the 10 latest transcriptions with saved audio playback and cleanup of older entries.
- Promoted Profiles to a release UI tab and clarified which remaining dev surfaces should eventually become user-facing.
- Added per-profile post-transcription hotkeys for app-specific submit/send behavior after inserted dictation.
- Updated the release UI direction to use the cyan component-system language and place the friendly system status summary in the lower-left sidebar.
- Applied the release component-system language across Hotkeys, Models, Profiles, and History with reusable dropdowns, chips, status badges, icon buttons, toast, tooltip, and segmented-control patterns.

## 2026-04-28

- Added Microsoft VibeVoice-ASR as a future optional long-form ASR engine idea and captured the open question around Windows-local practicality.
- Reworked the recording overlay direction around a compact, slower canvas vertical-bar input gain timeline with a silent baseline and green/yellow/red peak zones.
- Added the release artifact automation direction: Release Please-created releases should trigger a Windows NSIS packaging job that uploads installer artifacts to the GitHub Release.
- Clarified the non-developer Dictionary page direction: saved entries and OCR terms are the main view, while add/edit entry forms open in compact modal dialogs.
- Added user-facing Whisper language selection with a global `auto` default, per-profile `inherit` default, and concrete language overrides passed to `whisper-cli`.
- Added the in-app update direction: the Stable badge becomes an orange Update action when a newer GitHub Release installer is available, downloads the NSIS setup, launches it silently, and quits VoxType.
- Clarified that release app profiles should stay compact and open into a settings modal that can grow with future per-profile controls, including profile removal.
- Added developer-build detection to show a `-dev` version suffix and hide the Debug button in installed builds.
- Added fixed-size main window behavior with no maximize control and a subtle startup UI fade-in.
- Changed Start minimized and the titlebar minimize control to hide the main window to the tray/task icon instead of using Windows minimize, while keeping the talking overlay independent.
- Added tray icon double-click restore behavior for opening the main window from hidden startup mode.
- Cleaned up first GitHub release planning by removing duplicate artifact workflow direction, updating the bootstrap version to `0.2.0`, pruning resolved open questions, and adding known first-release limitations.
- Added release planning for aligning the Rust Windows helper version with the app package version starting from the `0.3.1` public release line.
- Added packaged app identity guidance so installed Windows builds use the VoxType executable/app name instead of Electron where Windows shell surfaces support it.
- Added SHA256 checksum generation and upload for Windows release artifacts while installers remain unsigned.

## 2026-04-26

- Made GPU acceleration the first Phase 5 priority, with automatic GPU/VRAM detection and per-model fit checks as the initial slice.
- Added Whisper GPU research notes covering `whisper.cpp` CUDA/Vulkan/OpenVINO support, Python Whisper CUDA caveats, and Faster Whisper as a later optional runtime.
- Added a hardware capability service to the architecture notes for detecting CUDA/Vulkan suitability and VRAM before recommending GPU Whisper runtimes.
- Confirmed the local hardware detector reports the user's GPU as capable of hardware acceleration, making managed GPU runtime acquisition the next GPU work item.
- Added Windows Media OCR as a native Rust-helper OCR provider/benchmark and fixed active-window screenshot offsets by using DWM extended frame bounds.
- Removed the heavyweight OCR runtime path and made Windows Media OCR the Phase 4 OCR direction for screenshot-based context.
- Wired global-hotkey dictation to capture active-window OCR context, extract conservative terms, and feed them into the Whisper prompt path.
- Added an editable Whisper prompt override in the dictation UI, with a Default action that returns to the generated dictionary/OCR prompt.
- Moved active-window OCR for global-hotkey dictation into a background session update so microphone recording starts immediately and short recordings can proceed without OCR context.
- Added conservative OCR-term post-processing, separate OCR correction reporting, and one-click OCR term promotion into the dictionary.
- Added Windows OCR tiling based on `OcrEngine::MaxImageDimension` so large active-window screenshots, including 4K-sized windows, can be recognized in overlapping chunks.
- Added raw OCR text diagnostics beside filtered OCR terms in the dictation UI.
- Added OCR term extraction modes (`strict`, `balanced`, `broad`), rejected-candidate diagnostics, and copy buttons for raw OCR text and extracted terms.
- Fixed global-hotkey OCR capture to screenshot the captured target hwnd instead of whichever window is foreground when OCR starts.
- Marked Phase 4 OCR context as good enough for now, with final UI direction reduced to a simple OCR enable/disable control and detailed OCR output kept as diagnostics.

## 2026-04-25

- Started the first OCR provider path with a managed local runtime experiment before replacing it with native Windows OCR.
- Started Phase 4 with native screenshot capture for active-window and full-screen OCR context, plus renderer preview plumbing.
- Added transcript consistency as a planned VoxType layer for stable punctuation, casing, spacing, and app/profile style levels.
- Clarified that raw ASR output should be preserved separately from the final post-processed inserted text.
- Clarified the recording-path difference between VoxType and Handy, and captured native microphone capture as the likely next fix if renderer/WebAudio capture still crackles during longer recordings.
- Promoted native CPAL microphone recording through the Windows helper to the capture direction.
- Removed the browser recording/VAD fallback direction and promoted native Silero VAD through the Windows helper using Handy-style `vad-rs`, Silero v4, 30 ms frames, and smoothing.
- Fixed a native WAV writer sign bug that rectified negative samples into positive values, causing severely distorted audio from the Rust helper recordings.
- Reworked Phase 3.6 around WASAPI exclusive capture, exclusive-format negotiation, and global hotkey coordination fallback instead of profile-bound hotkeys.

## 2026-04-24

- Created initial planning directory.
- Captured VoxType product vision.
- Set direction as Windows-first Electron app.
- Set Whisper as main ASR engine.
- Moved Parakeet V3 to optional later engine.
- Defined dictionary as local context/correction layer.
- Added OCR-derived temporary dictionary as a signature feature.
- Added Windows insertion strategies: clipboard, keyboard emulation, chunked typing, UI Automation.
- Added roadmap from MVP dictation through OCR, polish, and optional engines.
- Created a project-specific Codex skill, `voxtype-planning-steward`, to keep planning files updated in future sessions.
- Added release and changelog strategy using Conventional Commits plus Release Please as the initial recommendation.
- Started the basic Electron app scaffold with TypeScript, React, electron-vite, a preload bridge, tray setup, and an initial VoxType status screen.
- Added concrete Release Please configuration, GitHub Actions workflow, PR template, and contribution notes for consistent public changelogs.
- Added GitHub CI build checks for `bun install --frozen-lockfile` and `bun run build`.
- Added the first persistent settings foundation with typed settings, main-process JSON storage, preload IPC methods, and a renderer settings panel.
- Added Release Please troubleshooting note for GitHub Actions pull request permission errors.
- Completed the first Phase 1 dictation vertical slice: Whisper model catalog/downloads, microphone WAV recording, configured `whisper-cli` transcription, clipboard-ready insertion, global shortcut to show VoxType, and local transcript history.
- Added managed Windows CPU x64 `whisper.cpp` runtime acquisition from official `ggml-org/whisper.cpp` `v1.8.4` release assets, with UI install status and automatic use before falling back to `whisper-cli`.
- Started Phase 2 with a Rust native Windows helper scaffold, foreground active-window detection, Electron IPC integration, and a renderer Windows integration panel.
- Added native clipboard paste insertion through the Rust helper, including a `paste-text` command, Electron insertion IPC, and a renderer "Paste To Active App" action for the latest transcript.
- Added global `Ctrl+Alt+Space` dictation toggle that captures the target window before recording, stops/transcribes on the second press, refocuses the captured app, and pastes the transcript without requiring VoxType button clicks.
- Made the dictation and show-window global hotkeys configurable through persisted settings, with registration status shown in the UI.
- Replaced manual hotkey text entry with key-combination capture controls in the settings UI.
- Added optional system-audio mute while recording, backed by a Windows Core Audio command in the native helper.
- Replaced deprecated `ScriptProcessorNode` microphone capture with an `AudioWorkletNode` recorder.
- Added direct Unicode keyboard insertion and configurable chunked typing for remote or slow target apps.
- Fixed target-window focusing so insertion no longer un-maximizes maximized applications.
- Added an insertion test panel for captured target apps with clipboard, Unicode typing, and chunked typing checks.
- Added auto-created per-app profiles with editable insertion mode and saved writing style defaults for browsers, remote apps, terminals, and Outlook.
- Implemented restore-clipboard behavior for paste insertion, including common rich clipboard content snapshots.
- Moved into Phase 3 with a local dictionary store, dictionary UI, replacement rules, simple correction memory, fix-latest correction capture, and Whisper prompt context generation.
- Planned local voice activity detection as Phase 3.5, with Silero VAD via ONNX as the preferred first direction for speech gating and silence trimming.
- Clarified that Silero VAD should cut silent/non-speech parts from recordings before Whisper, not stop the recording automatically.
- Implemented the first Phase 3.5 slice with bundled Silero VAD/ONNX Runtime assets, post-recording silence trimming, VAD settings, no-speech skip behavior, fallback to untrimmed audio if VAD fails, and a trimming summary in the dictation UI.
- Added Phase 3.6 recording coordination for communication apps, with Discord-style mute/unmute hotkey automation as the preferred first approach instead of trying to globally mute other microphone consumers.
- Added saved processed-audio playback to transcript history so VAD trimming problems can be debugged by listening to the exact WAV sent to Whisper.
- Deepened the Handy comparison for VAD/audio quality. Updated VoxType's Phase 3.5 direction toward high-quality resampling and conservative edge-only VAD trimming until Handy-style frame smoothing/native VAD is available.
