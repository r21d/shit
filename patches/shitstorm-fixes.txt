# SHITSTORM fixes for fanout · tally · plot · enshit/deshit

These fixes apply to the code from the chat (`ShitstormAotCore.cs`, `HeadlessTableRouter.cs`,
`GeminiFlashLiteFanoutWorker.cs`, the PowerShell `enshit`/`deshit` functions). None of those files are
in this repo, so these are drop-in replacements for the matching parts. Not compiled or run here.

## 1 + 2. Bundle codec: bijective, single-pass, path-safe, `run#` opt-in (C#)

```csharp
// Encode: % first, then the glyphs, then literal U+00B7 BEFORE space→·, so decode is unambiguous.
static string PackBundleCell(string s)
{
    var sb = new StringBuilder(s.Length + 16);
    foreach (char ch in s)
    {
        switch (ch)
        {
            case '%': sb.Append("%25"); break;
            case '#': sb.Append("%23"); break;
            case '\u00a4': sb.Append("%A4"); break;
            case '\u00b7': sb.Append("%B7"); break;
            case '\r': sb.Append("%0D"); break;
            case '\n': sb.Append("%0A"); break;
            case ' ': sb.Append('\u00b7'); break;
            default: sb.Append(ch); break;
        }
    }
    return sb.ToString();
}

// Single pass: each %XX is decoded exactly once, so "%2523" -> "%23", never "#".
static string UnpackBundleCell(string s)
{
    var sb = new StringBuilder(s.Length);
    for (int i = 0; i < s.Length; i++)
    {
        char ch = s[i];
        if (ch == '\u00b7') { sb.Append(' '); continue; }
        if (ch == '%' && i + 2 < s.Length && IsHex(s[i + 1]) && IsHex(s[i + 2]))
        {
            sb.Append((char)Convert.ToInt32(s.Substring(i + 1, 2), 16)); // %A4 -> ¤, %B7 -> ·
            i += 2;
            continue;
        }
        sb.Append(ch);
    }
    return sb.ToString();
}
static bool IsHex(char c) => Uri.IsHexDigit(c);

// Reject absolute paths and ../ escapes.
static string SafeJoin(string baseDir, string rel)
{
    string root = Path.GetFullPath(baseDir).TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
    string full = Path.GetFullPath(Path.Combine(root, rel));
    if (Path.IsPathRooted(rel) || !full.StartsWith(root, OperatingSystem.IsWindows()
            ? StringComparison.OrdinalIgnoreCase : StringComparison.Ordinal))
        throw new InvalidDataException($"PATH_ESCAPE:{rel}");
    return full;
}
```

In `deshit`:
- replace both `Path.GetFullPath(Path.Combine(baseDir, UnpackBundleCell(cells[1])))` with `SafeJoin(baseDir, UnpackBundleCell(cells[1]))`;
- read an opt-in flag: `bool allowRun = args.Contains("--allow-run", StringComparer.OrdinalIgnoreCase);`
  (strip it from positional args first);
- in the `run#` branch: `if (!allowRun) { Console.Error.WriteLine($"$#!ctl#6.9\u00a4warn#SKIP_RUN#{cells[1]}\u00a4!\u00a4"); continue; }`.

## 1 + 2. Same in PowerShell 7

```powershell
$pack = {
    param([string]$s)
    $sb = [System.Text.StringBuilder]::new($s.Length + 16)
    foreach ($ch in $s.ToCharArray()) {
        switch -CaseSensitive ([string]$ch) {
            '%'  { [void]$sb.Append('%25') }
            '#'  { [void]$sb.Append('%23') }
            '¤'  { [void]$sb.Append('%A4') }
            '·'  { [void]$sb.Append('%B7') }
            "`r" { [void]$sb.Append('%0D') }
            "`n" { [void]$sb.Append('%0A') }
            ' '  { [void]$sb.Append('·') }
            default { [void]$sb.Append($ch) }
        }
    }
    $sb.ToString()
}

$unpack = {
    param([string]$s)
    [regex]::Replace($s, '%([0-9A-Fa-f]{2})|·', {
        param($m)
        if ($m.Value -eq '·') { ' ' } else { [string][char][Convert]::ToInt32($m.Groups[1].Value, 16) }
    })
}

function Resolve-SafePath([string]$Root, [string]$Rel) {
    $rootFull = [IO.Path]::GetFullPath($Root).TrimEnd([IO.Path]::DirectorySeparatorChar) + [IO.Path]::DirectorySeparatorChar
    $full = [IO.Path]::GetFullPath((Join-Path $rootFull $Rel))
    if ([IO.Path]::IsPathRooted($Rel) -or -not $full.StartsWith($rootFull, [StringComparison]::OrdinalIgnoreCase)) {
        throw "PATH_ESCAPE:$Rel"
    }
    $full
}
```

In `deshit`: add `[switch]$AllowRun` to `param()`, compute `$dest` with
`Resolve-SafePath $TargetDir (& $unpack $c[1])`, and wrap the `run#` branch in `if ($AllowRun) { ... } else { Write-Warning "skipped run# $($c[1])" }`.

## 3. tally#: whitelist the aggregate

```csharp
private static readonly HashSet<string> AllowedAgg = new(StringComparer.Ordinal) { "mean", "sum", "max", "min", "length", "median" };

// top of RunRCoreTallyAsync:
if (!AllowedAgg.Contains(metricExpr))
    return $"$#!ctl#6.9{U2AXGrounder.RowSep}err#HALT#BAD_AGG:{ShitstormNetServer.PackCell(metricExpr)}{U2AXGrounder.RowSep}!{U2AXGrounder.RowSep}";
```

Also build the R vectors with `RStr(...)` (below) instead of `'{x.Replace("'", "")}'`.

## 4. plot#: escape R strings, read the SVG from disk

```csharp
static string RStr(string s) =>
    "'" + s.Replace("\\", "\\\\").Replace("'", "\\'").Replace("\n", "\\n").Replace("\r", "") + "'";
```

- `labelsVec = string.Join(',', rows.Select(r => RStr($"{r.RowId}:{r.Assignee}")))`
- `main={RStr(chartTitle)}`, `svg({RStr(tmpSvg)}, ...)`
- drop `paste(readLines(...))` from the script, end it with `dev.off(); 'ok'`, then after `SendOpAsync`:

```csharp
string svgRaw = File.Exists(tmpSvg) ? await File.ReadAllTextAsync(tmpSvg, ct) : string.Empty;
if (svgRaw.Length == 0)
    return $"$#!ctl#6.9{U2AXGrounder.RowSep}err#HALT#PLOT_EMPTY{U2AXGrounder.RowSep}!{U2AXGrounder.RowSep}";
```

That removes the `LastIndexOf('#')` parse, which broke on colours like `#090809`.
(The R worker and the server must share a filesystem; they do with `spool#r#rcore`.)

## 5. fanout#: accept ¤ or newline rows

In `ProcessSliceAsync`:

```csharp
foreach (string line in rawText.Split(new[] { U2AXGrounder.RowSep, '\n' }, StringSplitOptions.RemoveEmptyEntries))
{
    string clean = line.Trim().Trim('`');
    ...
    if (!sliceIds.Contains(id)) continue; // ignore ids the model invented
```

with `var sliceIds = slice.Select(r => r.RowId).ToHashSet(StringComparer.Ordinal);` before the loop.

## Round-trip check

```powershell
'a·b c%23#¤' | % { & $unpack (& $pack $_) }   # must print: a·b c%23#¤
```

Apache-2.0, Copyright 2026 r21d (see NOTICE).
