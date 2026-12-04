export const ELEVATION_ATTEMPTED_FLAG = "--voxtype-elevation-attempted";
export const ELEVATED_STARTUP_TASK_NAME = "VoxType";

export interface StartupTaskXmlOptions {
  userId: string;
  executablePath: string;
  workingDirectory: string;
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
