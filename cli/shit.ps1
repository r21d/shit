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
            Write-Canonical (ConvertTo-ShitRow -Cells @('err', 'usage', 'enc dec json unjson xml unxml tab csv run sanitize boot check'))
            exit 2
        }
    }
} catch {
    Write-ShitErr -Code 'fail' -Message $_.Exception.Message
    exit 1
}
