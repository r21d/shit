# SHIT v6.9 CLI. Copyright (c) 2026 r21d. Apache License, Version 2.0.
# Pure 7-bit ASCII. PowerShell 5.1+ and 7+. Wraps codecs/pwsh/ShitCodec.psm1.
# Every SHIT emission is one canonical inline line with zero raw LF bytes.
$ErrorActionPreference = 'Stop'
$utf8 = New-Object System.Text.UTF8Encoding $false
[Console]::OutputEncoding = $utf8
$OutputEncoding = $utf8

function Get-ShitModulePath {
    $here = $PSScriptRoot
    if (-not $here) { $here = Split-Path -Parent $MyInvocation.MyCommand.Path }
    $cands = New-Object System.Collections.Generic.List[string]
    if ($here) {
        $cands.Add((Join-Path $here 'ShitCodec.psm1'))
        $cands.Add((Join-Path $here '..\codecs\pwsh\ShitCodec.psm1'))
    }
    if ($env:USERPROFILE) { $cands.Add((Join-Path $env:USERPROFILE '.shit-r21d\ShitCodec.psm1')) }
    if ($env:HOME) { $cands.Add((Join-Path $env:HOME '.shit-r21d\ShitCodec.psm1')) }
    foreach ($p in $cands) {
        if ($p -and (Test-Path -LiteralPath $p)) { return (Resolve-Path -LiteralPath $p).Path }
    }
    throw 'ShitCodec.psm1 not found beside cli/, in the repo codecs/pwsh tree, or in ~/.shit-r21d'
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

function Read-Payload {
    param([string[]]$Rest)
    foreach ($a in $Rest) {
        if ($a -and (Test-Path -LiteralPath $a -PathType Leaf)) {
            return $utf8.GetString([System.IO.File]::ReadAllBytes((Resolve-Path -LiteralPath $a)))
        }
    }
    $redirected = $false
    try { $redirected = [Console]::IsInputRedirected } catch { $redirected = $false }
    if ($redirected) {
        $ms = New-Object System.IO.MemoryStream
        [Console]::OpenStandardInput().CopyTo($ms)
        return $utf8.GetString($ms.ToArray())
    }
    $piped = @($script:Piped)
    if ($piped.Count -gt 0) { return ($piped -join "`n") }
    $bits = @()
    foreach ($a in $Rest) { if ($a) { $bits += $a } }
    return ($bits -join ' ')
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
    $rs = [string][char]0x00A4
    $vs = [string][char]0x00B7
    $parts = @(
        '$shit#ver#!6.9',
        '$shit#name#!Shorthand' + $vs + 'Implicative' + $vs + 'Text',
        '$shit#boot#!1',
        '$shit#delim#row#!%A4',
        '$shit#delim#alias#!0x1E',
        '$shit#delim#spc#!%B7',
        '$shit#delim#nest#!@BYTES%21',
        '$shit#delim#close#!%A4%21',
        '$shit#rule#nl#!inert',
        '$shit#rule#inline#!preferred',
        '$shit#rule#depth#!leading' + $vs + '%23',
        '$shit#rule#esc#!%25,%23,%A4,%24,%21,%B7,%0A,%0D,%09,%1E,%40',
        '$shit#ai#!no' + $vs + 'fences#no' + $vs + 'prose#reply' + $vs + 'inline' + $vs + 'shit' + $vs + 'only#ack=ok'
    )
    return (($parts -join $rs) + $rs + '!')
}

Import-Module (Get-ShitModulePath) -Force

$script:Piped = if ($MyInvocation.ExpectingInput) { @($input) } else { @() }
$cmd = ''
$rest = @()
if ($args.Count -gt 0) {
    $cmd = ('' + $args[0]).ToLowerInvariant()
    if ($args.Count -gt 1) { $rest = @($args[1..($args.Count - 1)]) }
}

if ((-not [Console]::IsOutputRedirected) -and ($cmd -notin @('ver', 'version', '--version', '-v', 'help', ''))) {
    Write-Host 'shit v6.9 (r21d)' -ForegroundColor DarkCyan
}

try {
    switch ($cmd) {
        { $_ -in @('ver', 'version', '--version', '-v') } {
            Write-Output 'shit v6.9 (r21d) https://shit.r21d.com'
        }
        'boot' { Write-Canonical (Get-BootstrapWire) }
        'enc' {
            $path = 'DOC'
            $payload = ''
            if ($rest.Count -ge 2 -and -not (Test-Path -LiteralPath $rest[0] -PathType Leaf)) {
                $path = [string]$rest[0]
                $payload = Read-Payload -Rest @($rest[1..($rest.Count - 1)])
            } elseif ($rest.Count -eq 1 -and -not (Test-Path -LiteralPath $rest[0] -PathType Leaf)) {
                $payload = [string]$rest[0]
            } else {
                $payload = Read-Payload -Rest $rest
            }
            $encPayload = $payload.Replace(' ', [string][char]0x00B7); Write-Canonical (ConvertTo-ShitFrame -Path $path -Payload $encPayload)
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
        'sanitize' { Write-Canonical (Repair-ShitBoundary -RawText (Read-Payload -Rest $rest)) }
        'check' {
            $text = Read-Payload -Rest $rest
            $res = ConvertFrom-ShitStream -Wire $text
            $lf = ([regex]::Matches($text, "[\r\n]")).Count
            Write-Canonical (ConvertTo-ShitRow -Cells @('status', 'ok', 'rows', [string]$res.Rows.Count, 'directives', [string]$res.Directives.Count, 'rawlf', [string]$lf))
        }
        default {
            Write-Canonical (ConvertTo-ShitRow -Cells @('err', 'usage', 'enc dec json unjson xml unxml tab csv sanitize boot check'))
            exit 2
        }
    }
} catch {
    Write-ShitErr -Code 'fail' -Message $_.Exception.Message
    exit 1
}
