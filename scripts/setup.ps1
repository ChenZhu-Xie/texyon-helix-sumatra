# Download the official, unmodified Windows release into this repository.
$ErrorActionPreference = 'Stop'
$repo = Split-Path $PSScriptRoot -Parent
$tools = Join-Path $repo '.tools'
$archive = Join-Path $tools 'texyon-win32-x64.vsix'
$destination = Join-Path $tools 'texyon-v0.4.0'
$expected = '69a0bac47048714886aba8f2393d4bc1bcc9313e54f7f23b9dbbe542bd76eb92'
$url = 'https://github.com/texyon-org/texyon/releases/download/vscode-v0.4.0/texyon-win32-x64.vsix'
New-Item -ItemType Directory -Force $tools | Out-Null
if (-not (Test-Path -LiteralPath $archive)) { Invoke-WebRequest $url -OutFile $archive }
if ((Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash -ne $expected) {
    throw "Release checksum mismatch: $archive. No files extracted."
}
if (-not (Test-Path -LiteralPath $destination)) {
    Expand-Archive -LiteralPath $archive -DestinationPath $destination
}
foreach ($required in @('bin/texyon.exe','pack/manifest.json','engine.js','node_modules/@msgpack/msgpack/package.json')) {
    if (-not (Test-Path -LiteralPath (Join-Path $destination "extension/$required"))) {
        throw "Incomplete local release: $required. Restore the release directory before retrying."
    }
}
& (Join-Path $destination 'extension/bin/texyon.exe') preview --help
if ($LASTEXITCODE -ne 0) { throw 'Preview engine did not start' }
Write-Output "Ready: $destination (official vscode-v0.4.0; protocol 3)"
