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
