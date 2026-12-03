param(
    [Parameter(Mandatory)][string]$SampleDirectory,
    [Parameter(Mandatory)][string]$Sumatra,
    [switch]$Live,
    [ValidateRange(1,100000)][int]$Page = 40,
    [ValidateRange(1,100000)][int]$ExpectedPages = 80,
    [switch]$FullWidthCapture,
    [AllowEmptyString()][string]$PageLabel = '',
    [ValidateRange(120,500)][int]$CaptureTop = 120
)
$ErrorActionPreference = 'Stop'
if ($Live -and ($Page -ne 40 -or $ExpectedPages -ne 80)) { throw 'Live helper requires the original 80-page fixture at page 40' }
if ($Page -gt $ExpectedPages) { throw 'Page exceeds ExpectedPages' }
if (-not $PSBoundParameters.ContainsKey('PageLabel')) { $PageLabel = [string]$Page }
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type @'
using System;
using System.Text;
using System.Runtime.InteropServices;
public class ViewerProbe {
    public delegate bool Callback(IntPtr h, IntPtr p);
    [DllImport("user32.dll")] public static extern bool EnumWindows(Callback f, IntPtr p);
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint p);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr h, StringBuilder s, int n);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out Rect r);
    [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h, IntPtr dc, uint flags);
    [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint msg, IntPtr w, IntPtr l);
    public struct Rect { public int Left, Top, Right, Bottom; }
    public static IntPtr FindFrame(uint pid) {
        IntPtr found = IntPtr.Zero;
        EnumWindows((h,p) => {
            uint owner; GetWindowThreadProcessId(h, out owner);
            var name = new StringBuilder(256); GetClassName(h,name,256);
            if (owner == pid && name.ToString() == "SUMATRA_PDF_FRAME") found=h;
            return true;
        },IntPtr.Zero);
        return found;
    }
}
'@
$sample = (Resolve-Path -LiteralPath $SampleDirectory).Path
$out = Join-Path $sample ('viewer-' + [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds())
$profile = Join-Path $out 'profile'
New-Item -ItemType Directory -Path $profile -Force | Out-Null
"ReloadModifiedDocuments = true`nRememberOpenedFiles = false`nUseTabs = false`nReuseInstance = false`nRestoreSession = false`nCheckForUpdates = false`n" | Set-Content -LiteralPath (Join-Path $profile 'SumatraPDF-settings.txt')
$livePdf = Join-Path $out 'live.pdf'
$before = [IO.File]::ReadAllBytes((Join-Path $sample 'viewer-before.pdf'))
$after = [IO.File]::ReadAllBytes((Join-Path $sample 'viewer-after.pdf'))
foreach ($name in @('viewer-before.pdf','viewer-after.pdf')) {
    $info = & pdfinfo (Join-Path $sample $name)
    if ($LASTEXITCODE -ne 0) { throw "pdfinfo failed for $name" }
    $count = [regex]::Match(($info -join "`n"),'(?m)^Pages:\s+(\d+)')
    if (-not $count.Success -or [int]$count.Groups[1].Value -ne $ExpectedPages) { throw "Unexpected page count in $name" }
}
$backend = $null
$backendErrors = $null
$frame = [IntPtr]::Zero
function Publish-Live([string]$Marker) {
    $backend.StandardInput.WriteLine(('{"marker":"' + $Marker + '"}'))
    $line = $backend.StandardOutput.ReadLineAsync().WaitAsync([TimeSpan]::FromSeconds(130)).GetAwaiter().GetResult()
    if (-not $line) { throw 'Live engine failed; inspect backend log' }
    $line | ConvertFrom-Json
}
function Capture([string]$Destination = '') {
    $rect = [ViewerProbe+Rect]::new()
    if (-not [ViewerProbe]::GetWindowRect($frame, [ref]$rect)) { throw 'Viewer window disappeared' }
    $bitmap = [Drawing.Bitmap]::new($rect.Right-$rect.Left, $rect.Bottom-$rect.Top)
    $graphics = [Drawing.Graphics]::FromImage($bitmap)
    try {
        $dc = $graphics.GetHdc()
        try { if (-not [ViewerProbe]::PrintWindow($frame,$dc,2)) { throw 'PrintWindow failed' } }
        finally { $graphics.ReleaseHdc($dc) }
        if ($Destination) { $bitmap.Save($Destination) }
        # Ignore chrome and the temporary zoom toast on the left. The centered
        # document, including its changed marker, lies in the middle third.
        $third = [int][Math]::Floor($bitmap.Width / 3)
        $cropX = if ($FullWidthCapture) { 0 } else { $third }
        $cropWidth = if ($FullWidthCapture) { $bitmap.Width } else { $third }
        $crop = $bitmap.Clone([Drawing.Rectangle]::new($cropX,$CaptureTop,$cropWidth,$bitmap.Height-$CaptureTop-25),$bitmap.PixelFormat)
        $stream = [IO.MemoryStream]::new()
        try {
            $crop.Save($stream,[Drawing.Imaging.ImageFormat]::Png)
            [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($stream.ToArray()))
        } finally { $stream.Dispose(); $crop.Dispose() }
    } finally { $graphics.Dispose(); $bitmap.Dispose() }
}
function Publish([byte[]]$Bytes) {
    $staged = Join-Path $out 'next.pdf'
    [IO.File]::WriteAllBytes($staged,$Bytes)
    [IO.File]::Move($staged,$livePdf,$true)
}
function Assert-CurrentPage {
    $window = [Windows.Automation.AutomationElement]::FromHandle($frame)
    $elements = $window.FindAll([Windows.Automation.TreeScope]::Descendants,[Windows.Automation.Condition]::TrueCondition)
    # Page input is the leftmost toolbar Edit; search input follows it.
    # Match the control, not its text, because a PDF page label can be empty.
    $windowTop = $window.Current.BoundingRectangle.Top
    $pageEdit = @($elements | Where-Object { $_.Current.ClassName -eq 'Edit' -and $_.Current.BoundingRectangle.Top -lt ($windowTop+120) } | Sort-Object { $_.Current.BoundingRectangle.Left }) | Select-Object -First 1
    if (-not $pageEdit -or $pageEdit.Current.Name -ne $PageLabel) {
        $details=@($elements | Where-Object { $_.Current.ClassName -eq 'Edit' } | ForEach-Object { @{name=$_.Current.Name;id=$_.Current.AutomationId} }) | ConvertTo-Json -Compress
        throw "Expected page label '$PageLabel'; toolbar edits: $details"
    }
}
try {
    $existingViewers = @(Get-CimInstance Win32_Process | Where-Object Name -Like '*Sumatra*' | Select-Object ProcessId, ExecutablePath, CommandLine)
    if ($Live) {
        $startInfo = [Diagnostics.ProcessStartInfo]::new((Get-Command node).Source)
        $startInfo.UseShellExecute = $false
        $startInfo.CreateNoWindow = $true
        $startInfo.RedirectStandardInput = $true
        $startInfo.RedirectStandardOutput = $true
        $startInfo.RedirectStandardError = $true
        $startInfo.ArgumentList.Add((Join-Path $PSScriptRoot 'live-probe.cjs'))
        $startInfo.ArgumentList.Add((Join-Path $sample 'main.tex'))
        $startInfo.ArgumentList.Add($livePdf)
        $backend = [Diagnostics.Process]::Start($startInfo)
        $backendErrors = $backend.StandardError.ReadToEndAsync()
        $initial = Publish-Live 'AAAA'
        $initial | ConvertTo-Json -Compress | Write-Output
    } else { [IO.File]::WriteAllBytes($livePdf, $before) }
    $process = Start-Process -FilePath $Sumatra -ArgumentList @('-appdata',('"'+$profile+'"'),'-new-window','-page',([string]$Page),'-zoom','"fit page"',('"'+$livePdf+'"')) -PassThru
    for ($i=0; $i -lt 100; $i++) {
        $frame = [ViewerProbe]::FindFrame($process.Id)
        if ($frame -ne [IntPtr]::Zero) { break }
        Start-Sleep -Milliseconds 100
    }
    if ($frame -eq [IntPtr]::Zero) { throw 'No Sumatra frame for the launched process; pass the actual exe rather than a shim' }
    if ($process.Id -in $existingViewers.ProcessId) { throw 'Viewer reused a pre-existing process' }
    $viewerProcess = Get-CimInstance Win32_Process -Filter "ProcessId = $($process.Id)"
    if (-not $viewerProcess.CommandLine.Contains($profile)) { throw 'Viewer process does not own the test profile' }
    Start-Sleep -Seconds 2
    Assert-CurrentPage
    $beforeHash = Capture (Join-Path $out 'before.png')
    if ($Live) { Publish-Live 'DDDD' | Out-Null } else { Publish $after }
    Start-Sleep -Seconds 2
    $afterHash = Capture (Join-Path $out 'after.png')
    if ($beforeHash -eq $afterHash) { throw 'PDF replacement did not change rendered pixels' }
    Assert-CurrentPage
    $measurements = @()
    for ($i=0; $i -lt 6; $i++) {
        $expected = if ($i % 2 -eq 0) { $beforeHash } else { $afterHash }
        $bytes = if ($i % 2 -eq 0) { $before } else { $after }
        $watch = [Diagnostics.Stopwatch]::StartNew()
        $backendTiming = if ($Live) {
            Publish-Live $(if ($i % 2 -eq 0) { 'AAAA' } else { 'DDDD' })
        } else { Publish $bytes; $null }
        if ($Live -and ($backendTiming.pid -ne $initial.pid -or -not $backendTiming.reusedPrefix -or $backendTiming.pageCount -ne 80)) {
            throw 'Expected the same engine, reused checkpoint, and 80 pages'
        }
        $lastOldMs = 0
        $matched = $false
        while ($watch.ElapsedMilliseconds -lt 10000) {
            if ((Capture) -eq $expected) { $matched=$true; break }
            $lastOldMs=$watch.ElapsedMilliseconds
            Start-Sleep -Milliseconds 50
        }
        if (-not $matched) {
            Capture (Join-Path $out 'failure.png') | Out-Null
            throw "Render did not reach expected image on iteration $i"
        }
        $observedMs = $watch.ElapsedMilliseconds
        Assert-CurrentPage
        $row = [pscustomobject]@{iteration=$i+1;lastOldFrameMs=$lastOldMs;matchedFrameMs=$observedMs;page=$Page;backend=$backendTiming}
        $measurements += $row
        $row | ConvertTo-Json -Compress | Write-Output
        Start-Sleep -Milliseconds 300
    }
    $result = [ordered]@{
        isolation=[ordered]@{pid=$process.Id; frameOwnerPid=$process.Id; profile=$profile; executable=$viewerProcess.ExecutablePath; commandLine=$viewerProcess.CommandLine; preExistingViewers=$existingViewers; independentProcess=$true}
        sumatraVersion=(Get-Item -LiteralPath $Sumatra).VersionInfo.FileVersion
        method='Atomic PDF replacement; 50 ms polling plus PrintWindow PNG capture; expected pixel hashes from before/after screenshots'
        liveEngine=[bool]$Live; fullWidthCapture=[bool]$FullWidthCapture; captureTop=$CaptureTop; pdfPages=$ExpectedPages; page=$Page; pageLabel=$PageLabel; unchangedPage=$true; iterations=$measurements
    }
    $result | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath (Join-Path $out 'results.json')
    Write-Output "PASS $out"
} finally {
    # Only the dedicated test frame, never other Sumatra windows.
    if ($frame -ne [IntPtr]::Zero) { [ViewerProbe]::PostMessage($frame,0x10,[IntPtr]::Zero,[IntPtr]::Zero) | Out-Null }
    if ($backend) {
        $backend.StandardInput.Close()
        if (-not $backend.WaitForExit(5000)) { $backend.Kill($true) }
        $backendErrors.GetAwaiter().GetResult() | Set-Content -LiteralPath (Join-Path $out 'backend.log')
        $backend.Dispose()
    }
}
