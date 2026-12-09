# Shorthand Implicative Text (SHIT / U+00A4) v6.9 Reference Codec (PowerShell)
# Copyright (c) 2026 r21d. Licensed under the Apache License, Version 2.0.
# Zero external dependencies; pure 7-bit ASCII source; PowerShell 5.1+ and 7+.

Set-StrictMode -Version Latest

$script:Version = '6.9'
$script:RowSepChar = [char]0x00A4
$script:RowSepStr = [string][char]0x00A4
$script:RowSepRsChar = [char]0x001E
$script:RowSepRsStr = [string][char]0x001E
$script:VisSpaceChar = [char]0x00B7
$script:StrictUtf8 = [System.Text.UTF8Encoding]::new($false, $true)
$script:LenientUtf8 = [System.Text.UTF8Encoding]::new($false, $false)

$script:SupportedExtensions = [System.Collections.Generic.HashSet[string]]::new([System.StringComparer]::Ordinal)
foreach ($e in @('core@6.9', 'raw@6.9', 'kv@6.9', 'tab@6.9', 'json@6.9', 'xml@6.9', 'storm@6.9')) { [void]$script:SupportedExtensions.Add($e) }

function Get-ByteSlice {
    param([Parameter(Mandatory)][byte[]]$Buffer, [int]$Offset, [int]$Length)
    $out = [byte[]]::new($Length)
    if ($Length -gt 0) { [System.Buffer]::BlockCopy($Buffer, $Offset, $out, 0, $Length) }
    return ,$out
}

function Get-Sha256Hex {
    param([Parameter(Mandatory)][byte[]]$Data)
    $sha = [System.Security.Cryptography.SHA256]::Create()
    try { return ([System.BitConverter]::ToString($sha.ComputeHash($Data))).Replace('-', '').ToLowerInvariant() }
    finally { $sha.Dispose() }
}

function ConvertTo-CleanShitBytes {
    param([string]$Text, [byte[]]$Bytes)
    [byte[]]$raw = if ($PSBoundParameters.ContainsKey('Bytes') -and $null -ne $Bytes) { $Bytes } elseif ($null -ne $Text) { $script:StrictUtf8.GetBytes($Text) } else { [byte[]]::new(0) }
    if ($raw.Length -ge 3 -and $raw[0] -eq 0xEF -and $raw[1] -eq 0xBB -and $raw[2] -eq 0xBF) {
        $raw = Get-ByteSlice -Buffer $raw -Offset 3 -Length ($raw.Length - 3)
    }
    try { $null = $script:StrictUtf8.GetCharCount($raw) } catch { throw "ShitDecodeError: invalid UTF-8: $($_.Exception.Message)" }
    $count = 0
    for ($i = 0; $i -lt $raw.Length; $i++) { if ($raw[$i] -ne 0x0D -and $raw[$i] -ne 0x0A) { $count++ } }
    if ($count -eq $raw.Length) { return ,$raw }
    $clean = [byte[]]::new($count); $w = 0
    for ($i = 0; $i -lt $raw.Length; $i++) { if ($raw[$i] -ne 0x0D -and $raw[$i] -ne 0x0A) { $clean[$w] = $raw[$i]; $w++ } }
    return ,$clean
}

function ConvertTo-ShitCell {
    [CmdletBinding()]
    param([Parameter(Mandatory)][AllowEmptyString()][string]$Value)
    if ([string]::IsNullOrEmpty($Value)) { return '' }
    $sb = [System.Text.StringBuilder]::new($Value.Length + 8)
    $start = 0
    if ($Value -match '^@[0-9]+!') { [void]$sb.Append('%40'); $start = 1 }
    for ($i = $start; $i -lt $Value.Length; $i++) {
        $ch = $Value[$i]; $code = [int]$ch
        if ($ch -eq '%') { [void]$sb.Append('%25') }
        elseif ($ch -eq ' ') { [void]$sb.Append($script:VisSpaceChar) }
        elseif ($ch -eq $script:VisSpaceChar) { [void]$sb.Append('%B7') }
        elseif ($ch -eq '#') { [void]$sb.Append('%23') }
        elseif ($ch -eq $script:RowSepChar) { [void]$sb.Append('%A4') }
        elseif ($ch -eq '$') { [void]$sb.Append('%24') }
        elseif ($ch -eq '!') { [void]$sb.Append('%21') }
        elseif ($code -eq 0x0D) { [void]$sb.Append('%0D') }
        elseif ($code -eq 0x0A) { [void]$sb.Append('%0A') }
        elseif ($code -eq 0x09) { [void]$sb.Append('%09') }
        elseif ($code -eq 0x1E) { [void]$sb.Append('%1E') }
        elseif ($code -le 0x1F -or $code -eq 0x7F) { [void]$sb.Append(('%{0:X2}' -f $code)) }
        else { [void]$sb.Append($ch) }
    }
    return $sb.ToString()
}

function Get-PendingUtf8Len {
    param([System.Collections.Generic.List[byte]]$Buf)
    $n = $Buf.Count
    for ($back = 0; $back -lt 3 -and $back -lt $n; $back++) {
        $b = [int]$Buf[$n - 1 - $back]
        if (($b -band 0xC0) -ne 0x80) {
            $exp = if ($b -ge 0xC2 -and $b -le 0xDF) { 2 } elseif ($b -ge 0xE0 -and $b -le 0xEF) { 3 } elseif ($b -ge 0xF0 -and $b -le 0xF4) { 4 } else { 0 }
            if ($exp -eq 0) { return 0 }
            $have = $back + 1
            return $(if ($have -lt $exp) { $exp - $have } else { 0 })
        }
    }
    return 0
}

function Invoke-FlushUtf8 {
    param([System.Collections.Generic.List[byte]]$Buf, [System.Text.StringBuilder]$Sb, [bool]$Strict)
    if ($Buf.Count -eq 0) { return }
    $arr = $Buf.ToArray(); $Buf.Clear()
    if ($Strict) {
        try { [void]$Sb.Append($script:StrictUtf8.GetString($arr)) }
        catch { throw "ShitDecodeError: invalid UTF-8 escape sequence: $($_.Exception.Message)" }
    } else { [void]$Sb.Append($script:LenientUtf8.GetString($arr)) }
}

function Test-HexByte { param([byte]$B); return (($B -ge 0x30 -and $B -le 0x39) -or ($B -ge 0x41 -and $B -le 0x46) -or ($B -ge 0x61 -and $B -le 0x66)) }
function Get-HexVal { param([byte]$B); if ($B -le 0x39) { return [int]($B - 0x30) }; if ($B -le 0x46) { return [int]($B - 0x41 + 10) }; return [int]($B - 0x61 + 10) }

function ConvertFrom-ShitCellBytes {
    param([Parameter(Mandatory)][AllowEmptyCollection()][byte[]]$Raw, [bool]$Strict = $true)
    if ($Strict -and $Raw.Length -gt 0) {
        try { $null = $script:StrictUtf8.GetCharCount($Raw) } catch { throw 'ShitDecodeError: invalid UTF-8 in cell' }
    }
    $sb = [System.Text.StringBuilder]::new($Raw.Length)
    $buf = [System.Collections.Generic.List[byte]]::new()
    $i = 0; $n = $Raw.Length
    while ($i -lt $n) {
        $b = [int]$Raw[$i]
        if ($b -eq 0xC2 -and ($i + 1) -lt $n -and ([int]$Raw[$i + 1]) -eq 0xB7) {
            Invoke-FlushUtf8 -Buf $buf -Sb $sb -Strict $Strict; [void]$sb.Append(' '); $i += 2; continue
        }
        if ($b -eq 0x25) {
            if (($i + 2) -lt $n -and (Test-HexByte $Raw[$i + 1]) -and (Test-HexByte $Raw[$i + 2])) {
                $val = ((Get-HexVal $Raw[$i + 1]) -shl 4) -bor (Get-HexVal $Raw[$i + 2])
                if ((Get-PendingUtf8Len -Buf $buf) -gt 0 -and $val -ge 0x80 -and $val -le 0xBF) { $buf.Add([byte]$val) }
                elseif ($val -eq 0xB7) { Invoke-FlushUtf8 -Buf $buf -Sb $sb -Strict $Strict; [void]$sb.Append($script:VisSpaceChar) }
                elseif ($val -eq 0xA4) { Invoke-FlushUtf8 -Buf $buf -Sb $sb -Strict $Strict; [void]$sb.Append($script:RowSepChar) }
                else { $buf.Add([byte]$val) }
                $i += 3; continue
            }
            if ($Strict) { throw 'ShitDecodeError: malformed percent escape' }
            $buf.Add([byte]$b); $i++; continue
        }
        if ($Strict -and ($b -eq 0x20 -or $b -le 0x1F -or $b -eq 0x7F -or $b -eq 0x21 -or $b -eq 0x24)) {
            throw ('ShitDecodeError: forbidden raw byte 0x{0:X2} in cell' -f $b)
        }
        $buf.Add([byte]$b); $i++
    }
    Invoke-FlushUtf8 -Buf $buf -Sb $sb -Strict $Strict
    return $sb.ToString()
}

function ConvertFrom-ShitCell {
    [CmdletBinding()]
    param([Parameter(Mandatory)][AllowEmptyString()][string]$Wire, [bool]$Strict = $true)
    return ConvertFrom-ShitCellBytes -Raw ($script:StrictUtf8.GetBytes($Wire)) -Strict $Strict
}

function ConvertTo-ShitOpaqueCell {
    [CmdletBinding()]
    param([AllowEmptyString()][string]$Payload, [byte[]]$PayloadBytes)
    $clean = if ($PSBoundParameters.ContainsKey('PayloadBytes') -and $null -ne $PayloadBytes) { ConvertTo-CleanShitBytes -Bytes $PayloadBytes } else { ConvertTo-CleanShitBytes -Text $Payload }
    return ('@{0}!{1}' -f $clean.Length, $script:StrictUtf8.GetString($clean))
}

function ConvertTo-ShitFrame {
    [CmdletBinding()]
    param([Parameter(Mandatory)][string]$Path, [AllowEmptyString()][string]$Payload = '', [byte[]]$PayloadBytes, [switch]$UseRecordSeparator, [switch]$AsBytes)
    if ([string]::IsNullOrEmpty($Path)) { throw 'ShitFramingError: empty frame path' }
    for ($i = 0; $i -lt $Path.Length; $i++) {
        $c = $Path[$i]; $code = [int]$c
        if ($c -eq '#' -or $c -eq '!' -or $c -eq '$' -or $c -eq $script:RowSepChar -or $c -eq $script:RowSepRsChar -or $c -eq ' ' -or $code -le 0x1F -or $code -eq 0x7F) {
            throw "ShitFramingError: invalid character in frame path: $Path"
        }
    }
    $body = if ($PSBoundParameters.ContainsKey('PayloadBytes') -and $null -ne $PayloadBytes) { ConvertTo-CleanShitBytes -Bytes $PayloadBytes } else { ConvertTo-CleanShitBytes -Text $Payload }
    $hdr = $script:StrictUtf8.GetBytes(('${0}#{1}!' -f $Path, $body.Length))
    [byte[]]$term = if ($UseRecordSeparator) { [byte[]]@(0x1E) } else { [byte[]]@(0xC2, 0xA4) }
    $out = [byte[]]::new($hdr.Length + $body.Length + $term.Length)
    [System.Buffer]::BlockCopy($hdr, 0, $out, 0, $hdr.Length)
    if ($body.Length -gt 0) { [System.Buffer]::BlockCopy($body, 0, $out, $hdr.Length, $body.Length) }
    [System.Buffer]::BlockCopy($term, 0, $out, $hdr.Length + $body.Length, $term.Length)
    if ($AsBytes) { return ,$out }
    return $script:StrictUtf8.GetString($out)
}

function ConvertFrom-ShitFrame {
    [CmdletBinding()]
    param([string]$FrameText, [byte[]]$FrameBytes, [int]$MaxFrameBytes = 16777216, [bool]$RequireEof = $true)
    $buf = if ($PSBoundParameters.ContainsKey('FrameBytes') -and $null -ne $FrameBytes) { ConvertTo-CleanShitBytes -Bytes $FrameBytes } elseif ($null -ne $FrameText) { ConvertTo-CleanShitBytes -Text $FrameText } else { throw 'ShitFramingError: provide -FrameText or -FrameBytes' }
    $n = $buf.Length
    if ($n -lt 5 -or $buf[0] -ne 0x24) { throw 'ShitFramingError: frame must start with "$"' }
    $hIdx = [System.Array]::IndexOf($buf, [byte]0x23, 1)
    if ($hIdx -le 1) { throw 'ShitFramingError: missing frame path' }
    for ($i = 1; $i -lt $hIdx; $i++) {
        $b = [int]$buf[$i]
        if ($b -le 0x20 -or $b -eq 0x21 -or $b -eq 0x23 -or $b -eq 0x24 -or $b -eq 0x7F) { throw 'ShitFramingError: invalid path byte' }
    }
    $path = $script:StrictUtf8.GetString($buf, 1, $hIdx - 1)
    $bIdx = [System.Array]::IndexOf($buf, [byte]0x21, $hIdx + 1)
    if ($bIdx -le ($hIdx + 1)) { throw 'ShitFramingError: missing frame size' }
    for ($i = $hIdx + 1; $i -lt $bIdx; $i++) { if ($buf[$i] -lt 0x30 -or $buf[$i] -gt 0x39) { throw 'ShitFramingError: non-digit size' } }
    $size = [int]::Parse([System.Text.Encoding]::ASCII.GetString($buf, $hIdx + 1, $bIdx - $hIdx - 1), [System.Globalization.CultureInfo]::InvariantCulture)
    if ($size -gt $MaxFrameBytes) { throw "ShitFramingError: size $size exceeds cap $MaxFrameBytes" }
    $bStart = $bIdx + 1; $bEnd = $bStart + $size
    if ($bEnd -ge $n) { throw 'ShitFramingError: truncated body or missing terminator' }
    $pBytes = Get-ByteSlice -Buffer $buf -Offset $bStart -Length $size
    $payload = $script:StrictUtf8.GetString($pBytes)
    $pos = $bEnd; $usedRs = $false
    if ($buf[$pos] -eq 0x1E) { $usedRs = $true; $pos += 1 }
    elseif (($pos + 1) -lt $n -and $buf[$pos] -eq 0xC2 -and $buf[$pos + 1] -eq 0xA4) { $pos += 2 }
    else { throw 'ShitFramingError: missing single row terminator' }
    if ($pos -lt $n -and $buf[$pos] -eq 0x21) { $pos += 1 }
    if ($RequireEof -and $pos -ne $n) { throw 'ShitFramingError: trailing bytes or double terminator' }
    return [pscustomobject]@{ Path = $path; Size = $size; Payload = $payload; PayloadBytes = $pBytes; UsedRs = $usedRs }
}

function Get-RowSepLenAt {
    param([byte[]]$Buf, [int]$Pos, [int]$End)
    if ($Pos -lt $End -and $Buf[$Pos] -eq 0x1E) { return 1 }
    if (($Pos + 1) -lt $End -and $Buf[$Pos] -eq 0xC2 -and $Buf[$Pos + 1] -eq 0xA4) { return 2 }
    return 0
}

function ConvertFrom-DirectiveIdent {
    param([byte[]]$Bytes, [bool]$Strict)
    $s = $script:StrictUtf8.GetString($Bytes)
    if ($Strict -and $s -notmatch '^[A-Za-z0-9_.\-/]+$') { throw "ShitDecodeError: invalid directive ident: $s" }
    return $s
}

function Invoke-ParseRegion {
    param([byte[]]$Buf, [int]$Start, [int]$End, [hashtable]$State, [bool]$Strict, [int]$MaxFrameBytes, [int]$MaxDepth, [System.Collections.Generic.HashSet[string]]$SupportedExts)
    $pos = $Start
    while ($pos -lt $End) {
        $emptySep = Get-RowSepLenAt -Buf $Buf -Pos $pos -End $End
        if ($emptySep -gt 0) {
            $rs = ($emptySep -eq 1); if ($rs) { $State.UsedRs = $true }
            $State.Rows.Add([pscustomobject]@{ Depth = 0; Cells = [System.Collections.Generic.List[object]]::new(); UsedRs = $rs })
            $pos += $emptySep
            if ($pos -lt $End -and $Buf[$pos] -eq 0x21) { return [pscustomobject]@{ NextPos = ($pos + 1); ClosedInline = $true } }
            continue
        }
        $leading = 0
        while ($pos -lt $End -and $Buf[$pos] -eq 0x23) {
            $leading++; if ($leading -gt $MaxDepth) { throw "ShitFramingError: depth exceeds $MaxDepth" }; $pos++
        }
        $rawCells = [System.Collections.Generic.List[object]]::new()
        $rowUsedRs = $false; $rowDone = $false
        $sepAtH = Get-RowSepLenAt -Buf $Buf -Pos $pos -End $End
        if ($sepAtH -gt 0) {
            $rowUsedRs = ($sepAtH -eq 1); if ($rowUsedRs) { $State.UsedRs = $true }
            $pos += $sepAtH; $rawCells.Add([pscustomobject]@{ IsOpaque = $false; Offset = 0; Length = 0 }); $rowDone = $true
        }
        while (-not $rowDone) {
            if ($pos -ge $End) { throw 'ShitFramingError: unterminated row' }
            $isOp = $false
            if ($Buf[$pos] -eq 0x40) {
                $dPos = $pos + 1
                while ($dPos -lt $End -and $Buf[$dPos] -ge 0x30 -and $Buf[$dPos] -le 0x39) { $dPos++ }
                if ($dPos -gt ($pos + 1) -and $dPos -lt $End -and $Buf[$dPos] -eq 0x21) {
                    $opLen = [int]::Parse([System.Text.Encoding]::ASCII.GetString($Buf, $pos + 1, $dPos - $pos - 1), [System.Globalization.CultureInfo]::InvariantCulture)
                    if ($opLen -gt $MaxFrameBytes) { throw "ShitFramingError: opaque length $opLen exceeds cap" }
                    $pStart = $dPos + 1; $pEnd = $pStart + $opLen
                    if ($pEnd -gt $End) { throw 'ShitFramingError: truncated @<BYTES>! cell' }
                    $null = $script:StrictUtf8.GetCharCount((Get-ByteSlice -Buffer $Buf -Offset $pStart -Length $opLen))
                    $rawCells.Add([pscustomobject]@{ IsOpaque = $true; Offset = $pStart; Length = $opLen })
                    $isOp = $true; $pos = $pEnd
                    if ($pos -ge $End) { throw 'ShitFramingError: missing delimiter after @<BYTES>!' }
                    if ($Buf[$pos] -eq 0x23) {
                        $pos++; $sepT = Get-RowSepLenAt -Buf $Buf -Pos $pos -End $End
                        if ($sepT -gt 0) { $rawCells.Add([pscustomobject]@{ IsOpaque = $false; Offset = 0; Length = 0 }); $rowUsedRs = ($sepT -eq 1); if ($rowUsedRs) { $State.UsedRs = $true }; $pos += $sepT; $rowDone = $true }
                    } else {
                        $sepA = Get-RowSepLenAt -Buf $Buf -Pos $pos -End $End
                        if ($sepA -gt 0) { $rowUsedRs = ($sepA -eq 1); if ($rowUsedRs) { $State.UsedRs = $true }; $pos += $sepA; $rowDone = $true }
                        else { throw 'ShitFramingError: invalid byte after @<BYTES>!' }
                    }
                }
            }
            if (-not $isOp -and ($pos + 1) -lt $End -and $Buf[$pos] -eq 0x24 -and $Buf[$pos + 1] -eq 0x21) { $aStart = $pos; $pos += 2; while ($pos -lt $End) { if ($Buf[$pos] -eq 0x23 -and ($pos + 1) -lt $End -and $Buf[$pos + 1] -eq 0x21) { $pos += 2; $rawCells.Add([pscustomobject]@{ IsOpaque = $false; IsAddr = $true; Offset = $aStart; Length = ($pos - $aStart) }); $isOp = $true; if ($pos -ge $End) { throw 'ShitFramingError: unterminated row after #!' }; $sepA = Get-RowSepLenAt -Buf $Buf -Pos $pos -End $End; if ($sepA -gt 0) { $rowUsedRs = ($sepA -eq 1); if ($rowUsedRs) { $State.UsedRs = $true }; $pos += $sepA; $rowDone = $true }; break }; $sepE = Get-RowSepLenAt -Buf $Buf -Pos $pos -End $End; if ($sepE -gt 0) { $rawCells.Add([pscustomobject]@{ IsOpaque = $false; IsAddr = $true; Offset = $aStart; Length = ($pos - $aStart) }); $isOp = $true; $rowUsedRs = ($sepE -eq 1); if ($rowUsedRs) { $State.UsedRs = $true }; $pos += $sepE; $rowDone = $true; break }; $pos++ }; if (-not $isOp) { throw 'ShitFramingError: unterminated $! address span' } }
            if (-not $isOp) {
                $cStart = $pos
                while ($true) {
                    if ($pos -ge $End) { throw 'ShitFramingError: unterminated row' }
                    if ($Buf[$pos] -eq 0x23) {
                        $rawCells.Add([pscustomobject]@{ IsOpaque = $false; Offset = $cStart; Length = ($pos - $cStart) }); $pos++
                        $sepT = Get-RowSepLenAt -Buf $Buf -Pos $pos -End $End
                        if ($sepT -gt 0) { $rawCells.Add([pscustomobject]@{ IsOpaque = $false; Offset = 0; Length = 0 }); $rowUsedRs = ($sepT -eq 1); if ($rowUsedRs) { $State.UsedRs = $true }; $pos += $sepT; $rowDone = $true }
                        break
                    }
                    $sepH = Get-RowSepLenAt -Buf $Buf -Pos $pos -End $End
                    if ($sepH -gt 0) {
                        $rawCells.Add([pscustomobject]@{ IsOpaque = $false; Offset = $cStart; Length = ($pos - $cStart) })
                        $rowUsedRs = ($sepH -eq 1); if ($rowUsedRs) { $State.UsedRs = $true }; $pos += $sepH; $rowDone = $true; break
                    }
                    $pos++
                }
            }
        }

        $isDir = $false
        $isAddrRow0 = ($rawCells.Count -gt 0 -and $rawCells[0].PSObject.Properties['IsAddr'] -and $rawCells[0].IsAddr)
        if ($leading -eq 0 -and $rawCells.Count -ge 2 -and -not $rawCells[0].IsOpaque -and -not $isAddrRow0 -and $rawCells[0].Length -gt 0 -and $Buf[$rawCells[0].Offset] -eq 0x24) {
            for ($i = 1; $i -lt $rawCells.Count; $i++) { if (-not $rawCells[$i].IsOpaque -and $rawCells[$i].Length -gt 0 -and $Buf[$rawCells[$i].Offset] -eq 0x21) { $isDir = $true; break } }
        }
        if ($isDir) {
            $ctx = [System.Collections.Generic.List[string]]::new()
            $vals = [System.Collections.Generic.List[string]]::new()
            $vToks = [System.Collections.Generic.List[object]]::new()
            $isSlugbang = ($rawCells[0].Length -eq 1 -and -not $rawCells[1].IsOpaque -and $rawCells[1].Length -gt 0 -and $Buf[$rawCells[1].Offset] -eq 0x21)
            if ($isSlugbang) {
                $verbBytes = Get-ByteSlice -Buffer $Buf -Offset ($rawCells[1].Offset + 1) -Length ($rawCells[1].Length - 1)
                $vStartIdx = 2
                if ($verbBytes.Length -eq 0) {
                    $root = '$#!'
                } else {
                    $verb = ConvertFrom-DirectiveIdent -Bytes $verbBytes -Strict $Strict
                    if ($verb -eq 'sym') {
                        $root = '$sym'
                        if ($rawCells.Count -ge 4) {
                            if ($rawCells[2].IsOpaque) { throw 'ShitDecodeError: opaque cell in directive context' }
                            $ctx.Add((ConvertFrom-DirectiveIdent -Bytes (Get-ByteSlice -Buffer $Buf -Offset $rawCells[2].Offset -Length $rawCells[2].Length) -Strict $Strict))
                            $vStartIdx = 3
                        }
                    } elseif ($verb -in @('tab', 'json', 'xml', 'kv', 'storm', 'raw')) {
                        $root = '$shit'
                        $ctx.Add('codec'); $ctx.Add($verb)
                    } elseif ($verb -in @('ver', 'boot', 'name', 'req')) {
                        $root = '$shit'
                        $ctx.Add($verb)
                    } elseif ($verb -in @('codec', 'wire', 'chk', 'delim', 'rule', 'ai')) {
                        $root = '$shit'
                        $ctx.Add($verb)
                        if ($rawCells.Count -ge 4) {
                            if ($rawCells[2].IsOpaque) { throw 'ShitDecodeError: opaque cell in directive context' }
                            $ctx.Add((ConvertFrom-DirectiveIdent -Bytes (Get-ByteSlice -Buffer $Buf -Offset $rawCells[2].Offset -Length $rawCells[2].Length) -Strict $Strict))
                            $vStartIdx = 3
                        }
                    } else {
                        $root = '$#!'
                        $ctx.Add($verb)
                    }
                }
                if ($vStartIdx -ge $rawCells.Count) {
                    $vals.Add(''); $vToks.Add([pscustomobject]@{ Value = ''; IsOpaque = $false; RawBytes = $null })
                } else {
                    for ($i = $vStartIdx; $i -lt $rawCells.Count; $i++) {
                        $rc = $rawCells[$i]; $sl = Get-ByteSlice -Buffer $Buf -Offset $rc.Offset -Length $rc.Length
                        if ($rc.IsOpaque) { $sv = $script:StrictUtf8.GetString($sl); $vals.Add($sv); $vToks.Add([pscustomobject]@{ Value = $sv; IsOpaque = $true; RawBytes = $sl }) }
                        elseif ($rc.PSObject.Properties['IsAddr'] -and $rc.IsAddr) { $sv = $script:StrictUtf8.GetString($sl); $vals.Add($sv); $vToks.Add([pscustomobject]@{ Value = $sv; IsOpaque = $false; RawBytes = $null }) }
                        else { $sv = ConvertFrom-ShitCellBytes -Raw $sl -Strict $Strict; $vals.Add($sv); $vToks.Add([pscustomobject]@{ Value = $sv; IsOpaque = $false; RawBytes = $null }) }
                    }
                }
            } else {
                $root = '$' + (ConvertFrom-DirectiveIdent -Bytes (Get-ByteSlice -Buffer $Buf -Offset ($rawCells[0].Offset + 1) -Length ($rawCells[0].Length - 1)) -Strict $Strict)
                $bIdx = -1
                for ($i = 1; $i -lt $rawCells.Count; $i++) {
                    $rc = $rawCells[$i]
                    if (-not $rc.IsOpaque -and $rc.Length -gt 0 -and $Buf[$rc.Offset] -eq 0x21) { $bIdx = $i; break }
                    if ($rc.IsOpaque) { throw 'ShitDecodeError: opaque cell in directive context' }
                    $ctx.Add((ConvertFrom-DirectiveIdent -Bytes (Get-ByteSlice -Buffer $Buf -Offset $rc.Offset -Length $rc.Length) -Strict $Strict))
                }
                $v0 = ConvertFrom-ShitCellBytes -Raw (Get-ByteSlice -Buffer $Buf -Offset ($rawCells[$bIdx].Offset + 1) -Length ($rawCells[$bIdx].Length - 1)) -Strict $Strict
                $vals.Add($v0); $vToks.Add([pscustomobject]@{ Value = $v0; IsOpaque = $false; RawBytes = $null })
                for ($i = $bIdx + 1; $i -lt $rawCells.Count; $i++) {
                    $rc = $rawCells[$i]; $sl = Get-ByteSlice -Buffer $Buf -Offset $rc.Offset -Length $rc.Length
                    if ($rc.IsOpaque) { $sv = $script:StrictUtf8.GetString($sl); $vals.Add($sv); $vToks.Add([pscustomobject]@{ Value = $sv; IsOpaque = $true; RawBytes = $sl }) }
                    elseif ($rc.PSObject.Properties['IsAddr'] -and $rc.IsAddr) { $sv = $script:StrictUtf8.GetString($sl); $vals.Add($sv); $vToks.Add([pscustomobject]@{ Value = $sv; IsOpaque = $false; RawBytes = $null }) }
                    else { $sv = ConvertFrom-ShitCellBytes -Raw $sl -Strict $Strict; $vals.Add($sv); $vToks.Add([pscustomobject]@{ Value = $sv; IsOpaque = $false; RawBytes = $null }) }
                }
            }
            $State.Directives.Add([pscustomobject]@{ Root = $root; Context = $ctx; Values = $vals; RawValues = $vToks; UsedRs = $rowUsedRs })
            if ($root -eq '$shit') {
                if ($ctx.Count -eq 1 -and $ctx[0] -eq 'ver' -and $vals.Count -gt 0) { $State.Version = $vals[0] }
                elseif ($ctx.Count -eq 2 -and $ctx[0] -eq 'codec' -and $vals.Count -gt 0) { $State.Codec = $ctx[1] }
                elseif ($ctx.Count -eq 1 -and $ctx[0] -eq 'req' -and $vals.Count -gt 0) {
                    foreach ($it in $vals) { if (-not $SupportedExts.Contains($it)) { throw "UnsupportedRequirementError: $it" } }
                }
                elseif ($ctx.Count -eq 2 -and $ctx[0] -eq 'chk' -and $vals.Count -gt 0) { $State.PendingChk = @($ctx[1].ToLowerInvariant(), $vals[0].ToLowerInvariant()) }
                elseif ($ctx.Count -eq 2 -and $ctx[0] -eq 'wire' -and $ctx[1] -eq 'bytes' -and $vals.Count -gt 0) {
                    if ($vals[0] -notmatch '^[0-9]+$') { throw 'ShitFramingError: invalid wire#bytes length' }
                    $bLen = [int]::Parse($vals[0], [System.Globalization.CultureInfo]::InvariantCulture)
                    if ($bLen -gt $MaxFrameBytes -or ($pos + $bLen) -gt $End) { throw 'ShitFramingError: invalid or truncated wire#bytes' }
                    if ($bLen -gt 0) {
                        $lb = $Buf[$pos + $bLen - 1]
                        if (-not ($lb -eq 0x1E -or ($bLen -ge 2 -and $Buf[$pos + $bLen - 2] -eq 0xC2 -and $lb -eq 0xA4))) { throw 'ShitFramingError: wire#bytes must end on U+00A4 or 0x1E' }
                    }
                    if ($null -ne $State.PendingChk) {
                        $algo = $State.PendingChk[0]; $expHex = $State.PendingChk[1]; $State.PendingChk = $null
                        if ($algo -eq 'sha256') {
                            $act = Get-Sha256Hex -Data (Get-ByteSlice -Buffer $Buf -Offset $pos -Length $bLen)
                            if ($act -ne $expHex) { throw "ShitFramingError: sha256 mismatch" }
                        }
                    }
                    $sub = Invoke-ParseRegion -Buf $Buf -Start $pos -End ($pos + $bLen) -State $State -Strict $Strict -MaxFrameBytes $MaxFrameBytes -MaxDepth $MaxDepth -SupportedExts $SupportedExts
                    $pos = $sub.NextPos
                    if ($sub.ClosedInline) { return [pscustomobject]@{ NextPos = $pos; ClosedInline = $true } }
                    if ($pos -lt $End -and $Buf[$pos] -eq 0x21) { return [pscustomobject]@{ NextPos = ($pos + 1); ClosedInline = $true } }
                    continue
                }
            } elseif ($root -eq '$sym' -and $ctx.Count -eq 1 -and $ctx[0] -match '^[0-9]+$' -and $vals.Count -gt 0) {
                $State.Symbols[[int]::Parse($ctx[0], [System.Globalization.CultureInfo]::InvariantCulture)] = $vals[0]
            }
            if ($pos -lt $End -and $Buf[$pos] -eq 0x21) { return [pscustomobject]@{ NextPos = ($pos + 1); ClosedInline = $true } }
        } else {
            $toks = [System.Collections.Generic.List[object]]::new(); $d = $leading
            if (($State.Codec -eq 'kv' -or $State.Codec -eq 'tab') -and $leading -gt 0) {
                for ($k = 0; $k -lt $leading; $k++) { $toks.Add([pscustomobject]@{ Value = ''; IsOpaque = $false; RawBytes = $null }) }
                $d = 0
            }
            for ($i = 0; $i -lt $rawCells.Count; $i++) {
                $rc = $rawCells[$i]; $sl = Get-ByteSlice -Buffer $Buf -Offset $rc.Offset -Length $rc.Length
                if ($rc.IsOpaque) { $toks.Add([pscustomobject]@{ Value = $script:StrictUtf8.GetString($sl); IsOpaque = $true; RawBytes = $sl }) }
                elseif ($rc.PSObject.Properties['IsAddr'] -and $rc.IsAddr) { $toks.Add([pscustomobject]@{ Value = $script:StrictUtf8.GetString($sl); IsOpaque = $false; RawBytes = $null }) }
                else {
                    if ($Strict -and $i -eq 0 -and $d -eq 0 -and $rc.Length -gt 0 -and $sl[0] -eq 0x24) { throw 'ShitDecodeError: unescaped leading $' }
                    $toks.Add([pscustomobject]@{ Value = (ConvertFrom-ShitCellBytes -Raw $sl -Strict $Strict); IsOpaque = $false; RawBytes = $null })
                }
            }
            $State.Rows.Add([pscustomobject]@{ Depth = $d; Cells = $toks; UsedRs = $rowUsedRs })
            if ($pos -lt $End -and $Buf[$pos] -eq 0x21) { return [pscustomobject]@{ NextPos = ($pos + 1); ClosedInline = $true } }
        }
    }
    return [pscustomobject]@{ NextPos = $pos; ClosedInline = $false }
}

function ConvertFrom-ShitStream {
    [CmdletBinding()]
    param([string]$Wire, [byte[]]$WireBytes, [bool]$Strict = $true, [int]$MaxFrameBytes = 16777216, [int]$MaxDepth = 128, [string]$InitialCodec = 'raw', [string[]]$SupportedExtensions)
    $buf = if ($PSBoundParameters.ContainsKey('WireBytes') -and $null -ne $WireBytes) { ConvertTo-CleanShitBytes -Bytes $WireBytes } elseif ($null -ne $Wire) { ConvertTo-CleanShitBytes -Text $Wire } else { throw 'ShitFramingError: provide -Wire or -WireBytes' }
    $exts = [System.Collections.Generic.HashSet[string]]::new($script:SupportedExtensions, [System.StringComparer]::Ordinal)
    if ($null -ne $SupportedExtensions) { foreach ($e in $SupportedExtensions) { [void]$exts.Add($e) } }
    $state = @{ Version = $script:Version; Codec = $InitialCodec; Directives = [System.Collections.Generic.List[object]]::new(); Rows = [System.Collections.Generic.List[object]]::new(); Symbols = [System.Collections.Generic.Dictionary[int, string]]::new(); UsedRs = $false; PendingChk = $null }
    $res = Invoke-ParseRegion -Buf $buf -Start 0 -End $buf.Length -State $state -Strict $Strict -MaxFrameBytes $MaxFrameBytes -MaxDepth $MaxDepth -SupportedExts $exts
    return [pscustomobject]@{ Version = $state.Version; Codec = $state.Codec; Directives = $state.Directives; Rows = $state.Rows; Symbols = $state.Symbols; ClosedInline = $res.ClosedInline; ConsumedBytes = $res.NextPos; UsedRs = $state.UsedRs }
}

function ConvertTo-ShitTree {
    [CmdletBinding()]
    param([string]$Wire, [byte[]]$WireBytes, [bool]$Strict = $true, [int]$MaxDepth = 128)
    $stream = if ($PSBoundParameters.ContainsKey('WireBytes') -and $null -ne $WireBytes) { ConvertFrom-ShitStream -WireBytes $WireBytes -Strict $Strict -MaxDepth $MaxDepth } else { ConvertFrom-ShitStream -Wire $Wire -Strict $Strict -MaxDepth $MaxDepth }
    $vRoot = [pscustomobject]@{ Depth = -1; Cells = [System.Collections.Generic.List[object]]::new(); Children = [System.Collections.Generic.List[object]]::new() }
    $stack = [System.Collections.Generic.List[object]]::new(); $stack.Add($vRoot)
    foreach ($row in $stream.Rows) {
        $d = $row.Depth
        if ($d -gt $MaxDepth -or $d -gt ($stack.Count - 1)) { throw "DepthJumpError: invalid depth $d" }
        while (($stack.Count - 1) -gt $d) { $stack.RemoveAt($stack.Count - 1) }
        $nd = [pscustomobject]@{ Depth = $d; Cells = $row.Cells; Children = [System.Collections.Generic.List[object]]::new() }
        $stack[$stack.Count - 1].Children.Add($nd); $stack.Add($nd)
    }
    return [pscustomobject]@{ Stream = $stream; Roots = $vRoot.Children }
}

function ConvertTo-ShitDirective {
    [CmdletBinding()]
    param([Parameter(Mandatory)][string]$Root, [string[]]$Context = @(), [AllowEmptyCollection()][object[]]$Values = @(), [switch]$UseRecordSeparator)
    $cr = if ($Root.StartsWith('$')) { $Root.Substring(1) } else { $Root }
    $parts = [System.Collections.Generic.List[string]]::new(); $parts.Add('$' + $cr)
    foreach ($c in $Context) { $parts.Add($c) }
    if ($null -eq $Values -or $Values.Count -eq 0) { $parts.Add('!') }
    else {
        $parts.Add('!' + (ConvertTo-ShitCell -Value ([string]$Values[0])))
        for ($i = 1; $i -lt $Values.Count; $i++) { $parts.Add((ConvertTo-ShitCell -Value ([string]$Values[$i]))) }
    }
    $sep = if ($UseRecordSeparator) { $script:RowSepRsStr } else { $script:RowSepStr }
    return ([string]::Join('#', $parts) + $sep)
}

function ConvertTo-ShitRow {
    [CmdletBinding()]
    param([int]$Depth = 0, [AllowEmptyCollection()][string[]]$Cells = @(), [switch]$UseRecordSeparator)
    $esc = [System.Collections.Generic.List[string]]::new($Cells.Count)
    foreach ($c in $Cells) { $esc.Add((ConvertTo-ShitCell -Value $c)) }
    $sep = if ($UseRecordSeparator) { $script:RowSepRsStr } else { $script:RowSepStr }
    return (([string]::new([char]'#', $Depth)) + [string]::Join('#', $esc) + $sep)
}

function ConvertTo-ShitFramedStream {
    [CmdletBinding()]
    param([string]$BodyWire, [byte[]]$BodyBytes, [bool]$IncludeVersion = $true, [switch]$UseRecordSeparator, [switch]$IncludeSha256, [switch]$AsBytes)
    $raw = if ($PSBoundParameters.ContainsKey('BodyBytes') -and $null -ne $BodyBytes) { ConvertTo-CleanShitBytes -Bytes $BodyBytes } else { ConvertTo-CleanShitBytes -Text $BodyWire }
    $chunks = [System.Collections.Generic.List[byte[]]]::new()
    if ($IncludeVersion) { $chunks.Add($script:StrictUtf8.GetBytes((ConvertTo-ShitDirective -Root 'shit' -Context @('ver') -Values @($script:Version) -UseRecordSeparator:$UseRecordSeparator))) }
    if ($UseRecordSeparator) { $chunks.Add($script:StrictUtf8.GetBytes((ConvertTo-ShitDirective -Root 'shit' -Context @('wire', 'alias') -Values @('0x1E') -UseRecordSeparator))) }
    if ($IncludeSha256) { $chunks.Add($script:StrictUtf8.GetBytes((ConvertTo-ShitDirective -Root 'shit' -Context @('chk', 'sha256') -Values @((Get-Sha256Hex -Data $raw)) -UseRecordSeparator:$UseRecordSeparator))) }
    $chunks.Add($script:StrictUtf8.GetBytes((ConvertTo-ShitDirective -Root 'shit' -Context @('wire', 'bytes') -Values @([string]$raw.Length) -UseRecordSeparator:$UseRecordSeparator)))
    $chunks.Add($raw)
    $tot = 0; foreach ($c in $chunks) { $tot += $c.Length }
    $out = [byte[]]::new($tot); $off = 0
    foreach ($c in $chunks) { if ($c.Length -gt 0) { [System.Buffer]::BlockCopy($c, 0, $out, $off, $c.Length); $off += $c.Length } }
    if ($AsBytes) { return ,$out }
    return $script:StrictUtf8.GetString($out)
}

function ConvertTo-ShitKv {
    [CmdletBinding()]
    param([Parameter(Mandatory)]$Pairs, [bool]$IncludeHeader = $true, [switch]$UseRecordSeparator)
    $sb = [System.Text.StringBuilder]::new()
    if ($IncludeHeader) {
        [void]$sb.Append((ConvertTo-ShitDirective -Root 'shit' -Context @('ver') -Values @($script:Version) -UseRecordSeparator:$UseRecordSeparator))
        [void]$sb.Append((ConvertTo-ShitDirective -Root 'shit' -Context @('codec', 'kv') -Values @($script:Version) -UseRecordSeparator:$UseRecordSeparator))
    }
    if ($Pairs -is [System.Collections.IDictionary]) {
        foreach ($e in $Pairs.GetEnumerator()) { [void]$sb.Append((ConvertTo-ShitRow -Cells @([string]$e.Key, [string]$e.Value) -UseRecordSeparator:$UseRecordSeparator)) }
    } else {
        foreach ($it in $Pairs) {
            if ($it -is [System.Collections.IList]) { [void]$sb.Append((ConvertTo-ShitRow -Cells @([string]$it[0], [string]$it[1]) -UseRecordSeparator:$UseRecordSeparator)) }
            else { [void]$sb.Append((ConvertTo-ShitRow -Cells @([string]$it.Key, [string]$it.Value) -UseRecordSeparator:$UseRecordSeparator)) }
        }
    }
    return $sb.ToString()
}

function ConvertFrom-ShitKv {
    [CmdletBinding()]
    param([string]$Wire, [byte[]]$WireBytes, [bool]$Strict = $true)
    $res = if ($PSBoundParameters.ContainsKey('WireBytes') -and $null -ne $WireBytes) { ConvertFrom-ShitStream -WireBytes $WireBytes -Strict $Strict -InitialCodec 'kv' } else { ConvertFrom-ShitStream -Wire $Wire -Strict $Strict -InitialCodec 'kv' }
    $list = [System.Collections.Generic.List[object]]::new()
    foreach ($row in $res.Rows) {
        if ($row.Cells.Count -eq 0) { continue }
        if ($row.Cells.Count -ne 2) { throw "ShitDecodeError: kv row expected 2 cells" }
        $list.Add([pscustomobject]@{ Key = $row.Cells[0].Value; Value = $row.Cells[1].Value })
    }
    return ,$list
}

function ConvertTo-ShitTab {
    [CmdletBinding()]
    param([Parameter(Mandatory)][string[]]$Columns, [Parameter(Mandatory)][AllowEmptyCollection()][object[]]$Rows, [bool]$IncludeHeader = $true, [switch]$UseRecordSeparator)
    $sb = [System.Text.StringBuilder]::new()
    if ($IncludeHeader) {
        [void]$sb.Append((ConvertTo-ShitDirective -Root 'shit' -Context @('ver') -Values @($script:Version) -UseRecordSeparator:$UseRecordSeparator))
        [void]$sb.Append((ConvertTo-ShitDirective -Root 'shit' -Context @('codec', 'tab') -Values @($script:Version) -UseRecordSeparator:$UseRecordSeparator))
    }
    [void]$sb.Append((ConvertTo-ShitRow -Cells $Columns -UseRecordSeparator:$UseRecordSeparator))
    foreach ($r in $Rows) {
        $arr = @($r | ForEach-Object { [string]$_ })
        if ($arr.Count -ne $Columns.Count) { throw 'ShitDecodeError: tabular row width mismatch' }
        [void]$sb.Append((ConvertTo-ShitRow -Cells $arr -UseRecordSeparator:$UseRecordSeparator))
    }
    return $sb.ToString()
}

function ConvertFrom-ShitTab {
    [CmdletBinding()]
    param([string]$Wire, [byte[]]$WireBytes, [bool]$Strict = $true)
    $res = if ($PSBoundParameters.ContainsKey('WireBytes') -and $null -ne $WireBytes) { ConvertFrom-ShitStream -WireBytes $WireBytes -Strict $Strict -InitialCodec 'tab' } else { ConvertFrom-ShitStream -Wire $Wire -Strict $Strict -InitialCodec 'tab' }
    $ne = [System.Collections.Generic.List[object]]::new()
    foreach ($r in $res.Rows) { if ($r.Cells.Count -gt 0) { $ne.Add($r) } }
    if ($ne.Count -eq 0) { return [pscustomobject]@{ Columns = [System.Collections.Generic.List[string]]::new(); Rows = [System.Collections.Generic.List[object]]::new() } }
    $cols = [System.Collections.Generic.List[string]]::new(); foreach ($c in $ne[0].Cells) { $cols.Add($c.Value) }
    $rowsOut = [System.Collections.Generic.List[object]]::new()
    for ($i = 1; $i -lt $ne.Count; $i++) {
        if ($ne[$i].Cells.Count -ne $cols.Count) { throw 'ShitDecodeError: tabular row width mismatch' }
        $vals = [System.Collections.Generic.List[string]]::new($cols.Count); foreach ($c in $ne[$i].Cells) { $vals.Add($c.Value) }
        $rowsOut.Add($vals)
    }
    return [pscustomobject]@{ Columns = $cols; Rows = $rowsOut }
}

function Parse-JsonAstInternal {
    param([Parameter(Mandatory)][string]$Text)
    $n = $Text.Length; $st = @{ Pos = 0 }
    $numRe = [regex]::new('\G-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?')
    $skipWs = { while ($st.Pos -lt $n -and ($Text[$st.Pos] -eq ' ' -or $Text[$st.Pos] -eq "`t" -or $Text[$st.Pos] -eq "`r" -or $Text[$st.Pos] -eq "`n")) { $st.Pos++ } }
    $parseStr = {
        if ($st.Pos -ge $n -or $Text[$st.Pos] -ne '"') { throw 'ShitDecodeError: expected JSON string' }
        $st.Pos++; $sb = [System.Text.StringBuilder]::new()
        while ($st.Pos -lt $n) {
            $ch = $Text[$st.Pos]
            if ($ch -eq '"') { $st.Pos++; return $sb.ToString() }
            if ($ch -eq '\') {
                $st.Pos++; $esc = $Text[$st.Pos]; $st.Pos++
                if ($esc -eq '"' -or $esc -eq '\' -or $esc -eq '/') { [void]$sb.Append($esc) }
                elseif ($esc -eq 'b') { [void]$sb.Append([char]0x08) }
                elseif ($esc -eq 'f') { [void]$sb.Append([char]0x0C) }
                elseif ($esc -eq 'n') { [void]$sb.Append([char]0x0A) }
                elseif ($esc -eq 'r') { [void]$sb.Append([char]0x0D) }
                elseif ($esc -eq 't') { [void]$sb.Append([char]0x09) }
                elseif ($esc -eq 'u') { [void]$sb.Append([char][int]::Parse($Text.Substring($st.Pos, 4), [System.Globalization.NumberStyles]::HexNumber, [System.Globalization.CultureInfo]::InvariantCulture)); $st.Pos += 4 }
                else { throw "ShitDecodeError: invalid JSON escape \$esc" }
            } else { [void]$sb.Append($ch); $st.Pos++ }
        }
        throw 'ShitDecodeError: unterminated JSON string'
    }
    $parseVal = $null
    $parseVal = {
        & $skipWs; if ($st.Pos -ge $n) { throw 'ShitDecodeError: unexpected end of JSON' }
        $ch = $Text[$st.Pos]
        if ($ch -eq '"') { return [pscustomobject]@{ Kind = 's'; Value = (& $parseStr) } }
        if ($ch -eq '{') {
            $st.Pos++; & $skipWs; $items = [System.Collections.Generic.List[object]]::new()
            if ($st.Pos -lt $n -and $Text[$st.Pos] -eq '}') { $st.Pos++; return [pscustomobject]@{ Kind = 'o'; Value = $items } }
            while ($true) {
                & $skipWs; $k = & $parseStr; & $skipWs
                if ($st.Pos -ge $n -or $Text[$st.Pos] -ne ':') { throw 'ShitDecodeError: expected ":"' }
                $st.Pos++; $items.Add([pscustomobject]@{ Key = $k; Val = (& $parseVal) }); & $skipWs
                if ($st.Pos -lt $n -and $Text[$st.Pos] -eq ',') { $st.Pos++; continue }
                if ($st.Pos -lt $n -and $Text[$st.Pos] -eq '}') { $st.Pos++; return [pscustomobject]@{ Kind = 'o'; Value = $items } }
                throw 'ShitDecodeError: expected "," or "}"'
            }
        }
        if ($ch -eq '[') {
            $st.Pos++; & $skipWs; $els = [System.Collections.Generic.List[object]]::new()
            if ($st.Pos -lt $n -and $Text[$st.Pos] -eq ']') { $st.Pos++; return [pscustomobject]@{ Kind = 'a'; Value = $els } }
            while ($true) {
                $els.Add((& $parseVal)); & $skipWs
                if ($st.Pos -lt $n -and $Text[$st.Pos] -eq ',') { $st.Pos++; continue }
                if ($st.Pos -lt $n -and $Text[$st.Pos] -eq ']') { $st.Pos++; return [pscustomobject]@{ Kind = 'a'; Value = $els } }
                throw 'ShitDecodeError: expected "," or "]"'
            }
        }
        if (($st.Pos + 4) -le $n -and $Text.Substring($st.Pos, 4) -ceq 'true') { $st.Pos += 4; return [pscustomobject]@{ Kind = 'b'; Value = '1' } }
        if (($st.Pos + 5) -le $n -and $Text.Substring($st.Pos, 5) -ceq 'false') { $st.Pos += 5; return [pscustomobject]@{ Kind = 'b'; Value = '0' } }
        if (($st.Pos + 4) -le $n -and $Text.Substring($st.Pos, 4) -ceq 'null') { $st.Pos += 4; return [pscustomobject]@{ Kind = '0'; Value = '' } }
        $m = $numRe.Match($Text, $st.Pos)
        if ($m.Success) { $st.Pos += $m.Length; return [pscustomobject]@{ Kind = 'n'; Value = $m.Value } }
        throw "ShitDecodeError: invalid JSON token at $($st.Pos)"
    }
    $ast = & $parseVal; & $skipWs
    if ($st.Pos -ne $n) { throw 'ShitDecodeError: trailing JSON data' }
    return $ast
}

function Format-JsonStringLiteral {
    param([AllowEmptyString()][string]$Value)
    $sb = [System.Text.StringBuilder]::new($Value.Length + 4); [void]$sb.Append('"')
    for ($i = 0; $i -lt $Value.Length; $i++) {
        $ch = $Value[$i]; $c = [int]$ch
        if ($ch -eq '"') { [void]$sb.Append('\"') } elseif ($ch -eq '\') { [void]$sb.Append('\\') }
        elseif ($c -eq 0x08) { [void]$sb.Append('\b') } elseif ($c -eq 0x0C) { [void]$sb.Append('\f') }
        elseif ($c -eq 0x0A) { [void]$sb.Append('\n') } elseif ($c -eq 0x0D) { [void]$sb.Append('\r') }
        elseif ($c -eq 0x09) { [void]$sb.Append('\t') } elseif ($c -lt 0x20) { [void]$sb.Append(('\u{0:X4}' -f $c)) }
        else { [void]$sb.Append($ch) }
    }
    [void]$sb.Append('"'); return $sb.ToString()
}

function ConvertTo-ShitJson {
    [CmdletBinding()]
    param([Parameter(Mandatory)][string]$JsonText, [bool]$IncludeHeader = $true, [switch]$UseRecordSeparator)
    $ast = Parse-JsonAstInternal -Text $JsonText
    $sep = if ($UseRecordSeparator) { $script:RowSepRsStr } else { $script:RowSepStr }
    $sb = [System.Text.StringBuilder]::new()
    if ($IncludeHeader) {
        [void]$sb.Append((ConvertTo-ShitDirective -Root 'shit' -Context @('ver') -Values @($script:Version) -UseRecordSeparator:$UseRecordSeparator))
        [void]$sb.Append((ConvertTo-ShitDirective -Root 'shit' -Context @('codec', 'json') -Values @($script:Version) -UseRecordSeparator:$UseRecordSeparator))
    }
    $emit = $null
    $emit = {
        param($nd, [int]$depth, $key)
        if ($depth -gt 0) { [void]$sb.Append([char]'#', $depth) }
        if ($null -ne $key) {
            if ($key -eq '') { [void]$sb.Append('@0!').Append('#') }
            else { [void]$sb.Append((ConvertTo-ShitCell -Value $key)).Append('#') }
        }
        if ($nd.Kind -eq 'o') { [void]$sb.Append('o:').Append($sep); foreach ($m in $nd.Value) { & $emit $m.Val ($depth + 1) $m.Key } }
        elseif ($nd.Kind -eq 'a') { [void]$sb.Append('a:').Append($sep); foreach ($el in $nd.Value) { & $emit $el ($depth + 1) $null } }
        elseif ($nd.Kind -eq 's') { [void]$sb.Append('s:').Append((ConvertTo-ShitCell -Value $nd.Value)).Append($sep) }
        elseif ($nd.Kind -eq 'n') { [void]$sb.Append('n:').Append($nd.Value).Append($sep) }
        elseif ($nd.Kind -eq 'b') { [void]$sb.Append('b:').Append($nd.Value).Append($sep) }
        else { [void]$sb.Append('0:').Append($sep) }
    }
    & $emit $ast 0 $null
    return $sb.ToString()
}

function ConvertFrom-ShitJson {
    [CmdletBinding()]
    param([string]$Wire, [byte[]]$WireBytes, [bool]$Strict = $true)
    $tree = if ($PSBoundParameters.ContainsKey('WireBytes') -and $null -ne $WireBytes) { ConvertTo-ShitTree -WireBytes $WireBytes -Strict $Strict } else { ConvertTo-ShitTree -Wire $Wire -Strict $Strict }
    if ($tree.Roots.Count -ne 1) { throw 'ShitDecodeError: json profile expects 1 root' }
    $sb = [System.Text.StringBuilder]::new()
    $writeNode = $null
    $writeNode = {
        param($tn, [bool]$expectKey)
        $cell = if ($expectKey) { if ($tn.Cells.Count -ne 2) { throw 'ShitDecodeError: expected key#val' }; [void]$sb.Append((Format-JsonStringLiteral -Value $tn.Cells[0].Value)).Append(':'); $tn.Cells[1].Value } else { if ($tn.Cells.Count -ne 1) { throw 'ShitDecodeError: expected 1 cell' }; $tn.Cells[0].Value }
        if ($cell.Length -lt 2 -or $cell[1] -ne ':') { throw "ShitDecodeError: bad JSON tag: $cell" }
        $tag = $cell.Substring(0, 1); $body = $cell.Substring(2)
        if ($tag -eq 'o') { [void]$sb.Append('{'); for ($i = 0; $i -lt $tn.Children.Count; $i++) { if ($i -gt 0) { [void]$sb.Append(',') }; & $writeNode $tn.Children[$i] $true }; [void]$sb.Append('}') }
        elseif ($tag -eq 'a') { [void]$sb.Append('['); for ($i = 0; $i -lt $tn.Children.Count; $i++) { if ($i -gt 0) { [void]$sb.Append(',') }; & $writeNode $tn.Children[$i] $false }; [void]$sb.Append(']') }
        elseif ($tag -eq 's') { [void]$sb.Append((Format-JsonStringLiteral -Value $body)) }
        elseif ($tag -eq 'n') { [void]$sb.Append($body) }
        elseif ($tag -eq 'b') { [void]$sb.Append($(if ($body -eq '1') { 'true' } else { 'false' })) }
        elseif ($tag -eq '0') { [void]$sb.Append('null') }
        else { throw "ShitDecodeError: unknown tag $tag" }
    }
    & $writeNode $tree.Roots[0] $false
    return $sb.ToString()
}

function Invoke-XmlUnescape {
    param([AllowEmptyString()][string]$Text)
    return [regex]::Replace($Text, '&(amp|lt|gt|quot|apos|#x[0-9A-Fa-f]+|#[0-9]+);', {
        param($m); $e = $m.Groups[1].Value
        if ($e -eq 'amp') { return '&' }; if ($e -eq 'lt') { return '<' }; if ($e -eq 'gt') { return '>' }; if ($e -eq 'quot') { return '"' }; if ($e -eq 'apos') { return "'" }
        if ($e.StartsWith('#x')) { return [char]::ConvertFromUtf32([int]::Parse($e.Substring(2), [System.Globalization.NumberStyles]::HexNumber, [System.Globalization.CultureInfo]::InvariantCulture)) }
        return [char]::ConvertFromUtf32([int]::Parse($e.Substring(1), [System.Globalization.NumberStyles]::None, [System.Globalization.CultureInfo]::InvariantCulture))
    })
}

function Invoke-XmlEscapeText { param([AllowEmptyString()][string]$Text); return $Text.Replace('&', '&amp;').Replace('<', '&lt;').Replace('>', '&gt;') }
function Invoke-XmlEscapeAttr { param([AllowEmptyString()][string]$Text); return (Invoke-XmlEscapeText -Text $Text).Replace('"', '&quot;').Replace("`r", '&#13;').Replace("`n", '&#10;').Replace("`t", '&#9;') }

function ConvertTo-ShitXml {
    [CmdletBinding()]
    param([Parameter(Mandatory)][string]$XmlText, [bool]$IncludeHeader = $true, [switch]$UseRecordSeparator)
    $n = $XmlText.Length; $pos = if ($XmlText.Length -gt 0 -and $XmlText[0] -eq [char]0xFEFF) { 1 } else { 0 }
    $roots = [System.Collections.Generic.List[object]]::new(); $stack = [System.Collections.Generic.List[object]]::new()
    $add = { param($nd); if ($stack.Count -gt 0) { $stack[$stack.Count - 1].Children.Add($nd) } else { $roots.Add($nd) } }
    while ($pos -lt $n) {
        if ($XmlText[$pos] -eq '<') {
            if ([string]::CompareOrdinal($XmlText, $pos, '<!--', 0, 4) -eq 0) {
                $e = $XmlText.IndexOf('-->', $pos + 4, [System.StringComparison]::Ordinal); if ($e -lt 0) { throw 'ShitDecodeError: unterminated XML comment' }
                & $add ([pscustomobject]@{ Kind = 'C'; Tag = ''; Attrs = $null; Text = $XmlText.Substring($pos + 4, $e - $pos - 4); Target = ''; Children = $null }); $pos = $e + 3
            } elseif ([string]::CompareOrdinal($XmlText, $pos, '<![CDATA[', 0, 9) -eq 0) {
                $e = $XmlText.IndexOf(']]>', $pos + 9, [System.StringComparison]::Ordinal); if ($e -lt 0) { throw 'ShitDecodeError: unterminated CDATA' }
                & $add ([pscustomobject]@{ Kind = 'D'; Tag = ''; Attrs = $null; Text = $XmlText.Substring($pos + 9, $e - $pos - 9); Target = ''; Children = $null }); $pos = $e + 3
            } elseif ([string]::CompareOrdinal($XmlText, $pos, '<?', 0, 2) -eq 0) {
                $e = $XmlText.IndexOf('?>', $pos + 2, [System.StringComparison]::Ordinal); if ($e -lt 0) { throw 'ShitDecodeError: unterminated PI' }
                $inn = $XmlText.Substring($pos + 2, $e - $pos - 2); $ws = $inn.IndexOfAny([char[]]@(' ', "`t", "`r", "`n"))
                $tgt = if ($ws -ge 0) { $inn.Substring(0, $ws) } else { $inn }
                $dat = if ($ws -ge 0) { $inn.Substring($ws).TrimStart([char[]]@(' ', "`t", "`r", "`n")) } else { '' }
                if (-not $tgt.Equals('xml', [System.StringComparison]::OrdinalIgnoreCase)) { & $add ([pscustomobject]@{ Kind = 'P'; Tag = ''; Attrs = $null; Text = $dat; Target = $tgt; Children = $null }) }
                $pos = $e + 2
            } elseif ([string]::CompareOrdinal($XmlText, $pos, '</', 0, 2) -eq 0) {
                $e = $XmlText.IndexOf('>', $pos + 2); $ct = $XmlText.Substring($pos + 2, $e - $pos - 2).Trim()
                if ($stack.Count -eq 0 -or $stack[$stack.Count - 1].Tag -cne $ct) { throw "ShitDecodeError: mismatched </$ct>" }
                $stack.RemoveAt($stack.Count - 1); $pos = $e + 1
            } else {
                $pos++; while ($pos -lt $n -and " `t`r`n".IndexOf($XmlText[$pos]) -ge 0) { $pos++ }
                $ts = $pos; while ($pos -lt $n -and " `t`r`n/>".IndexOf($XmlText[$pos]) -lt 0) { $pos++ }
                $tag = $XmlText.Substring($ts, $pos - $ts); $attrs = [System.Collections.Generic.List[object]]::new(); $sc = $false
                while ($pos -lt $n) {
                    while ($pos -lt $n -and " `t`r`n".IndexOf($XmlText[$pos]) -ge 0) { $pos++ }
                    if ([string]::CompareOrdinal($XmlText, $pos, '/>', 0, 2) -eq 0) { $sc = $true; $pos += 2; break }
                    if ($XmlText[$pos] -eq '>') { $pos++; break }
                    $as = $pos; while ($pos -lt $n -and "= `t`r`n/>".IndexOf($XmlText[$pos]) -lt 0) { $pos++ }
                    $an = $XmlText.Substring($as, $pos - $as)
                    while ($pos -lt $n -and " `t`r`n".IndexOf($XmlText[$pos]) -ge 0) { $pos++ }; $pos++
                    while ($pos -lt $n -and " `t`r`n".IndexOf($XmlText[$pos]) -ge 0) { $pos++ }
                    $q = $XmlText[$pos]; $pos++; $ve = $XmlText.IndexOf($q, $pos)
                    $attrs.Add([pscustomobject]@{ Key = $an; Val = (Invoke-XmlUnescape -Text $XmlText.Substring($pos, $ve - $pos)) }); $pos = $ve + 1
                }
                $el = [pscustomobject]@{ Kind = 'E'; Tag = $tag; Attrs = $attrs; Text = ''; Target = ''; Children = [System.Collections.Generic.List[object]]::new() }
                & $add $el; if (-not $sc) { $stack.Add($el) }
            }
        } else {
            $nx = $XmlText.IndexOf('<', $pos); if ($nx -lt 0) { $nx = $n }
            $rt = $XmlText.Substring($pos, $nx - $pos)
            if ($stack.Count -gt 0 -or -not [string]::IsNullOrWhiteSpace($rt)) { & $add ([pscustomobject]@{ Kind = 'T'; Tag = ''; Attrs = $null; Text = (Invoke-XmlUnescape -Text $rt); Target = ''; Children = $null }) }
            $pos = $nx
        }
    }
    $sep = if ($UseRecordSeparator) { $script:RowSepRsStr } else { $script:RowSepStr }
    $s2i = [System.Collections.Generic.Dictionary[string, int]]::new([System.StringComparer]::Ordinal); $i2s = [System.Collections.Generic.List[string]]::new()
    $intern = { param([string]$nm); if (-not $s2i.ContainsKey($nm)) { $s2i[$nm] = $i2s.Count; $i2s.Add($nm) } }
    $col = $null; $col = { param($ls); foreach ($nd in $ls) { if ($nd.Kind -eq 'E') { & $intern $nd.Tag; foreach ($a in $nd.Attrs) { & $intern $a.Key }; & $col $nd.Children } } }
    & $col $roots
    $sb = [System.Text.StringBuilder]::new()
    if ($IncludeHeader) {
        [void]$sb.Append((ConvertTo-ShitDirective -Root 'shit' -Context @('ver') -Values @($script:Version) -UseRecordSeparator:$UseRecordSeparator))
        [void]$sb.Append((ConvertTo-ShitDirective -Root 'shit' -Context @('codec', 'xml') -Values @($script:Version) -UseRecordSeparator:$UseRecordSeparator))
    }
    for ($sid = 0; $sid -lt $i2s.Count; $sid++) { [void]$sb.Append((ConvertTo-ShitDirective -Root 'sym' -Context @([string]$sid) -Values @($i2s[$sid]) -UseRecordSeparator:$UseRecordSeparator)) }
    $em = $null
    $em = {
        param($nd, [int]$d)
        if ($d -gt 0) { [void]$sb.Append([char]'#', $d) }
        if ($nd.Kind -eq 'E') {
            [void]$sb.Append('E#').Append($s2i[$nd.Tag])
            foreach ($a in $nd.Attrs) { [void]$sb.Append('#').Append($s2i[$a.Key]).Append('=').Append((ConvertTo-ShitCell -Value $a.Val)) }
            [void]$sb.Append($sep); foreach ($ch in $nd.Children) { & $em $ch ($d + 1) }
        } elseif ($nd.Kind -eq 'P') { [void]$sb.Append('P#').Append((ConvertTo-ShitCell -Value $nd.Target)).Append('#').Append((ConvertTo-ShitCell -Value $nd.Text)).Append($sep) }
        else { [void]$sb.Append($nd.Kind).Append('#').Append((ConvertTo-ShitCell -Value $nd.Text)).Append($sep) }
    }
    foreach ($nd in $roots) { & $em $nd 0 }
    return $sb.ToString()
}

function ConvertFrom-ShitXml {
    [CmdletBinding()]
    param([string]$Wire, [byte[]]$WireBytes, [bool]$Strict = $true)
    $tree = if ($PSBoundParameters.ContainsKey('WireBytes') -and $null -ne $WireBytes) { ConvertTo-ShitTree -WireBytes $WireBytes -Strict $Strict } else { ConvertTo-ShitTree -Wire $Wire -Strict $Strict }
    $syms = $tree.Stream.Symbols; $sb = [System.Text.StringBuilder]::new()
    $render = $null
    $render = {
        param($tn)
        $k = $tn.Cells[0].Value
        if ($k -eq 'E') {
            $tag = $syms[[int]::Parse($tn.Cells[1].Value, [System.Globalization.CultureInfo]::InvariantCulture)]
            [void]$sb.Append('<').Append($tag)
            for ($i = 2; $i -lt $tn.Cells.Count; $i++) {
                $raw = $tn.Cells[$i].Value; $eq = $raw.IndexOf('=')
                $an = $syms[[int]::Parse($raw.Substring(0, $eq), [System.Globalization.CultureInfo]::InvariantCulture)]
                [void]$sb.Append(' ').Append($an).Append('="').Append((Invoke-XmlEscapeAttr -Text $raw.Substring($eq + 1))).Append('"')
            }
            if ($tn.Children.Count -eq 0) { [void]$sb.Append('/>') }
            else { [void]$sb.Append('>'); foreach ($ch in $tn.Children) { & $render $ch }; [void]$sb.Append('</').Append($tag).Append('>') }
        } elseif ($k -eq 'T') { [void]$sb.Append((Invoke-XmlEscapeText -Text $tn.Cells[1].Value)) }
        elseif ($k -eq 'C') { [void]$sb.Append('<!--').Append($tn.Cells[1].Value).Append('-->') }
        elseif ($k -eq 'D') { [void]$sb.Append('<![CDATA[').Append($tn.Cells[1].Value).Append(']]>') }
        elseif ($k -eq 'P') { [void]$sb.Append('<?').Append($tn.Cells[1].Value); if ($tn.Cells[2].Value.Length -gt 0) { [void]$sb.Append(' ').Append($tn.Cells[2].Value) }; [void]$sb.Append('?>') }
        else { throw "ShitDecodeError: unknown XML kind $k" }
    }
    foreach ($r in $tree.Roots) { & $render $r }
    return $sb.ToString()
}

function Find-OpaqueEndInternal {
    param([string]$Text, [int]$BangIdx, [int]$DeclaredBytes)
    $after = $Text.Substring($BangIdx + 1); $afterB = $script:StrictUtf8.GetBytes($after)
    if ($DeclaredBytes -ge 0 -and $DeclaredBytes -le $afterB.Length) {
        try {
            $pStr = $script:StrictUtf8.GetString($afterB, 0, $DeclaredBytes)
            if ((-not $pStr.StartsWith('$', [System.StringComparison]::Ordinal)) -or $pStr.EndsWith($script:RowSepStr, [System.StringComparison]::Ordinal) -or $pStr.EndsWith($script:RowSepRsStr, [System.StringComparison]::Ordinal)) {
                $rem = $afterB.Length - $DeclaredBytes
                if ($rem -eq 0 -or $afterB[$DeclaredBytes] -eq 0x23 -or $afterB[$DeclaredBytes] -eq 0x1E -or ($rem -ge 2 -and $afterB[$DeclaredBytes] -eq 0xC2 -and $afterB[$DeclaredBytes + 1] -eq 0xA4)) { return ($BangIdx + 1 + $pStr.Length) }
            }
        } catch {}
    }
    if ($DeclaredBytes -ge 0 -and $DeclaredBytes -le $after.Length) {
        $ei = $BangIdx + 1 + $DeclaredBytes
        if ($ei -eq $Text.Length -or $Text[$ei] -eq '#' -or $Text[$ei] -eq $script:RowSepChar -or $Text[$ei] -eq $script:RowSepRsChar) { return $ei }
    }
    if ($after.StartsWith('$', [System.StringComparison]::Ordinal)) {
        for ($i = 0; $i -lt $after.Length; $i++) {
            if ($after[$i] -eq $script:RowSepChar -or $after[$i] -eq $script:RowSepRsChar) {
                if (($i + 1) -eq $after.Length -or $after[$i + 1] -eq '#' -or $after[$i + 1] -eq $script:RowSepChar -or $after[$i + 1] -eq $script:RowSepRsChar) { return ($BangIdx + 1 + $i + 1) }
            }
        }
    }
    return $Text.Length
}

function Repair-CellsAndOpaqueInternal {
    param([string]$Segment)
    $sb = [System.Text.StringBuilder]::new($Segment.Length); $i = 0; $atB = $true
    while ($i -lt $Segment.Length) {
        $ch = $Segment[$i]
        if ($atB -and $ch -eq '@') {
            $j = $i + 1; while ($j -lt $Segment.Length -and $Segment[$j] -ge '0' -and $Segment[$j] -le '9') { $j++ }
            if ($j -gt ($i + 1) -and $j -lt $Segment.Length -and $Segment[$j] -eq '!') {
                $dec = [int]::Parse($Segment.Substring($i + 1, $j - $i - 1), [System.Globalization.CultureInfo]::InvariantCulture)
                $ei = Find-OpaqueEndInternal -Text $Segment -BangIdx $j -DeclaredBytes $dec
                $fix = Repair-CellsAndOpaqueInternal -Segment $Segment.Substring($j + 1, $ei - $j - 1)
                [void]$sb.Append('@').Append($script:StrictUtf8.GetByteCount($fix)).Append('!').Append($fix)
                $i = $ei; $atB = $false; continue
            }
        }
        if ($ch -eq ' ') { [void]$sb.Append($script:VisSpaceChar); $atB = $false }
        elseif ($ch -eq '#' -or $ch -eq $script:RowSepChar -or $ch -eq $script:RowSepRsChar) { [void]$sb.Append($ch); $atB = $true }
        else { [void]$sb.Append($ch); $atB = $false }
        $i++
    }
    return $sb.ToString()
}

function Read-ShitSheet {
    <#
    .SYNOPSIS
      Extracts an inline SHIT sheet ($#!... or $shit#...) from noisy prose or terminal captures.
      Collision-free against Section 12.6 ($!...#!) address spans and skips inside @<BYTES>! payloads.
    #>
    [CmdletBinding()]
    param([Parameter(Mandatory)][AllowEmptyString()][string]$RawText)
    if ([string]::IsNullOrEmpty($RawText)) { return '' }
    $sb = [System.Text.StringBuilder]::new($RawText.Length)
    foreach ($ln in ($RawText -split "\r?\n")) {
        if (-not $ln.TrimStart().StartsWith('```')) { [void]$sb.Append($ln) }
    }
    $buf = ConvertTo-CleanShitBytes -Text ($sb.ToString())
    $len = $buf.Length
    if ($len -lt 3) { return '' }

    $startPos = -1
    $isSlug = $false
    $i = 0
    while ($i -lt $len) {
        if ($buf[$i] -eq 0x24) {
            if (($i + 2) -lt $len -and $buf[$i + 1] -eq 0x23 -and $buf[$i + 2] -eq 0x21) {
                $startPos = $i; $isSlug = $true; break
            }
            if (($i + 5) -lt $len -and $buf[$i + 1] -eq 0x73 -and $buf[$i + 2] -eq 0x68 -and $buf[$i + 3] -eq 0x69 -and $buf[$i + 4] -eq 0x74 -and $buf[$i + 5] -eq 0x23) {
                $startPos = $i; $isSlug = $false; break
            }
            if (($i + 1) -lt $len -and $buf[$i + 1] -eq 0x21) {
                # Skip outside Sec 12.6 $!...#! span without jumping past prose
                $j = $i + 2
                while ($j -lt $len) {
                    if ($buf[$j] -eq 0x23 -and ($j + 1) -lt $len -and $buf[$j + 1] -eq 0x21) { $j += 2; break }
                    $sp = Get-RowSepLenAt -Buf $buf -Pos $j -End $len
                    if ($sp -gt 0) { $j += $sp; break }
                    if ($buf[$j] -eq 0x20 -or $buf[$j] -eq 0x09) { break }
                    $j++
                }
                $i = $j; continue
            }
        }
        $i++
    }
    if ($startPos -lt 0) { return '' }

    # Check Mode A: Bookend $#!+0xA4 ... $#!+0xA4 or $#!<RS> ... $#!<RS> (0x1E)
    $bookendMode = $false
    $bodyStart = $startPos
    if ($isSlug) {
        $bsep = Get-RowSepLenAt -Buf $buf -Pos ($startPos + 3) -End $len
        if ($bsep -gt 0) {
            $bookendMode = $true
            $bodyStart = $startPos + 3 + $bsep
        } else {
            # Check Mode B: Exact-byte $#!VERB#<BYTES>!<N_BYTES>
            $p = $startPos + 3
            $hashIdx = -1
            $bangIdx = -1
            $verbOk = $true
            while ($p -lt $len) {
                $sp = Get-RowSepLenAt -Buf $buf -Pos $p -End $len
                if ($sp -gt 0) { break }
                if ($buf[$p] -eq 0x23 -and $hashIdx -lt 0) {
                    $hashIdx = $p
                    $dp = $p + 1
                    while ($dp -lt $len -and $buf[$dp] -ge 0x30 -and $buf[$dp] -le 0x39) { $dp++ }
                    if ($dp -gt ($p + 1) -and $dp -lt $len -and $buf[$dp] -eq 0x21) {
                        $bangIdx = $dp; break
                    }
                    break
                }
                if ($buf[$p] -le 0x20 -or $buf[$p] -eq 0x21 -or $buf[$p] -eq 0x24 -or $buf[$p] -eq 0x7F) { $verbOk = $false; break }
                $p++
            }
            if ($verbOk -and $hashIdx -gt ($startPos + 3) -and $bangIdx -gt ($hashIdx + 1)) {
                $vStr = $script:StrictUtf8.GetString($buf, $startPos + 3, $hashIdx - ($startPos + 3))
                $bLen = [int]::Parse([System.Text.Encoding]::ASCII.GetString($buf, $hashIdx + 1, $bangIdx - $hashIdx - 1), [System.Globalization.CultureInfo]::InvariantCulture)
                $bPos = $bangIdx + 1
                if (($bPos + $bLen) -le $len) {
                    $body = $script:StrictUtf8.GetString($buf, $bPos, $bLen)
                    return ('$#!' + $vStr + $script:RowSepStr + $body)
                }
            }
        }
    }

    $pos = $bodyStart
    $atCellStart = $true
    $lastSepEnd = 0
    while ($pos -lt $len) {
        if ($atCellStart -and $buf[$pos] -eq 0x40) {
            $dp = $pos + 1
            while ($dp -lt $len -and $buf[$dp] -ge 0x30 -and $buf[$dp] -le 0x39) { $dp++ }
            if ($dp -gt ($pos + 1) -and $dp -lt $len -and $buf[$dp] -eq 0x21) {
                $opLen = [int]::Parse([System.Text.Encoding]::ASCII.GetString($buf, $pos + 1, $dp - $pos - 1), [System.Globalization.CultureInfo]::InvariantCulture)
                $pEnd = $dp + 1 + $opLen
                if ($pEnd -le $len) { $pos = $pEnd; $atCellStart = $false; continue }
            }
        }
        if ($atCellStart -and ($pos + 1) -lt $len -and $buf[$pos] -eq 0x24 -and $buf[$pos + 1] -eq 0x21) {
            $pos += 2
            while ($pos -lt $len) {
                if ($buf[$pos] -eq 0x23 -and ($pos + 1) -lt $len -and $buf[$pos + 1] -eq 0x21) {
                    $pos += 2; $atCellStart = $false; break
                }
                if ((Get-RowSepLenAt -Buf $buf -Pos $pos -End $len) -gt 0) { break }
                $pos++
            }
            continue
        }
        if ($bookendMode -and $atCellStart -and ($pos + 2) -lt $len -and $buf[$pos] -eq 0x24 -and $buf[$pos + 1] -eq 0x23 -and $buf[$pos + 2] -eq 0x21) {
            $cs = Get-RowSepLenAt -Buf $buf -Pos ($pos + 3) -End $len
            if ($cs -gt 0) {
                return $script:StrictUtf8.GetString($buf, $bodyStart, $pos - $bodyStart)
            }
        }
        if ($buf[$pos] -eq 0x23) { $atCellStart = $true; $pos++; continue }
        $sp = Get-RowSepLenAt -Buf $buf -Pos $pos -End $len
        if ($sp -gt 0) {
            $lastSepEnd = $pos + $sp
            if (-not $bookendMode -and ($pos + $sp) -lt $len -and $buf[$pos + $sp] -eq 0x21) {
                return $script:StrictUtf8.GetString($buf, $startPos, ($pos + $sp + 1) - $startPos)
            }
            $pos += $sp; $atCellStart = $true; continue
        }
        $atCellStart = $false
        $pos++
    }
    if ($bookendMode) {
        if ($lastSepEnd -gt $bodyStart) { return $script:StrictUtf8.GetString($buf, $bodyStart, $lastSepEnd - $bodyStart) }
        return $script:StrictUtf8.GetString($buf, $bodyStart, $len - $bodyStart)
    }
    if ($lastSepEnd -gt $startPos) { return $script:StrictUtf8.GetString($buf, $startPos, $lastSepEnd - $startPos) }
    return $script:StrictUtf8.GetString($buf, $startPos, $len - $startPos)
}

function Repair-ShitBoundary {
    [CmdletBinding()]
    param([Parameter(Mandatory)][string]$RawText)
    $cl = Read-ShitSheet -RawText $RawText
    if ([string]::IsNullOrEmpty($cl)) {
        $sb = [System.Text.StringBuilder]::new()
        foreach ($ln in ($RawText -split "\r?\n")) { if (-not $ln.TrimStart().StartsWith('```')) { [void]$sb.Append($ln) } }
        $cl = $sb.ToString()
    }
    $hc = $cl.EndsWith($script:RowSepStr + '!', [System.StringComparison]::Ordinal) -or $cl.EndsWith($script:RowSepRsStr + '!', [System.StringComparison]::Ordinal)
    $core = if ($hc) { $cl.Substring(0, $cl.Length - 1) } else { $cl }
    $m = ([regex]::new('\$(?:shit#wire#bytes#!|#!wire#bytes#)([0-9]+)(\u00a4|\x1e)')).Match($core)
    $reb = if ($m.Success) {
        $pre = Repair-CellsAndOpaqueInternal -Segment $core.Substring(0, $m.Index)
        $sc = $m.Groups[2].Value
        $bod = Repair-CellsAndOpaqueInternal -Segment $core.Substring($m.Index + $m.Length)
        $hdr = if ($m.Value.StartsWith('$#!')) { '$#!wire#bytes#' } else { '$shit#wire#bytes#!' }
        '{0}{1}{2}{3}{4}' -f $pre, $hdr, $script:StrictUtf8.GetByteCount($bod), $sc, $bod
    } else { Repair-CellsAndOpaqueInternal -Segment $core }
    if ($hc) { return ($reb + '!') }; return $reb
}

function ConvertTo-ShitTabObjects {
    # Pipeline objects -> single-line tab sheet. Columns = property names of the first object.
    [CmdletBinding()]
    param([Parameter(ValueFromPipeline = $true)]$InputObject, [bool]$IncludeHeader = $true, [switch]$UseRecordSeparator)
    begin { $items = New-Object System.Collections.Generic.List[object] }
    process { if ($null -ne $InputObject) { $items.Add($InputObject) } }
    end {
        $cols = [string[]]@()
        if ($items.Count -gt 0) { $cols = [string[]]@($items[0].PSObject.Properties | ForEach-Object { $_.Name }) }
        $rows = New-Object System.Collections.Generic.List[object]
        foreach ($o in $items) {
            $vals = New-Object System.Collections.Generic.List[string]
            foreach ($c in $cols) {
                $pv = $o.PSObject.Properties[$c]
                if ($null -eq $pv -or $null -eq $pv.Value) { $vals.Add('') } else { $vals.Add([string]$pv.Value) }
            }
            $rows.Add([string[]]$vals.ToArray())
        }
        ConvertTo-ShitTab -Columns $cols -Rows ([object[]]$rows.ToArray()) -IncludeHeader $IncludeHeader -UseRecordSeparator:$UseRecordSeparator
    }
}

Export-ModuleMember -Function @(
    'ConvertTo-ShitCell', 'ConvertFrom-ShitCell', 'ConvertTo-ShitOpaqueCell',
    'ConvertTo-ShitFrame', 'ConvertFrom-ShitFrame', 'ConvertFrom-ShitStream',
    'ConvertTo-ShitTree', 'ConvertTo-ShitDirective', 'ConvertTo-ShitRow',
    'ConvertTo-ShitFramedStream', 'ConvertTo-ShitKv', 'ConvertFrom-ShitKv',
    'ConvertTo-ShitTab', 'ConvertFrom-ShitTab', 'ConvertTo-ShitJson',
    'ConvertFrom-ShitJson', 'ConvertTo-ShitXml', 'ConvertFrom-ShitXml',
    'Read-ShitSheet', 'Repair-ShitBoundary', 'ConvertTo-ShitTabObjects'
)
