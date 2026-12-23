// E2E for the "Always run as administrator" option and app restart flow.
// Verifies against the real built Electron app and release windows-helper without triggering a UAC
// prompt on the secure desktop:
// - native helper `is-elevated` matches Windows' actual process elevation token;
// - Task Scheduler XML and relaunch argument builders satisfy Windows logon & loop-guard contracts;
// - built app over CDP reports `isElevated`, defaults `runAsAdministrator` to false, persists updates
//   to settings.json, shows the option and pending-restart action in Settings (with screenshots);
// - `window.voxtype.restartApp({ asAdministrator: false })` restarts the real Electron process cleanly;
// - launching with `runAsAdministrator: true` + `--voxtype-elevation-attempted` avoids any UAC loop.
//
// Usage: bun run build && bun scripts/e2e-elevation/run.ts   (or: bun run e2e:elevation)
// Artifacts: native/windows-helper/target/e2e/elevation.{json,md} and elevation-settings-*.png.
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  buildElevatedStartupTaskXml,
  buildRelaunchArgs,
  ELEVATION_ATTEMPTED_FLAG,
  getElevationPresentation
} from "../../src/shared/elevation";
import { connectToRenderer, sleep, waitFor } from "../e2e-app/cdp";
import { e2eOutDir, tryGit } from "../e2e-dictation/pipeline";

interface Check {
  name: string;
  pass: boolean;
  detail: string;
}

const helper = resolve("native/windows-helper/target/release/voxtype-windows-helper.exe");
const electron = resolve("node_modules/electron/dist/electron.exe");
const port = 9_400 + Math.floor(Math.random() * 500);
const workDir = mkdtempSync(join(tmpdir(), "voxtype-elevation-"));
const userDataDir = join(workDir, "user-data");
const checks: Check[] = [];

function check(name: string, pass: boolean, detail: string): void {
  checks.push({ name, pass, detail });
  console.log(`${pass ? "PASS" : "FAIL"}  ${name}: ${detail}`);
}

function getWindowsPowerShellElevation(): boolean {
  const out = spawnSync(
    "powershell.exe",
    [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      "[Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)"
    ],
    { encoding: "utf8" }
  ).stdout.trim();
  return out.toLowerCase() === "true";
}

function buildAppEnv(): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = {
    ...process.env,
    VOXTYPE_WINDOWS_HELPER_PATH: helper
  };
  delete env.ELECTRON_RUN_AS_NODE;
  return env;
}

async function main(): Promise<void> {
  mkdirSync(e2eOutDir, { recursive: true });
  try {
    const actualElevated = getWindowsPowerShellElevation();
    checkNativeHelper(actualElevated);
    checkTaskXmlAndArgs();
    await checkLiveApp(actualElevated);
    await checkStartupLoopGuard(actualElevated);
  } finally {
    await sleep(500);
    rmSync(workDir, { recursive: true, force: true, maxRetries: 6, retryDelay: 250 });
    writeReport();
  }
}

function checkNativeHelper(actualElevated: boolean): void {
  const result = spawnSync(helper, ["is-elevated"], { encoding: "utf8", timeout: 10_000 });
  const parsed: unknown = result.status === 0 ? JSON.parse(result.stdout.trim()) : null;
  const helperElevated =
    typeof parsed === "object" && parsed !== null && "elevated" in parsed && typeof parsed.elevated === "boolean"
      ? parsed.elevated
      : null;

  check(
    "native helper is-elevated matches Windows token",
    result.status === 0 && helperElevated === actualElevated,
    `status=${String(result.status)} helper=${String(helperElevated)} windows=${String(actualElevated)}`
  );
}

function checkTaskXmlAndArgs(): void {
  const xml = buildElevatedStartupTaskXml({
    userId: 'CONTOSO\\Jane & "Admin"',
    executablePath: "C:\\Users\\Jane & Co\\AppData\\Local\\Programs\\VoxType\\VoxType.exe",
    workingDirectory: "C:\\Users\\Jane & Co\\AppData\\Local\\Programs\\VoxType"
  });
  const xmlValid =
    xml.includes("<RunLevel>HighestAvailable</RunLevel>") &&
    xml.includes("<LogonType>InteractiveToken</LogonType>") &&
    xml.includes("<ExecutionTimeLimit>PT0S</ExecutionTimeLimit>") &&
    xml.includes("<DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>") &&
    xml.includes("<StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>") &&
    xml.includes("<Priority>4</Priority>") &&
    xml.includes("CONTOSO\\Jane &amp; &quot;Admin&quot;") &&
    xml.includes("Jane &amp; Co");
  check("elevated startup Task Scheduler XML is valid and escaped", xmlValid, `length=${String(xml.length)}`);

  const stripped = buildRelaunchArgs([
    "VoxType.exe",
    "--user-data-dir=C:/tmp",
    ELEVATION_ATTEMPTED_FLAG,
    "--remote-debugging-port=9400"
  ]);
  const marked = buildRelaunchArgs(["VoxType.exe", ELEVATION_ATTEMPTED_FLAG, "--foo"], {
    markElevationAttempted: true
  });
  check(
    "relaunch args strip and re-mark elevation loop guard cleanly",
    JSON.stringify(stripped) === JSON.stringify(["--user-data-dir=C:/tmp", "--remote-debugging-port=9400"]) &&
      JSON.stringify(marked) === JSON.stringify(["--foo", ELEVATION_ATTEMPTED_FLAG]),
    `stripped=${JSON.stringify(stripped)} marked=${JSON.stringify(marked)}`
  );

  const elevatedEnabled = getElevationPresentation({ isElevated: true, runAsAdministrator: true });
  const elevatedDisabled = getElevationPresentation({ isElevated: true, runAsAdministrator: false });
  const standardEnabled = getElevationPresentation({ isElevated: false, runAsAdministrator: true });
  const standardDisabled = getElevationPresentation({ isElevated: false, runAsAdministrator: false });
  check(
    "elevation presentation differentiates all four elevated/setting states",
    elevatedEnabled.trayStatusLabel === "Running as administrator" &&
      elevatedEnabled.trayRestartLabel === "Restart" &&
      elevatedEnabled.windowTitle === "VoxType (Administrator)" &&
      elevatedEnabled.titleBarBadge.label === "Administrator" &&
      elevatedDisabled.trayRestartLabel === "Restart as standard user" &&
      standardEnabled.trayStatusLabel === "Not running as administrator" &&
      standardEnabled.trayRestartLabel === "Restart as administrator" &&
      standardEnabled.titleBarBadge.label === "Not elevated" &&
      standardDisabled.trayStatusLabel === "Running as standard user" &&
      standardDisabled.trayRestartLabel === "Restart" &&
      standardDisabled.titleBarBadge.label === "Standard",
    `elevated+on=${elevatedEnabled.trayStatusLabel}/${elevatedEnabled.trayRestartLabel}, standard+on=${standardEnabled.trayStatusLabel}/${standardEnabled.trayRestartLabel}`
  );
}

async function checkLiveApp(actualElevated: boolean): Promise<void> {
  const child = spawn(
    electron,
    [".", `--user-data-dir=${userDataDir}`, `--remote-debugging-port=${String(port)}`],
    { stdio: ["ignore", "pipe", "pipe"], env: buildAppEnv() }
  );
  const firstPid = child.pid ?? 0;
  const firstExited = new Promise<number | null>((done) => child.once("exit", (code) => done(code)));

  try {
    const page = await connectToRenderer(port);
    const appInfo = await page.evaluate<{ isElevated: boolean; versionLabel: string }>(
      "window.voxtype.getAppInfo()"
    );
    const initialSettings = await page.evaluate<{ runAsAdministrator: boolean }>(
      "window.voxtype.settings.get()"
    );
    check(
      "app reports elevation state and defaults runAsAdministrator to false",
      appInfo.isElevated === actualElevated && initialSettings.runAsAdministrator === false,
      `appInfo.isElevated=${String(appInfo.isElevated)} runAsAdministrator=${String(initialSettings.runAsAdministrator)}`
    );

    const defaultScreenshot = join(e2eOutDir, "elevation-settings-default.png");
    await waitFor(
      async () =>
        (await page.evaluate<boolean>("Boolean(document.querySelector('.release-settings-link'))"))
          ? true
          : null,
      15_000
    );
    await page.screenshotSettings(defaultScreenshot);
    const defaultLabelVisible = await page.evaluate<boolean>(
      "document.body.innerText.includes('Always run as administrator')"
    );
    const defaultTitleBarBadge = await page.evaluate<string>(
      "document.querySelector('.window-titlebar-elevation')?.textContent?.trim() ?? ''"
    );
    const expectedDefaultBadge = getElevationPresentation({
      isElevated: actualElevated,
      runAsAdministrator: false
    }).titleBarBadge.label;
    check(
      "Settings UI displays Always run as administrator toggle and title bar badge",
      defaultLabelVisible && defaultTitleBarBadge === expectedDefaultBadge,
      `badge=${JSON.stringify(defaultTitleBarBadge)} expected=${JSON.stringify(expectedDefaultBadge)} screenshot=${defaultScreenshot}`
    );

    await page.evaluate("window.voxtype.settings.update({ runAsAdministrator: true })");
    const settingsOnDisk = JSON.parse(
      readFileSync(join(userDataDir, "settings.json"), "utf8")
    ) as { runAsAdministrator?: boolean };
    const pendingScreenshot = join(e2eOutDir, "elevation-settings-pending-restart.png");
    await page.screenshotSettings(pendingScreenshot);
    const restartPromptVisible = await page.evaluate<boolean>(
      "document.body.innerText.includes('Restart as administrator')"
    );
    const pendingTitleBarBadge = await page.evaluate<string>(
      "document.querySelector('.window-titlebar-elevation')?.textContent?.trim() ?? ''"
    );
    const expectedPendingBadge = getElevationPresentation({
      isElevated: actualElevated,
      runAsAdministrator: true
    }).titleBarBadge.label;
    check(
      "enabling runAsAdministrator persists and updates title bar badge and restart prompt",
      settingsOnDisk.runAsAdministrator === true &&
        pendingTitleBarBadge === expectedPendingBadge &&
        (actualElevated || restartPromptVisible),
      `disk=${String(settingsOnDisk.runAsAdministrator)} badge=${JSON.stringify(pendingTitleBarBadge)} restartPromptVisible=${String(restartPromptVisible)} screenshot=${pendingScreenshot}`
    );

    await page.evaluate("window.voxtype.settings.reset()");
    const afterReset = await page.evaluate<{ runAsAdministrator: boolean }>(
      "window.voxtype.settings.get()"
    );
    check(
      "settings reset restores runAsAdministrator to false",
      afterReset.runAsAdministrator === false,
      `runAsAdministrator=${String(afterReset.runAsAdministrator)}`
    );

    const restartResult = await page.evaluate<{
      restarted: boolean;
      cancelled: boolean;
      error: string | null;
    }>(`window.voxtype.restartApp({ asAdministrator: ${String(actualElevated)} })`);
    const exitCode = await Promise.race([firstExited, sleep(15_000).then(() => "timeout" as const)]);
    const restartedPage = await connectToRenderer(port);
    const restartedSettings = await restartedPage.evaluate<{ runAsAdministrator: boolean }>(
      "window.voxtype.settings.get()"
    );
    check(
      "app:restart exits initial process and relaunches cleanly",
      restartResult.restarted === true &&
        exitCode !== "timeout" &&
        restartedSettings.runAsAdministrator === false,
      `firstPid=${String(firstPid)} exitCode=${String(exitCode)} restartResult=${JSON.stringify(restartResult)}`
    );

    await restartedPage.quitApp();
    await waitFor(async () => {
      const alive = await fetch(`http://127.0.0.1:${String(port)}/json/version`).catch(() => null);
      return alive ? null : true;
    }, 10_000);
  } finally {
    if (child.exitCode === null) {
      child.kill();
    }
  }
}

async function checkStartupLoopGuard(actualElevated: boolean): Promise<void> {
  const loopGuardUserDataDir = join(workDir, "user-data-loop-guard");
  const loopGuardPort = port + 1;
  mkdirSync(loopGuardUserDataDir, { recursive: true });
  writeFileSync(
    join(loopGuardUserDataDir, "settings.json"),
    `${JSON.stringify({ runAsAdministrator: true }, null, 2)}\n`
  );

  const child = spawn(
    electron,
    [
      ".",
      `--user-data-dir=${loopGuardUserDataDir}`,
      `--remote-debugging-port=${String(loopGuardPort)}`,
      ELEVATION_ATTEMPTED_FLAG
    ],
    { stdio: ["ignore", "pipe", "pipe"], env: buildAppEnv() }
  );

  try {
    const page = await connectToRenderer(loopGuardPort);
    const [settings, appInfo] = await Promise.all([
      page.evaluate<{ runAsAdministrator: boolean }>("window.voxtype.settings.get()"),
      page.evaluate<{ isElevated: boolean }>("window.voxtype.getAppInfo()")
    ]);
    check(
      "startup loop guard prevents re-prompting UAC when already attempted",
      settings.runAsAdministrator === true && appInfo.isElevated === actualElevated,
      `runAsAdministrator=${String(settings.runAsAdministrator)} isElevated=${String(appInfo.isElevated)}`
    );
    await page.quitApp();
    await waitFor(async () => (child.exitCode !== null ? true : null), 10_000);
  } finally {
    if (child.exitCode === null) {
      child.kill();
    }
  }
}

function writeReport(): void {
  const passed = checks.filter((item) => item.pass).length;
  const report = {
    generatedAt: new Date().toISOString(),
    gitCommit: tryGit(["rev-parse", "HEAD"]),
    gitDirty: tryGit(["status", "--porcelain"]) !== "",
    passed,
    total: checks.length,
    checks
  };
  const base = join(e2eOutDir, "elevation");
  writeFileSync(`${base}.json`, `${JSON.stringify(report, null, 2)}\n`);
  writeFileSync(
    `${base}.md`,
    [
      "# Administrator elevation and restart E2E",
      "",
      `Generated ${report.generatedAt} at ${String(report.gitCommit)}${report.gitDirty ? " (dirty)" : ""}. Passed ${String(passed)}/${String(checks.length)}.`,
      "",
      "| Check | Result | Detail |",
      "|---|---|---|",
      ...checks.map(
        (item) =>
          `| ${item.name} | ${item.pass ? "pass" : "**fail**"} | ${item.detail.replace(/\|/g, "\\|")} |`
      ),
      ""
    ].join("\n")
  );
  console.log(`\n${String(passed)}/${String(checks.length)} passed. Report: ${base}.md`);
  process.exitCode = passed === checks.length && checks.length > 0 ? 0 : 1;
}

await main();
