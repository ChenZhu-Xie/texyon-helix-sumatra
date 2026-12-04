param(
 [Parameter(Mandatory)][string]$ThesisStage,
 [string]$OutputDirectory = (Join-Path $PSScriptRoot ('../.runtime/m' + [DateTimeOffset]::UtcNow.ToUnixTimeSeconds())),
 [ValidateSet('short-pdflatex','short-xelatex','thesis-xelatex')][string[]]$Samples = @('short-pdflatex','short-xelatex','thesis-xelatex')
)
$ErrorActionPreference = 'Stop'
$repo = Split-Path $PSScriptRoot
$outputPath = [IO.Path]::GetFullPath($OutputDirectory)
$runtimePath = [IO.Path]::GetFullPath((Join-Path $repo '.runtime'))
if (-not $outputPath.StartsWith($runtimePath + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) { throw 'Output must be inside repository .runtime' }
if (Test-Path -LiteralPath $outputPath) { throw 'Choose a new output directory' }
New-Item -ItemType Directory -Path $outputPath | Out-Null
$nodePath = (Get-Command node.exe).Source
$runnerPath = Join-Path $repo '.runtime/bounded-runner.exe'
if (-not (Test-Path -LiteralPath $runnerPath)) {
 $compilerPath = Join-Path $env:WINDIR 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
 & $compilerPath /nologo /target:exe /platform:x64 /r:System.Web.Extensions.dll "/out:$runnerPath" (Join-Path $PSScriptRoot 'bounded-runner.cs')
 if ($LASTEXITCODE -ne 0) { throw 'Bounded runner compilation failed' }
}
$fontConfig = Join-Path (Split-Path (Split-Path (Split-Path (Get-Command xelatex.exe).Source))) 'texmf-var/fonts/conf/fonts.conf'
if (-not $env:FONTCONFIG_FILE -and (Test-Path -LiteralPath $fontConfig)) { $env:FONTCONFIG_FILE = $fontConfig }
& $nodePath (Join-Path $PSScriptRoot 'mode-benchmark.cjs') prepare $ThesisStage (Join-Path $outputPath 'fixtures')
if ($LASTEXITCODE -ne 0) { throw 'Fixture preparation failed' }
$runDirectories = @{}
foreach ($sample in $Samples) { foreach ($mode in @('hybrid','latexmk','texyon')) { $runDirectories["$sample-$mode"] = (@{'short-pdflatex'='p';'short-xelatex'='x';'thesis-xelatex'='t'}[$sample] + @{'hybrid'='h';'latexmk'='l';'texyon'='t'}[$mode]) } }
$metadata = [ordered]@{ started = [DateTimeOffset]::Now.ToString('o'); sourceCommit = (& git -C $repo rev-parse HEAD); node = (& $nodePath --version); samples = $Samples; order = @('hybrid','latexmk','texyon'); directories = $runDirectories; memoryMiB = 6144; samplingMs = 250 }
$metadata | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $outputPath 'run.json')
Write-Output "BENCHMARK $outputPath"
foreach ($sample in $Samples) {
 foreach ($mode in @('hybrid','latexmk','texyon')) {
  if ($sample -eq 'short-pdflatex' -and $mode -eq 'texyon') { continue }
  $jobPath = Join-Path $outputPath $runDirectories["$sample-$mode"]
  $monitorPath = $jobPath + '-monitor'
  Write-Output "START $sample $mode"
  & $runnerPath 6144 3600 $monitorPath $nodePath (Join-Path $PSScriptRoot 'mode-benchmark.cjs') run (Join-Path $outputPath ('fixtures/' + $sample + '.json')) $mode $jobPath
  if ($LASTEXITCODE -ne 0) { throw "Benchmark failed: $sample $mode. Inspect $jobPath and $monitorPath" }
 }
}
Write-Output "COMPLETE $outputPath"
