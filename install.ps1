# SHIT v6.9 user-level installer. Copyright (c) 2026 r21d. Apache License, Version 2.0.
# Usage: irm https://shit.r21d.com/install.ps1 | iex
# Pure 7-bit ASCII. No administrator rights.
# Do not prompt. This script is often the pipeline, so Read-Host would hang.
$ErrorActionPreference = 'Stop'
$utf8 = New-Object System.Text.UTF8Encoding $false
$base = 'https://shit.r21d.com'
$homeDir = $env:USERPROFILE
if (-not $homeDir) { $homeDir = $env:HOME }
if (-not $homeDir) { throw 'HOME is not set' }
$dir = Join-Path $homeDir '.shit-r21d'
New-Item -ItemType Directory -Force -Path $dir | Out-Null

function Test-OnlyWindowsPowerShell5 {
    if ($env:OS -ne 'Windows_NT') { return $false }
    if ([int]$PSVersionTable.PSVersion.Major -ge 6) { return $false }
    if (Get-Command -Name pwsh -ErrorAction SilentlyContinue) { return $false }
    $known = @()
    if ($env:ProgramFiles) { $known += (Join-Path $env:ProgramFiles 'PowerShell\7\pwsh.exe') }
    $pf86 = ${env:ProgramFiles(x86)}
    if ($pf86) { $known += (Join-Path $pf86 'PowerShell\7\pwsh.exe') }
    if ($env:LOCALAPPDATA) { $known += (Join-Path $env:LOCALAPPDATA 'Microsoft\WindowsApps\pwsh.exe') }
    foreach ($path in $known) {
        if (Test-Path -LiteralPath $path) { return $false }
    }
    return $true
}

if (Test-OnlyWindowsPowerShell5) {
    Write-Output 'You have only Windows PowerShell 5.1. It shipped in 2016, about 10 years ago.'
    Write-Output 'SHIT works on 5.1 to the extent that 5.1 itself works.'
    Write-Output 'To install current PowerShell, run this Microsoft command. Microsoft publishes it. r21d is not a Microsoft affiliate.'
    Write-Output '  winget install --id Microsoft.PowerShell --source winget'
    Write-Output 'https://learn.microsoft.com/en-us/powershell/scripting/install/install-powershell-on-windows'
}

$files = @(
    @{ Name = 'ShitCodec.psm1'; Url = ($base + '/codecs/pwsh/ShitCodec.psm1') },
    @{ Name = 'shit.ps1'; Url = ($base + '/cli/shit.ps1') },
    @{ Name = 'NOTICE'; Url = ($base + '/NOTICE') },
    @{ Name = 'LICENSE'; Url = ($base + '/LICENSE') }
)
foreach ($f in $files) {
    $dest = Join-Path $dir $f.Name
    Invoke-WebRequest -Uri $f.Url -OutFile $dest -UseBasicParsing
}

$cmd = @(
    '@echo off',
    'where pwsh >nul 2>&1',
    'if %ERRORLEVEL%==0 (',
    '  pwsh -NoProfile -File "%~dp0shit.ps1" %*',
    ') else (',
    '  powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0shit.ps1" %*',
    ')'
) -join "`r`n"
[System.IO.File]::WriteAllText((Join-Path $dir 'shit.cmd'), $cmd, $utf8)

$sh = @(
    '#!/bin/sh',
    'exec pwsh -NoProfile -File "$HOME/.shit-r21d/shit.ps1" "$@"'
) -join "`n"
$shPath = Join-Path $dir 'shit'
[System.IO.File]::WriteAllText($shPath, $sh + "`n", $utf8)
try { & chmod 755 $shPath } catch { }

$sep = [System.IO.Path]::PathSeparator
if ($env:PATH -notlike ('*' + $dir + '*')) { $env:PATH = $dir + $sep + $env:PATH }

if ($env:OS -eq 'Windows_NT') {
    $userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
    if (-not $userPath) { $userPath = '' }
    if ($userPath -notlike ('*' + $dir + '*')) {
        $joined = $userPath.TrimEnd(';')
        if ($joined) { $joined = $joined + ';' + $dir } else { $joined = $dir }
        [Environment]::SetEnvironmentVariable('Path', $joined, 'User')
    }
} else {
    $profile = Join-Path $homeDir '.profile'
    $line = 'case ":$PATH:" in *":$HOME/.shit-r21d:"*) ;; *) PATH="$HOME/.shit-r21d:$PATH" ;; esac'
    $existing = ''
    if (Test-Path -LiteralPath $profile) { $existing = [System.IO.File]::ReadAllText($profile) }
    if ($existing -notlike '*HOME/.shit-r21d*') {
        [System.IO.File]::AppendAllText($profile, "`n" + $line + "`n", $utf8)
    }
}

Import-Module (Join-Path $dir 'ShitCodec.psm1') -Force
$vs = [string][char]0x00B7
$wire = ConvertTo-ShitFrame -Path 'DOC' -Payload ('hello' + $vs + 'world')
$view = ConvertFrom-ShitFrame -FrameText $wire
if ($view.Path -ne 'DOC' -or $view.Size -ne 12) { throw 'self-test failed' }
$canon = $wire -replace "[\r\n]", ''
if ($canon -ne $wire) { throw 'self-test emitted raw LF' }
Write-Output 'Copyright (c) 2026 r21d. Licensed under the Apache License, Version 2.0. https://shit.r21d.com/ https://github.com/r21d/shit'
Write-Output 'self-test ok DOC frame 12 UTF-8 bytes'
