import { access, readdir, readFile } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import process from "node:process";
import { localModelIdleStopMs } from "../src/main/local-server-process";
import { dictationModes, isCloudDictationMode, openAiRealtimeAudioConfig } from "../src/shared/asr";
import { getCloudFailurePolicy } from "../src/shared/cloud-failure-policy";
import { assertCloudDictationLogIsMetadataOnly, createCloudDictationLogEntry } from "../src/shared/cloud-logging";
import { OPENAI_REALTIME_WHISPER_MODEL_ID } from "../src/shared/openai-models";
import { buildOpenAiRealtimeSessionUpdate } from "../src/shared/openai-realtime-session";
import { PROMPT_PACK_MAX_CHARS, PROMPT_PACK_MAX_TERMS } from "../src/shared/prompt-pack-limits";
import { createDefaultSettings } from "../src/shared/settings";
import { validatePrBody } from "./verify-pr-body";

const rootDir = resolve(import.meta.dirname, "..");
const failures: string[] = [];

function check(condition: boolean, message: string): void {
  if (!condition) {
    failures.push(message);
  }
}

async function listFiles(dir: string, extension: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const results: string[] = [];

  for (const entry of entries) {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...(await listFiles(fullPath, extension)));
    } else if (entry.name.endsWith(extension)) {
      results.push(fullPath);
    }
  }

  return results;
}

async function verifyVersionAlignment(): Promise<void> {
  const packageJson = JSON.parse(await readFile(join(rootDir, "package.json"), "utf8")) as { version?: string };
  const cargoToml = await readFile(join(rootDir, "native/windows-helper/Cargo.toml"), "utf8");
  const cargoVersion = /^version\s*=\s*"([^"]+)"/m.exec(cargoToml)?.[1];

  check(
    typeof packageJson.version === "string" && packageJson.version === cargoVersion,
    `package.json version (${String(packageJson.version)}) must match native/windows-helper/Cargo.toml (${String(cargoVersion)}).`
  );
}

async function verifyPrTemplateContract(): Promise<void> {
  const template = await readFile(join(rootDir, ".github/PULL_REQUEST_TEMPLATE.md"), "utf8");
  check(/^##\s+Summary\s*$/im.test(template), 'PULL_REQUEST_TEMPLATE.md must include "## Summary".');
  check(/^##\s+Release Notes\s*$/im.test(template), 'PULL_REQUEST_TEMPLATE.md must include "## Release Notes".');
  check(/^##\s+Checks\s*$/im.test(template), 'PULL_REQUEST_TEMPLATE.md must include "## Checks".');
  check(
    validatePrBody("## Summary\n- x\n## Release Notes\n### Added\n- y\n## Checks\n- [x] ok").length === 0,
    "verify-pr-body.ts must accept a valid PR body."
  );
  check(
    validatePrBody("missing sections").length >= 3,
    "verify-pr-body.ts must reject PR bodies missing required headings."
  );
  check(
    validatePrBody("## Summary\n- x\n## Checks\n- [x] ok", ["skip-changelog"]).length === 0,
    "verify-pr-body.ts must accept skip-changelog PRs without Release Notes."
  );
}

function verifyLocalFirstAndPrivacyDefaults(): void {
  const defaults = createDefaultSettings("C:/models");

  check(defaults.dictationModeId === "local.balanced", 'Default dictationModeId must be "local.balanced".');
  check(!defaults.cloudDictationConsentAccepted, "Cloud Dictation consent must default to false.");
  check(!defaults.cloudPromptPackOcrEnabled, "Cloud OCR Prompt Pack must default to false.");
  check(defaults.vadEnabled, "Local VAD must default to true.");
  check(defaults.sherpaRuntimeBackend === "cpu", 'Parakeet backend must default to "cpu".');
  check(!defaults.parakeetHotwordsEnabled, "Experimental Parakeet hotwords must default to false.");
  check(!defaults.llmCleanupEnabled, "Local AI cleanup must be opt-in (default false).");
  check(!defaults.runAsAdministrator, "Always run as administrator must be opt-in (default false).");
  check(defaults.llmCleanupProvider === "local", 'AI cleanup provider must default to "local".');
  check(defaults.whisperLanguage === "auto", 'Default Whisper language must be "auto".');
  check(defaults.cloudSessionWarnMs === 5 * 60_000, "Cloud session warning default must be 5 minutes.");
  check(defaults.cloudSessionMaxMs === 10 * 60_000, "Cloud session max duration default must be 10 minutes.");

  const forbiddenSettingKeyPattern = /(apiKey|secret|credential|bearer|token)/i;
  for (const key of Object.keys(defaults)) {
    check(!forbiddenSettingKeyPattern.test(key), `AppSettings must not store credentials in plain JSON: "${key}".`);
  }
}

function verifyAsrAndCloudContracts(): void {
  check(
    !dictationModes.some((mode) => (mode.id as string) === "openai.custom"),
    'OpenAI must not expose an "openai.custom" dictation mode.'
  );

  for (const mode of dictationModes) {
    const cloud = isCloudDictationMode(mode.id);
    check(
      mode.requiresCloudConsent === cloud,
      `Mode "${mode.id}" requiresCloudConsent (${String(mode.requiresCloudConsent)}) must match cloud status (${String(cloud)}).`
    );

    if (cloud) {
      const policy = getCloudFailurePolicy(mode.id);
      check(!policy.allowAutomaticLocalFallback, `Cloud mode "${mode.id}" must not automatically fall back to local.`);
    }
  }

  check(
    openAiRealtimeAudioConfig.sampleRateHz === 24000 &&
      openAiRealtimeAudioConfig.encoding === "pcm16" &&
      openAiRealtimeAudioConfig.channelCount === 1,
    "OpenAI realtime audio config must be 24 kHz mono PCM16."
  );

  const sessionUpdate = buildOpenAiRealtimeSessionUpdate("auto", "balanced");
  const audioInput: Record<string, unknown> = sessionUpdate.session.audio.input;
  const transcription: Record<string, unknown> = sessionUpdate.session.audio.input.transcription;

  check(sessionUpdate.type === "session.update", 'Realtime handshake must use "session.update".');
  check(sessionUpdate.session.type === "transcription", 'Realtime session.type must be "transcription".');
  check(sessionUpdate.session.audio.input.format.rate === 24000, "Realtime audio rate must be 24000.");
  check(
    sessionUpdate.session.audio.input.transcription.model === OPENAI_REALTIME_WHISPER_MODEL_ID,
    `Realtime model must be "${OPENAI_REALTIME_WHISPER_MODEL_ID}".`
  );
  check(!("turn_detection" in audioInput), "gpt-realtime-whisper session.update must omit turn_detection.");
  check(!("prompt" in transcription), "gpt-realtime-whisper session.update must omit prompt.");

  check(PROMPT_PACK_MAX_TERMS === 50, "Cloud Prompt Pack cap must be 50 terms.");
  check(PROMPT_PACK_MAX_CHARS === 1000, "Cloud Prompt Pack cap must be 1000 characters.");

  const validLog = createCloudDictationLogEntry({
    providerId: "openai",
    modelId: OPENAI_REALTIME_WHISPER_MODEL_ID,
    modeId: "openai.realtime",
    durationMs: 1200,
    status: "completed",
    errorCode: null
  });
  assertCloudDictationLogIsMetadataOnly(validLog);

  for (const sensitiveKey of ["apiKey", "audio", "promptPack", "transcript", "screenshot", "ocr", "response"]) {
    let threw = false;
    try {
      assertCloudDictationLogIsMetadataOnly({ [sensitiveKey]: "redacted" });
    } catch {
      threw = true;
    }
    check(threw, `assertCloudDictationLogIsMetadataOnly must reject sensitive key "${sensitiveKey}".`);
  }

  check(localModelIdleStopMs === 15 * 60_000, "Local model servers must stop after 15 minutes when a dictation never reports its end.");
}

async function verifySourceAndUiBoundaries(): Promise<void> {
  const cleanupChat = await readFile(join(rootDir, "src/main/cleanup-chat.ts"), "utf8");
  check(/\bstore\s*:\s*false\b/.test(cleanupChat), "OpenAI cloud cleanup requests must set store: false.");

  const localServer = await readFile(join(rootDir, "src/main/local-server-process.ts"), "utf8");
  check(localServer.includes("http://127.0.0.1:"), "LocalServerProcess must bind to 127.0.0.1.");
  check(!localServer.includes("0.0.0.0"), "LocalServerProcess must never bind to 0.0.0.0.");

  const allTsFiles = [
    ...(await listFiles(join(rootDir, "src"), ".ts")),
    ...(await listFiles(join(rootDir, "src"), ".tsx"))
  ];

  for (const file of allTsFiles) {
    const rel = relative(rootDir, file).replace(/\\/g, "/");
    const content = await readFile(file, "utf8");

    check(!/\bAudioWorkletNode\b/.test(content), `${rel}: WebAudio AudioWorkletNode recorder fallback is disallowed.`);

    if (rel.startsWith("src/renderer/")) {
      check(
        !/from\s+["'](?:electron|node:|(?:\.\.\/)+main\/)/.test(content),
        `${rel}: renderer must not import Electron, Node built-ins, or src/main modules directly.`
      );
    }

    if (/^src\/renderer\/src\/app\/Release.*\.tsx$/.test(rel)) {
      for (const forbidden of [
        "whisperExecutablePath",
        "whisperPromptOverride",
        "rawOcrText",
        "rejectedTerms",
        "startRecording",
        "toggleRecording",
        "Record now"
      ]) {
        check(!content.includes(forbidden), `${rel}: release UI must not expose debug/record symbol "${forbidden}".`);
      }

      check(
        !/<(?:div|ul|ol)[^>]*\b(?:className=["'][^"']*-list[^"']*["']|role=["']list["'])[^>]*\baria-live=/i.test(content) &&
          !/<(?:div|ul|ol)[^>]*\baria-live=[^>]*\b(?:className=["'][^"']*-list[^"']*["']|role=["']list["'])/i.test(content),
        `${rel}: do not put aria-live on whole list containers; announce status changes via a dedicated role="status" element.`
      );
    }
  }

  const e2eScripts = await listFiles(join(rootDir, "scripts"), ".ts");
  for (const file of e2eScripts) {
    const rel = relative(rootDir, file).replace(/\\/g, "/");
    if (!rel.startsWith("scripts/e2e-")) {
      continue;
    }
    const content = await readFile(file, "utf8");
    check(
      !/\bprocess\.exit\(\s*0\s*\)/.test(content),
      `${rel}: avoid process.exit(0) in E2E scripts; let cleanup/finally blocks finish naturally.`
    );
  }
}

async function verifyMarkdownLinks(): Promise<void> {
  const markdownFiles = [
    join(rootDir, "README.md"),
    join(rootDir, "AGENTS.md"),
    join(rootDir, ".github/PULL_REQUEST_TEMPLATE.md")
  ];

  for (const file of markdownFiles) {
    const rel = relative(rootDir, file).replace(/\\/g, "/");
    const content = await readFile(file, "utf8");
    for (const match of content.matchAll(/\[[^\]]+\]\(([^)]+)\)/g)) {
      const rawTarget = match[1]?.trim() ?? "";
      if (!rawTarget || /^(?:https?:|mailto:|#)/i.test(rawTarget)) {
        continue;
      }
      const targetPath = rawTarget.split("#")[0] ?? "";
      if (!targetPath) {
        continue;
      }
      const resolved = resolve(dirname(file), targetPath);
      let exists = true;
      try {
        await access(resolved);
      } catch {
        exists = false;
      }
      check(exists, `${rel}: broken relative markdown link "${rawTarget}".`);
    }
  }
}

async function verifyDesignSystemCss(): Promise<void> {
  const cssFiles = await listFiles(join(rootDir, "src/renderer/src/styles"), ".css");

  for (const file of cssFiles) {
    const rel = relative(rootDir, file).replace(/\\/g, "/");
    const content = await readFile(file, "utf8");
    const lines = content.split(/\r?\n/);

    let currentSelector = "";
    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index] ?? "";
      const trimmed = line.trim();

      if (trimmed.includes("{")) {
        currentSelector = trimmed.split("{")[0]?.trim() ?? currentSelector;
      }

      check(
        !/(?:-webkit-)?backdrop-filter\s*:/i.test(trimmed),
        `${rel}:${String(index + 1)}: decorative glassmorphism (backdrop-filter) is disallowed.`
      );

      if (/^(?:color|background|background-color|border(?:-(?:top|right|bottom|left))?(?:-color)?)\s*:/i.test(trimmed)) {
        const isGradientShimmer = /linear-gradient\(/i.test(trimmed);
        if (!isGradientShimmer) {
          check(
            !/(?:#000000|#000(?![0-9a-f])|#ffffff|#fff(?![0-9a-f]))/i.test(trimmed),
            `${rel}:${String(index + 1)}: pure black (#000) or pure white (#fff) is disallowed; use tinted workbench tokens.`
          );
        }
      }

      const leftBorderMatch = /^border-left\s*:\s*(\d+(?:\.\d+)?)px\b/i.exec(trimmed);
      if (leftBorderMatch) {
        const px = Number(leftBorderMatch[1]);
        const isActiveNav = /\.active\b/.test(currentSelector) && /release-(?:nav|settings-link)/.test(currentSelector);
        check(
          px <= 1 || (px <= 2 && isActiveNav),
          `${rel}:${String(index + 1)}: side-stripe border-left > 1px is only allowed on active navigation (2px max).`
        );
      }
    }
  }
}

await verifyVersionAlignment();
await verifyPrTemplateContract();
verifyLocalFirstAndPrivacyDefaults();
verifyAsrAndCloudContracts();
await verifySourceAndUiBoundaries();
await verifyMarkdownLinks();
await verifyDesignSystemCss();

if (failures.length > 0) {
  console.error(`Repository invariant check failed (${String(failures.length)} issue(s)):\n- ${failures.join("\n- ")}`);
  process.exit(1);
}

console.log("All VoxType repository invariants passed.");
