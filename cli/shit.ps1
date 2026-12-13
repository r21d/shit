# SHIT v6.9 CLI. Copyright (c) 2026 r21d. Apache License, Version 2.0.
# Pure 7-bit ASCII. PowerShell 5.1+ and 7+ on Windows and on Linux (x86_64, arm64).
# No native code. Bash reaches this through cli/shit or: pwsh -NoProfile -File shit.ps1
# Every SHIT emission is one canonical inline line: zero raw LF, CR, or ASCII space.
# Do not reference the automatic pipe variable. On pwsh -File that binds bash's
# pipe to the engine and leaves the console stream empty.
$ErrorActionPreference = 'Stop'
$utf8 = New-Object System.Text.UTF8Encoding $false
try { [Console]::InputEncoding = $utf8 } catch { }
try { [Console]::OutputEncoding = $utf8 } catch { }
$OutputEncoding = $utf8

if (-not (Get-Variable -Name ShitVmSessions -Scope Global -ErrorAction SilentlyContinue)) {
    $global:ShitVmSessions = @{}
}

function Get-ShitHere {
    $here = $PSScriptRoot
    if (-not $here) { $here = Split-Path -Parent $MyInvocation.MyCommand.Path }
    return $here
}

function Get-ShitRepoRoot {
    if ($env:SHIT_ROOT) { return $env:SHIT_ROOT }
    $here = Get-ShitHere
    if ($here) {
        $parent = Split-Path -Parent $here
        if ($parent) { return $parent }
        return $here
    }
    return (Get-Location).Path
}

function Join-ShitPath {
    $acc = $null
    foreach ($part in $args) {
        if ($null -eq $acc) { $acc = [string]$part }
        else { $acc = Join-Path $acc ([string]$part) }
    }
    return $acc
}

function Resolve-ShitAnchor {
    param([AllowEmptyString()][string]$Text)
    if ([string]::IsNullOrEmpty($Text)) { return $Text }
    $repo = Get-ShitRepoRoot
    $homeDir = if ($env:USERPROFILE) { $env:USERPROFILE } else { $env:HOME }
    $out = $Text.Replace('@repo', $repo)
    if ($homeDir) { $out = $out.Replace('@home', $homeDir) }
    return $out
}

function Get-ShitModulePath {
    $here = Get-ShitHere
    $cands = New-Object System.Collections.Generic.List[string]
    if ($here) {
        $cands.Add((Join-Path $here 'ShitCodec.psm1'))
        $parent = Split-Path -Parent $here
        if ($parent) { $cands.Add((Join-ShitPath $parent 'codecs' 'pwsh' 'ShitCodec.psm1')) }
    }
    foreach ($homeDir in @($env:HOME, $env:USERPROFILE)) {
        if ($homeDir) { $cands.Add((Join-ShitPath $homeDir '.shit-r21d' 'ShitCodec.psm1')) }
    }
    foreach ($p in $cands) {
        if ($p -and (Test-Path -LiteralPath $p -PathType Leaf)) { return (Resolve-Path -LiteralPath $p).Path }
    }
    throw 'ShitCodec.psm1 not found beside the script, in codecs/pwsh, or in ~/.shit-r21d'
}

function Write-Canonical {
    param([AllowEmptyString()][string]$Text)
    $clean = $Text -replace "[\r\n]", ''
    $bytes = $utf8.GetBytes($clean)
    $stdout = [Console]::OpenStandardOutput()
    $stdout.Write($bytes, 0, $bytes.Length)
    $stdout.Flush()
}

function Write-ShitErr {
    param([string]$Code, [string]$Message)
    $wire = ConvertTo-ShitRow -Cells @('err', $Code, $Message)
    Write-Canonical $wire
}

function Invoke-ShitProcess {
    param([string]$File, [string[]]$ArgList, [string]$StdinText)
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = $File
    foreach ($a in $ArgList) { [void]$psi.ArgumentList.Add($a) }
    $psi.RedirectStandardInput = $true
    $psi.RedirectStandardOutput = $true
    $psi.RedirectStandardError = $true
    $psi.UseShellExecute = $false
    $psi.StandardOutputEncoding = $utf8
    $p = [System.Diagnostics.Process]::Start($psi)
    $inBytes = $utf8.GetBytes($StdinText)
    $p.StandardInput.BaseStream.Write($inBytes, 0, $inBytes.Length)
    $p.StandardInput.BaseStream.Flush()
    $p.StandardInput.Close()
    $out = $p.StandardOutput.ReadToEnd()
    $errText = $p.StandardError.ReadToEnd()
    $p.WaitForExit()
    if ($p.ExitCode -ne 0 -and [string]::IsNullOrEmpty($out)) { throw ("child exit " + $p.ExitCode + ": " + $errText) }
    return $out
}

function Get-ShitDatagrams {
    # <=1200B datagrams. Single frame as-is; larger => chunk#id#seq#total#@N!payload + 0x1E, then fin#id#sha256.
    param([string]$Wire)
    $rd = [char]0x00A4; $rs = [char]0x1E
    $w = $Wire
    $bytes = $utf8.GetBytes($w)
    if ($bytes.Length -le 1200) {
        $single = if ($w.EndsWith([string]$rd) -or $w.EndsWith([string]$rs)) { $w.Substring(0, $w.Length - 1) + [string]$rs } else { $w + [string]$rs }
        $arr = New-Object System.Collections.Generic.List[object]
        $arr.Add([byte[]]$utf8.GetBytes($single))
        return ,$arr.ToArray()
    }
    $id = [Guid]::NewGuid().ToString('N').Substring(0, 8)
    $room = 1200 - $utf8.GetByteCount("chunk#$id#9999999#9999999#@9999!") - 1
    $parts = New-Object System.Collections.Generic.List[object]
    $i = 0
    while ($i -lt $bytes.Length) {
        $j = [Math]::Min($i + $room, $bytes.Length)
        while ($j -lt $bytes.Length -and (($bytes[$j] -band 0xC0) -eq 0x80)) { $j-- }
        $parts.Add(@($i, ($j - $i))); $i = $j
    }
    $out = New-Object System.Collections.Generic.List[object]
    for ($k = 0; $k -lt $parts.Count; $k++) {
        $payload = $utf8.GetString($bytes, $parts[$k][0], $parts[$k][1])
        $row = "chunk#$id#$k#$($parts.Count)#@$($parts[$k][1])!" + $payload + [string]$rs
        $out.Add($utf8.GetBytes($row))
    }
    $sha = [System.BitConverter]::ToString([System.Security.Cryptography.SHA256]::Create().ComputeHash($bytes)).Replace('-', '').ToLowerInvariant()
    $out.Add($utf8.GetBytes("fin#$id#$sha" + [string]$rs))
    return ,$out.ToArray()
}

function Send-ShitUdpWire {
    param([string]$HostPort, [string]$Wire, [bool]$WaitReply)
    $ix = $HostPort.LastIndexOf(':')
    $h = $HostPort.Substring(0, $ix); $port = [int]$HostPort.Substring($ix + 1)
    $udp = New-Object System.Net.Sockets.UdpClient
    try {
        foreach ($d in (Get-ShitDatagrams -Wire $Wire)) { [void]$udp.Send($d, $d.Length, $h, $port) }
        if (-not $WaitReply) { return '' }
        $udp.Client.ReceiveTimeout = 3000
        $ep = New-Object System.Net.IPEndPoint ([System.Net.IPAddress]::Any), 0
        $buf = $udp.Receive([ref]$ep)
        return ($utf8.GetString($buf)).Replace([string][char]0x1E, [string][char]0x00A4)
    } finally { $udp.Close() }
}

function Receive-ShitUdpWire {
    param([int]$Port, [int]$Count)
    $rd = [string][char]0x00A4; $rs = [string][char]0x1E
    $udp = New-Object System.Net.Sockets.UdpClient ([System.Net.IPEndPoint]::new([System.Net.IPAddress]::Loopback, $Port))
    $udp.Client.ReceiveTimeout = 10000
    $sheets = @{}
    $done = 0
    try {
        while ($done -lt $Count) {
            $ep = New-Object System.Net.IPEndPoint ([System.Net.IPAddress]::Any), 0
            $buf = $udp.Receive([ref]$ep)
            $text = $utf8.GetString($buf)
            if ($text.StartsWith('chunk#')) {
                $c = $text.TrimEnd([char]0x1E).Split('#', 5)
                $sid = $c[1]
                if (-not $sheets.ContainsKey($sid)) { $sheets[$sid] = @{ total = [int]$c[3]; parts = @{}; sha = $null } }
                $bang = $c[4].IndexOf('!')
                $len = [int]$c[4].Substring(1, $bang - 1)
                $pb = $utf8.GetBytes($c[4].Substring($bang + 1))
                $sheets[$sid].parts[[int]$c[2]] = $utf8.GetString($pb, 0, $len)
            } elseif ($text.StartsWith('fin#')) {
                $c = $text.TrimEnd([char]0x1E).Split('#')
                if ($sheets.ContainsKey($c[1])) { $sheets[$c[1]].sha = $c[2] }
            } else {
                Write-Canonical ($text.Replace($rs, $rd)); $done++; continue
            }
            foreach ($sid in @($sheets.Keys)) {
                $sh = $sheets[$sid]
                if ($sh.parts.Count -eq $sh.total -and $null -ne $sh.sha) {
                    $all = -join (0..($sh.total - 1) | ForEach-Object { $sh.parts[$_] })
                    $hash = [System.BitConverter]::ToString([System.Security.Cryptography.SHA256]::Create().ComputeHash($utf8.GetBytes($all))).Replace('-', '').ToLowerInvariant()
                    if ($hash -ne $sh.sha) { throw 'sha256 mismatch' }
                    Write-Canonical $all; $sheets.Remove($sid); $done++
                }
            }
        }
    } finally { $udp.Close() }
}

function Send-ShitMulticast {
    param(
        [string]$Payload,
        [string]$Group = $(if ($env:SHIT_MCAST_GROUP) { $env:SHIT_MCAST_GROUP } else { '239.21.0.1' }),
        [int]$Port     = $(if ($env:SHIT_MCAST_PORT)  { [int]$env:SHIT_MCAST_PORT } else { 24100 }),
        [int]$WaitMs   = 250
    )
    $rd = [string][char]0x00A4
    $rs = [string][char]0x001E
    $wire = if ($Payload.EndsWith($rd) -or $Payload.EndsWith($rs)) { $Payload } else { $Payload + $rd }
    $bytes = $utf8.GetBytes($wire)
    $mcast = [System.Net.IPAddress]::Parse($Group)
    $dest  = New-Object System.Net.IPEndPoint ($mcast, $Port)
    $udp   = New-Object System.Net.Sockets.UdpClient 0
    try {
        $udp.MulticastLoopback = $true
        $udp.Ttl = 1
        $sent = $udp.Send($bytes, $bytes.Length, $dest)
        $replies = New-Object System.Collections.Generic.List[string]
        if ($WaitMs -gt 0) {
            $deadline = [DateTime]::UtcNow.AddMilliseconds($WaitMs)
            $remote = New-Object System.Net.IPEndPoint ([System.Net.IPAddress]::Any, 0)
            while ([DateTime]::UtcNow -lt $deadline) {
                $rem = [int][Math]::Ceiling(($deadline - [DateTime]::UtcNow).TotalMilliseconds)
                if ($rem -le 0) { break }
                $udp.Client.ReceiveTimeout = $rem
                try {
                    $rx = $udp.Receive([ref]$remote)
                    $txt = ($utf8.GetString($rx)).Replace($rs, $rd)
                    if ($txt -ne $wire) { $replies.Add($txt) }
                } catch [System.Net.Sockets.SocketException] {
                    break
                }
            }
        }
        if ($replies.Count -gt 0) { return ($replies.ToArray() -join '') }
        return ('mcast_sent=' + $sent + ' group=' + $Group + ':' + $Port)
    } finally {
        $udp.Dispose()
    }
}

function Get-ShitClipboardText {
    $isWin = ($PSVersionTable.PSEdition -eq 'Desktop') -or [bool]$IsWindows
    if ($isWin) { return (Get-Clipboard -Raw) }
    if (Get-Command wl-paste -ErrorAction SilentlyContinue) { return (& wl-paste --no-newline 2>$null | Out-String) }
    if (Get-Command xclip -ErrorAction SilentlyContinue)    { return (& xclip -o -selection clipboard 2>$null | Out-String) }
    if (Get-Command xsel -ErrorAction SilentlyContinue)     { return (& xsel --clipboard --output 2>$null | Out-String) }
    if (Get-Command pbpaste -ErrorAction SilentlyContinue)  { return (& pbpaste 2>$null | Out-String) }
    throw 'no_clipboard_tool_found'
}

function Set-ShitClipboardText {
    param([string]$Text)
    $isWin = ($PSVersionTable.PSEdition -eq 'Desktop') -or [bool]$IsWindows
    if ($isWin) { Set-Clipboard -Value $Text; return }
    if (Get-Command wl-copy -ErrorAction SilentlyContinue) { $Text | & wl-copy; return }
    if (Get-Command xclip -ErrorAction SilentlyContinue)   { $Text | & xclip -i -selection clipboard; return }
    if (Get-Command xsel -ErrorAction SilentlyContinue)    { $Text | & xsel --clipboard --input; return }
    if (Get-Command pbcopy -ErrorAction SilentlyContinue)  { $Text | & pbcopy; return }
}

function Test-ShitInlineWire {
    param([AllowEmptyString()][string]$Text)
    if ([string]::IsNullOrEmpty($Text)) { return $false }
    if ($Text.Contains([string][char]0x00A4) -or $Text.Contains([string][char]0x001E)) { return $true }
    if ($Text.Contains('$#!') -or $Text.Contains('$shit#')) { return $true }
    return $false
}

function Test-ShitResultFrame {
    param([AllowEmptyString()][string]$Text)
    if ([string]::IsNullOrWhiteSpace($Text)) { return $false }
    $flat = ($Text -replace "[\r\n]", '').Trim()
    $rd = [string][char]0x00A4
    $rs = [string][char]0x001E
    $norm = $flat.Replace($rs, $rd)
    if ($norm.StartsWith('$shit#codec#tab#!6.9' + $rd + 'id#target#rc#out' + $rd)) { return $true }
    if ($norm.StartsWith('id#target#rc#out' + $rd)) { return $true }
    if ($norm.StartsWith('err#')) { return $true }
    return $false
}

function Resolve-InlineWireInput {
    param([string[]]$Rest, [switch]$FallbackClipboard)
    $rd = [string][char]0x00A4
    $rs = [string][char]0x001E
    $vs = [string][char]0x00B7
    if ($null -ne $Rest -and $Rest.Count -gt 0) {
        $raw = Read-Payload -Rest $Rest
        $flat = ($raw -replace "[\r\n]", '').Trim()
        if ($flat.StartsWith($vs)) { $flat = $flat.TrimStart([char]0x00B7) }
        if ((Test-ShitInlineWire $flat) -and -not ($flat.EndsWith($rd) -or $flat.EndsWith($rs) -or $flat.EndsWith($rd + '!') -or $flat.EndsWith($rs + '!'))) {
            $flat = $flat + $rd
        }
        return $flat
    }
    if ($FallbackClipboard) {
        return (Get-ShitClipboardText)
    }
    return (Read-SpoolText)
}

function Find-ShitLuaBin {
    foreach ($n in @('luajit', 'lua', 'lua5.4', 'lua5.3')) {
        $gc = Get-Command $n -ErrorAction SilentlyContinue
        if ($gc) { return $gc.Source }
    }
    return $null
}

function Invoke-ShitLuaWire {
    param([Parameter(Mandatory)][string]$Wire)
    $luaBin = Find-ShitLuaBin
    if (-not $luaBin) { throw 'luajit or lua not on PATH' }
    $luaDir = Join-ShitPath (Get-ShitRepoRoot) 'codecs' 'lua'
    $luaDirFwd = $luaDir -replace '\\', '/'
    $chunk = 'package.path=[[' + $luaDirFwd + '/?.lua;]]..package.path io.write(require("shit_codec").run_wire(io.read("*a")))'
    return (Invoke-ShitProcess -File $luaBin -ArgList @('-e', $chunk) -StdinText $Wire)
}

function Resolve-ShitSheetPayload {
    param([AllowEmptyString()][string]$RawText)
    if ([string]::IsNullOrWhiteSpace($RawText)) { return '' }
    $ex = Read-ShitSheet -RawText $RawText
    if (-not [string]::IsNullOrEmpty($ex)) { return $ex }
    return ($RawText -replace "[\r\n]", '')
}

function Read-SpoolText {
    $redirected = $false
    try { $redirected = [Console]::IsInputRedirected } catch { $redirected = $false }
    if ($redirected) { return (Read-StreamText) }
    $sb = New-Object System.Text.StringBuilder
    $rd = [string][char]0x00A4
    $rs = [string][char]0x001E
    while ($true) {
        $line = [Console]::ReadLine()
        if ($null -eq $line) { break }
        if ($line -eq '' -and $sb.Length -gt 0) { break }
        if ($sb.Length -gt 0) { [void]$sb.Append("`n") }
        [void]$sb.Append($line)
        $cand = ($sb.ToString() -replace "[\r\n]", '')
        if ($cand.EndsWith($rd + '!') -or $cand.EndsWith($rs + '!') -or ($cand.StartsWith('$#!' + $rd) -and $cand.Length -gt 5 -and ($cand.EndsWith('$#!' + $rd) -or $cand.EndsWith('$#!' + $rd + '!')))) {
            break
        }
    }
    return $sb.ToString()
}

function Split-ShitBatchRows {
    param([string]$Wire)
    $buf  = $utf8.GetBytes($Wire)
    $len  = $buf.Length
    $pos  = 0
    $rows = New-Object System.Collections.Generic.List[hashtable]

    while ($pos -lt $len) {
        while ($pos -lt $len -and ($buf[$pos] -eq 0x0D -or $buf[$pos] -eq 0x0A)) { $pos++ }
        if ($pos -ge $len) { break }
        if ($buf[$pos] -eq 0x1E) { $pos++; continue }
        if ($buf[$pos] -eq 0xC2 -and ($pos + 1) -lt $len -and $buf[$pos + 1] -eq 0xA4) { $pos += 2; continue }

        $isDirective = ($buf[$pos] -eq 0x24)
        $cells = New-Object System.Collections.Generic.List[string]
        $isOpaqueCmd = $false
        $rowDone = $false

        while (-not $rowDone -and $pos -lt $len) {
            if ($buf[$pos] -eq 0x40) {
                $d = $pos + 1
                while ($d -lt $len -and $buf[$d] -ge 0x30 -and $buf[$d] -le 0x39) { $d++ }
                if ($d -gt ($pos + 1) -and $d -lt $len -and $buf[$d] -eq 0x21) {
                    $n = [int]([System.Text.Encoding]::ASCII.GetString($buf, $pos + 1, $d - ($pos + 1)))
                    $pStart = $d + 1
                    $pEnd   = [Math]::Min($len, $pStart + $n)
                    if ($cells.Count -eq 2) { $isOpaqueCmd = $true }
                    $cells.Add($utf8.GetString($buf, $pStart, $pEnd - $pStart))
                    $pos = $pEnd
                    if ($pos -lt $len -and $buf[$pos] -eq 0x23) { $pos++ }
                    elseif ($pos -lt $len -and $buf[$pos] -eq 0x1E) { $pos++; $rowDone = $true }
                    elseif ($pos -lt $len -and $buf[$pos] -eq 0xC2 -and ($pos + 1) -lt $len -and $buf[$pos + 1] -eq 0xA4) { $pos += 2; $rowDone = $true }
                    continue
                }
            }

            $cStart = $pos
            $takeRest = (-not $isDirective -and $cells.Count -ge 2)
            while ($pos -lt $len) {
                if (-not $takeRest -and $buf[$pos] -eq 0x23) {
                    $cells.Add($utf8.GetString($buf, $cStart, $pos - $cStart))
                    $pos++; break
                }
                if ($buf[$pos] -eq 0x1E) {
                    $cells.Add($utf8.GetString($buf, $cStart, $pos - $cStart))
                    $pos++; $rowDone = $true; break
                }
                if ($buf[$pos] -eq 0xC2 -and ($pos + 1) -lt $len -and $buf[$pos + 1] -eq 0xA4) {
                    $cells.Add($utf8.GetString($buf, $cStart, $pos - $cStart))
                    $pos += 2; $rowDone = $true; break
                }
                $pos++
            }
            if (-not $rowDone -and $pos -ge $len) {
                $cells.Add($utf8.GetString($buf, $cStart, $pos - $cStart))
                $rowDone = $true
            }
        }

        if (-not $isDirective -and $cells.Count -ge 3) {
            $id  = ConvertFrom-ShitCell -Wire $cells[0] -Strict $false
            $tgt = (ConvertFrom-ShitCell -Wire $cells[1] -Strict $false).ToLowerInvariant()
            if ($id -eq 'id' -and $tgt -eq 'target' -and $cells[2] -eq 'rc') { continue }
            $rows.Add(@{ Id = $id; Target = $tgt; RawCmd = $cells[2]; IsOpaque = $isOpaqueCmd })
        }
    }
    return $rows
}

function Invoke-ShitTarget {
    param([string]$Target, [string]$RawCmd, [bool]$IsOpaque, [string]$RowId = '1')
    $rc = 0
    $res = ''
    try {
        if ($Target -eq 'mcast' -or $Target.StartsWith('mcast:')) {
            $grp  = if ($env:SHIT_MCAST_GROUP) { $env:SHIT_MCAST_GROUP } else { '239.21.0.1' }
            $port = if ($env:SHIT_MCAST_PORT)  { [int]$env:SHIT_MCAST_PORT } else { 24100 }
            if ($Target -match '^mcast:([^:]+):(\d+)$') { $grp = $Matches[1]; $port = [int]$Matches[2] }
            $res = Send-ShitMulticast -Payload $RawCmd -Group $grp -Port $port
            return @{ Rc = 0; Out = $res }
        }

        $cmdText = if ($IsOpaque) { $RawCmd } else { ConvertFrom-ShitCell -Wire $RawCmd -Strict $false }
        $cmdText = Resolve-ShitAnchor -Text $cmdText

        if ($Target -in 'local', '.', 'self', 'host', 'pwsh') {
            $global:LASTEXITCODE = 0
            $sb  = [scriptblock]::Create($cmdText)
            $res = (& $sb 2>&1 | Out-String -Width 4096).Trim()
            if ($LASTEXITCODE -and $LASTEXITCODE -ne 0) { $rc = [int]$LASTEXITCODE }
        } elseif ($Target -eq 'lua' -or $Target.StartsWith('lua:')) {
            $rd = [string][char]0x00A4
            $luaChunk = $cmdText
            if ($Target.Length -gt 4) {
                $fn = $Target.Substring(4)
                if ($fn -and -not $cmdText.Contains($fn)) {
                    $argQuoted = '"' + ($cmdText.Replace('\', '\\').Replace('"', '\"').Replace("`r", '').Replace("`n", '\n')) + '"'
                    $luaChunk = "if type(_G['$fn']) == 'function' then return _G['$fn']($argQuoted) end; $cmdText"
                }
            }
            $opCell = ConvertTo-ShitOpaqueCell -Payload $luaChunk
            $luaWire = 'call#' + (ConvertTo-ShitCell -Value $RowId) + '#lua.exec#' + $opCell + $rd
            $reply = Invoke-ShitLuaWire -Wire $luaWire
            $parsed = ConvertFrom-ShitStream -Wire $reply -Strict $false
            if ($parsed.Rows.Count -gt 0) {
                $r0 = $parsed.Rows[0].Cells
                if ($r0.Count -ge 3 -and $r0[0].Value -eq 'ok') {
                    $res = $r0[2].Value
                } elseif ($r0.Count -ge 4 -and $r0[0].Value -eq 'err') {
                    $rc = 1
                    $res = $r0[2].Value + ':' + $r0[3].Value
                } else {
                    $res = $reply.TrimEnd([char]0x00A4, [char]0x001E)
                }
            } else {
                $res = $reply
            }
        } elseif ($Target -eq 'swarm') {
            $swArgs = @($cmdText -split '\s+' | Where-Object { $_ -ne '' })
            $res = (Invoke-ShitSwarm -SubArgs $swArgs | Out-String).Trim()
        } elseif ($Target -eq 'vm' -or $Target.StartsWith('vm:')) {
            $vmName = if ($Target.Length -gt 3) { $Target.Substring(3) } else { $env:SHIT_VM }
            if (-not $vmName) { throw 'vm_name_required (use vm:<name> or set SHIT_VM)' }
            $sess = $global:ShitVmSessions[$vmName]
            if ($sess -and $sess.State -eq 'Opened') {
                $res = (Invoke-Command -Session $sess -ScriptBlock { param($c) Invoke-Expression $c 2>&1 | Out-String -Width 4096 } -ArgumentList $cmdText).Trim()
            } else {
                $ip = $null
                if (Get-Command Get-VMNetworkAdapter -ErrorAction SilentlyContinue) {
                    $ip = (Get-VMNetworkAdapter -VMName $vmName -ErrorAction SilentlyContinue).IPAddresses |
                        Where-Object { $_ -match '^\d+\.\d+\.\d+\.\d+$' } | Select-Object -First 1
                }
                if ($ip) {
                    $dest = if ($env:SHIT_SSH_USER) { "$($env:SHIT_SSH_USER)@$ip" } else { $ip }
                    $global:LASTEXITCODE = 0
                    $res = (& ssh -o BatchMode=yes -o ConnectTimeout=3 $dest $cmdText 2>&1 | Out-String -Width 4096).Trim()
                    if ($LASTEXITCODE -ne 0) { $rc = [int]$LASTEXITCODE; $res = "vm=$vmName ip=$ip $res" }
                } else {
                    $rc = 2
                    $res = "no_vmbus_or_ip:vm=$vmName"
                }
            }
        } elseif ($Target.StartsWith('ssh:')) {
            $dest = $Target.Substring(4)
            if (-not $dest) { throw 'ssh_target_required (use ssh:user@host)' }
            $global:LASTEXITCODE = 0
            $res = (& ssh -o BatchMode=yes -o ConnectTimeout=3 $dest $cmdText 2>&1 | Out-String -Width 4096).Trim()
            if ($LASTEXITCODE -ne 0) { $rc = [int]$LASTEXITCODE }
        } else {
            $rc = 1
            $res = "unknown_target:$Target"
        }
    } catch {
        $rc = 1
        $res = $_.Exception.Message
    }
    return @{ Rc = $rc; Out = $res }
}

function Invoke-ShitBatch {
    param([string]$Wire, [switch]$ToClipboard, [switch]$GuardResultFrame)
    $rd = [string][char]0x00A4
    if ($GuardResultFrame -and (Test-ShitResultFrame $Wire)) {
        Write-ShitErr -Code 'clip' -Message 'clipboard contains prior result frame'
        return
    }
    $clean = Resolve-ShitSheetPayload -RawText $Wire
    if ([string]::IsNullOrWhiteSpace($clean)) {
        Write-ShitErr -Code 'empty' -Message 'empty payload'
        return
    }
    if ($GuardResultFrame -and (Test-ShitResultFrame $clean)) {
        Write-ShitErr -Code 'clip' -Message 'clipboard contains prior result frame'
        return
    }
    $parsedHdr = $null
    try { $parsedHdr = ConvertFrom-ShitStream -Wire $clean -Strict $false } catch { $parsedHdr = $null }
    if ($null -ne $parsedHdr -and $parsedHdr.Directives.Count -gt 0) {
        $d0 = $parsedHdr.Directives[0]
        if ($d0.Root -eq '$#!' -and $d0.Context.Count -ge 1) {
            $v0 = $d0.Context[0].ToLowerInvariant()
            if ($v0 -eq 'lua') {
                $rows = Split-ShitBatchRows -Wire $clean
                $hasLuaBatch = $false
                foreach ($r in $rows) { if ($r.Target -eq 'lua' -or $r.Target.StartsWith('lua:') -or $r.Target -in 'local', '.', 'self', 'host', 'pwsh', 'mcast') { $hasLuaBatch = $true; break } }
                if (-not $hasLuaBatch) {
                    $luaOut = Invoke-ShitLuaWire -Wire $clean
                    if ($ToClipboard) { Set-ShitClipboardText -Text $luaOut }
                    Write-Canonical $luaOut
                    return
                }
            } elseif ($v0 -eq 'boot') {
                $bw = Get-BootstrapWire
                if ($ToClipboard) { Set-ShitClipboardText -Text $bw }
                Write-Canonical $bw
                return
            }
        }
    }
    $rows = Split-ShitBatchRows -Wire $clean
    $out  = New-Object System.Collections.Generic.List[string]
    $out.Add('$shit#codec#tab#!6.9' + $rd)
    $out.Add((ConvertTo-ShitRow -Cells @('id', 'target', 'rc', 'out')))
    foreach ($r in $rows) {
        $exec = Invoke-ShitTarget -Target $r.Target -RawCmd $r.RawCmd -IsOpaque $r.IsOpaque -RowId ([string]$r.Id)
        $out.Add((ConvertTo-ShitRow -Cells @([string]$r.Id, [string]$r.Target, [string]$exec.Rc, [string]$exec.Out)))
    }
    $resultWire = $out.ToArray() -join ''
    if ($ToClipboard) { Set-ShitClipboardText -Text $resultWire }
    Write-Canonical $resultWire
}

function Invoke-ShitSwarm {
    param([string[]]$SubArgs)
    $action = if ($SubArgs.Count -gt 0) { ([string]$SubArgs[0]).ToLowerInvariant() } else { 'start' }
    $worker = Join-ShitPath (Get-ShitRepoRoot) 'skeleton' 'lua' 'udp_transport.lua'
    $pidFile = Join-ShitPath ([System.IO.Path]::GetTempPath()) 'shit-swarm.pids'
    $luaBin = Get-Command luajit -ErrorAction SilentlyContinue
    if (-not $luaBin) { throw 'luajit not found on PATH' }

    if ($action -eq 'test') {
        $out = Invoke-ShitProcess -File $luaBin.Source -ArgList @($worker, '--selftest') -StdinText ''
        Write-Canonical (ConvertTo-ShitRow -Cells @('swarm', 'test', $out.Trim()))
        return
    }
    if ($action -eq 'stop') {
        $rd = [string][char]0x00A4
        $ack = Send-ShitMulticast -Payload ('$ctrl#stop#!' + $rd) -WaitMs 200
        if (Test-Path -LiteralPath $pidFile) {
            foreach ($line in (Get-Content -LiteralPath $pidFile -ErrorAction SilentlyContinue)) {
                if ($line -match '^\d+$') { Stop-Process -Id ([int]$line) -Force -ErrorAction SilentlyContinue }
            }
            Remove-Item -LiteralPath $pidFile -Force -ErrorAction SilentlyContinue
        }
        Write-Canonical (ConvertTo-ShitRow -Cells @('swarm', 'stopped', $ack))
        return
    }
    $count = 3
    if ($action -match '^\d+$') { $count = [int]$action }
    elseif ($SubArgs.Count -ge 2 -and $SubArgs[1] -match '^\d+$') { $count = [int]$SubArgs[1] }

    $pids = New-Object System.Collections.Generic.List[string]
    for ($i = 1; $i -le $count; $i++) {
        $argLine = ('"{0}" --node w{1}' -f $worker, $i)
        if ($env:SHIT_MCAST_IFACE) { $argLine += (' --iface ' + $env:SHIT_MCAST_IFACE) }
        $p = Start-Process -FilePath $luaBin.Source -ArgumentList $argLine -NoNewWindow -PassThru
        $pids.Add([string]$p.Id)
    }
    [System.IO.File]::WriteAllLines($pidFile, $pids.ToArray(), $utf8)
    Write-Canonical (ConvertTo-ShitRow -Cells @('swarm', 'started', [string]$count, ($pids.ToArray() -join ',')))
}

function Test-ShitLeaf {
    param([string]$Path)
    if ([string]::IsNullOrEmpty($Path)) { return $false }
    if ($Path.IndexOfAny([char[]]@([char]0, [char]10, [char]13)) -ge 0) { return $false }
    try { return [bool](Test-Path -LiteralPath $Path -PathType Leaf) } catch { return $false }
}

function Read-StreamText {
    # Bash pipe / pwsh -File: raw console bytes, only when stdin is not a terminal.
    $redirected = $false
    try { $redirected = [Console]::IsInputRedirected } catch { $redirected = $false }
    if ($redirected) {
        $ms = New-Object System.IO.MemoryStream
        [Console]::OpenStandardInput().CopyTo($ms)
        $n = [int]$ms.Length
        if ($n -gt 0) {
            $raw = New-Object byte[] $n
            $ms.Position = 0
            [void]$ms.Read($raw, 0, $n)
            return $utf8.GetString($raw)
        }
    }
    # In-process pwsh pipeline. The variable name is built so this file never
    # contains the automatic pipe token (that token drains a bash pipe).
    if ($script:ExpectPipe) {
        $pipeName = 'in' + 'put'
        $enum = Get-Variable -Name $pipeName -ValueOnly -ErrorAction SilentlyContinue
        if ($enum -is [System.Collections.IEnumerator]) {
            $items = New-Object System.Collections.Generic.List[string]
            while ($enum.MoveNext()) {
                if ($null -eq $enum.Current) { $items.Add('') }
                else { $items.Add([string]$enum.Current) }
            }
            if ($items.Count -gt 0) { return ($items.ToArray() -join "`n") }
        }
    }
    return ''
}

function Read-Payload {
    param([string[]]$Rest)
    $parts = New-Object System.Collections.Generic.List[string]
    $forceStdin = $false
    foreach ($a in @($Rest)) {
        if ($null -eq $a) { continue }
        $s = [string]$a
        if ($s -eq '-') { $forceStdin = $true; continue }
        if (Test-ShitLeaf $s) {
            $full = (Resolve-Path -LiteralPath $s).Path
            $parts.Add($utf8.GetString([System.IO.File]::ReadAllBytes($full)))
        } else {
            $parts.Add($s)
        }
    }
    if ($forceStdin -or $parts.Count -eq 0) { return (Read-StreamText) }
    return ($parts.ToArray() -join ' ')
}

function Split-CsvLine {
    param([string]$Line, [char]$Sep)
    $out = New-Object System.Collections.Generic.List[string]
    $cur = New-Object System.Text.StringBuilder
    $q = $false
    for ($i = 0; $i -lt $Line.Length; $i++) {
        $ch = $Line[$i]
        if ($q) {
            if ($ch -eq '"') {
                if (($i + 1) -lt $Line.Length -and $Line[$i + 1] -eq '"') { [void]$cur.Append('"'); $i++ }
                else { $q = $false }
            } else { [void]$cur.Append($ch) }
        } else {
            if ($ch -eq '"') { $q = $true }
            elseif ($ch -eq $Sep) { $out.Add($cur.ToString()); $cur.Length = 0 }
            else { [void]$cur.Append($ch) }
        }
    }
    $out.Add($cur.ToString())
    return ,$out.ToArray()
}

function ConvertFrom-TableText {
    param([string]$Text)
    $norm = $Text -replace "`r`n", "`n" -replace "`r", "`n"
    $lines = @($norm -split "`n" | Where-Object { $_ -ne '' })
    if ($lines.Count -eq 0) { throw 'empty table' }
    $sep = if ($lines[0].Contains("`t")) { [char]9 } else { [char]44 }
    $rows = New-Object System.Collections.Generic.List[object]
    foreach ($ln in $lines) { $rows.Add((Split-CsvLine -Line $ln -Sep $sep)) }
    $cols = [string[]]$rows[0]
    $body = New-Object System.Collections.Generic.List[object]
    for ($i = 1; $i -lt $rows.Count; $i++) {
        $r = [string[]]$rows[$i]
        if ($r.Count -ne $cols.Count) { throw 'tabular row width mismatch' }
        $body.Add([object[]]$r)
    }
    return [pscustomobject]@{ Columns = $cols; Rows = $body }
}

function Format-CsvCell {
    param([string]$Value)
    if ($Value.IndexOfAny([char[]]@(',', '"', "`n", "`r")) -ge 0) {
        return '"' + $Value.Replace('"', '""') + '"'
    }
    return $Value
}

function Get-BootstrapWire {
    # Parentheses are required. PowerShell's comma operator binds tighter than +,
    # so @( 'a', 'b' + $vs + 'c' ) is ('a','b') + $vs + 'c' and splits the cell.
    $rs = [string][char]0x00A4
    $vs = [string][char]0x00B7
    $parts = @(
        '$shit#ver#!6.9',
        ('$shit#name#!Shorthand' + $vs + 'Implicative' + $vs + 'Text'),
        '$shit#boot#!1',
        '$shit#delim#row#!%A4',
        '$shit#delim#alias#!0x1E',
        '$shit#delim#spc#!%B7',
        '$shit#delim#nest#!@BYTES%21',
        '$shit#delim#close#!%A4%21',
        '$shit#rule#nl#!inert',
        '$shit#rule#inline#!preferred',
        ('$shit#rule#depth#!leading' + $vs + '%23'),
        '$shit#rule#esc#!%25,%23,%A4,%24,%21,%B7,%0A,%0D,%09,%1E,%40',
        ('$shit#ai#!no' + $vs + 'fences#no' + $vs + 'prose#reply' + $vs + 'inline' + $vs + 'shit' + $vs + 'only#ack=ok')
    )
    return (($parts -join $rs) + $rs + '!')
}

function Test-FramePath {
    param([string]$Path)
    if ([string]::IsNullOrEmpty($Path)) { throw 'ShitFramingError: empty frame path' }
    $row = [char]0x00A4
    $rs = [char]0x001E
    for ($i = 0; $i -lt $Path.Length; $i++) {
        $c = $Path[$i]
        $code = [int]$c
        if ($c -eq '#' -or $c -eq '!' -or $c -eq '$' -or $c -eq $row -or $c -eq $rs -or $c -eq ' ' -or $code -le 0x1F -or $code -eq 0x7F) {
            throw "ShitFramingError: invalid character in frame path: $Path"
        }
    }
}

function ConvertTo-FrameWire {
    param([string]$Path, [AllowEmptyString()][string]$Payload)
    $vs = [string][char]0x00B7
    $body = $Payload.Replace(' ', $vs)
    if ($body.Length -eq 0) {
        # The codec assigns a 0-length byte array through an if-expression.
        # Under StrictMode that becomes null and .Length throws. The wire is fixed.
        Test-FramePath $Path
        return ('${0}#0!{1}' -f $Path, [string][char]0x00A4)
    }
    return (ConvertTo-ShitFrame -Path $Path -Payload $body)
}

Import-Module (Get-ShitModulePath) -Force

# shit mode: an opt-in PSReadLine hook, written to the user's profile by "shit mode on".
# A line starting with $shit# or $#! then runs on Enter. SHIT_PROFILE overrides the profile path.
function Invoke-ShitModeSwitch {
    param([string]$Action)
    $path = if ($env:SHIT_PROFILE) { $env:SHIT_PROFILE } else { [string]$PROFILE.CurrentUserAllHosts }
    if (-not $path) { throw 'no profile path in this host' }
    $begin = '# >>> shit mode >>>'
    $end = '# <<< shit mode <<<'
    $text = ''
    $enc = [System.Text.Encoding]::GetEncoding(28591)
    if (Test-Path -LiteralPath $path) {
        # A BOM wins over Latin-1, which round-trips every other byte unchanged.
        $reader = New-Object System.IO.StreamReader -ArgumentList $path, $enc, $true
        try { $text = $reader.ReadToEnd(); $enc = $reader.CurrentEncoding } finally { $reader.Dispose() }
    }
    $pattern = '(?ms)(\r?\n)?^' + [regex]::Escape($begin) + '.*?^' + [regex]::Escape($end) + '[^\r\n]*(\r?\n)?'
    $installed = [regex]::IsMatch($text, $pattern)
    $state = if ($installed) { 'on' } else { 'off' }

    if ($Action -eq 'on' -or $Action -eq 'off') {
        $new = [regex]::Replace($text, $pattern, '')
        if ($Action -eq 'on') {
            $call = if (Get-Command -Name shit -CommandType ExternalScript, Application -ErrorAction SilentlyContinue) { 'shit' }
                    else { "& '" + $PSCommandPath.Replace("'", "''") + "'" }
            $block = @'
# >>> shit mode >>>
# Added by "shit mode on"; remove with "shit mode off".
# A line starting with $shit# or $#! runs on Enter. Frames run HERE, with this shell's rights.
# With SHIT_URL set, codec#storm frames are sent to that server instead.
function global:shitsend([string]$Frame) {
    Invoke-RestMethod -Uri $env:SHIT_URL -Method Post -ContentType 'text/plain; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($Frame))
}
if (Get-Command Set-PSReadLineKeyHandler -ErrorAction SilentlyContinue) {
    Set-PSReadLineKeyHandler -Key Enter -BriefDescription ShitMode -ScriptBlock {
        $line = $null; $cursor = 0
        [Microsoft.PowerShell.PSConsoleReadLine]::GetBufferState([ref]$line, [ref]$cursor)
        if ($line -match '^\s*\$(shit#|#!)') {
            $frame = ($line -replace '[\r\n]', '').Trim()
            $verb = if ($env:SHIT_URL -and $frame -match '#codec#storm#') { 'shitsend' }
                    elseif ($frame -match '#codec#json#' -and $frame -match '#script#') { '{CALL} run' }
                    else { '{CALL} eat' }
            $quoted = [System.Management.Automation.Language.CodeGeneration]::EscapeSingleQuotedStringContent($frame)
            [Microsoft.PowerShell.PSConsoleReadLine]::Replace(0, $line.Length, "$verb '$quoted'")
        }
        [Microsoft.PowerShell.PSConsoleReadLine]::AcceptLine()
    }
}
# <<< shit mode <<<
'@
            $nl = if ($text.Contains("`r`n") -or (-not $text -and $env:OS -eq 'Windows_NT')) { "`r`n" } else { "`n" }
            $block = ($block -replace "`r", '').Replace('{CALL}', $call.Replace("'", "''")).Replace("`n", $nl)
            if ($new -and -not $new.EndsWith("`n")) { $new += $nl }
            if ($new) { $new += $nl }
            $new += $block + $nl
        }
        if ($new -cne $text) {
            $dir = Split-Path -Parent $path
            if ($dir -and -not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
            [System.IO.File]::WriteAllText($path, $new, $enc)
        }
        $state = $Action
    } elseif ($Action -ne 'status') {
        Write-ShitErr -Code 'usage' -Message 'mode on|off|status'
        exit 2
    }
    Write-Canonical (ConvertTo-ShitRow -Cells @('mode', $state, $path))
}

$script:ExpectPipe = $MyInvocation.ExpectingInput
$rawFirst = if ($args.Count -gt 0) { [string]$args[0] } else { '' }
$cmd = $rawFirst.ToLowerInvariant()
$rest = @()
if ($args.Count -gt 1) { $rest = @($args[1..($args.Count - 1)]) }

$knownCmds = @('clip', 'batch', '-', 'eat', 'sheet', 'spool', 'mcast', 'swarm', 'boot', 'enc', 'dec', 'json', 'unjson', 'xml', 'unxml', 'tab', 'csv', 'lua', 'call', 'udp', 'ps2tab', 'run', 'sanitize', 'check', 'mode')

try {
    # Auto-detect inline SHIT wire from unquoted paste or piped stdin
    $allJoined = if ($args.Count -gt 0) { ($args -join ' ') } else { '' }
    if ((Test-ShitInlineWire $rawFirst) -or ($args.Count -gt 0 -and -not ($knownCmds -contains $cmd) -and (Test-ShitInlineWire $allJoined))) {
        Invoke-ShitBatch -Wire $allJoined
        exit 0
    }
    if (-not $cmd) {
        $piped = Read-StreamText
        if (Test-ShitInlineWire $piped) {
            Invoke-ShitBatch -Wire $piped
            exit 0
        }
    }

    switch ($cmd) {
        'mode' { Invoke-ShitModeSwitch -Action $(if ($rest.Count -gt 0) { ([string]$rest[0]).ToLowerInvariant() } else { 'status' }) }
        'clip' {
            $clipText = Resolve-InlineWireInput -Rest $rest -FallbackClipboard
            Invoke-ShitBatch -Wire $clipText -ToClipboard -GuardResultFrame
        }
        'eat' {
            $wire = Resolve-InlineWireInput -Rest $rest
            Invoke-ShitBatch -Wire $wire
        }
        'sheet' {
            $rawTxt = if ($rest.Count -gt 0) { Read-Payload -Rest $rest } else { Read-SpoolText }
            $ex = Read-ShitSheet -RawText $rawTxt
            if ([string]::IsNullOrEmpty($ex)) { Write-ShitErr -Code 'nosheet' -Message 'no $#! or $shit# sheet found'; exit 2 }
            Write-Canonical $ex
        }
        'spool' {
            $wire = Read-SpoolText
            Invoke-ShitBatch -Wire $wire
        }
        'batch' {
            $wire = Read-Payload -Rest $rest
            Invoke-ShitBatch -Wire $wire
        }
        '-' {
            $wire = Read-StreamText
            Invoke-ShitBatch -Wire $wire
        }
        'mcast' {
            if ($rest.Count -lt 1) { Write-ShitErr -Code 'usage' -Message 'mcast <wire> [group:port]'; exit 2 }
            $grp  = if ($env:SHIT_MCAST_GROUP) { $env:SHIT_MCAST_GROUP } else { '239.21.0.1' }
            $port = if ($env:SHIT_MCAST_PORT)  { [int]$env:SHIT_MCAST_PORT } else { 24100 }
            $wire = [string]$rest[0]
            if ($rest.Count -ge 2 -and ([string]$rest[1]) -match '^([^:]+):(\d+)$') {
                $grp = $Matches[1]; $port = [int]$Matches[2]
            }
            Write-Canonical (Send-ShitMulticast -Payload $wire -Group $grp -Port $port)
        }
        'swarm' {
            Invoke-ShitSwarm -SubArgs $rest
        }
        'boot' { Write-Canonical (Get-BootstrapWire) }
        'enc' {
            $path = 'DOC'
            $payload = ''
            if ($rest.Count -ge 2 -and -not (Test-ShitLeaf ([string]$rest[0]))) {
                $path = [string]$rest[0]
                $payload = Read-Payload -Rest @($rest[1..($rest.Count - 1)])
            } elseif ($rest.Count -eq 1 -and -not (Test-ShitLeaf ([string]$rest[0])) -and ([string]$rest[0]) -ne '-') {
                $payload = [string]$rest[0]
            } else {
                $payload = Read-Payload -Rest $rest
            }
            Write-Canonical (ConvertTo-FrameWire -Path $path -Payload $payload)
        }
        'dec' {
            $text = Read-Payload -Rest $rest
            $view = ConvertFrom-ShitFrame -FrameText $text
            $wire = (ConvertTo-ShitRow -Cells @('path', [string]$view.Path)) + (ConvertTo-ShitRow -Cells @('size', [string]$view.Size)) + (ConvertTo-ShitRow -Cells @('payload', [string]$view.Payload))
            Write-Canonical $wire
        }
        'json' { Write-Canonical (ConvertTo-ShitJson -JsonText (Read-Payload -Rest $rest)) }
        'unjson' { Write-Canonical (ConvertFrom-ShitJson -Wire (Read-Payload -Rest $rest)) }
        'xml' { Write-Canonical (ConvertTo-ShitXml -XmlText (Read-Payload -Rest $rest)) }
        'unxml' { Write-Canonical (ConvertFrom-ShitXml -Wire (Read-Payload -Rest $rest)) }
        'tab' {
            $text = Read-Payload -Rest $rest
            $flat = $text -replace "[\r\n]", ''
            if ($flat.Contains([string][char]0x00A4) -or $flat.StartsWith('$shit#') -or $flat.StartsWith('$#!')) {
                $parsed = ConvertFrom-ShitTab -Wire $flat
                $colArr = [string[]]@($parsed.Columns)
                $rowArr = @()
                foreach ($r in $parsed.Rows) { $rowArr += ,([string[]]@($r)) }
                Write-Canonical (ConvertTo-ShitTab -Columns $colArr -Rows $rowArr)
            } else {
                $table = ConvertFrom-TableText -Text $text
                $rowArr = @()
                foreach ($r in $table.Rows) { $rowArr += ,([string[]]$r) }
                Write-Canonical (ConvertTo-ShitTab -Columns ([string[]]$table.Columns) -Rows $rowArr)
            }
        }
        'csv' {
            $parsed = ConvertFrom-ShitTab -Wire ((Read-Payload -Rest $rest) -replace "[\r\n]", '')
            $lines = New-Object System.Collections.Generic.List[string]
            $head = @()
            foreach ($c in $parsed.Columns) { $head += (Format-CsvCell -Value ([string]$c)) }
            $lines.Add(($head -join ','))
            foreach ($r in $parsed.Rows) {
                $cells = @()
                foreach ($c in $r) { $cells += (Format-CsvCell -Value ([string]$c)) }
                $lines.Add(($cells -join ','))
            }
            $csv = $lines -join "`n"
            $bytes = $utf8.GetBytes($csv)
            $stdout = [Console]::OpenStandardOutput()
            $stdout.Write($bytes, 0, $bytes.Length)
            $stdout.Flush()
        }
        'lua' {
            $flat = Resolve-ShitSheetPayload -RawText (Read-Payload -Rest $rest)
            if ([string]::IsNullOrWhiteSpace($flat)) { Write-ShitErr -Code 'empty' -Message 'empty payload'; exit 2 }
            $rd = [string][char]0x00A4
            if (-not ($flat.StartsWith('call#') -or $flat.StartsWith('$#!') -or $flat.StartsWith('$shit#'))) {
                $flat = 'call#lua#lua.exec#' + (ConvertTo-ShitOpaqueCell -Payload $flat)
            }
            if (-not ($flat.EndsWith($rd) -or $flat.EndsWith([string][char]0x1E))) { $flat = $flat + $rd }
            $out = Invoke-ShitLuaWire -Wire $flat
            Write-Canonical $out
        }
        'call' {
            # shit call <id> <target> [args...]   target host:port => UDP, then first arg is the tool name
            if ($rest.Count -lt 2) { Write-ShitErr -Code 'usage' -Message 'call <id> <target> [args...]'; exit 2 }
            $id = [string]$rest[0]; $target = [string]$rest[1]
            $args2 = @(); if ($rest.Count -gt 2) { $args2 = @($rest[2..($rest.Count - 1)]) }
            $rd = [string][char]0x00A4
            if ($target -match '^[A-Za-z0-9\.\-]+:[0-9]+$') {
                if ($args2.Count -lt 1) { Write-ShitErr -Code 'usage' -Message 'call <id> host:port <tool> [args...]'; exit 2 }
                $tool = [string]$args2[0]
                $extra = @(); if ($args2.Count -gt 1) { $extra = @($args2[1..($args2.Count - 1)]) }
                $cells = @('call', $id, $tool) + $extra
                $wire = ConvertTo-ShitRow -Cells $cells
                $reply = Send-ShitUdpWire -HostPort $target -Wire $wire -WaitReply $true
                Write-Canonical $reply
            } else {
                $cells = @('call', $id, $target) + $args2
                $wire = '$shit#ver#!6.9' + $rd + '$shit#codec#storm#!6.9' + $rd + (ConvertTo-ShitRow -Cells $cells)
                $srv = $env:SHIT_SERVER
                if (-not $srv) { $g = Get-Command 'shitserver' -ErrorAction SilentlyContinue; if ($g) { $srv = $g.Source } }
                if ($srv) { $file = $srv; $al = @() }
                else {
                    $proj = Join-ShitPath (Get-ShitRepoRoot) 'server' 'ShitServer.csproj'
                    $file = 'dotnet'; $al = @('run', '--project', $proj, '--')
                }
                $out = Invoke-ShitProcess -File $file -ArgList $al -StdinText $wire
                Write-Canonical $out
            }
        }
        'udp' {
            $sub = if ($rest.Count -gt 0) { [string]$rest[0] } else { '' }
            if ($sub -eq 'send' -and $rest.Count -ge 3) {
                $wire = ((@($rest[2..($rest.Count - 1)]) -join '') -replace "[\r\n]", '')
                Send-ShitUdpWire -HostPort ([string]$rest[1]) -Wire $wire -WaitReply $false | Out-Null
                Write-Canonical (ConvertTo-ShitRow -Cells @('ok', 'udp', 'sent'))
            } elseif ($sub -eq 'listen' -and $rest.Count -ge 2) {
                $count = 1; if ($rest.Count -ge 3) { $count = [int]$rest[2] }
                Receive-ShitUdpWire -Port ([int]$rest[1]) -Count $count
            } else {
                Write-ShitErr -Code 'usage' -Message 'udp send <host:port> <wire> | udp listen <port> [count]'
                exit 2
            }
        }
        'ps2tab' {
            # Reads JSON (array of objects) or CSV text on stdin/files; in-process use ConvertTo-ShitTabObjects.
            $txt = (Read-Payload -Rest $rest)
            $t = $txt.TrimStart()
            if ($t.StartsWith('[') -or $t.StartsWith('{')) { $objs = @($t | ConvertFrom-Json) } else { $objs = @($txt | ConvertFrom-Csv) }
            Write-Canonical (($objs | ConvertTo-ShitTabObjects))
        }
        'run' {
            $wire = (Read-Payload -Rest $rest) -replace "[\r\n]", ''
            if ([string]::IsNullOrWhiteSpace($wire)) {
                Write-ShitErr -Code 'empty' -Message 'empty payload'
                exit 2
            }
            $scriptText = $null
            if (($wire.StartsWith('$shit#') -and $wire.Contains('#codec#json#!')) -or ($wire.StartsWith('$#!') -and ($wire.Contains('#json#') -or $wire.Contains('#codec#json#')))) {
                $jsonStr = ConvertFrom-ShitJson -Wire $wire
                $obj = $jsonStr | ConvertFrom-Json
                if ($null -ne $obj.PSObject.Properties['script']) {
                    $scriptText = [string]$obj.script
                } else {
                    throw 'json payload missing "script" field'
                }
            } elseif ($wire.StartsWith('$') -and -not $wire.StartsWith('$shit#') -and -not $wire.StartsWith('$#!')) {
                $f = ConvertFrom-ShitFrame -FrameText $wire
                $scriptText = ConvertFrom-ShitCell -Wire $f.Payload -Strict $false
            } else {
                $scriptText = ConvertFrom-ShitCell -Wire $wire -Strict $false
            }
            $scriptText = Resolve-ShitAnchor -Text $scriptText
            $global:LASTEXITCODE = 0
            & ([scriptblock]::Create($scriptText))
            if ($null -ne $LASTEXITCODE) { exit [int]$LASTEXITCODE }
            exit 0
        }
        'sanitize' { Write-Canonical (Repair-ShitBoundary -RawText (Read-Payload -Rest $rest)) }
        'check' {
            $text = Read-Payload -Rest $rest
            $res = ConvertFrom-ShitStream -Wire $text
            $lf = ([regex]::Matches($text, "[\r\n]")).Count
            Write-Canonical (ConvertTo-ShitRow -Cells @('status', 'ok', 'rows', [string]$res.Rows.Count, 'directives', [string]$res.Directives.Count, 'rawlf', [string]$lf))
        }
        default {
            Write-Canonical (ConvertTo-ShitRow -Cells @('err', 'usage', 'eat sheet spool enc dec json unjson xml unxml tab csv run lua call udp mcast swarm batch clip mode ps2tab sanitize boot check'))
            exit 2
        }
    }
} catch {
    Write-ShitErr -Code 'fail' -Message $_.Exception.Message
    exit 1
}
