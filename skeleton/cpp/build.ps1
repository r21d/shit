# skeleton/cpp/build.ps1 - Build & test C++20 SHIT codec + 7 skeletons (7-bit ASCII)
# Copyright (c) 2026 r21d. Licensed under the Apache License, Version 2.0.
param([switch]$Clean)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$outDir = Join-Path $PSScriptRoot 'build'

if ($Clean) {
    Remove-Item -Recurse -Force $outDir -ErrorAction SilentlyContinue
    Write-Host 'Cleaned skeleton/cpp/build'
    exit 0
}

New-Item -ItemType Directory -Force -Path $outDir | Out-Null

$cc = if (Get-Command g++ -ErrorAction SilentlyContinue) { 'g++' }
      elseif (Get-Command clang++ -ErrorAction SilentlyContinue) { 'clang++' }
      elseif (Get-Command cl.exe -ErrorAction SilentlyContinue) { 'cl' }
      else { throw 'No C++20 compiler found (install g++, clang++, or MSVC cl.exe)' }

$targets = @(
    @{ Name = 'test_cpp_conformance'; Src = (Join-Path $root 'tests\cpp\test_cpp_conformance.cpp'); Net = $false },
    @{ Name = 'table_roundtrip';      Src = (Join-Path $PSScriptRoot 'table_roundtrip.cpp');        Net = $false },
    @{ Name = 'stream_rows';          Src = (Join-Path $PSScriptRoot 'stream_rows.cpp');            Net = $false },
    @{ Name = 'sanitizer';            Src = (Join-Path $PSScriptRoot 'sanitizer.cpp');              Net = $false },
    @{ Name = 'sheet_chunker';        Src = (Join-Path $PSScriptRoot 'sheet_chunker.cpp');          Net = $false },
    @{ Name = 'udp_transport';        Src = (Join-Path $PSScriptRoot 'udp_transport.cpp');          Net = $true  },
    @{ Name = 'run_exec';             Src = (Join-Path $PSScriptRoot 'run_exec.cpp');               Net = $false },
    @{ Name = 'mcp_bridge';           Src = (Join-Path $PSScriptRoot 'mcp_bridge.cpp');             Net = $false }
)

foreach ($t in $targets) {
    $exe = Join-Path $outDir ($t.Name + '.exe')
    if ($cc -eq 'cl') {
        $args = @('/nologo', '/std:c++20', '/EHsc', '/O2', $t.Src, "/Fe:$exe", "/Fo:$outDir\")
        if ($t.Net) { $args += 'ws2_32.lib' }
        & cl.exe @args
    } else {
        $args = @('-std=c++20', '-O2', $t.Src, '-o', $exe)
        if ($t.Net) { $args += '-lws2_32' }
        & $cc @args
    }
    if ($LASTEXITCODE -ne 0) { throw "Build failed: $($t.Name)" }
}

& (Join-Path $outDir 'test_cpp_conformance.exe')
if ($LASTEXITCODE -ne 0) { throw 'test_cpp_conformance failed' }
& (Join-Path $outDir 'table_roundtrip.exe') | Out-Null
& (Join-Path $outDir 'sanitizer.exe') | Out-Null
& (Join-Path $outDir 'sheet_chunker.exe')
Write-Host "C++20 BUILD + TESTS PASS ($cc)" -ForegroundColor Green
