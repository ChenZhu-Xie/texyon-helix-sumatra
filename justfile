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

# Existing, hash-checked fixtures; serial production modes, 4 GiB process tree.
benchmark-current output:
    pwsh -NoProfile -File scripts/run-current-mode-benchmark.ps1 -OutputDirectory '{{output}}'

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

test-save-queue:
    node scripts/save-queue-test.cjs

test-reads:
    node scripts/content-reads-test.cjs

test-inputs:
    .runtime/bounded-runner.exe 3072 180 .runtime/four-inputs-job node.exe scripts/smart-build-inputs-test.cjs

test-burst:
    .runtime/bounded-runner.exe 3072 120 .runtime/four-burst-job node.exe scripts/helix-build-burst-test.cjs

test-retry:
    .runtime/bounded-runner.exe 3072 120 .runtime/four-retry-job node.exe scripts/helix-build-retry-test.cjs

test-stale:
    .runtime/bounded-runner.exe 3072 180 .runtime/stale-preview-job node.exe scripts/helix-build-stale-test.cjs

test-project-budget:
    .runtime/bounded-runner.exe 3072 180 .runtime/project-preparation-job node.exe scripts/project-preparation-test.cjs

test-io-worker:
    .runtime/bounded-runner.exe 3072 120 .runtime/io-worker-job node.exe scripts/io-worker-test.cjs

test-synctex-stream:
    .runtime/bounded-runner.exe 3072 120 .runtime/synctex-stream-job node.exe scripts/synctex-stream-test.cjs

test-warmup-preflight:
    .runtime/bounded-runner.exe 3072 120 .runtime/warmup-preflight-job node.exe scripts/warmup-preflight-test.cjs

test-warmup-deadline:
    .runtime/bounded-runner.exe 3072 120 .runtime/warmup-deadline-job node.exe scripts/warmup-deadline-test.cjs

test-io-pipe:
    .runtime/bounded-runner.exe 3072 120 .runtime/io-pipe-job node.exe scripts/io-pipe-test.cjs

test-publication-io:
    .runtime/bounded-runner.exe 3072 120 .runtime/publication-io-job node.exe scripts/publication-io-test.cjs

test-preview-stage:
    .runtime/bounded-runner.exe 3072 120 .runtime/preview-stage-job node.exe scripts/preview-stage-test.cjs

test-memory-guard:
    .runtime/bounded-runner.exe 3072 180 .runtime/memory-guard-job node.exe scripts/memory-guard-test.cjs

test-deferred-preview:
    .runtime/bounded-runner.exe 3072 180 .runtime/deferred-preview-job node.exe scripts/deferred-preview-test.cjs

test-deferred-service:
    .runtime/bounded-runner.exe 3072 180 .runtime/deferred-service-job node.exe scripts/deferred-service-test.cjs

# First provisional preview and eventual convergence; serial, bounded engines.
probe-deferred kind config module output environment:
    .runtime/bounded-runner.exe 4096 1200 '{{output}}-job' node.exe scripts/deferred-preview-probe.cjs '{{kind}}' '{{config}}' '{{module}}' '{{output}}.json' '{{environment}}'

# Serial production-worker mapping or opaque PDF cache validation.
probe-history-stream action fixture module output:
    .runtime/bounded-runner.exe 3072 180 '{{output}}-job' node.exe --expose-gc scripts/history-stream-probe.cjs '{{action}}' '{{fixture}}' '{{module}}' '{{output}}.json'

# Real cache/preview requests; reverse baseline/current order in the second round.
probe-hash-memory action config module output environment:
    .runtime/bounded-runner.exe 3072 240 '{{output}}-job' node.exe scripts/hash-memory-probe.cjs '{{action}}' '{{config}}' '{{module}}' '{{output}}.json' '{{environment}}'

# Use disposable config/output, an exact baseline module and frozen environment.
probe-stream kind config module output environment:
    .runtime/bounded-runner.exe 3072 120 '{{output}}-job' node.exe scripts/stream-io-probe.cjs '{{kind}}' '{{config}}' '{{module}}' '{{output}}.json' '{{environment}}'

# Artifact I/O and cached-request comparison; use local disposable artifacts.
probe-artifact action config module output environment:
    .runtime/bounded-runner.exe 3072 180 '{{output}}-job' node.exe scripts/artifact-io-probe.cjs '{{action}}' '{{config}}' '{{module}}' '{{output}}.json' '{{environment}}'

# No parallel prerequisites: native engines stay serial and memory bounded.
test-host: test-policy test-save-queue test-reads test-inputs test-burst test-retry test-stale test-project-budget test-io-worker test-synctex-stream test-warmup-preflight test-warmup-deadline test-io-pipe test-publication-io test-preview-stage test-memory-guard test-deferred-preview test-deferred-service test-build test-service test-watch

# Opt-in local protocol experiment; pinned source/dependencies must be staged.
aux-prepare:
    node scripts/prepare-aux-experiment.cjs

aux-build:
    .runtime/bounded-runner.exe 3072 1800 .runtime/protocol-release-build node.exe scripts/aux-experiment-build.cjs build --release --locked --features preview-mupdf -j 1

aux-test:
    .runtime/bounded-runner.exe 3072 600 .runtime/aux-source-tests node.exe scripts/aux-experiment-build.cjs test --release --locked -p texyon_preview_protocol -p texyon_live_preview -j 1 -- --test-threads=1

aux-test-focused:
    .runtime/bounded-runner.exe 3072 300 .runtime/aux-focused-tests node.exe scripts/aux-experiment-build.cjs test --release --locked -p texyon_preview_protocol -p texyon_live_preview -j 1 aux -- --test-threads=1

aux-clippy:
    .runtime/bounded-runner.exe 3072 600 .runtime/aux-clippy node.exe scripts/aux-experiment-build.cjs clippy --release --locked -p texyon_preview_protocol -p texyon_live_preview --all-targets --no-deps -j 1 -- -D warnings

aux-probe fixture bibliography output selection="all":
    .runtime/bounded-runner.exe 4096 1200 '{{output}}-job' node.exe scripts/aux-state-probe.cjs '{{fixture}}' .runtime/protocol-target/release/texyon.exe '{{bibliography}}' '{{output}}' '{{selection}}'
