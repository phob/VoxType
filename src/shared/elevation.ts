export const ELEVATION_ATTEMPTED_FLAG = "--voxtype-elevation-attempted";
export const ELEVATED_STARTUP_TASK_NAME = "VoxType";

export interface StartupTaskXmlOptions {
  userId: string;
  executablePath: string;
  workingDirectory: string;
}

export type ElevationBadgeTone = "accent" | "warning" | "neutral";

export interface ElevationPresentation {
  windowTitle: string;
  trayTooltip: string;
  trayStatusLabel: string;
  trayRestartLabel: string;
  titleBarBadge: {
    label: string;
    tone: ElevationBadgeTone;
    tooltip: string;
  };
}

/**
 * Single source of truth for how elevation state is displayed across the window title bar,
 * OS window title, tray tooltip, and tray menu.
 */
export function getElevationPresentation(state: {
  isElevated: boolean;
  runAsAdministrator: boolean;
}): ElevationPresentation {
  if (state.isElevated) {
    return {
      windowTitle: "VoxType (Administrator)",
      trayTooltip: "VoxType (Administrator)",
      trayStatusLabel: "Running as administrator",
      trayRestartLabel: state.runAsAdministrator ? "Restart" : "Restart as standard user",
      titleBarBadge: {
        label: "Administrator",
        tone: "accent",
        tooltip: "VoxType is running with administrator privileges."
      }
    };
  }

  if (state.runAsAdministrator) {
    return {
      windowTitle: "VoxType",
      trayTooltip: "VoxType",
      trayStatusLabel: "Not running as administrator",
      trayRestartLabel: "Restart as administrator",
      titleBarBadge: {
        label: "Not elevated",
        tone: "warning",
        tooltip: "Always run as administrator is enabled, but this instance is not elevated yet."
      }
    };
  }

  return {
    windowTitle: "VoxType",
    trayTooltip: "VoxType",
    trayStatusLabel: "Running as standard user",
    trayRestartLabel: "Restart",
    titleBarBadge: {
      label: "Standard",
      tone: "neutral",
      tooltip: "VoxType is running without administrator privileges."
    }
  };
}

/**
 * Strips internal elevation flags from `argv` (excluding argv[0]) so restarts and UAC relaunches
 * preserve user/dev flags without looping or accumulating flags.
 */
export function buildRelaunchArgs(
  argv: readonly string[],
  options: { markElevationAttempted?: boolean } = {}
): string[] {
  const args = argv.slice(1).filter((arg) => arg !== ELEVATION_ATTEMPTED_FLAG);
  if (options.markElevationAttempted) {
    args.push(ELEVATION_ATTEMPTED_FLAG);
  }
  return args;
}

/**
 * Builds a Windows Task Scheduler 1.2 XML definition that runs VoxType with `HighestAvailable`
 * privileges at user sign-in without battery or execution-time kill limits.
 */
export function buildElevatedStartupTaskXml(options: StartupTaskXmlOptions): string {
  const userId = escapeXml(options.userId);
  const command = escapeXml(options.executablePath);
  const workingDirectory = escapeXml(options.workingDirectory);

  return [
    '<?xml version="1.0" encoding="UTF-16"?>',
    '<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">',
    "  <RegistrationInfo>",
    "    <Description>Launch VoxType with administrator privileges at sign-in.</Description>",
    "  </RegistrationInfo>",
    "  <Triggers>",
    "    <LogonTrigger>",
    "      <Enabled>true</Enabled>",
    `      <UserId>${userId}</UserId>`,
    "    </LogonTrigger>",
    "  </Triggers>",
    "  <Principals>",
    '    <Principal id="Author">',
    `      <UserId>${userId}</UserId>`,
    "      <LogonType>InteractiveToken</LogonType>",
    "      <RunLevel>HighestAvailable</RunLevel>",
    "    </Principal>",
    "  </Principals>",
    "  <Settings>",
    "    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>",
    "    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>",
    "    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>",
    "    <AllowHardTerminate>false</AllowHardTerminate>",
    "    <StartWhenAvailable>false</StartWhenAvailable>",
    "    <RunOnlyIfNetworkAvailable>false</RunOnlyIfNetworkAvailable>",
    "    <IdleSettings>",
    "      <StopOnIdleEnd>false</StopOnIdleEnd>",
    "      <RestartOnIdle>false</RestartOnIdle>",
    "    </IdleSettings>",
    "    <AllowStartOnDemand>true</AllowStartOnDemand>",
    "    <Enabled>true</Enabled>",
    "    <Hidden>false</Hidden>",
    "    <RunOnlyIfIdle>false</RunOnlyIfIdle>",
    "    <WakeToRun>false</WakeToRun>",
    "    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>",
    "    <Priority>4</Priority>",
    "  </Settings>",
    '  <Actions Context="Author">',
    "    <Exec>",
    `      <Command>${command}</Command>`,
    `      <WorkingDirectory>${workingDirectory}</WorkingDirectory>`,
    "    </Exec>",
    "  </Actions>",
    "</Task>"
  ].join("\r\n");
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}
