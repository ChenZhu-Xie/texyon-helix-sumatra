set shell := ["pwsh", "-NoProfile", "-Command"]

setup:
    pwsh -NoProfile -File scripts/setup.ps1

probe:
    node scripts/probe.cjs

# sample: the 80-pages directory printed by probe; sumatra: actual exe, not shim.
viewer sample sumatra:
    pwsh -NoProfile -File scripts/viewer-probe.ps1 -SampleDirectory '{{sample}}' -Sumatra '{{sumatra}}'

live sample sumatra:
    pwsh -NoProfile -File scripts/viewer-probe.ps1 -SampleDirectory '{{sample}}' -Sumatra '{{sumatra}}' -Live
