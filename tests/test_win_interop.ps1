# Copyright (c) 2026 r21d. Licensed under the Apache License, Version 2.0.
# Windows interop tests. Run: pwsh -NoProfile -File tests/test_win_interop.ps1
# Windows-only steps (cmd, diskpart) are skipped elsewhere; diskpart is skipped when not elevated.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$cli = Join-Path $root 'cli/shit.ps1'
Import-Module (Join-Path $root 'codecs/pwsh/ShitCodec.psm1') -Force
$pass = 0; $fail = 0
function Assert-Test($name, [bool]$ok, $detail = '') {
    if ($ok) { $script:pass++; Write-Host "ok   $name" } else { $script:fail++; Write-Host "FAIL $name $detail" }
}
$onWin = ($PSVersionTable.PSEdition -eq 'Desktop') -or ($IsWindows -eq $true)
$rd = [string][char]0x00A4
$vis = [string][char]0x00B7

# 1 ps2tab round trip
$objs = @([pscustomobject]@{ Name = 'a b'; Id = 1 }, [pscustomobject]@{ Name = 'x#y'; Id = 2 })
$wire = $objs | ConvertTo-ShitTabObjects
$back = ConvertFrom-ShitTab -Wire $wire
Assert-Test 'ps2tab header' ($wire.StartsWith('$shit#ver#!6.9' + $rd + '$shit#codec#tab#!6.9' + $rd)) $wire
Assert-Test 'ps2tab columns' ((@($back.Columns) -join ',') -eq 'Name,Id')
Assert-Test 'ps2tab rows' (@($back.Rows).Count -eq 2 -and @($back.Rows[1])[0] -eq 'x#y' -and @($back.Rows[1])[1] -eq '2')
Assert-Test 'ps2tab one line' ($wire -notmatch "[\r\n]")

# 2 cmd /c ver via compact run frame ($RUN#12!cmd /c ver with visible spaces)
if ($onWin) {
    $frame = '$RUN#12!cmd' + $vis + '/c' + $vis + 'ver' + $rd
    $out = & pwsh -NoProfile -File $cli run $frame 2>&1 | Out-String
    Assert-Test 'run cmd /c ver' ($out -match 'Windows') $out
} else { Write-Host 'skip run cmd /c ver (not Windows)' }

# 3 read-only diskpart through shit run (needs elevation)
if ($onWin) {
    $admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
    if ($admin) {
        $script = "'list disk','list volume','exit' | diskpart"
        $cell = ConvertTo-ShitCell -Value $script
        $out = & pwsh -NoProfile -File $cli run $cell 2>&1 | Out-String
        Assert-Test 'run diskpart read-only' ($out -match 'Disk' -and $out -match 'Volume') $out
    } else { Write-Host 'skip diskpart (not elevated)' }
} else { Write-Host 'skip diskpart (not Windows)' }

# 4 loopback UDP: listener process, then sender
$port = 24000 + (Get-Random -Maximum 500)
$outFile = [System.IO.Path]::GetTempFileName()
$shell = (Get-Process -Id $PID).Path
$lp = Start-Process -FilePath $shell -ArgumentList @('-NoProfile', '-File', "`"$cli`"", 'udp', 'listen', "$port", '1') -RedirectStandardOutput $outFile -PassThru -WindowStyle Hidden
Start-Sleep -Seconds 2
$msg = 'ping#1#hello' + $rd
& $shell -NoProfile -File $cli udp send "127.0.0.1:$port" $msg | Out-Null
[void]$lp.WaitForExit(8000)
$got = [System.IO.File]::ReadAllText($outFile, [System.Text.Encoding]::UTF8)
Assert-Test 'udp loopback' ($got -eq $msg) $got
Remove-Item $outFile -ErrorAction SilentlyContinue

# 5 large payload auto-chunking
$big = ('k' + '#' + ('v' * 40) + $rd) * 200
$port2 = $port + 1
$outFile2 = [System.IO.Path]::GetTempFileName()
$lp2 = Start-Process -FilePath $shell -ArgumentList @('-NoProfile', '-File', "`"$cli`"", 'udp', 'listen', "$port2", '1') -RedirectStandardOutput $outFile2 -PassThru -WindowStyle Hidden
Start-Sleep -Seconds 2
& $shell -NoProfile -File $cli udp send "127.0.0.1:$port2" $big | Out-Null
[void]$lp2.WaitForExit(8000)
$got2 = [System.IO.File]::ReadAllText($outFile2, [System.Text.Encoding]::UTF8)
Assert-Test 'udp chunked sheet' ($got2 -eq $big) ("len " + $got2.Length)
Remove-Item $outFile2 -ErrorAction SilentlyContinue

Write-Host "pass=$pass fail=$fail"
if ($fail -gt 0) { exit 1 }
