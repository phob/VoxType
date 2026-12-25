export const insertionModes = [
  "clipboard",
  "remoteClipboard",
  "keyboard",
  "chunked",
  "windowsMessaging"
] as const;
// "raw" inserts the transcript without LLM cleanup.
export const writingStyles = ["default", "chat", "professional", "raw"] as const;
export const recordingCoordinationModes = ["none", "muteCaptureSession", "sendHotkey"] as const;
export const recorderCaptureModes = [
  "sharedCapture",
  "exclusiveCapturePreferred",
  "exclusiveCaptureRequired"
] as const;
export const ocrTermModes = ["strict", "balanced", "broad"] as const;
export const realtimeLatencyPresets = ["fast", "balanced", "accurate"] as const;
export const whisperRuntimePreferences = ["auto", "cpu", "cuda", "vulkan"] as const;
export const dictationHotkeySuspensions = ["auto", "always", "never"] as const;
import { isDictationModeId, type DictationMode, type DictationModeId } from "./asr";
import {
  defaultCloudCleanupModelIds,
  isCleanupLevel,
  isCloudCleanupModelId,
  isLlmCleanupBackendPreference,
  isLlmCleanupModelPreference,
  isLlmCleanupProvider,
  isProfileCleanupLevel,
  type CleanupLevel,
  type LlmCleanupBackendPreference,
  type LlmCleanupModelPreference,
  type LlmCleanupProvider,
  type ProfileCleanupLevel
} from "./llm-cleanup";
import { isSherpaRuntimeBackend, type SherpaRuntimeBackend } from "./sherpa-runtimes";

export const whisperLanguages = [
  "auto",
  "en",
  "de",
  "fr",
  "es",
  "it",
  "pt",
  "nl",
  "pl",
  "ru",
  "ja",
  "ko",
  "zh"
] as const;
export const profileWhisperLanguages = ["inherit", ...whisperLanguages] as const;

export type InsertionMode = (typeof insertionModes)[number];
export type WritingStyle = (typeof writingStyles)[number];
export type RecordingCoordinationMode = (typeof recordingCoordinationModes)[number];
export type RecorderCaptureMode = (typeof recorderCaptureModes)[number];
export type OcrTermMode = (typeof ocrTermModes)[number];
export type RealtimeLatencyPreset = (typeof realtimeLatencyPresets)[number];
export type WhisperRuntimePreference = (typeof whisperRuntimePreferences)[number];
export type WhisperLanguage = (typeof whisperLanguages)[number];
export type ProfileWhisperLanguage = (typeof profileWhisperLanguages)[number];
export type DictationHotkeySuspension = (typeof dictationHotkeySuspensions)[number];

const dictationHotkeySuspensionRules: Record<
  DictationHotkeySuspension,
  (suspendInGames: boolean, isGame: boolean) => boolean
> = {
  always: () => true,
  never: () => false,
  auto: (suspendInGames, isGame) => suspendInGames && isGame
};

/** Per-app Always/Never win outright; only Auto follows the global game setting. */
export function shouldSuspendDictationHotkeys(
  suspension: DictationHotkeySuspension,
  suspendInGames: boolean,
  isGame: boolean
): boolean {
  return dictationHotkeySuspensionRules[suspension](suspendInGames, isGame);
}

export interface AppProfile {
  id: string;
  displayName: string;
  processName: string;
  processPath: string | null;
  insertionMode: InsertionMode;
  writingStyle: WritingStyle;
  llmCleanupLevel: ProfileCleanupLevel;
  recordingCoordinationMode: RecordingCoordinationMode;
  recordingStartHotkey: string;
  recordingStopHotkey: string;
  postTranscriptionHotkey: string;
  whisperLanguage: ProfileWhisperLanguage;
  dictationModeId: DictationModeId | "inherit";
  forbidCloudDictation: boolean;
  cloudPromptPackOcrEnabled: "inherit" | boolean;
  dictationHotkeySuspension: DictationHotkeySuspension;
  createdAt: string;
  updatedAt: string;
}

export type AppProfileEditableFields = Pick<
  AppProfile,
  | "insertionMode"
  | "writingStyle"
  | "llmCleanupLevel"
  | "recordingCoordinationMode"
  | "recordingStartHotkey"
  | "recordingStopHotkey"
  | "postTranscriptionHotkey"
  | "whisperLanguage"
  | "dictationModeId"
  | "forbidCloudDictation"
  | "cloudPromptPackOcrEnabled"
  | "dictationHotkeySuspension"
>;

export interface AppSettings {
  modelDirectory: string;
  activeModelId: string;
  dictationModeId: DictationModeId;
  localCustomModelId: string;
  whisperExecutablePath: string;
  whisperRuntimeBackend: WhisperRuntimePreference;
  whisperLanguage: WhisperLanguage;
  whisperPromptOverride: string;
  sherpaRuntimeBackend: SherpaRuntimeBackend;
  parakeetHotwordsEnabled: boolean;
  parakeetHotwordsScore: number;
  llmCleanupEnabled: boolean;
  llmCleanupModelId: LlmCleanupModelPreference;
  llmCleanupBackend: LlmCleanupBackendPreference;
  llmCleanupProvider: LlmCleanupProvider;
  llmCleanupLevel: CleanupLevel;
  /** The user's own system prompt per level; empty uses the built-in one. */
  llmCleanupCustomPrompts: Record<CleanupLevel, string>;
  llmCleanupOpenAiModelId: string;
  llmCleanupAnthropicModelId: string;
  cloudDictationConsentAccepted: boolean;
  cloudDictationConsentAcceptedAt: string | null;
  cloudPromptPackOcrEnabled: boolean;
  cloudSessionWarnMs: number;
  cloudSessionMaxMs: number | null;
  cloudFileAudioHistoryEnabled: boolean;
  realtimeLatencyPreset: RealtimeLatencyPreset;
  realtimeVadThresholdOverride: number | null;
  showWindowHotkey: string;
  dictationToggleHotkey: string;
  dictationHoldHotkey: string;
  insertionMode: InsertionMode;
  recordingInputDeviceId: string;
  recorderCaptureMode: RecorderCaptureMode;
  ocrTermMode: OcrTermMode;
  recordingCoordinationMode: RecordingCoordinationMode;
  recordingStartHotkey: string;
  recordingStopHotkey: string;
  automaticUpdateChecksEnabled: boolean;
  offlineMode: boolean;
  startMinimized: boolean;
  startWithWindows: boolean;
  runAsAdministrator: boolean;
  debugViewEnabled: boolean;
  suspendDictationHotkeysInGames: boolean;
  autoMuteSystemAudio: boolean;
  restoreClipboard: boolean;
  vadEnabled: boolean;
  remoteClipboardPasteDelayMs: number;
  remoteTypingDelayMs: number;
  remoteTypingChunkSize: number;
  appProfiles: AppProfile[];
}

export type SettingsPatch = Partial<AppSettings>;

export function createDefaultSettings(modelDirectory: string): AppSettings {
  return {
    modelDirectory,
    activeModelId: "small",
    dictationModeId: "local.balanced",
    localCustomModelId: "small",
    whisperExecutablePath: "",
    whisperRuntimeBackend: "auto",
    whisperLanguage: "auto",
    whisperPromptOverride: "",
    sherpaRuntimeBackend: "cpu",
    parakeetHotwordsEnabled: false,
    parakeetHotwordsScore: 1.5,
    llmCleanupEnabled: false,
    llmCleanupModelId: "auto",
    llmCleanupBackend: "auto",
    llmCleanupProvider: "local",
    llmCleanupLevel: "light",
    llmCleanupCustomPrompts: { light: "", rewrite: "", restructure: "" },
    llmCleanupOpenAiModelId: defaultCloudCleanupModelIds.openai,
    llmCleanupAnthropicModelId: defaultCloudCleanupModelIds.anthropic,
    cloudDictationConsentAccepted: false,
    cloudDictationConsentAcceptedAt: null,
    cloudPromptPackOcrEnabled: false,
    cloudSessionWarnMs: 5 * 60 * 1000,
    cloudSessionMaxMs: 10 * 60 * 1000,
    cloudFileAudioHistoryEnabled: false,
    realtimeLatencyPreset: "balanced",
    realtimeVadThresholdOverride: null,
    showWindowHotkey: "CommandOrControl+Shift+Space",
    dictationToggleHotkey: "CommandOrControl+Alt+Space",
    dictationHoldHotkey: "CommandOrControl+Alt+Space",
    insertionMode: "clipboard",
    recordingInputDeviceId: "default",
    recorderCaptureMode: "sharedCapture",
    ocrTermMode: "balanced",
    recordingCoordinationMode: "none",
    recordingStartHotkey: "",
    recordingStopHotkey: "",
    automaticUpdateChecksEnabled: true,
    offlineMode: false,
    startMinimized: false,
    startWithWindows: false,
    runAsAdministrator: false,
    debugViewEnabled: false,
    suspendDictationHotkeysInGames: false,
    autoMuteSystemAudio: false,
    restoreClipboard: true,
    vadEnabled: true,
    remoteClipboardPasteDelayMs: 450,
    remoteTypingDelayMs: 25,
    remoteTypingChunkSize: 24,
    appProfiles: []
  };
}

export function isInsertionMode(value: unknown): value is InsertionMode {
  return typeof value === "string" && insertionModes.includes(value as InsertionMode);
}

export function isWritingStyle(value: unknown): value is WritingStyle {
  return typeof value === "string" && writingStyles.includes(value as WritingStyle);
}

export function isRecordingCoordinationMode(
  value: unknown
): value is RecordingCoordinationMode {
  return (
    typeof value === "string" &&
    recordingCoordinationModes.includes(value as RecordingCoordinationMode)
  );
}

export function isRecorderCaptureMode(value: unknown): value is RecorderCaptureMode {
  return typeof value === "string" && recorderCaptureModes.includes(value as RecorderCaptureMode);
}

export function isOcrTermMode(value: unknown): value is OcrTermMode {
  return typeof value === "string" && ocrTermModes.includes(value as OcrTermMode);
}

export function isRealtimeLatencyPreset(value: unknown): value is RealtimeLatencyPreset {
  return typeof value === "string" && realtimeLatencyPresets.includes(value as RealtimeLatencyPreset);
}

export function isWhisperRuntimePreference(value: unknown): value is WhisperRuntimePreference {
  return (
    typeof value === "string" &&
    whisperRuntimePreferences.includes(value as WhisperRuntimePreference)
  );
}

export function isDictationHotkeySuspension(value: unknown): value is DictationHotkeySuspension {
  return (
    typeof value === "string" &&
    dictationHotkeySuspensions.includes(value as DictationHotkeySuspension)
  );
}

export function isWhisperLanguage(value: unknown): value is WhisperLanguage {
  return typeof value === "string" && whisperLanguages.includes(value as WhisperLanguage);
}

export function isProfileWhisperLanguage(value: unknown): value is ProfileWhisperLanguage {
  return (
    typeof value === "string" &&
    profileWhisperLanguages.includes(value as ProfileWhisperLanguage)
  );
}

export function sanitizeSettings(
  value: unknown,
  defaults: AppSettings
): AppSettings {
  const input = isRecord(value) ? value : {};

  return {
    modelDirectory:
      typeof input.modelDirectory === "string" && input.modelDirectory.trim().length > 0
        ? input.modelDirectory
        : defaults.modelDirectory,
    activeModelId:
      typeof input.activeModelId === "string" && input.activeModelId.trim().length > 0
        ? input.activeModelId
        : defaults.activeModelId,
    dictationModeId: isDictationModeId(input.dictationModeId)
      ? input.dictationModeId
      : defaults.dictationModeId,
    localCustomModelId:
      typeof input.localCustomModelId === "string" && input.localCustomModelId.trim().length > 0
        ? input.localCustomModelId.trim().slice(0, 120)
        : defaults.localCustomModelId,
    whisperExecutablePath:
      typeof input.whisperExecutablePath === "string"
        ? input.whisperExecutablePath
        : defaults.whisperExecutablePath,
    whisperRuntimeBackend: isWhisperRuntimePreference(input.whisperRuntimeBackend)
      ? input.whisperRuntimeBackend
      : defaults.whisperRuntimeBackend,
    whisperLanguage: isWhisperLanguage(input.whisperLanguage)
      ? input.whisperLanguage
      : defaults.whisperLanguage,
    whisperPromptOverride:
      typeof input.whisperPromptOverride === "string"
        ? input.whisperPromptOverride.slice(0, 2000)
        : defaults.whisperPromptOverride,
    sherpaRuntimeBackend: isSherpaRuntimeBackend(input.sherpaRuntimeBackend)
      ? input.sherpaRuntimeBackend
      : defaults.sherpaRuntimeBackend,
    parakeetHotwordsEnabled:
      typeof input.parakeetHotwordsEnabled === "boolean"
        ? input.parakeetHotwordsEnabled
        : defaults.parakeetHotwordsEnabled,
    parakeetHotwordsScore:
      typeof input.parakeetHotwordsScore === "number" &&
      Number.isFinite(input.parakeetHotwordsScore)
        ? clamp(input.parakeetHotwordsScore, 0, 10)
        : defaults.parakeetHotwordsScore,
    llmCleanupEnabled:
      typeof input.llmCleanupEnabled === "boolean" ? input.llmCleanupEnabled : defaults.llmCleanupEnabled,
    llmCleanupModelId: isLlmCleanupModelPreference(input.llmCleanupModelId)
      ? input.llmCleanupModelId
      : defaults.llmCleanupModelId,
    llmCleanupBackend: isLlmCleanupBackendPreference(input.llmCleanupBackend)
      ? input.llmCleanupBackend
      : defaults.llmCleanupBackend,
    llmCleanupProvider: isLlmCleanupProvider(input.llmCleanupProvider)
      ? input.llmCleanupProvider
      : defaults.llmCleanupProvider,
    llmCleanupLevel: isCleanupLevel(input.llmCleanupLevel) ? input.llmCleanupLevel : defaults.llmCleanupLevel,
    llmCleanupCustomPrompts: sanitizeCleanupCustomPrompts(input.llmCleanupCustomPrompts, defaults.llmCleanupCustomPrompts),
    llmCleanupOpenAiModelId: isCloudCleanupModelId("openai", input.llmCleanupOpenAiModelId)
      ? input.llmCleanupOpenAiModelId
      : defaults.llmCleanupOpenAiModelId,
    llmCleanupAnthropicModelId: isCloudCleanupModelId("anthropic", input.llmCleanupAnthropicModelId)
      ? input.llmCleanupAnthropicModelId
      : defaults.llmCleanupAnthropicModelId,
    cloudDictationConsentAccepted:
      typeof input.cloudDictationConsentAccepted === "boolean"
        ? input.cloudDictationConsentAccepted
        : defaults.cloudDictationConsentAccepted,
    cloudDictationConsentAcceptedAt:
      typeof input.cloudDictationConsentAcceptedAt === "string" && !Number.isNaN(Date.parse(input.cloudDictationConsentAcceptedAt))
        ? input.cloudDictationConsentAcceptedAt
        : null,
    cloudPromptPackOcrEnabled:
      typeof input.cloudPromptPackOcrEnabled === "boolean"
        ? input.cloudPromptPackOcrEnabled
        : defaults.cloudPromptPackOcrEnabled,
    cloudSessionWarnMs:
      typeof input.cloudSessionWarnMs === "number" && Number.isFinite(input.cloudSessionWarnMs)
        ? clamp(Math.round(input.cloudSessionWarnMs), 60_000, 60 * 60_000)
        : defaults.cloudSessionWarnMs,
    cloudSessionMaxMs: sanitizeCloudSessionMaxMs(
      input.cloudSessionMaxMs,
      input.cloudSessionWarnMs,
      defaults.cloudSessionMaxMs
    ),
    cloudFileAudioHistoryEnabled:
      typeof input.cloudFileAudioHistoryEnabled === "boolean"
        ? input.cloudFileAudioHistoryEnabled
        : defaults.cloudFileAudioHistoryEnabled,
    realtimeLatencyPreset: isRealtimeLatencyPreset(input.realtimeLatencyPreset)
      ? input.realtimeLatencyPreset
      : defaults.realtimeLatencyPreset,
    showWindowHotkey:
      typeof input.showWindowHotkey === "string"
        ? input.showWindowHotkey
        : defaults.showWindowHotkey,
    dictationToggleHotkey:
      typeof input.dictationToggleHotkey === "string"
        ? input.dictationToggleHotkey
        : defaults.dictationToggleHotkey,
    dictationHoldHotkey:
      typeof input.dictationHoldHotkey === "string"
        ? input.dictationHoldHotkey
        : defaults.dictationHoldHotkey,
    insertionMode: isInsertionMode(input.insertionMode)
      ? input.insertionMode
      : defaults.insertionMode,
    recordingInputDeviceId:
      typeof input.recordingInputDeviceId === "string" && input.recordingInputDeviceId.trim()
        ? input.recordingInputDeviceId.slice(0, 240)
        : defaults.recordingInputDeviceId,
    recorderCaptureMode: isRecorderCaptureMode(input.recorderCaptureMode)
      ? input.recorderCaptureMode
      : defaults.recorderCaptureMode,
    ocrTermMode: isOcrTermMode(input.ocrTermMode)
      ? input.ocrTermMode
      : defaults.ocrTermMode,
    recordingCoordinationMode: isRecordingCoordinationMode(input.recordingCoordinationMode)
      ? input.recordingCoordinationMode
      : defaults.recordingCoordinationMode,
    recordingStartHotkey:
      typeof input.recordingStartHotkey === "string"
        ? input.recordingStartHotkey
        : defaults.recordingStartHotkey,
    recordingStopHotkey:
      typeof input.recordingStopHotkey === "string"
        ? input.recordingStopHotkey
        : defaults.recordingStopHotkey,
    automaticUpdateChecksEnabled:
      typeof input.automaticUpdateChecksEnabled === "boolean"
        ? input.automaticUpdateChecksEnabled
        : defaults.automaticUpdateChecksEnabled,
    offlineMode:
      typeof input.offlineMode === "boolean" ? input.offlineMode : defaults.offlineMode,
    startMinimized:
      typeof input.startMinimized === "boolean"
        ? input.startMinimized
        : defaults.startMinimized,
    startWithWindows:
      typeof input.startWithWindows === "boolean"
        ? input.startWithWindows
        : defaults.startWithWindows,
    runAsAdministrator:
      typeof input.runAsAdministrator === "boolean"
        ? input.runAsAdministrator
        : defaults.runAsAdministrator,
    debugViewEnabled: getDebugViewEnabled(input, defaults),
    realtimeVadThresholdOverride:
      sanitizeRealtimeVadThresholdOverride(input.realtimeVadThresholdOverride),
    suspendDictationHotkeysInGames: getSuspendDictationHotkeysInGames(input, defaults),
    autoMuteSystemAudio:
      typeof input.autoMuteSystemAudio === "boolean"
        ? input.autoMuteSystemAudio
        : defaults.autoMuteSystemAudio,
    restoreClipboard:
      typeof input.restoreClipboard === "boolean"
        ? input.restoreClipboard
        : defaults.restoreClipboard,
    vadEnabled:
      typeof input.vadEnabled === "boolean" ? input.vadEnabled : defaults.vadEnabled,
    remoteClipboardPasteDelayMs:
      typeof input.remoteClipboardPasteDelayMs === "number" &&
      Number.isFinite(input.remoteClipboardPasteDelayMs)
        ? clamp(Math.round(input.remoteClipboardPasteDelayMs), 0, 5000)
        : defaults.remoteClipboardPasteDelayMs,
    remoteTypingDelayMs:
      typeof input.remoteTypingDelayMs === "number" &&
      Number.isFinite(input.remoteTypingDelayMs)
        ? clamp(Math.round(input.remoteTypingDelayMs), 0, 1000)
        : defaults.remoteTypingDelayMs,
    remoteTypingChunkSize:
      typeof input.remoteTypingChunkSize === "number" &&
      Number.isFinite(input.remoteTypingChunkSize)
        ? clamp(Math.round(input.remoteTypingChunkSize), 1, 250)
        : defaults.remoteTypingChunkSize,
    appProfiles: sanitizeAppProfiles(input.appProfiles)
  };
}

export function createAppProfile(input: {
  processName: string | null;
  processPath?: string | null;
  title?: string;
}): AppProfile {
  const processName = normalizeProcessName(input.processName ?? input.processPath);
  const now = new Date().toISOString();
  const defaults = getProfileDefaults(processName);

  return {
    id: processName,
    displayName: defaults.displayName ?? displayNameFromProcess(processName, input.title),
    processName,
    processPath: typeof input.processPath === "string" ? input.processPath : null,
    insertionMode: defaults.insertionMode,
    writingStyle: defaults.writingStyle,
    llmCleanupLevel: "inherit",
    recordingCoordinationMode: defaults.recordingCoordinationMode,
    recordingStartHotkey: defaults.recordingStartHotkey ?? "",
    recordingStopHotkey: defaults.recordingStopHotkey ?? "",
    postTranscriptionHotkey: "",
    whisperLanguage: defaults.whisperLanguage,
    dictationModeId: "inherit",
    forbidCloudDictation: false,
    cloudPromptPackOcrEnabled: "inherit",
    dictationHotkeySuspension: "auto",
    createdAt: now,
    updatedAt: now
  };
}

export function findAppProfile(
  profiles: AppProfile[],
  processName: string | null
): AppProfile | null {
  const normalized = normalizeProcessName(processName);
  return profiles.find((profile) => profile.processName === normalized) ?? null;
}

function sanitizeAppProfiles(value: unknown): AppProfile[] {
  if (!Array.isArray(value)) {
    return [];
  }

  const profiles: AppProfile[] = [];
  const seen = new Set<string>();

  for (const item of value) {
    if (!isRecord(item)) {
      continue;
    }

    const processName = normalizeProcessName(item.processName);

    if (seen.has(processName)) {
      continue;
    }

    seen.add(processName);
    profiles.push({
      id:
        typeof item.id === "string" && item.id.trim() ? normalizeProcessName(item.id) : processName,
      displayName:
        typeof item.displayName === "string" && item.displayName.trim()
          ? item.displayName.trim()
          : displayNameFromProcess(processName),
      processName,
      processPath: typeof item.processPath === "string" ? item.processPath : null,
      insertionMode: sanitizeProfileInsertionMode(processName, item.insertionMode),
      writingStyle: isWritingStyle(item.writingStyle) ? item.writingStyle : "default",
      llmCleanupLevel: isProfileCleanupLevel(item.llmCleanupLevel) ? item.llmCleanupLevel : "inherit",
      recordingCoordinationMode: isRecordingCoordinationMode(item.recordingCoordinationMode)
        ? item.recordingCoordinationMode
        : "none",
      recordingStartHotkey:
        typeof item.recordingStartHotkey === "string" ? item.recordingStartHotkey : "",
      recordingStopHotkey:
        typeof item.recordingStopHotkey === "string" ? item.recordingStopHotkey : "",
      postTranscriptionHotkey:
        typeof item.postTranscriptionHotkey === "string" ? item.postTranscriptionHotkey : "",
      whisperLanguage: isProfileWhisperLanguage(item.whisperLanguage)
        ? item.whisperLanguage
        : "inherit",
      dictationModeId:
        item.dictationModeId === "inherit" || isDictationModeId(item.dictationModeId)
          ? item.dictationModeId
          : "inherit",
      forbidCloudDictation:
        typeof item.forbidCloudDictation === "boolean" ? item.forbidCloudDictation : false,
      cloudPromptPackOcrEnabled:
        item.cloudPromptPackOcrEnabled === "inherit" || typeof item.cloudPromptPackOcrEnabled === "boolean"
          ? item.cloudPromptPackOcrEnabled
          : "inherit",
      dictationHotkeySuspension: getProfileDictationHotkeySuspension(item),
      createdAt:
        typeof item.createdAt === "string" && item.createdAt.trim()
          ? item.createdAt
          : new Date().toISOString(),
      updatedAt:
        typeof item.updatedAt === "string" && item.updatedAt.trim()
          ? item.updatedAt
          : new Date().toISOString()
    });
  }

  return profiles.sort((first, second) => first.displayName.localeCompare(second.displayName));
}

function getProfileDefaults(processName: string): {
  displayName?: string;
  insertionMode: InsertionMode;
  writingStyle: WritingStyle;
  recordingCoordinationMode: RecordingCoordinationMode;
  recordingStartHotkey?: string;
  recordingStopHotkey?: string;
  whisperLanguage: ProfileWhisperLanguage;
  dictationModeId?: DictationModeId | "inherit";
  forbidCloudDictation?: boolean;
  cloudPromptPackOcrEnabled?: "inherit" | boolean;
} {
  if (["chrome.exe", "msedge.exe", "firefox.exe", "brave.exe"].includes(processName)) {
    return {
      displayName: browserDisplayName(processName),
      insertionMode: "clipboard",
      writingStyle: "chat",
      recordingCoordinationMode: "none",
      whisperLanguage: "inherit"
    };
  }

  if (["mstsc.exe", "teamviewer.exe", "anydesk.exe"].includes(processName)) {
    return {
      displayName: remoteDisplayName(processName),
      insertionMode: "chunked",
      writingStyle: "raw",
      recordingCoordinationMode: "none",
      whisperLanguage: "inherit"
    };
  }

  if (
    ["windowsterminal.exe", "wt.exe", "cmd.exe", "powershell.exe", "pwsh.exe"].includes(
      processName
    )
  ) {
    return {
      displayName: terminalDisplayName(processName),
      insertionMode: "keyboard",
      writingStyle: "raw",
      recordingCoordinationMode: "none",
      whisperLanguage: "inherit"
    };
  }

  if (["outlook.exe", "olk.exe"].includes(processName)) {
    return {
      displayName: "Outlook",
      insertionMode: "clipboard",
      writingStyle: "professional",
      recordingCoordinationMode: "none",
      whisperLanguage: "inherit"
    };
  }

  if (["discord.exe", "discordptb.exe", "discordcanary.exe"].includes(processName)) {
    return {
      displayName: discordDisplayName(processName),
      insertionMode: "clipboard",
      writingStyle: "chat",
      recordingCoordinationMode: "none",
      whisperLanguage: "inherit"
    };
  }

  return {
    insertionMode: "clipboard",
    writingStyle: "default",
    recordingCoordinationMode: "none",
    whisperLanguage: "inherit"
  };
}

function discordDisplayName(processName: string): string {
  const names: Record<string, string> = {
    "discord.exe": "Discord",
    "discordptb.exe": "Discord PTB",
    "discordcanary.exe": "Discord Canary"
  };

  return names[processName] ?? displayNameFromProcess(processName);
}

function browserDisplayName(processName: string): string {
  const names: Record<string, string> = {
    "chrome.exe": "Chrome",
    "msedge.exe": "Microsoft Edge",
    "firefox.exe": "Firefox",
    "brave.exe": "Brave"
  };

  return names[processName] ?? displayNameFromProcess(processName);
}

function remoteDisplayName(processName: string): string {
  const names: Record<string, string> = {
    "mstsc.exe": "Remote Desktop",
    "teamviewer.exe": "TeamViewer",
    "anydesk.exe": "AnyDesk"
  };

  return names[processName] ?? displayNameFromProcess(processName);
}

function sanitizeProfileInsertionMode(
  processName: string,
  insertionMode: unknown
): InsertionMode {
  if (!isInsertionMode(insertionMode)) {
    return "clipboard";
  }

  if (
    insertionMode === "windowsMessaging" &&
    ["mstsc.exe", "teamviewer.exe", "anydesk.exe"].includes(processName)
  ) {
    return "chunked";
  }

  return insertionMode;
}

function terminalDisplayName(processName: string): string {
  const names: Record<string, string> = {
    "windowsterminal.exe": "Windows Terminal",
    "wt.exe": "Windows Terminal",
    "cmd.exe": "Command Prompt",
    "powershell.exe": "PowerShell",
    "pwsh.exe": "PowerShell"
  };

  return names[processName] ?? displayNameFromProcess(processName);
}

function displayNameFromProcess(processName: string, title?: string): string {
  if (processName === "unknown.exe" && title?.trim()) {
    return title.trim();
  }

  return processName.replace(/\.exe$/i, "");
}

function normalizeProcessName(processName: unknown): string {
  if (typeof processName !== "string") {
    return "unknown.exe";
  }

  const trimmed = processName.trim();

  if (!trimmed) {
    return "unknown.exe";
  }

  const fileName = trimmed.split(/[\\/]/).filter(Boolean).at(-1) ?? trimmed;

  return fileName.toLowerCase();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function getDebugViewEnabled(input: Record<string, unknown>, defaults: AppSettings): boolean {
  if (typeof input.debugViewEnabled === "boolean") {
    return input.debugViewEnabled;
  }

  if (typeof input.developerModeEnabled === "boolean") {
    return input.developerModeEnabled;
  }

  return defaults.debugViewEnabled;
}

function getSuspendDictationHotkeysInGames(
  input: Record<string, unknown>,
  defaults: AppSettings
): boolean {
  if (typeof input.suspendDictationHotkeysInGames === "boolean") {
    return input.suspendDictationHotkeysInGames;
  }

  if (typeof input.suspendDictationHotkeysInFullscreenApps === "boolean") {
    return input.suspendDictationHotkeysInFullscreenApps;
  }

  return defaults.suspendDictationHotkeysInGames;
}

function getProfileDictationHotkeySuspension(
  item: Record<string, unknown>
): DictationHotkeySuspension {
  if (isDictationHotkeySuspension(item.dictationHotkeySuspension)) {
    return item.dictationHotkeySuspension;
  }

  return item.neverSuspendDictationInFullscreen === true ? "never" : "auto";
}

function sanitizeCloudSessionMaxMs(
  value: unknown,
  warnValue: unknown,
  defaultValue: number | null
): number | null {
  if (value === null) {
    return null;
  }

  if (typeof value !== "number" || !Number.isFinite(value)) {
    return defaultValue;
  }

  const warnMs =
    typeof warnValue === "number" && Number.isFinite(warnValue)
      ? clamp(Math.round(warnValue), 60_000, 60 * 60_000)
      : 60_000;

  return clamp(Math.round(value), Math.max(60_000, warnMs), 4 * 60 * 60_000);
}

function sanitizeCleanupCustomPrompts(
  value: unknown,
  defaults: Record<CleanupLevel, string>
): Record<CleanupLevel, string> {
  const input = isRecord(value) ? value : {};
  const prompt = (level: CleanupLevel): string => {
    const item = input[level];
    return typeof item === "string" ? item.slice(0, 20_000) : defaults[level];
  };

  return { light: prompt("light"), rewrite: prompt("rewrite"), restructure: prompt("restructure") };
}

function sanitizeRealtimeVadThresholdOverride(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? clamp(value, 0.05, 0.95) : null;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}


/** The Whisper model a local mode runs; "Local custom" runs the model the user picked. */
export function resolveLocalModelId(settings: AppSettings, mode: DictationMode): string {
  if (mode.id === "local.custom") {
    return settings.localCustomModelId || settings.activeModelId;
  }

  if (mode.providerId === "local-whisper") {
    return mode.modelId;
  }

  return settings.activeModelId;
}
