import { app } from "electron";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { rm, writeFile } from "node:fs/promises";
import { tmpdir, userInfo } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import {
  buildElevatedStartupTaskXml,
  buildRelaunchArgs,
  ELEVATED_STARTUP_TASK_NAME,
  ELEVATION_ATTEMPTED_FLAG
} from "../shared/elevation";
import { type AppSettings } from "../shared/settings";
import { type AppRestartResult, type ElevatedLaunchResult } from "../shared/windows-helper";
import { type WindowsHelperService } from "./windows-helper-service";

const execFileAsync = promisify(execFile);

export interface RestartCallbacks {
  asAdministrator: boolean;
  beforeRelaunch: () => void;
  onRelaunchAborted: () => Promise<void>;
}

export class ElevationService {
  private elevatedPromise: Promise<boolean> | null = null;

  constructor(private readonly windowsHelperService: WindowsHelperService) {}

  isElevated(): Promise<boolean> {
    if (process.platform !== "win32") {
      return Promise.resolve(false);
    }

    this.elevatedPromise ??= this.detectElevated();
    return this.elevatedPromise;
  }

  /**
   * Called once at startup before windows, tray, or hotkeys are created. When `runAsAdministrator`
   * is enabled and the current process is not elevated, hands off the single-instance lock to an
   * elevated child and signals the caller to quit.
   */
  async ensureElevatedAtStartup(settings: AppSettings): Promise<"continue" | "relaunching"> {
    if (
      process.platform !== "win32" ||
      !settings.runAsAdministrator ||
      process.argv.includes(ELEVATION_ATTEMPTED_FLAG)
    ) {
      return "continue";
    }

    if (await this.isElevated()) {
      return "continue";
    }

    app.releaseSingleInstanceLock();
    const args = buildRelaunchArgs(process.argv, { markElevationAttempted: true });

    try {
      const result = await this.launchElevated(args);
      if (result.launched) {
        return "relaunching";
      }
    } catch (error) {
      console.warn(
        "[voxtype] automatic elevation at startup failed",
        error instanceof Error ? error.message : String(error)
      );
    }

    app.requestSingleInstanceLock();
    return "continue";
  }

  /**
   * Keeps Windows logon startup aligned with `startWithWindows` and `runAsAdministrator`.
   * Packaged elevated builds use a `HighestAvailable` Task Scheduler logon task instead of the
   * HKCU Run entry so VoxType starts elevated at sign-in without a UAC prompt.
   */
  async syncStartupRegistration(settings: AppSettings): Promise<void> {
    if (process.platform !== "win32") {
      return;
    }

    const elevated = await this.isElevated();

    if (settings.startWithWindows && settings.runAsAdministrator) {
      if (app.isPackaged && elevated) {
        const registered = await this.ensureElevatedStartupTask();
        if (registered) {
          app.setLoginItemSettings({ openAtLogin: false });
          return;
        }
      }

      // Non-elevated or dev fallback: keep HKCU Run so startup still runs and elevates on launch.
      app.setLoginItemSettings({ openAtLogin: true });
      return;
    }

    if (app.isPackaged) {
      await this.removeElevatedStartupTask();
    }
    app.setLoginItemSettings({ openAtLogin: settings.startWithWindows });
  }

  async restart(options: RestartCallbacks): Promise<AppRestartResult> {
    const args = buildRelaunchArgs(process.argv);

    if (process.platform !== "win32") {
      app.relaunch({ args });
      scheduleQuit();
      return { restarted: true, cancelled: false, error: null };
    }

    const currentlyElevated = await this.isElevated();

    // Same privilege level: Electron's built-in relaunch inherits the current token cleanly without UAC.
    if (options.asAdministrator === currentlyElevated) {
      app.relaunch({ args });
      scheduleQuit();
      return { restarted: true, cancelled: false, error: null };
    }

    options.beforeRelaunch();

    if (options.asAdministrator) {
      try {
        const result = await this.launchElevated(args);
        if (result.launched) {
          scheduleQuit();
          return { restarted: true, cancelled: false, error: null };
        }

        await options.onRelaunchAborted();
        return {
          restarted: false,
          cancelled: result.cancelled,
          error: result.cancelled
            ? "Administrator permission was cancelled."
            : "Could not restart VoxType as administrator."
        };
      } catch (error) {
        await options.onRelaunchAborted();
        return {
          restarted: false,
          cancelled: false,
          error: error instanceof Error ? error.message : String(error)
        };
      }
    }

    // Currently elevated, restarting as a standard user via Explorer's unelevated desktop token.
    try {
      const launched = await this.windowsHelperService.launchUnelevated(
        process.execPath,
        args,
        process.cwd()
      );
      if (launched) {
        scheduleQuit();
        return { restarted: true, cancelled: false, error: null };
      }

      await options.onRelaunchAborted();
      return {
        restarted: false,
        cancelled: false,
        error: "Could not restart without administrator privileges. Close and reopen VoxType manually."
      };
    } catch (error) {
      await options.onRelaunchAborted();
      return {
        restarted: false,
        cancelled: false,
        error: error instanceof Error ? error.message : String(error)
      };
    }
  }

  private async detectElevated(): Promise<boolean> {
    try {
      const fromHelper = await this.windowsHelperService.isElevated();
      if (fromHelper !== null) {
        return fromHelper;
      }
    } catch (error) {
      console.warn(
        "[voxtype] windows helper is-elevated check failed, falling back to PowerShell",
        error instanceof Error ? error.message : String(error)
      );
    }

    try {
      const { stdout } = await execFileAsync(
        "powershell.exe",
        [
          "-NoProfile",
          "-NonInteractive",
          "-Command",
          "[Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)"
        ],
        { windowsHide: true }
      );
      return stdout.trim().toLowerCase() === "true";
    } catch {
      return false;
    }
  }

  private async launchElevated(args: string[]): Promise<ElevatedLaunchResult> {
    const fromHelper = await this.windowsHelperService.launchElevated(
      process.execPath,
      args,
      process.cwd()
    );
    if (fromHelper !== null) {
      return fromHelper;
    }

    const psArgs = args.map((arg) => `'${arg.replace(/'/g, "''")}'`).join(", ");
    const argClause = args.length > 0 ? `-ArgumentList @(${psArgs})` : "";
    const command = [
      "try {",
      `  Start-Process -FilePath '${process.execPath.replace(/'/g, "''")}' ${argClause} -WorkingDirectory '${process.cwd().replace(/'/g, "''")}' -Verb RunAs | Out-Null`,
      '  Write-Output "launched"',
      "} catch [System.ComponentModel.Win32Exception] {",
      "  if ($_.Exception.NativeErrorCode -eq 1223) {",
      '    Write-Output "cancelled"',
      "  } else {",
      "    throw",
      "  }",
      "}"
    ].join("\n");

    const { stdout } = await execFileAsync(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", command],
      { windowsHide: true }
    );
    const trimmed = stdout.trim().toLowerCase();
    return {
      launched: trimmed === "launched",
      cancelled: trimmed === "cancelled"
    };
  }

  private async ensureElevatedStartupTask(): Promise<boolean> {
    const taskXml = buildElevatedStartupTaskXml({
      userId: getCurrentWindowsUserId(),
      executablePath: process.execPath,
      workingDirectory: dirname(process.execPath)
    });
    const xmlPath = join(tmpdir(), `voxtype-startup-task-${randomUUID()}.xml`);

    try {
      await writeFile(xmlPath, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(taskXml, "utf16le")]));
      await execFileAsync(
        "schtasks.exe",
        ["/Create", "/TN", ELEVATED_STARTUP_TASK_NAME, "/XML", xmlPath, "/F"],
        { windowsHide: true }
      );
      return true;
    } catch (error) {
      console.warn(
        "[voxtype] could not register elevated startup task",
        error instanceof Error ? error.message : String(error)
      );
      return false;
    } finally {
      await rm(xmlPath, { force: true }).catch(() => undefined);
    }
  }

  private async removeElevatedStartupTask(): Promise<void> {
    const exists = await this.hasElevatedStartupTask();
    if (!exists) {
      return;
    }

    try {
      await execFileAsync(
        "schtasks.exe",
        ["/Delete", "/TN", ELEVATED_STARTUP_TASK_NAME, "/F"],
        { windowsHide: true }
      );
    } catch (error) {
      console.warn(
        "[voxtype] could not remove elevated startup task",
        error instanceof Error ? error.message : String(error)
      );
    }
  }

  private async hasElevatedStartupTask(): Promise<boolean> {
    try {
      await execFileAsync("schtasks.exe", ["/Query", "/TN", ELEVATED_STARTUP_TASK_NAME], {
        windowsHide: true
      });
      return true;
    } catch {
      return false;
    }
  }
}

function scheduleQuit(): void {
  // Yield briefly so the IPC response for `app:restart` reaches the renderer before teardown.
  setTimeout(() => {
    app.quit();
  }, 50);
}

function getCurrentWindowsUserId(): string {
  const domain = process.env.USERDOMAIN?.trim();
  const rawUsername = process.env.USERNAME?.trim();
  const username = rawUsername && rawUsername.length > 0 ? rawUsername : userInfo().username;
  return domain ? `${domain}\\${username}` : username;
}
