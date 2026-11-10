# Counts the processes the built app starts while idle with "Suspend dictation hotkeys in games" on.
# The app runs inside a job object, whose accounting counts every process created under it, helper
# children and their conhosts included, however short-lived. No admin rights needed.
#
# Usage: bun run build; powershell -NoProfile -File scripts/measure-process-starts.ps1 [-WarmupSeconds 20] [-MeasureSeconds 60] [-GameSuspensionOff]
# VOXTYPE_WINDOWS_HELPER_PATH overrides the helper (default: the release build).
# Artifact: native/windows-helper/target/e2e/process-starts.json
param(
  [int]$WarmupSeconds = 20,
  [int]$MeasureSeconds = 60,
  [switch]$GameSuspensionOff
)
$ErrorActionPreference = "Stop"
$root = Resolve-Path "$PSScriptRoot\.."

Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;

public static class JobLauncher {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  struct STARTUPINFO {
    public int cb; public string lpReserved; public string lpDesktop; public string lpTitle;
    public int dwX, dwY, dwXSize, dwYSize, dwXCountChars, dwYCountChars, dwFillAttribute, dwFlags;
    public short wShowWindow, cbReserved2; public IntPtr lpReserved2, hStdInput, hStdOutput, hStdError;
  }
  [StructLayout(LayoutKind.Sequential)]
  struct PROCESS_INFORMATION { public IntPtr hProcess, hThread; public int dwProcessId, dwThreadId; }
  [StructLayout(LayoutKind.Sequential)]
  struct BASIC_ACCOUNTING {
    public long TotalUserTime, TotalKernelTime, ThisPeriodTotalUserTime, ThisPeriodTotalKernelTime;
    public uint TotalPageFaultCount, TotalProcesses, ActiveProcesses, TotalTerminatedProcesses;
  }

  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern IntPtr CreateJobObjectW(IntPtr attributes, string name);
  [DllImport("kernel32.dll", SetLastError = true)]
  static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
  [DllImport("kernel32.dll", SetLastError = true)]
  static extern bool TerminateJobObject(IntPtr job, uint exitCode);
  [DllImport("kernel32.dll", SetLastError = true)]
  static extern bool QueryInformationJobObject(IntPtr job, int infoClass, out BASIC_ACCOUNTING info, int length, IntPtr returnLength);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern bool CreateProcessW(string app, string commandLine, IntPtr pa, IntPtr ta, bool inherit, uint flags, IntPtr env, string cwd, ref STARTUPINFO si, out PROCESS_INFORMATION pi);
  [DllImport("kernel32.dll")]
  static extern uint ResumeThread(IntPtr thread);

  // Started suspended so the app is in the job before it can start any child.
  public static IntPtr Start(string commandLine, string cwd) {
    IntPtr job = CreateJobObjectW(IntPtr.Zero, null);
    var si = new STARTUPINFO(); si.cb = Marshal.SizeOf(si);
    PROCESS_INFORMATION pi;
    if (!CreateProcessW(null, commandLine, IntPtr.Zero, IntPtr.Zero, false, 0x4 /* CREATE_SUSPENDED */, IntPtr.Zero, cwd, ref si, out pi))
      throw new System.ComponentModel.Win32Exception();
    if (!AssignProcessToJobObject(job, pi.hProcess)) throw new System.ComponentModel.Win32Exception();
    ResumeThread(pi.hThread);
    return job;
  }

  public static uint TotalProcesses(IntPtr job) {
    BASIC_ACCOUNTING info;
    if (!QueryInformationJobObject(job, 1 /* JobObjectBasicAccountingInformation */, out info, Marshal.SizeOf(typeof(BASIC_ACCOUNTING)), IntPtr.Zero))
      throw new System.ComponentModel.Win32Exception();
    return info.TotalProcesses;
  }

  public static void Kill(IntPtr job) { TerminateJobObject(job, 0); }
}
"@

$userData = Join-Path ([IO.Path]::GetTempPath()) ("voxtype-process-starts-" + [guid]::NewGuid())
New-Item -ItemType Directory $userData | Out-Null
Set-Content -Path (Join-Path $userData "settings.json") -Value "{ `"suspendDictationHotkeysInGames`": $((-not $GameSuspensionOff).ToString().ToLower()) }"

$helper = if ($env:VOXTYPE_WINDOWS_HELPER_PATH) { $env:VOXTYPE_WINDOWS_HELPER_PATH } else { Join-Path $root "native\windows-helper\target\release\voxtype-windows-helper.exe" }
$env:VOXTYPE_WINDOWS_HELPER_PATH = $helper
# Hosts that are Electron apps themselves export this, which would start VoxType as Node.
Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
$electron = Join-Path $root "node_modules\electron\dist\electron.exe"

$job = [JobLauncher]::Start("`"$electron`" . --user-data-dir=`"$userData`"", "$root")
try {
  Start-Sleep -Seconds $WarmupSeconds
  $before = [JobLauncher]::TotalProcesses($job)
  Start-Sleep -Seconds $MeasureSeconds
  $after = [JobLauncher]::TotalProcesses($job)
} finally {
  [JobLauncher]::Kill($job)
  Start-Sleep -Milliseconds 500
  Remove-Item -Recurse -Force $userData -ErrorAction SilentlyContinue
}

$started = $after - $before
$report = [ordered]@{
  generatedAt = (Get-Date).ToString("o")
  gitCommit = (git -C $root rev-parse HEAD)
  gitDirty = [bool](git -C $root status --porcelain)
  helper = $helper
  warmupSeconds = $WarmupSeconds
  measureSeconds = $MeasureSeconds
  suspendDictationHotkeysInGames = -not $GameSuspensionOff
  processesAtWarmupEnd = $before
  processesStartedWhileIdle = $started
  perMinute = [math]::Round($started * 60 / $MeasureSeconds, 1)
}
$outDir = Join-Path $root "native\windows-helper\target\e2e"
New-Item -ItemType Directory -Force $outDir | Out-Null
$report | ConvertTo-Json | Set-Content (Join-Path $outDir "process-starts.json")
$report | ConvertTo-Json
