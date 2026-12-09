param(
 [string]$FixtureDirectory = (Join-Path $PSScriptRoot '../.runtime/m5/fixtures'),
 [string]$OutputDirectory = (Join-Path $PSScriptRoot '../.runtime/b7'),
 [ValidateSet('short-pdflatex','short-xelatex','thesis-xelatex')][string[]]$Samples = @('short-pdflatex','short-xelatex','thesis-xelatex')
)
$ErrorActionPreference = 'Stop'
$repo = Split-Path $PSScriptRoot
$dirty = & git -C $repo status --porcelain
if ($LASTEXITCODE -ne 0 -or $dirty) { throw 'Commit the tested implementation before running the full benchmark' }
$outputPath = [IO.Path]::GetFullPath($OutputDirectory)
$runtimePath = [IO.Path]::GetFullPath((Join-Path $repo '.runtime'))
if (-not $outputPath.StartsWith($runtimePath + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) { throw 'Output must be inside .runtime' }
if (Test-Path -LiteralPath $outputPath) { throw 'Choose a new output directory' }
$nodePath = (Get-Command node.exe).Source
$runnerPath = Join-Path $repo '.runtime/bounded-runner.exe'
$fontConfig = Join-Path (Split-Path (Split-Path (Split-Path (Get-Command xelatex.exe).Source))) 'texmf-var/fonts/conf/fonts.conf'
if (-not $env:FONTCONFIG_FILE -and (Test-Path -LiteralPath $fontConfig)) { $env:FONTCONFIG_FILE = $fontConfig }
foreach ($sample in $Samples) { if (-not (Test-Path -LiteralPath (Join-Path $FixtureDirectory "$sample.json"))) { throw "Missing fixture $sample" } }
New-Item -ItemType Directory -Path $outputPath | Out-Null
$runDirectories = @{}
foreach ($sample in $Samples) { foreach ($mode in @('hybrid','latexmk','texyon')) { $runDirectories["$sample-$mode"] = (@{'short-pdflatex'='p';'short-xelatex'='x';'thesis-xelatex'='t'}[$sample] + @{'hybrid'='h';'latexmk'='l';'texyon'='t'}[$mode]) } }
$env:TEXYON_BENCH_IDLE_MS = '7000'
$metadata = [ordered]@{ schema = 2; started = [DateTimeOffset]::Now.ToString('o'); sourceCommit = (& git -C $repo rev-parse HEAD); node = (& $nodePath --version); samples = $Samples; order = @('hybrid','latexmk','texyon'); directories = $runDirectories; memoryMiB = 4096; samplingMs = 250; idleMs = 7000; previewConvergence = 'deferred-default'; stableWaitMs = 200000; burst = 'second save during real background fullPass when available'; engine = 'official vscode-v0.4.0'; experimentalProtocol = $false; runnerSha256 = (Get-FileHash -Algorithm SHA256 -LiteralPath $runnerPath).Hash.ToLowerInvariant(); engineSha256 = (Get-FileHash -Algorithm SHA256 -LiteralPath (Join-Path $repo '.tools/texyon-v0.4.0/extension/bin/texyon.exe')).Hash.ToLowerInvariant() }
$metadata | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $outputPath 'run.json')
Write-Output "BENCHMARK $outputPath"
foreach ($sample in $Samples) {
 foreach ($mode in @('hybrid','latexmk','texyon')) {
  if ($sample -eq 'short-pdflatex' -and $mode -eq 'texyon') { continue }
  $jobPath = Join-Path $outputPath $runDirectories["$sample-$mode"]
  Write-Output "START $sample $mode"
  & $runnerPath 4096 7200 ($jobPath + '-monitor') $nodePath (Join-Path $PSScriptRoot 'mode-benchmark.cjs') run (Join-Path $FixtureDirectory "$sample.json") $mode $jobPath
  if ($LASTEXITCODE -ne 0) { throw "Benchmark failed: $sample $mode. Inspect $jobPath" }
 }
}
Write-Output "COMPLETE $outputPath"
