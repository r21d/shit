# SHIT v6.9 CLI. Copyright (c) 2026 r21d. Apache License, Version 2.0.
# Pure 7-bit ASCII. PowerShell 5.1+ and 7+ on Windows and on Linux (x86_64, arm64).
# No native code. Bash reaches this through cli/shit or: pwsh -NoProfile -File shit.ps1
# Every SHIT emission is one canonical inline line: zero raw LF, CR, or ASCII space.
# Do not reference the automatic input variable. On pwsh -File that binds bash's
# pipe to the engine and leaves the console stream empty.
$ErrorActionPreference = 'Stop'
$utf8 = New-Object System.Text.UTF8Encoding $false
try { [Console]::InputEncoding = $utf8 } catch { }
try { [Console]::OutputEncoding = $utf8 } catch { }
$OutputEncoding = $utf8

function Get-ShitHere {
    $here = $PSScriptRoot
    if (-not $here) { $here = Split-Path -Parent $MyInvocation.MyCommand.Path }
    return $here
}

function Join-ShitPath {
    $acc = $null
    foreach ($part in $args) {
        if ($null -eq $acc) { $acc = [string]$part }
        else { $acc = Join-Path $acc ([string]$part) }
    }
    return $acc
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
    $in = $utf8.GetBytes($StdinText)
    $p.StandardInput.BaseStream.Write($in, 0, $in.Length)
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
    # contains the automatic input token (that token drains a bash pipe).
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

$script:ExpectPipe = $MyInvocation.ExpectingInput
$cmd = ''
$rest = @()
if ($args.Count -gt 0) {
    $cmd = ('' + $args[0]).ToLowerInvariant()
    if ($args.Count -gt 1) { $rest = @($args[1..($args.Count - 1)]) }
}

try {
    switch ($cmd) {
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
            $rs = [string][char]0x00A4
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
            if ($flat.Contains([string][char]0x00A4) -or $flat.StartsWith('$shit#')) {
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
            $flat = (Read-Payload -Rest $rest) -replace "[\r\n]", ''
            if ([string]::IsNullOrWhiteSpace($flat)) { Write-ShitErr -Code 'empty' -Message 'empty payload'; exit 2 }
            $rd = [string][char]0x00A4
            if (-not $flat.StartsWith('call#')) { $flat = 'call#lua#lua.exec#' + $flat }
            if (-not ($flat.EndsWith($rd) -or $flat.EndsWith([string][char]0x1E))) { $flat = $flat + $rd }
            $luaBin = $null
            foreach ($n in @('luajit', 'lua', 'lua5.4', 'lua5.3')) {
                $gc = Get-Command $n -ErrorAction SilentlyContinue
                if ($gc) { $luaBin = $gc.Source; break }
            }
            if (-not $luaBin) { Write-ShitErr -Code 'nolua' -Message 'luajit or lua not on PATH'; exit 127 }
            $luaDir = Join-ShitPath (Split-Path -Parent (Get-ShitHere)) 'codecs' 'lua'
            $luaDirFwd = $luaDir -replace '\\', '/'
            $chunk = 'package.path=[[' + $luaDirFwd + '/?.lua;]]..package.path io.write(require("shit_codec").run_wire(io.read("*a")))'
            $out = Invoke-ShitProcess -File $luaBin -ArgList @('-e', $chunk) -StdinText $flat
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
                    $proj = Join-ShitPath (Split-Path -Parent (Get-ShitHere)) 'server' 'ShitServer.csproj'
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
            if ($wire.StartsWith('$shit#') -and $wire.Contains('#codec#json#!')) {
                $jsonStr = ConvertFrom-ShitJson -Wire $wire
                $obj = $jsonStr | ConvertFrom-Json
                if ($null -ne $obj.PSObject.Properties['script']) {
                    $scriptText = [string]$obj.script
                } else {
                    throw 'json payload missing "script" field'
                }
            } elseif ($wire.StartsWith('$') -and -not $wire.StartsWith('$shit#')) {
                $f = ConvertFrom-ShitFrame -FrameText $wire
                $scriptText = ConvertFrom-ShitCell -Wire $f.Payload -Strict $false
            } else {
                $scriptText = ConvertFrom-ShitCell -Wire $wire -Strict $false
            }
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
            Write-Canonical (ConvertTo-ShitRow -Cells @('err', 'usage', 'enc dec json unjson xml unxml tab csv run lua call udp ps2tab sanitize boot check'))
            exit 2
        }
    }
} catch {
    Write-ShitErr -Code 'fail' -Message $_.Exception.Message
    exit 1
}
