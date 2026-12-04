param(
    [Parameter(Mandatory)][string]$Script,
    [string[]]$ScriptArguments = @(),
    [int]$MemoryMiB = 3072,
    [int]$ReserveMiB = 4096,
    [int]$TimeoutSeconds = 120
)
$ErrorActionPreference = 'Stop'
if ($MemoryMiB -lt 256 -or $MemoryMiB -gt 6144) { throw 'MemoryMiB must be 256..6144' }
if ($ReserveMiB -lt 4096 -or $TimeoutSeconds -lt 1) { throw 'Reserve must be at least 4096 MiB; timeout must be positive' }
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class ProbeJob {
    [StructLayout(LayoutKind.Sequential)] public struct Basic {
        public long UserTime, JobTime; public uint Flags;
        public UIntPtr MinWorking, MaxWorking; public uint ActiveProcesses;
        public UIntPtr Affinity; public uint Priority, Scheduling;
    }
    [StructLayout(LayoutKind.Sequential)] public struct Io {
        public ulong ReadOps, WriteOps, OtherOps, ReadBytes, WriteBytes, OtherBytes;
    }
    [StructLayout(LayoutKind.Sequential)] public struct Extended {
        public Basic Basic; public Io Io;
        public UIntPtr ProcessMemory, JobMemory, PeakProcessMemory, PeakJobMemory;
    }
    [DllImport("kernel32.dll", SetLastError=true)] public static extern IntPtr CreateJobObject(IntPtr attr, string name);
    [DllImport("kernel32.dll", SetLastError=true)] public static extern bool SetInformationJobObject(IntPtr job, int type, ref Extended data, uint length);
    [DllImport("kernel32.dll", SetLastError=true)] public static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
    [DllImport("kernel32.dll", SetLastError=true)] public static extern bool QueryInformationJobObject(IntPtr job, int type, out Extended data, uint length, IntPtr returned);
    [DllImport("kernel32.dll", SetLastError=true)] public static extern bool TerminateJobObject(IntPtr job, uint code);
    [DllImport("kernel32.dll")] public static extern bool CloseHandle(IntPtr handle);
}
'@
$freeMiB = (Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory / 1024
if ($freeMiB -lt ($MemoryMiB + $ReserveMiB)) { throw "Not enough headroom: $([int]$freeMiB) MiB free" }
$out = Join-Path (Split-Path $PSScriptRoot) ('.runtime/bounded-' + [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds())
New-Item -ItemType Directory -Path $out | Out-Null
$job = [ProbeJob]::CreateJobObject([IntPtr]::Zero, $null)
if ($job -eq [IntPtr]::Zero) { throw 'Cannot create memory-limited job' }
$process = $null
$result = [ordered]@{memoryLimitMiB=$MemoryMiB; reserveMiB=$ReserveMiB; timeoutSeconds=$TimeoutSeconds; reason='starting'}
try {
    $limits = [ProbeJob+Extended]::new()
    # Hard aggregate committed-memory limit, and terminate descendants on close.
    $basic = [ProbeJob+Basic]::new()
    $basic.Flags = 0x200 -bor 0x2000
    $limits.Basic = $basic
    $limits.JobMemory = [UIntPtr]::new([uint64]$MemoryMiB * 1MB)
    $size = [uint32][Runtime.InteropServices.Marshal]::SizeOf($limits)
    if (-not [ProbeJob]::SetInformationJobObject($job,9,[ref]$limits,$size)) { throw 'Cannot enforce job memory limit' }
    $configured = [ProbeJob+Extended]::new()
    if (-not [ProbeJob]::QueryInformationJobObject($job,9,[ref]$configured,$size,[IntPtr]::Zero) -or
        $configured.Basic.Flags -ne $basic.Flags -or $configured.JobMemory -ne $limits.JobMemory) {
        throw 'Memory limit read-back verification failed'
    }
    $result.verifiedLimitFlags=$configured.Basic.Flags
    $start = [Diagnostics.ProcessStartInfo]::new((Get-Command node).Source)
    $start.UseShellExecute = $false
    $start.CreateNoWindow = $true
    $start.RedirectStandardInput = $true
    $start.RedirectStandardOutput = $true
    $start.RedirectStandardError = $true
    $start.Environment['TEXYON_BOUNDED_JOB'] = '1'
    # Wait before loading the target script so it cannot spawn outside the job.
    $start.ArgumentList.Add('-e')
    $start.ArgumentList.Add('process.stdin.once("data",()=>{process.argv=[process.argv[0],...process.argv.slice(1)];require(require("node:path").resolve(process.argv[1]));});')
    $start.ArgumentList.Add((Resolve-Path -LiteralPath $Script).Path)
    foreach ($arg in $ScriptArguments) { $start.ArgumentList.Add($arg) }
    $process = [Diagnostics.Process]::Start($start)
    $stdout = $process.StandardOutput.ReadToEndAsync()
    $stderr = $process.StandardError.ReadToEndAsync()
    if (-not [ProbeJob]::AssignProcessToJobObject($job,$process.Handle)) { throw 'Cannot assign process to memory-limited job' }
    $result.reason = 'completed'
    $watch = [Diagnostics.Stopwatch]::StartNew()
    $process.StandardInput.WriteLine('go')
    $process.StandardInput.Close()
    while (-not $process.WaitForExit(500)) {
        $freeMiB = (Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory / 1024
        if ($freeMiB -lt $ReserveMiB) { $result.reason='low-system-memory'; break }
        if ($watch.Elapsed.TotalSeconds -gt $TimeoutSeconds) { $result.reason='timeout'; break }
    }
    if (-not $process.HasExited) { [ProbeJob]::TerminateJobObject($job,124) | Out-Null }
    $process.WaitForExit()
    $result.exitCode=$process.ExitCode
    $result.elapsedSeconds=[math]::Round($watch.Elapsed.TotalSeconds,2)
    $usage=[ProbeJob+Extended]::new()
    if ([ProbeJob]::QueryInformationJobObject($job,9,[ref]$usage,$size,[IntPtr]::Zero)) {
        $result.peakJobMiB=[math]::Round($usage.PeakJobMemory.ToUInt64()/1MB,2)
    }
    # Also close any remaining descendant handles before draining output pipes.
    [ProbeJob]::TerminateJobObject($job,124) | Out-Null
    $stdout.GetAwaiter().GetResult() | Set-Content -LiteralPath (Join-Path $out 'stdout.log')
    $stderr.GetAwaiter().GetResult() | Set-Content -LiteralPath (Join-Path $out 'stderr.log')
} finally {
    [ProbeJob]::CloseHandle($job) | Out-Null
    if ($process) { if (-not $process.HasExited) { $process.Kill($true) }; $process.Dispose() }
    $result | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $out 'result.json')
    $result | ConvertTo-Json
    Write-Output "OUTPUT $out"
}
if ($result.reason -ne 'completed' -or $result.exitCode -ne 0) { exit 1 }
