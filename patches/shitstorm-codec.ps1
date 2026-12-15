# Bundle cell codec and path guard for SHITSTORM (PowerShell 5.1 and 7+).
# Port of the C# PackBundleCell / UnpackBundleCell / SafeJoin in shitstorm-fixes.md.
#
# Source is ASCII only. The glyphs are built from char codes so the file is correct
# even when saved without a UTF-8 BOM (Windows PowerShell 5.1 reads BOM-less files as ANSI).
#
# Usage:
#   . ./shitstorm-codec.ps1
#   Pack-BundleCell 'a b'            -> a<middle dot>b
#   Unpack-BundleCell (Pack-BundleCell $s) -> $s
#   Resolve-SafePath $dir 'sub/x'    -> full path, or throws PATH_ESCAPE:<rel>
#   ./shitstorm-codec.ps1 -SelfTest  -> runs the checks, exit 1 on failure

param([switch]$SelfTest)

$script:Glyph    = [string][char]0x00B7   # middle dot: encodes a space
$script:Currency = [string][char]0x00A4   # currency sign: escaped as %A4

function Test-HexChar([char]$c) {
    [Uri]::IsHexDigit($c)
}

function Pack-BundleCell([string]$s) {
    # % first (so escapes are not double-encoded), then the glyphs,
    # then space -> literal glyph. Decode is then unambiguous.
    $sb = New-Object System.Text.StringBuilder ($s.Length + 16)
    foreach ($ch in $s.ToCharArray()) {
        $code = [int]$ch
        if     ($code -eq 0x25) { [void]$sb.Append('%25') }   # %
        elseif ($code -eq 0x23) { [void]$sb.Append('%23') }   # #
        elseif ($code -eq 0xA4) { [void]$sb.Append('%A4') }   # currency sign
        elseif ($code -eq 0xB7) { [void]$sb.Append('%B7') }   # middle dot
        elseif ($code -eq 0x0D) { [void]$sb.Append('%0D') }   # CR
        elseif ($code -eq 0x0A) { [void]$sb.Append('%0A') }   # LF
        elseif ($code -eq 0x20) { [void]$sb.Append($script:Glyph) }
        else                    { [void]$sb.Append($ch) }
    }
    $sb.ToString()
}

function Unpack-BundleCell([string]$s) {
    # Single pass: each %XX is decoded once, so "%2523" -> "%23", never "#".
    $sb = New-Object System.Text.StringBuilder $s.Length
    $i = 0
    while ($i -lt $s.Length) {
        $ch = $s[$i]
        if ([string]$ch -ceq $script:Glyph) { [void]$sb.Append(' '); $i++; continue }
        if ($ch -eq '%' -and ($i + 2) -lt $s.Length -and (Test-HexChar $s[$i + 1]) -and (Test-HexChar $s[$i + 2])) {
            [void]$sb.Append([char][Convert]::ToInt32($s.Substring($i + 1, 2), 16))
            $i += 3
            continue
        }
        [void]$sb.Append($ch)
        $i++
    }
    $sb.ToString()
}

function Resolve-SafePath([string]$Root, [string]$Rel) {
    # Reject rooted paths and anything that resolves outside $Root.
    # Case-insensitive compare on Windows, ordinal elsewhere (matches the C# version).
    $sep = [IO.Path]::DirectorySeparatorChar
    $rootFull = [IO.Path]::GetFullPath($Root).TrimEnd($sep) + $sep
    if ([IO.Path]::IsPathRooted($Rel)) { throw "PATH_ESCAPE:$Rel" }
    $full = [IO.Path]::GetFullPath([IO.Path]::Combine($rootFull, $Rel))
    $cmp = if ($sep -eq '\') { [StringComparison]::OrdinalIgnoreCase } else { [StringComparison]::Ordinal }
    if (-not $full.StartsWith($rootFull, $cmp)) { throw "PATH_ESCAPE:$Rel" }
    $full
}

if ($SelfTest) {
    $script:fail = 0
    function Check([string]$name, [bool]$ok) {
        if ($ok) { "PASS $name" } else { "FAIL $name"; $script:fail++ }
    }
    $in = 'a' + $script:Glyph + 'b c%23#' + $script:Currency
    Check 'round-trip mixed'      ((Unpack-BundleCell (Pack-BundleCell $in)) -ceq $in)
    Check 'pack expected'         ((Pack-BundleCell $in) -ceq ('a%B7b' + $script:Glyph + 'c%2523%23%A4'))
    Check 'single-pass %2523'     ((Unpack-BundleCell '%2523') -ceq '%23')
    Check 'CRLF round-trip'       ((Unpack-BundleCell (Pack-BundleCell "x`r`ny")) -ceq "x`r`ny")
    Check 'literal glyph decodes' ((Unpack-BundleCell ('a' + $script:Glyph + 'b')) -ceq 'a b')
    $root = [IO.Path]::Combine([IO.Path]::GetTempPath(), 'shitstorm-root')
    foreach ($bad in @('..\evil.txt', '../evil.txt', 'sub/../../x')) {
        $threw = $false
        try { Resolve-SafePath $root $bad | Out-Null } catch { $threw = $_.Exception.Message -like 'PATH_ESCAPE:*' }
        Check "reject $bad" $threw
    }
    $ok = Resolve-SafePath $root 'sub/ok.txt'
    Check 'accept sub/ok.txt' ($ok.StartsWith([IO.Path]::GetFullPath($root)))
    if ($script:fail -gt 0) { exit 1 } else { 'all checks passed'; exit 0 }
}
