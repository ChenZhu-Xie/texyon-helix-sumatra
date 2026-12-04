set shell := ["pwsh", "-NoProfile", "-Command"]

setup:
    pwsh -NoProfile -File scripts/setup.ps1

probe:
    node scripts/probe.cjs

# Read-only compatibility gate; needs an existing XeLaTeX .fls alongside source.
project source:
    pwsh -NoProfile -File scripts/bounded-probe.ps1 -Script scripts/project-probe.cjs -ScriptArguments '{{source}}'

# sample: the 80-pages directory printed by probe; sumatra: actual exe, not shim.
viewer sample sumatra:
    pwsh -NoProfile -File scripts/viewer-probe.ps1 -SampleDirectory '{{sample}}' -Sumatra '{{sumatra}}'

live sample sumatra:
    pwsh -NoProfile -File scripts/viewer-probe.ps1 -SampleDirectory '{{sample}}' -Sumatra '{{sumatra}}' -Live

# Serial actual-service comparison; sources and all outputs stay in .runtime.
benchmark-modes thesis_stage:
    pwsh -NoProfile -File scripts/run-mode-benchmark.ps1 -ThesisStage '{{thesis_stage}}'

# Run each recipe serially; binaries and logs stay local.
build-runner:
    & "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /target:exe /platform:x64 /r:System.Web.Extensions.dll '/out:{{justfile_directory()}}\.runtime\bounded-runner.exe' '{{justfile_directory()}}\scripts\bounded-runner.cs'

test-policy:
    node scripts/preview-policy-test.cjs

test-build:
    .runtime/bounded-runner.exe 4096 240 .runtime/test-build node.exe scripts/smart-build-test.cjs

test-service:
    .runtime/bounded-runner.exe 4096 120 .runtime/test-service node.exe scripts/helix-build-service-test.cjs

test-watch:
    .runtime/bounded-runner.exe 4096 120 .runtime/test-watch node.exe scripts/smart-watch-test.cjs
