import { app, BrowserWindow, Menu, Tray, globalShortcut, ipcMain, nativeImage, screen } from "electron";
import { join } from "node:path";
import { getDictationMode } from "../shared/asr";
import { getOpenAiModelIdForMode, OPENAI_TRANSCRIBE_MODEL_ID } from "../shared/openai-models";
import { resolveCloudPromptPackOcrEnabled } from "../shared/cloud-prompt-pack-settings";
import { getCloudDictationReadiness } from "../shared/cloud-status";
import { type DictionaryCreateInput, type DictionaryPatch } from "../shared/dictionary";
import { getElevationPresentation } from "../shared/elevation";
import { buildOcrPromptContext, type OcrPromptContext } from "../shared/ocr-context";
import { type SpeechSegment } from "../shared/speech-segments";
import { type AppProfile, type AppProfileEditableFields, type AppSettings, type InsertionMode, type SettingsPatch, findAppProfile, shouldSuspendDictationHotkeys } from "../shared/settings";
import { type CursorContext } from "../shared/cursor-context";
import { type HotkeyStatus, isModifierOnlyAccelerator } from "../shared/hotkeys";
import {
  type ActiveWindowInfo,
  type AppRestartOptions,
  type AppRestartResult,
  type DictationHotkeyState,
  type NativeRecordingOptions,
  type RecordingOverlayState
} from "../shared/windows-helper";
import { DictionaryStore } from "./dictionary-store";
import { ElevationService } from "./elevation-service";
import { HardwareService } from "./hardware-service";
import { HistoryStore } from "./history-store";
import { InsertionService } from "./insertion-service";
import { LlmCleanupService } from "./llm-cleanup-service";
import { ModelService } from "./model-service";
import { ModifierHotkeys, type ModifierHotkeyPress } from "./modifier-hotkeys";
import { OcrService } from "./ocr-service";
import { OpenAiFileAsrProvider } from "./openai-asr-provider";
import { AnthropicCredentialStore } from "./api-key-store";
import { OpenAiCredentialStore } from "./openai-credential-store";
import { buildCloudPromptPack } from "./prompt-pack";
import { RealtimeAudioBuffer } from "./realtime-audio-buffer";
import { RealtimeCloudHistoryService } from "./realtime-cloud-history-service";
import { RealtimeCloudSession } from "./realtime-cloud-session";
import { ParakeetAsrProvider } from "./parakeet-asr-provider";
import { RuntimeService } from "./runtime-service";
import { SettingsStore } from "./settings-store";
import { SherpaModelService } from "./sherpa-model-service";
import { SherpaRuntimeService } from "./sherpa-runtime-service";
import { cleanupStartupStorage } from "./startup-cleanup";
import { TranscriptionService } from "./transcription-service";
import { UpdateService } from "./update-service";
import { WindowsHelperService } from "./windows-helper-service";
let mainWindow: BrowserWindow | null = null;
let overlayWindow: BrowserWindow | null = null;
let overlayState: RecordingOverlayState = { visible: false, mode: "recording", level: 0, message: "Recording" };
let tray: Tray | null = null;
let dictationHotkeyState: DictationHotkeyState = { recording: false, sessionId: 0, target: null, ocrContext: null };
// Text before the cursor when the last hotkey dictation started; attached to that dictation's cleanup.
let lastCursorContext: { processName: string | null; context: CursorContext } | null = null;
let nextDictationSessionId = 1;
let registeredShowWindowHotkey: string | null = null;
let registeredDictationHotkey: string | null = null;
let registeredDictationHoldHotkey: string | null = null;
let dictationSuspendedForGame = false;
let suspendedProcessName: string | null = null;
let activeModelJobs = 0;
// A dictation needs its models from the start of the recording until its audio has been transcribed.
let dictationAudio: "none" | "recording" | "awaitingTranscription" = "none";
let foregroundWatch: Promise<{ stop: () => void }> | null = null;
let foregroundWindow: ActiveWindowInfo | null = null;
let updateCheckTimer: ReturnType<typeof setInterval> | null = null;
let hotkeysManuallySuspended = false;
let revealMainWindowOnReady = false;
let currentProcessElevated = false;
const holdToDictateThresholdMs = 700;
const updateCheckIntervalMs = 60 * 60 * 1000;
const foregroundWatchRestartDelayMs = 2_000;
const isDeveloperBuild = !app.isPackaged;
const hasDevRendererUrl = Boolean(process.env.ELECTRON_RENDERER_URL);
// Sizes of the overlay card. The window adds a transparent margin for the card's shadow.
const compactOverlayBounds = {
  width: 292,
  height: 44
};
const livePreviewOverlayBounds = {
  width: 520,
  height: 180
};
const errorOverlayWidth = 440;
const errorOverlayDurationMs = 30_000;
// Room for the card's drop shadow (10 px down, 28 px blur); smaller margins clip it into a visible box.
const overlayShadowMargin = 40;
// The error card reports its height once rendered (see recording-overlay:fit-error).
let errorOverlayHeight = 88;
let errorOverlayTimer: ReturnType<typeof setTimeout> | null = null;
const settingsStore = new SettingsStore();
const dictionaryStore = new DictionaryStore();
const historyStore = new HistoryStore();
const modelService = new ModelService(settingsStore);
const runtimeService = new RuntimeService();
const sherpaModelService = new SherpaModelService(settingsStore);
const sherpaRuntimeService = new SherpaRuntimeService();
const parakeetAsrProvider = new ParakeetAsrProvider();
const hardwareService = new HardwareService();
const windowsHelperService = new WindowsHelperService();
const elevationService = new ElevationService(windowsHelperService);
const modifierHotkeys = new ModifierHotkeys((accelerators, onEvent, onExit) =>
  windowsHelperService.watchModifierHotkeys(accelerators, onEvent, onExit)
);
const ocrService = new OcrService(windowsHelperService);
const openAiCredentialStore = new OpenAiCredentialStore();
const openAiFileAsrProvider = new OpenAiFileAsrProvider(openAiCredentialStore);
const updateService = new UpdateService();
const anthropicCredentialStore = new AnthropicCredentialStore();
const llmCleanupService = new LlmCleanupService(settingsStore, dictionaryStore, hardwareService, {
  openai: openAiCredentialStore,
  anthropic: anthropicCredentialStore
});
const transcriptionService = new TranscriptionService(
  settingsStore,
  historyStore,
  runtimeService,
  dictionaryStore,
  windowsHelperService,
  llmCleanupService,
  sherpaModelService,
  sherpaRuntimeService,
  parakeetAsrProvider
);
const realtimeCloudHistoryService = new RealtimeCloudHistoryService(dictionaryStore, historyStore, llmCleanupService);
let activeRealtimeCloudSession: RealtimeCloudSession | null = null;
let activeRealtimeCloudProcessName: string | null = null;
const realtimeAudioBuffer = new RealtimeAudioBuffer();
let lastRealtimeCloudSessionError: {
  error: Error;
  recordedAtMs: number;
} | null = null;
const lastRealtimeCloudSessionErrorTtlMs = 30000;
const insertionService = new InsertionService(windowsHelperService, settingsStore);
app.setName("VoxType");
if (process.platform === "win32") {
  app.setAppUserModelId("com.voxtype.app");
}
const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on("second-instance", showMainWindow);
}
function getAppIconPath(): string {
  const resourcesRoot = app.isPackaged ? process.resourcesPath : join(app.getAppPath(), "resources");
  return join(resourcesRoot, "icons", "voxtype.ico");
}
async function applyStartupSettings(settings: AppSettings): Promise<void> {
  await elevationService.syncStartupRegistration(settings);
  refreshTrayMenu(settings);
}
async function applySettingsSideEffects(settings: AppSettings): Promise<void> {
  await applyStartupSettings(settings);
  startAutomaticUpdateChecks(settings);
  void llmCleanupService.applySettings();
  void transcriptionService.applySettings();
  await registerConfiguredHotkeys();
}
async function restartApp(options: AppRestartOptions = {}): Promise<AppRestartResult> {
  const settings = await settingsStore.get();
  const asAdministrator = options.asAdministrator ?? settings.runAsAdministrator;
  return elevationService.restart({
    asAdministrator,
    beforeRelaunch: () => {
      unregisterConfiguredHotkeys();
      app.releaseSingleInstanceLock();
    },
    onRelaunchAborted: async () => {
      app.requestSingleInstanceLock();
      await registerConfiguredHotkeys();
    }
  });
}
function stopLocalModelsIfIdle(): void {
  if (dictationAudio !== "none" || activeModelJobs > 0) {
    return;
  }
  llmCleanupService.stop();
  transcriptionService.stop();
}
/** Ends the wait for a transcription; a recording that is already running again keeps its models. */
function endTranscriptionWait(): void {
  if (dictationAudio === "awaitingTranscription") {
    dictationAudio = "none";
  }
}
/** Runs a job that uses the local models, then frees their memory unless something else still needs them. */
async function runModelJob<T>(job: () => Promise<T>): Promise<T> {
  activeModelJobs += 1;
  endTranscriptionWait();
  try {
    return await job();
  } finally {
    activeModelJobs -= 1;
    stopLocalModelsIfIdle();
  }
}
function shouldStartMinimized(settings: AppSettings): boolean {
  return !isDeveloperBuild && settings.startMinimized;
}
function createWindow(): void {
  const presentation = getElevationPresentation({
    isElevated: currentProcessElevated,
    runAsAdministrator: false
  });
  mainWindow = new BrowserWindow({
    width: 1100, height: 760, minWidth: 900, minHeight: 620,
    resizable: false, maximizable: false, title: presentation.windowTitle,
    icon: getAppIconPath(), frame: false, autoHideMenuBar: true,
    backgroundColor: "#101114", show: false,
    webPreferences: { preload: join(__dirname, "../preload/index.mjs"), contextIsolation: true, nodeIntegration: false, sandbox: false }
  });
  mainWindow.once("ready-to-show", () => {
    void (async () => {
      const settings = await settingsStore.get();
      if (shouldStartMinimized(settings) && !revealMainWindowOnReady) {
        mainWindow?.hide();
        return;
      }
      mainWindow?.show();
    })();
  });
  mainWindow.on("closed", () => {
    mainWindow = null;
    if (overlayWindow && !overlayState.visible) {
      overlayWindow.destroy();
      overlayWindow = null;
    }
  });
  if (hasDevRendererUrl && process.env.ELECTRON_RENDERER_URL) {
    void mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL);
    mainWindow.webContents.openDevTools({ mode: "detach" });
  } else {
    void mainWindow.loadFile(join(__dirname, "../renderer/index.html"));
  }
}
function refreshTrayMenu(settings: AppSettings): void {
  if (!tray) {
    return;
  }
  const presentation = getElevationPresentation({
    isElevated: currentProcessElevated,
    runAsAdministrator: settings.runAsAdministrator
  });
  tray.setToolTip(presentation.trayTooltip);
  tray.setContextMenu(
    Menu.buildFromTemplate([
      {
        label: presentation.trayStatusLabel,
        enabled: false
      },
      { type: "separator" },
      {
        label: "Show VoxType",
        click: showMainWindow
      },
      {
        label: presentation.trayRestartLabel,
        click: () => {
          void restartApp({ asAdministrator: settings.runAsAdministrator });
        }
      },
      {
        label: "Quit",
        click: () => { app.quit(); }
      }
    ])
  );
}
function createTray(settings: AppSettings): void {
  const icon = nativeImage.createFromPath(getAppIconPath());
  tray = new Tray(icon);
  tray.on("double-click", showMainWindow);
  refreshTrayMenu(settings);
}
function showMainWindow(): void {
  if (!mainWindow) {
    createWindow();
    return;
  }
  if (mainWindow.isMinimized()) {
    mainWindow.restore();
  }
  mainWindow.setSkipTaskbar(false);
  mainWindow.show();
  mainWindow.focus();
}
function sendUpdateStatus(): void {
  mainWindow?.webContents.send("app-update-status", updateService.getStatus());
}
async function checkForUpdates(options: { revealWindowOnAvailable?: boolean } = {}): Promise<void> {
  const settings = await settingsStore.get();
  if (!settings.automaticUpdateChecksEnabled) {
    return;
  }
  const checkPromise = updateService.check();
  sendUpdateStatus();
  const status = await checkPromise;
  sendUpdateStatus();
  if (options.revealWindowOnAvailable && status.available) {
    revealMainWindowOnReady = true;
    showMainWindow();
  }
}
function stopAutomaticUpdateChecks(): void {
  if (!updateCheckTimer) {
    return;
  }
  clearInterval(updateCheckTimer);
  updateCheckTimer = null;
}
function cancelActiveRealtimeCloudSession(reason: string, error?: Error): void {
  activeRealtimeCloudSession?.cancel(reason);
  activeRealtimeCloudSession = null;
  activeRealtimeCloudProcessName = null;
  lastRealtimeCloudSessionError = error
    ? {
        error,
        recordedAtMs: Date.now()
      }
    : null;
}
function appendRealtimePcm16AudioSafely(bytes: Uint8Array): Error | null {
  return realtimeAudioBuffer.appendSafely(activeRealtimeCloudSession, bytes, (streamingError) => {
    cancelActiveRealtimeCloudSession(
      "Realtime Cloud Dictation stopped because audio streaming failed.",
      streamingError
    );
    updateOverlay({
      mode: "finalizing",
      cloudProviderLabel: "Cloud Dictation",
      message: streamingError.message
    });
  });
}
function resetPendingRealtimePcm16Audio(): void {
  realtimeAudioBuffer.resetPending();
}
function resetRecordingRealtimePcm16Counters(): void {
  realtimeAudioBuffer.resetRecordingCounters();
}
function drainPendingRealtimePcm16Audio(): Error | null {
  return realtimeAudioBuffer.drainPending(
    activeRealtimeCloudSession,
    appendRealtimePcm16AudioSafely,
    () => {
    updateOverlay({
      mode: "finalizing",
      cloudProviderLabel: "Cloud Dictation",
      message: "Realtime startup buffer limit reached; oldest microphone audio was dropped."
    });
    }
  );
}
function appendRealtimeFallbackWavAudio(
  session: RealtimeCloudSession,
  wavBytes: Uint8Array | undefined
): void {
  realtimeAudioBuffer.appendFallbackWav(session, wavBytes);
}
function resolveProfileWhisperLanguage(
  settings: AppSettings,
  profile: AppProfile | null
): AppSettings["whisperLanguage"] {
  return profile?.whisperLanguage && profile.whisperLanguage !== "inherit"
    ? profile.whisperLanguage
    : settings.whisperLanguage;
}
function startAutomaticUpdateChecks(settings: AppSettings): void {
  stopAutomaticUpdateChecks();
  if (!settings.automaticUpdateChecksEnabled) {
    return;
  }
  updateCheckTimer = setInterval(() => {
    void checkForUpdates();
  }, updateCheckIntervalMs);
}
/** `discard` stops without transcribing: the hotkey press turned out to be part of another shortcut. */
function stopDictationHotkey(discard = false): boolean {
  if (!dictationHotkeyState.recording) {
    return false;
  }
  logRealtimeTiming(discard ? "dictation discarded" : "dictation stop hotkey received", {
    process: "main",
    sessionId: dictationHotkeyState.sessionId
  });
  const payload = {
    sessionId: dictationHotkeyState.sessionId,
    target: dictationHotkeyState.target,
    ocrContext: dictationHotkeyState.ocrContext,
    ...(discard ? { discard } : {})
  };
  dictationHotkeyState = {
    ...dictationHotkeyState,
    recording: false,
    ocrContext: null
  };
  mainWindow?.webContents.send("dictation-hotkey-stop", payload);
  return true;
}
function logRealtimeTiming(event: string, details: Record<string, unknown> = {}): void {
  console.info("[voxtype] realtime timing", {
    event,
    at: new Date().toISOString(),
    monotonicMs: Math.round(performance.now()),
    ...details
  });
}
async function startDictationHotkey(): Promise<number | null> {
  if (dictationHotkeyState.recording) {
    return null;
  }
  const target = await windowsHelperService.getActiveWindow().catch(() => null);
  const sessionId = nextDictationSessionId++;
  // Read right away, while the target app still has keyboard focus.
  lastCursorContext = null;
  void windowsHelperService.getFocusedText().then((context) => {
    if (context && dictationHotkeyState.sessionId === sessionId) {
      lastCursorContext = { processName: target?.processName ?? null, context };
    }
  }, () => undefined);
  await settingsStore.ensureAppProfile(target);
  dictationHotkeyState = {
    recording: true,
    sessionId,
    target,
    ocrContext: null
  };
  void captureActiveWindowOcrContext(target).then((ocrContext) => {
    if (!dictationHotkeyState.recording || dictationHotkeyState.sessionId !== sessionId) {
      return;
    }
    dictationHotkeyState = {
      ...dictationHotkeyState,
      ocrContext
    };
    mainWindow?.webContents.send("dictation-ocr-context", { sessionId, ocrContext });
  });
  if (!mainWindow) {
    createWindow();
  }
  if (mainWindow?.webContents.isLoading()) {
    mainWindow.webContents.once("did-finish-load", () => {
      if (!dictationHotkeyState.recording || dictationHotkeyState.sessionId !== sessionId) {
        return;
      }
      mainWindow?.webContents.send("dictation-hotkey-start", {
        sessionId,
        target,
        ocrContext: null
      });
    });
    return sessionId;
  }
  mainWindow?.webContents.send("dictation-hotkey-start", { sessionId, target, ocrContext: null });
  return sessionId;
}
// A modifier-only hotkey (Ctrl+Win) is also the start of other shortcuts (Ctrl+Win+Right switches
// desktops). When such a press is interrupted by another key, the dictation it started is dropped.
function discardOnInterrupt(press: ModifierHotkeyPress | undefined, sessionId: number): void {
  if (!press) {
    return;
  }
  press.onInterrupt = () => {
    if (dictationHotkeyState.recording && dictationHotkeyState.sessionId === sessionId) {
      stopDictationHotkey(true);
    }
  };
  if (press.interrupted) {
    press.onInterrupt();
  }
}
async function holdDictationHotkey(press?: ModifierHotkeyPress): Promise<void> {
  const settings = await settingsStore.get();
  const sessionId = await startDictationHotkey();
  if (sessionId === null) {
    return;
  }
  discardOnInterrupt(press, sessionId);
  try {
    await windowsHelperService.waitForHotkeyRelease(settings.dictationHoldHotkey);
  } finally {
    if (dictationHotkeyState.recording && dictationHotkeyState.sessionId === sessionId) {
      stopDictationHotkey();
    }
  }
}
async function durationAwareDictationHotkey(accelerator: string, press?: ModifierHotkeyPress): Promise<void> {
  if (stopDictationHotkey()) {
    return;
  }
  const startedAt = Date.now();
  const releasePromise = windowsHelperService.waitForHotkeyRelease(accelerator);
  const sessionId = await startDictationHotkey();
  if (sessionId !== null) {
    discardOnInterrupt(press, sessionId);
  }
  try {
    await releasePromise;
  } catch {
    return;
  }
  if (sessionId === null) {
    return;
  }
  if (Date.now() - startedAt < holdToDictateThresholdMs) {
    return;
  }
  if (dictationHotkeyState.recording && dictationHotkeyState.sessionId === sessionId) {
    stopDictationHotkey();
  }
}
function createOverlayWindow(): BrowserWindow {
  if (overlayWindow && !overlayWindow.isDestroyed()) {
    return overlayWindow;
  }
  overlayWindow = new BrowserWindow({
    width: compactOverlayBounds.width,
    height: compactOverlayBounds.height,
    frame: false,
    resizable: true,
    movable: false,
    minimizable: false,
    maximizable: false,
    closable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    focusable: false,
    transparent: true,
    show: false,
    backgroundColor: "#00000000",
    webPreferences: {
      preload: join(__dirname, "../preload/index.mjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });
  overlayWindow.setAlwaysOnTop(true, "screen-saver");
  overlayWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  // Nothing in the overlay is clickable; clicks go to the window underneath.
  overlayWindow.setIgnoreMouseEvents(true);
  overlayWindow.on("closed", () => {
    overlayWindow = null;
  });  overlayWindow.webContents.once("did-finish-load", () => {
    sendOverlayState();
  });
  if (hasDevRendererUrl && process.env.ELECTRON_RENDERER_URL) {
    void overlayWindow.loadURL(`${process.env.ELECTRON_RENDERER_URL}?overlay=1`);
  } else {
    void overlayWindow.loadFile(join(__dirname, "../renderer/index.html"), {
      query: { overlay: "1" }
    });
  }
  return overlayWindow;
}
function positionOverlayWindow(): void {
  const window = createOverlayWindow();
  const bounds = getOverlayWindowBounds();
  const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const workArea = display.workArea;
  const width = bounds.width + overlayShadowMargin * 2;
  const height = bounds.height + overlayShadowMargin * 2;
  const x = Math.round(workArea.x + (workArea.width - width) / 2);
  const y = Math.round(workArea.y + workArea.height - height - 24 + overlayShadowMargin);
  window.setBounds({ x, y, width, height }, false);
}
function getOverlayWindowBounds(): { width: number; height: number } {
  if (overlayState.mode === "error") {
    return { width: errorOverlayWidth, height: errorOverlayHeight };
  }
  return hasLivePreviewText(overlayState) ? livePreviewOverlayBounds : compactOverlayBounds;
}
function hasLivePreviewText(state: RecordingOverlayState): boolean {
  return state.livePreviewTurns?.some((turn) =>
    Boolean((turn.finalText ?? turn.provisionalText ?? "").trim())
  ) ?? false;
}
function showOverlay(next: Partial<RecordingOverlayState>): void {
  clearErrorOverlayTimer();
  overlayState = {
    ...overlayState,
    ...next,
    visible: true
  };
  const window = createOverlayWindow();
  positionOverlayWindow();
  window.showInactive();
  sendOverlayState();
}
function showOverlayMode(
  mode: RecordingOverlayState["mode"],
  message: string,
  state?: Partial<RecordingOverlayState>
): void {
  showOverlay({ mode, level: 0, message, ...state });
}
function updateOverlay(next: Partial<RecordingOverlayState>): void {
  overlayState = {
    ...overlayState,
    ...next
  };
  if (overlayWindow && !overlayWindow.isDestroyed()) {
    positionOverlayWindow();
  }
  sendOverlayState();
}
/** Shows a failed dictation for errorOverlayDurationMs, or until the next dictation starts. */
function showErrorOverlay(message: string): void {
  showOverlayMode("error", message, {
    errorShownAtMs: Date.now(),
    cloudProviderLabel: undefined,
    elapsedMs: undefined,
    livePreviewTurns: undefined
  });
  errorOverlayTimer = setTimeout(hideOverlay, errorOverlayDurationMs);
}
function clearErrorOverlayTimer(): void {
  if (errorOverlayTimer) {
    clearTimeout(errorOverlayTimer);
    errorOverlayTimer = null;
  }
}
function hideOverlay(): void {
  clearErrorOverlayTimer();
  overlayState = {
    ...overlayState,
    visible: false,
    level: 0,
    cloudProviderLabel: undefined,
    elapsedMs: undefined,
    livePreviewTurns: undefined
  };
  sendOverlayState();
  overlayWindow?.destroy();
  overlayWindow = null;
}
function getFocusedWindow(): BrowserWindow | null {
  return BrowserWindow.getFocusedWindow() ?? mainWindow;
}
function sendOverlayState(): void {
  if (!overlayWindow || overlayWindow.isDestroyed()) {
    return;
  }
  overlayWindow.webContents.send("recording-overlay-state", overlayState);
}
async function captureActiveWindowOcrContext(
  target: ActiveWindowInfo | null
): Promise<OcrPromptContext | null> {
  if (!target) {
    return null;
  }
  try {
    const settings = await settingsStore.get();
    const screenshot = await windowsHelperService.captureScreenshot("activeWindow", target.hwnd);
    const ocrResult = await ocrService.recognizeImage(screenshot.path, screenshot.mode);
    return buildOcrPromptContext(ocrResult, target, settings.ocrTermMode);
  } catch {
    return null;
  }
}
async function registerConfiguredHotkeys(): Promise<void> {
  const settings = await settingsStore.get();
  unregisterConfiguredHotkeys();
  if (hotkeysManuallySuspended) {
    return;
  }
  registeredShowWindowHotkey = registerHotkey(settings.showWindowHotkey, showMainWindow);
  registeredDictationHotkey = registerDictationToggleHotkey(settings);
  registeredDictationHoldHotkey = registerDictationHoldHotkey(settings);
  await refreshGameHotkeySuspension();
}
function registerHotkey(accelerator: string, callback: (press?: ModifierHotkeyPress) => void): string | null {
  const trimmed = accelerator.trim();
  if (!trimmed) {
    return null;
  }
  if (isModifierOnlyAccelerator(trimmed)) {
    modifierHotkeys.register(trimmed, callback);
    return trimmed;
  }
  return globalShortcut.register(trimmed, callback) ? trimmed : null;
}
function unregisterHotkey(accelerator: string): void {
  if (isModifierOnlyAccelerator(accelerator)) {
    modifierHotkeys.unregister(accelerator);
    return;
  }
  globalShortcut.unregister(accelerator);
}
function registerDictationToggleHotkey(settings: AppSettings): string | null {
  if (settings.dictationToggleHotkey === settings.showWindowHotkey) {
    return null;
  }
  return registerHotkey(settings.dictationToggleHotkey, (press) => {
    void durationAwareDictationHotkey(settings.dictationToggleHotkey, press);
  });
}
function registerDictationHoldHotkey(settings: AppSettings): string | null {
  if (
    settings.dictationHoldHotkey === settings.showWindowHotkey ||
    settings.dictationHoldHotkey === settings.dictationToggleHotkey
  ) {
    return null;
  }
  return registerHotkey(settings.dictationHoldHotkey, (press) => {
    void holdDictationHotkey(press);
  });
}
function unregisterConfiguredHotkeys(): void {
  if (registeredShowWindowHotkey) {
    unregisterHotkey(registeredShowWindowHotkey);
    registeredShowWindowHotkey = null;
  }
  if (registeredDictationHotkey) {
    unregisterHotkey(registeredDictationHotkey);
    registeredDictationHotkey = null;
  }
  if (registeredDictationHoldHotkey) {
    unregisterHotkey(registeredDictationHoldHotkey);
    registeredDictationHoldHotkey = null;
  }
}
function unregisterDictationHotkeys(): void {
  if (registeredDictationHotkey) {
    unregisterHotkey(registeredDictationHotkey);
    registeredDictationHotkey = null;
  }
  if (registeredDictationHoldHotkey) {
    unregisterHotkey(registeredDictationHoldHotkey);
    registeredDictationHoldHotkey = null;
  }
}
function registerDictationHotkeys(settings: AppSettings): void {
  registeredDictationHotkey ??= registerDictationToggleHotkey(settings);
  registeredDictationHoldHotkey ??= registerDictationHoldHotkey(settings);
}
function startGameSuspensionWatch(): void {
  if (foregroundWatch) {
    return;
  }
  const watch = windowsHelperService.watchForegroundWindow(
    (window) => {
      if (foregroundWatch !== watch) {
        return;
      }
      foregroundWindow = window;
      void refreshGameHotkeySuspension();
    },
    (error) => {
      console.warn("[voxtype] foreground watcher stopped", error.message);
      if (foregroundWatch === watch) {
        stopGameSuspensionWatch();
        setTimeout(() => {
          void refreshGameHotkeySuspension();
        }, foregroundWatchRestartDelayMs);
      }
    }
  );
  foregroundWatch = watch;
  watch.catch((error: unknown) => {
    console.warn("[voxtype] foreground watcher unavailable", error instanceof Error ? error.message : String(error));
    if (foregroundWatch === watch) {
      foregroundWatch = null;
    }
  });
}
function stopGameSuspensionWatch(): void {
  void foregroundWatch?.then(
    (watch) => {
      watch.stop();
    },
    () => undefined
  );
  foregroundWatch = null;
  foregroundWindow = null;
}
async function refreshGameHotkeySuspension(): Promise<void> {
  const settings = await settingsStore.get();
  if (hotkeysManuallySuspended) {
    return;
  }
  const watchNeeded =
    settings.suspendDictationHotkeysInGames ||
    settings.appProfiles.some((profile) => profile.dictationHotkeySuspension === "always");
  if (!watchNeeded) {
    stopGameSuspensionWatch();
    dictationSuspendedForGame = false;
    suspendedProcessName = null;
    registerDictationHotkeys(settings);
    return;
  }
  startGameSuspensionWatch();
  const activeWindow = foregroundWindow;
  const profile = findAppProfile(settings.appProfiles, activeWindow?.processName ?? null);
  const shouldSuspend =
    activeWindow !== null &&
    shouldSuspendDictationHotkeys(
      profile?.dictationHotkeySuspension ?? "auto",
      settings.suspendDictationHotkeysInGames,
      activeWindow.isGame
    );
  if (shouldSuspend) {
    unregisterDictationHotkeys();
    dictationSuspendedForGame = true;
    suspendedProcessName = activeWindow.processName;
    stopLocalModelsIfIdle();
    return;
  }
  dictationSuspendedForGame = false;
  suspendedProcessName = null;
  registerDictationHotkeys(settings);
}
function getHotkeyStatus(): HotkeyStatus {
  return {
    showWindowHotkey: registeredShowWindowHotkey,
    dictationToggleHotkey: registeredDictationHotkey,
    dictationHoldHotkey: registeredDictationHoldHotkey,
    dictationSuspendedForGame,
    suspendedProcessName
  };
}
ipcMain.handle("app:get-version", () => app.getVersion());
ipcMain.handle("app:get-info", async () => {
  const version = app.getVersion();
  const isElevated = await elevationService.isElevated();
  return {
    isDeveloperBuild,
    isElevated,
    version,
    versionLabel: isDeveloperBuild ? `${version}-dev` : version
  };
});
ipcMain.handle("app:restart", (_event, options?: AppRestartOptions) => restartApp(options));
ipcMain.handle("app:update-status", () => updateService.getStatus());
ipcMain.handle("app:check-for-updates", async () => {
  const checkPromise = updateService.check();
  sendUpdateStatus();
  const status = await checkPromise;
  sendUpdateStatus();
  return status;
});
ipcMain.handle("app:install-update", () => updateService.install());
ipcMain.handle("window:minimize", () => {
  mainWindow?.hide();
});
ipcMain.handle("window:close", () => {
  getFocusedWindow()?.close();
});
ipcMain.handle("settings:get", () => settingsStore.get());
ipcMain.handle("settings:update", async (_event, patch: SettingsPatch) => {
  const settings = await settingsStore.update(patch);
  await applySettingsSideEffects(settings);
  return settings;
});
ipcMain.handle("settings:reset", async () => {
  const settings = await settingsStore.reset();
  await applySettingsSideEffects(settings);
  return settings;
});
ipcMain.handle("openai-credentials:get-status", () => openAiCredentialStore.getStatus());
ipcMain.handle("openai-credentials:set-api-key", async (_event, apiKey: string) => {
  await openAiCredentialStore.setApiKey(apiKey);
  return openAiCredentialStore.getStatus();
});
ipcMain.handle("openai-credentials:clear-api-key", async () => {
  await openAiCredentialStore.clearApiKey();
  return openAiCredentialStore.getStatus();
});
ipcMain.handle("anthropic-credentials:get-status", () => anthropicCredentialStore.getStatus());
ipcMain.handle("anthropic-credentials:set-api-key", async (_event, apiKey: string) => {
  await anthropicCredentialStore.setApiKey(apiKey);
  return anthropicCredentialStore.getStatus();
});
ipcMain.handle("anthropic-credentials:clear-api-key", async () => {
  await anthropicCredentialStore.clearApiKey();
  return anthropicCredentialStore.getStatus();
});
ipcMain.handle("openai:test-connection", async () => {
  const settings = await settingsStore.get();
  if (settings.offlineMode) {
    return {
      ok: false,
      message: "OpenAI test connection is disabled while Offline Mode is on."
    };
  }
  const hasApiKey = await openAiCredentialStore.hasApiKey();
  if (!hasApiKey) {
    return {
      ok: false,
      message: "OpenAI test connection requires an API key before any network request."
    };
  }
  const mode = getCloudDictationReadiness({
    settings,
    profile: null,
    hasApiKey
  });
  const dictationMode = getDictationMode(mode.modeId);
  const modelId = getOpenAiModelIdForMode(dictationMode.id) ?? OPENAI_TRANSCRIBE_MODEL_ID;
  return openAiFileAsrProvider.testConnection(modelId);
});
ipcMain.handle("llm-cleanup:get-status", () => llmCleanupService.getStatus());
ipcMain.handle("llm-cleanup:install", () => llmCleanupService.install());
ipcMain.handle("llm-cleanup:test", (_event, text: string) => runModelJob(() => llmCleanupService.test(text)));
ipcMain.handle("models:list", () => modelService.list());
ipcMain.handle("models:download", (_event, modelId: string) => modelService.download(modelId));
ipcMain.handle("models:delete", (_event, modelId: string) => modelService.delete(modelId));
ipcMain.handle("sherpa-models:list", () => sherpaModelService.list());
ipcMain.handle("sherpa-models:download", (_event, modelId: string) =>
  sherpaModelService.download(modelId)
);
ipcMain.handle("sherpa-models:delete", (_event, modelId: string) =>
  sherpaModelService.delete(modelId)
);
ipcMain.handle("sherpa-runtime:list", () => sherpaRuntimeService.listRuntimes());
ipcMain.handle("sherpa-runtime:install", (_event, runtimeId?: string) =>
  sherpaRuntimeService.installRuntime(runtimeId)
);
ipcMain.handle("runtime:get-whisper", () => runtimeService.getWhisperRuntime());
ipcMain.handle("runtime:list-whisper", () => runtimeService.listWhisperRuntimes());
ipcMain.handle("runtime:install-whisper", (_event, runtimeId?: string) =>
  runtimeService.installWhisperRuntime(runtimeId)
);
ipcMain.handle("runtime:setup-first-run-cuda", async () => {
  const target = await runtimeService.getFirstRunCudaRuntimeTarget();
  if (!target) {
    return {
      runtime: await runtimeService.getPreferredRuntime("auto"),
      settings: await settingsStore.get(),
      hardware: await hardwareService.getAccelerationReport(),
      installed: false,
      message: "No suitable NVIDIA CUDA runtime was detected. CPU remains the fallback."
    };
  }
  const runtime = await runtimeService.installWhisperRuntime(target.id);
  const settings = await settingsStore.update({ whisperRuntimeBackend: "auto" });
  return {
    runtime,
    settings,
    hardware: await hardwareService.getAccelerationReport(),
    installed: true,
    message: `Installed ${runtime.name}.`
  };
});
ipcMain.handle("hardware:get-acceleration-report", () =>
  hardwareService.getAccelerationReport()
);
ipcMain.handle(
  "ocr:recognize-screenshot",
  (_event, imagePath: string, mode: "screen" | "activeWindow") =>
    ocrService.recognizeImage(imagePath, mode)
);
ipcMain.handle(
  "transcription:preview-prompt-pack",
  async (
    _event,
    context?: { processName?: string | null; ocrContext?: OcrPromptContext | null }
  ) => {
    const settings = await settingsStore.get();
    const processName = context?.processName ?? null;
    const profile = findAppProfile(settings.appProfiles, processName);
    const readiness = getCloudDictationReadiness({
      settings,
      profile,
      hasApiKey: await openAiCredentialStore.hasApiKey()
    });
    if (!readiness.cloud) {
      return null;
    }
    return buildCloudPromptPack(dictionaryStore, {
      processName,
      ocrContext: context?.ocrContext ?? null,
      includeOcrContext: resolveCloudPromptPackOcrEnabled(settings, profile),
      consentAccepted: settings.cloudDictationConsentAccepted
    });
});
ipcMain.handle("transcription:get-readiness", async (_event, processName?: string | null) => {
  const settings = await settingsStore.get();
  const profile = findAppProfile(settings.appProfiles, processName ?? null);
  return getCloudDictationReadiness({
    settings,
    profile,
    hasApiKey: await openAiCredentialStore.hasApiKey()
  });
});
ipcMain.handle(
  "transcription:transcribe-wav",
  async (
    _event,
    bytes: Uint8Array,
    context?: {
      speechSegments?: SpeechSegment[] | null;
      processName?: string | null;
      ocrContext?: OcrPromptContext | null;
      forceModeId?: "local.custom";
    }
  ) => {
    const cursorContext =
      lastCursorContext && context?.processName && lastCursorContext.processName?.toLowerCase() === context.processName.toLowerCase()
        ? lastCursorContext.context
        : null;
    lastCursorContext = null;
    return runModelJob(() => transcriptionService.transcribeWav(bytes, { ...context, cursorContext }));
  }
);
ipcMain.handle(
  "transcription:realtime-start",
  async (
    _event,
    context?: { processName?: string | null; ocrContext?: OcrPromptContext | null }
  ) => {
    const settings = await settingsStore.get();
    const processName = context?.processName ?? null;
    const profile = findAppProfile(settings.appProfiles, processName);
    const readiness = getCloudDictationReadiness({
      settings,
      profile,
      hasApiKey: await openAiCredentialStore.hasApiKey()
    });
    if (!readiness.ready || readiness.modeId !== "openai.realtime") {
      throw new Error(readiness.reason ?? "Realtime Cloud Dictation is not ready.");
    }
    cancelActiveRealtimeCloudSession("Realtime Cloud Dictation session replaced by a new recording.");
    lastRealtimeCloudSessionError = null;
    activeRealtimeCloudSession = new RealtimeCloudSession(
      openAiCredentialStore,
      settings,
      resolveProfileWhisperLanguage(settings, profile),
      updateOverlay
    );
    activeRealtimeCloudProcessName = processName;
    const pendingAudioError = drainPendingRealtimePcm16Audio();
    if (pendingAudioError) {
      throw pendingAudioError;
    }
    try {
      await activeRealtimeCloudSession.start();
    } catch (error) {
      const startupError = error instanceof Error
        ? error
        : new Error("Realtime Cloud Dictation failed to start.");
      cancelActiveRealtimeCloudSession(
        "Realtime Cloud Dictation stopped because startup failed.",
        startupError
      );
      throw startupError;
    }
  }
);
ipcMain.handle("transcription:realtime-append-pcm16", (_event, bytes: Uint8Array) => {
  if (!activeRealtimeCloudSession) {
    throw new Error("Realtime Cloud Dictation has not started.");
  }
  if (!(bytes instanceof Uint8Array) || bytes.byteLength === 0) {
    throw new Error("Realtime Cloud Dictation requires a non-empty PCM16 audio chunk.");
  }
  if (bytes.byteLength % 2 !== 0) {
    throw new Error("Realtime Cloud Dictation PCM16 audio chunks must contain whole 16-bit samples.");
  }
  const streamingError = appendRealtimePcm16AudioSafely(bytes);
  if (streamingError) {
    throw streamingError;
  }
});
ipcMain.handle("diagnostics:realtime-timing", (_event, event: string, details?: Record<string, unknown>) => {
  logRealtimeTiming(event, {
    process: "renderer",
    ...(details ?? {})
  });
});
ipcMain.handle("transcription:realtime-finalize", async (_event, fallbackWavBytes?: Uint8Array) => {
  logRealtimeTiming("realtime finalize ipc received", {
    process: "main",
    fallbackByteCount: fallbackWavBytes?.byteLength ?? 0
  });
  if (!activeRealtimeCloudSession) {
    const previousRealtimeError = lastRealtimeCloudSessionError;
    lastRealtimeCloudSessionError = null;
    if (
      previousRealtimeError &&
      Date.now() - previousRealtimeError.recordedAtMs <= lastRealtimeCloudSessionErrorTtlMs
    ) {
      throw previousRealtimeError.error;
    }
    throw new Error("Realtime Cloud Dictation has not started.");
  }
  const session = activeRealtimeCloudSession;
  activeRealtimeCloudSession = null;
  const processName = activeRealtimeCloudProcessName;
  activeRealtimeCloudProcessName = null;
  appendRealtimeFallbackWavAudio(session, fallbackWavBytes);
  const snapshot = await session.finalize().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : "Realtime Cloud Dictation finalization failed.";
    const diagnostics = session.getAudioDiagnostics();
    throw new Error(
      `${message} Diagnostics: nativeChunks=${String(realtimeAudioBuffer.recordingChunkCount)}, nativeBytes=${String(realtimeAudioBuffer.recordingByteCount)}, pendingBytes=${String(realtimeAudioBuffer.pendingByteCount)}, sessionReceivedChunks=${String(diagnostics.sessionReceivedChunks)}, sessionReceivedBytes=${String(diagnostics.sessionReceivedBytes)}, sessionBufferedBytes=${String(diagnostics.sessionBufferedBytes)}, sessionDroppedBytes=${String(diagnostics.sessionDroppedBytes)}, providerAppendedBytes=${String(diagnostics.providerAppendedBytes)}, streamingStarted=${String(diagnostics.streamingStarted)}.`
    );
  });
  const mode = getDictationMode("openai.realtime");
  if (snapshot.preConnectionDroppedBytes > 0) {
    updateOverlay({
      mode: "finalizing",
      cloudProviderLabel: "Cloud Dictation",
      message: "Realtime pre-connection buffer limit reached; oldest audio was dropped."
    });
  }
  try {
    return await runModelJob(() => realtimeCloudHistoryService.save({
      mode,
      turns: snapshot.turns,
      startedAtMs: snapshot.startedAtMs,
      endedAtMs: Date.now(),
      processName,
      language: snapshot.language
    }));
  } catch (error) {
    updateOverlay({
      mode: "finalizing",
      cloudProviderLabel: "Cloud Dictation",
      message: error instanceof Error ? error.message : "Realtime Cloud Dictation finalization failed."
    });
    throw error;
  }
});
ipcMain.handle("transcription:realtime-cancel", (_event, reason?: string) => {
  cancelActiveRealtimeCloudSession(reason ?? "Realtime Cloud Dictation session cancelled");
});
ipcMain.handle("history:list", () => historyStore.list());
ipcMain.handle("history:audio", (_event, entryId: string) => historyStore.readAudio(entryId));
ipcMain.handle("history:cleanup", () => historyStore.cleanup());
ipcMain.handle("dictionary:list", () => dictionaryStore.list());
ipcMain.handle("dictionary:add", (_event, input: DictionaryCreateInput) =>
  dictionaryStore.add(input)
);
ipcMain.handle("dictionary:update", (_event, id: string, patch: DictionaryPatch) =>
  dictionaryStore.update(id, patch)
);
ipcMain.handle("dictionary:remove", (_event, id: string) => dictionaryStore.remove(id));
ipcMain.handle("insertion:copy", (_event, text: string) => {
  insertionService.copyForInsertion(text);
});
ipcMain.handle("insertion:paste-active", (_event, text: string) =>
  insertionService.insertIntoActiveApp(text)
);
ipcMain.handle("insertion:paste-window", (_event, text: string, hwnd: string) =>
  insertionService.insertIntoWindow(text, hwnd)
);
ipcMain.handle("insertion:insert-active", (_event, text: string) =>
  insertionService.insertIntoActiveApp(text)
);
ipcMain.handle(
  "insertion:insert-window",
  (_event, text: string, hwnd: string, processName?: string | null) =>
    insertionService.insertIntoWindow(text, hwnd, { processName })
);
ipcMain.handle(
  "insertion:test-window",
  (_event, text: string, hwnd: string, mode: InsertionMode, processName?: string | null) =>
    insertionService.insertIntoWindow(text, hwnd, { mode, processName })
);
ipcMain.handle("dictation:get-hotkey-state", () => dictationHotkeyState);
ipcMain.handle("dictation:set-hotkey-recording", (_event, recording: boolean) => {
  dictationHotkeyState = {
    ...dictationHotkeyState,
    recording,
    ocrContext: recording ? dictationHotkeyState.ocrContext : null
  };
  if (!recording) {
    // Covers dictations that end without a transcription, such as a discarded one.
    endTranscriptionWait();
    stopLocalModelsIfIdle();
  }
  return dictationHotkeyState;
});
ipcMain.handle("hotkeys:status", () => getHotkeyStatus());
ipcMain.handle("hotkeys:suspend", () => {
  hotkeysManuallySuspended = true;
  unregisterConfiguredHotkeys();
  return getHotkeyStatus();
});
ipcMain.handle("hotkeys:resume", async () => {
  hotkeysManuallySuspended = false;
  await registerConfiguredHotkeys();
  return getHotkeyStatus();
});
// A profile set to Always suspend has to start the foreground watch even with the game toggle off.
async function updateAppProfilesAndRefreshSuspension(
  update: () => Promise<AppSettings>
): Promise<AppSettings> {
  const settings = await update();
  await refreshGameHotkeySuspension();
  return settings;
}
ipcMain.handle("windows-helper:status", () => windowsHelperService.getStatus());
ipcMain.handle("windows-helper:active-window", async () => {
  const activeWindow = await windowsHelperService.getActiveWindow();
  await settingsStore.ensureAppProfile(activeWindow);
  return activeWindow;
});
ipcMain.handle("windows-helper:input-devices", () => windowsHelperService.listInputDevices());
ipcMain.handle("app-profiles:ensure", (_event, windowInfo: ActiveWindowInfo | null) =>
  settingsStore.ensureAppProfile(windowInfo)
);
ipcMain.handle(
  "app-profiles:update",
  (
    _event,
    processName: string,
    patch: AppProfileEditableFields
  ) => updateAppProfilesAndRefreshSuspension(() => settingsStore.updateAppProfile(processName, patch))
);
ipcMain.handle("app-profiles:remove", (_event, processName: string) =>
  updateAppProfilesAndRefreshSuspension(() => settingsStore.removeAppProfile(processName))
);
ipcMain.handle("windows-helper:set-system-mute", (_event, muted: boolean) =>
  windowsHelperService.setSystemMute(muted)
);
ipcMain.handle("windows-helper:send-hotkey", (_event, accelerator: string) =>
  windowsHelperService.sendHotkey(accelerator)
);
ipcMain.handle("windows-helper:capture-screenshot", (_event, mode: "screen" | "activeWindow") =>
  windowsHelperService.captureScreenshot(mode)
);
ipcMain.handle("windows-helper:start-recording", async (_event, options: NativeRecordingOptions) =>
  {
    // Load the speech and cleanup models while the user speaks; both unload when the dictation ends.
    dictationAudio = "recording";
    const targetProcessName = dictationHotkeyState.recording ? dictationHotkeyState.target?.processName ?? null : null;
    // A very short dictation can end before its models finish loading.
    void Promise.allSettled([
      transcriptionService.prewarm(targetProcessName),
      llmCleanupService.prewarm(targetProcessName)
    ]).then(stopLocalModelsIfIdle);
    resetPendingRealtimePcm16Audio();
    resetRecordingRealtimePcm16Counters();
    try {
      await windowsHelperService.startRecording(options, (level, pcm16Chunk) => {
        updateOverlay({
          level: Math.max(level.rms * 3, level.peak)
        });
        if (pcm16Chunk) {
          realtimeAudioBuffer.addRecordingChunk(pcm16Chunk);
          appendRealtimePcm16AudioSafely(pcm16Chunk);
        }
      });
    } catch (error) {
      dictationAudio = "none";
      stopLocalModelsIfIdle();
      throw error;
    }
  }
);
ipcMain.handle("windows-helper:stop-recording", async () => {
  // Without speech the renderer drops the recording, so nothing will transcribe it.
  let hasSpeech = false;
  try {
    const result = await windowsHelperService.stopRecording();
    hasSpeech = result.speechSegments === null || result.speechSegments.length > 0;
    if (!activeRealtimeCloudSession) {
      resetPendingRealtimePcm16Audio();
    }
    return result;
  } finally {
    dictationAudio = hasSpeech ? "awaitingTranscription" : "none";
    stopLocalModelsIfIdle();
  }
});
ipcMain.handle("recording-overlay:show-recording", (_event, state?: Partial<RecordingOverlayState>) => {
  showOverlayMode("recording", "Recording", state);
});
ipcMain.handle("recording-overlay:show-transcribing", (_event, state?: Partial<RecordingOverlayState>) => {
  showOverlayMode("transcribing", "Transcribing", state);
});
ipcMain.handle("recording-overlay:show-finalizing", (_event, state?: Partial<RecordingOverlayState>) => {
  showOverlayMode("finalizing", "Finalizing", state);
});
ipcMain.handle("recording-overlay:show-error", (_event, message: string) => {
  showErrorOverlay(message);
});
ipcMain.handle("recording-overlay:fit-error", (_event, height: number) => {
  errorOverlayHeight = Math.min(Math.max(Math.ceil(height), 56), 320);
  if (overlayState.mode === "error" && overlayWindow && !overlayWindow.isDestroyed()) {
    positionOverlayWindow();
  }
});
ipcMain.handle("recording-overlay:hide", () => {
  // A failed dictation reports its error and then hides the overlay as it ends; the error stays up.
  if (overlayState.mode !== "error") {
    hideOverlay();
  }
});
ipcMain.handle("recording-overlay:get-state", () => overlayState);
void app.whenReady().then(async () => {
  if (!gotSingleInstanceLock) {
    return;
  }
  const settings = await settingsStore.get();
  if ((await elevationService.ensureElevatedAtStartup(settings)) === "relaunching") {
    app.quit();
    return;
  }
  currentProcessElevated = await elevationService.isElevated();
  await cleanupStartupStorage().catch(() => undefined);
  await historyStore.cleanup().catch(() => undefined);
  Menu.setApplicationMenu(null);
  void applyStartupSettings(settings);
  startAutomaticUpdateChecks(settings);
  void checkForUpdates({ revealWindowOnAvailable: true });
  createWindow();
  createTray(settings);
  void registerConfiguredHotkeys();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});
app.on("will-quit", () => {
  cancelActiveRealtimeCloudSession("Realtime Cloud Dictation cancelled because VoxType is quitting.");
  llmCleanupService.stop();
  transcriptionService.stop();
  stopAutomaticUpdateChecks();
  stopGameSuspensionWatch();
  overlayWindow?.destroy();
  globalShortcut.unregisterAll();
});
app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});

