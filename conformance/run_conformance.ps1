# Cross-language SHIT v6.9 Conformance Runner
# Copyright (c) 2026 r21d. Licensed under the Apache License, Version 2.0.

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$repoRoot = Split-Path -Parent $PSScriptRoot
$vectorsPath = Join-Path $PSScriptRoot 'vectors.json'
$V = Get-Content -LiteralPath $vectorsPath -Raw -Encoding UTF8 | ConvertFrom-Json

function Assert-Eq {
    param($Actual, $Expected, [string]$Label)
    if ($Actual -cne $Expected) { throw "FAIL [$Label]: got '$Actual', expected '$Expected'" }
}

function ConvertFrom-HexString {
    param([string]$Hex)
    $bytes = [byte[]]::new($Hex.Length / 2)
    for ($i = 0; $i -lt $bytes.Length; $i++) {
        $bytes[$i] = [System.Convert]::ToByte($Hex.Substring($i * 2, 2), 16)
    }
    return ,$bytes
}

Write-Host '[1/6] PowerShell conformance...'
Import-Module (Join-Path $repoRoot 'codecs/pwsh/ShitCodec.psm1') -Force

$bBytes = [System.Text.Encoding]::UTF8.GetBytes($V.bootstrap.wire)
Assert-Eq $bBytes.Length $V.bootstrap.expected_utf8_bytes 'pwsh:bootstrap:bytes'
$bRes = ConvertFrom-ShitStream -Wire $V.bootstrap.wire
Assert-Eq $bRes.Directives.Count $V.bootstrap.expected_directive_count 'pwsh:bootstrap:directives'
Assert-Eq $bRes.ClosedInline $V.bootstrap.expected_closed_inline 'pwsh:bootstrap:closed'

foreach ($cf in $V.compact_frames) {
    $wb = ConvertTo-ShitFrame -Path $cf.path -Payload $cf.payload -UseRecordSeparator:([bool]$cf.use_rs) -AsBytes
    $hex = ([System.BitConverter]::ToString($wb)).Replace('-', '').ToLowerInvariant()
    Assert-Eq $hex $cf.expected_wire_hex "pwsh:frame:$($cf.id)"
    $dec = ConvertFrom-ShitFrame -FrameBytes $wb
    Assert-Eq $dec.Path $cf.path "pwsh:frame:path:$($cf.id)"
    Assert-Eq $dec.Payload $cf.payload "pwsh:frame:payload:$($cf.id)"
    Assert-Eq $dec.UsedRs ([bool]$cf.use_rs) "pwsh:frame:rs:$($cf.id)"
}

foreach ($ce in $V.cell_escapes) {
    if ($null -ne $ce.PSObject.Properties['raw']) {
        Assert-Eq (ConvertTo-ShitCell -Value $ce.raw) $ce.wire "pwsh:esc:$($ce.id)"
        Assert-Eq (ConvertFrom-ShitCell -Wire $ce.wire) $ce.raw "pwsh:unesc:$($ce.id)"
    } else {
        Assert-Eq (ConvertFrom-ShitCell -Wire $ce.wire) $ce.expected_raw "pwsh:unesc:$($ce.id)"
    }
}

foreach ($st in $V.streams) {
    $isHex = $null -ne $st.PSObject.Properties['wire_hex']
    if ($st.mode -eq 'kv') {
        $pairs = if ($isHex) { ConvertFrom-ShitKv -WireBytes (ConvertFrom-HexString $st.wire_hex) } else { ConvertFrom-ShitKv -Wire $st.wire }
        Assert-Eq $pairs.Count $st.expected_pairs.Count "pwsh:kv:count:$($st.id)"
        for ($i = 0; $i -lt $pairs.Count; $i++) {
            Assert-Eq $pairs[$i].Key $st.expected_pairs[$i][0] "pwsh:kv:k:$($st.id)"
            Assert-Eq $pairs[$i].Value $st.expected_pairs[$i][1] "pwsh:kv:v:$($st.id)"
        }
    } else {
        $sr = if ($isHex) { ConvertFrom-ShitStream -WireBytes (ConvertFrom-HexString $st.wire_hex) } else { ConvertFrom-ShitStream -Wire $st.wire }
        Assert-Eq $sr.Rows.Count $st.expected_rows.Count "pwsh:rows:$($st.id)"
    }
}

foreach ($tb in $V.tabular) {
    $tw = ConvertTo-ShitTab -Columns $tb.columns -Rows $tb.rows
    Assert-Eq $tw $tb.expected_wire "pwsh:tab:$($tb.id)"
    $dt = ConvertFrom-ShitTab -Wire $tw
    Assert-Eq $dt.Columns.Count $tb.columns.Count "pwsh:tab:cols:$($tb.id)"
}

foreach ($jv in $V.json) {
    $jw = ConvertTo-ShitJson -JsonText $jv.json
    Assert-Eq $jw $jv.expected_wire "pwsh:json:enc:$($jv.id)"
    Assert-Eq (ConvertFrom-ShitJson -Wire $jw) $jv.json "pwsh:json:dec:$($jv.id)"
}

foreach ($xv in $V.xml) {
    $xw = ConvertTo-ShitXml -XmlText $xv.xml
    Assert-Eq $xw $xv.expected_wire "pwsh:xml:enc:$($xv.id)"
    Assert-Eq (ConvertFrom-ShitXml -Wire $xw) $xv.xml "pwsh:xml:dec:$($xv.id)"
}

foreach ($sv in $V.sanitizer) {
    Assert-Eq (Repair-ShitBoundary -RawText $sv.dirty) $sv.expected "pwsh:san:$($sv.id)"
}

foreach ($nv in $V.negative) {
    $failed = $false
    try {
        if ($nv.op -eq 'tree') { $null = ConvertTo-ShitTree -Wire $nv.wire }
        elseif ($nv.op -eq 'frame') { $null = ConvertFrom-ShitFrame -FrameText $nv.wire }
        else { $null = ConvertFrom-ShitStream -Wire $nv.wire }
    } catch { $failed = $true }
    if (-not $failed) { throw "FAIL [pwsh:neg:$($nv.id)]: expected error" }
}
foreach ($md in $V.mutable_shebang.directives) {
    if ($md.op -eq 'json') { Assert-Eq (ConvertFrom-ShitJson -Wire $md.wire) $md.expected_json "pwsh:ms:json:$($md.id)" }
    elseif ($md.op -eq 'xml') { Assert-Eq (ConvertFrom-ShitXml -Wire $md.wire) $md.expected_xml "pwsh:ms:xml:$($md.id)" }
    elseif ($md.op -eq 'kv') {
        $pairs = ConvertFrom-ShitKv -Wire $md.wire
        Assert-Eq $pairs.Count $md.expected_pairs.Count "pwsh:ms:kv:count:$($md.id)"
        for ($i = 0; $i -lt $pairs.Count; $i++) {
            Assert-Eq $pairs[$i].Key $md.expected_pairs[$i][0] "pwsh:ms:kv:k:$($md.id)"
            Assert-Eq $pairs[$i].Value $md.expected_pairs[$i][1] "pwsh:ms:kv:v:$($md.id)"
        }
    }
    elseif ($md.op -eq 'tab') {
        $dt = ConvertFrom-ShitTab -Wire $md.wire
        Assert-Eq $dt.Columns.Count $md.expected_columns.Count "pwsh:ms:tab:cols:$($md.id)"
        Assert-Eq $dt.Rows.Count $md.expected_rows.Count "pwsh:ms:tab:rows:$($md.id)"
    }
}
foreach ($ex in $V.mutable_shebang.extract) {
    Assert-Eq (Read-ShitSheet -RawText $ex.raw) $ex.expected "pwsh:ms:extract:$($ex.id)"
}
Write-Host '  PowerShell: PASS'

$py = $null; foreach ($cand in @('python', 'python3')) { $cmd = Get-Command $cand -ErrorAction SilentlyContinue; if ($cmd -and $cmd.Source -notlike '*WindowsApps*') { & $cmd.Source -c 'import sys' 2>$null; if ($LASTEXITCODE -eq 0) { $py = $cmd.Source; break } } }
if ($py) {
    Write-Host '[2/6] Python conformance...'
    & $py -c @"
import json, sys
sys.path.insert(0, r'$repoRoot/codecs/python')
import shit_codec as sc
V = json.load(open(r'$vectorsPath', encoding='utf-8'))
assert len(V['bootstrap']['wire'].encode('utf-8')) == V['bootstrap']['expected_utf8_bytes']
b = sc.parse_stream(V['bootstrap']['wire'])
assert len(b.directives) == V['bootstrap']['expected_directive_count']
assert b.closed_inline == V['bootstrap']['expected_closed_inline']
for cf in V['compact_frames']:
    wb = sc.encode_frame_bytes(cf['path'], cf['payload'], use_rs=cf['use_rs'])
    assert wb.hex() == cf['expected_wire_hex']
    assert sc.decode_frame(wb) == (cf['path'], cf['payload'], cf['use_rs'])
for ce in V['cell_escapes']:
    if 'raw' in ce:
        assert sc.escape_cell(ce['raw']) == ce['wire']
        assert sc.unescape_cell(ce['wire']) == ce['raw']
    else:
        assert sc.unescape_cell(ce['wire']) == ce['expected_raw']
for st in V['streams']:
    inp = bytes.fromhex(st['wire_hex']) if 'wire_hex' in st else st['wire']
    if st['mode'] == 'kv':
        pairs = sc.decode_kv(inp)
        assert [[k, v] for k, v in pairs] == st['expected_pairs']
    else:
        res = sc.parse_stream(inp)
        assert len(res.rows) == len(st['expected_rows'])
        if 'expected_closed_inline' in st:
            assert res.closed_inline == st['expected_closed_inline']
for tb in V['tabular']:
    tw = sc.encode_tab(tb['columns'], tb['rows'])
    assert tw == tb['expected_wire']
    cols, rows = sc.decode_tab(tw)
    assert cols == tb['columns'] and rows == tb['rows']
for jv in V['json']:
    jw = sc.json_str_to_shit(jv['json'])
    assert jw == jv['expected_wire'] and sc.shit_to_json_str(jw) == jv['json']
for xv in V['xml']:
    xw = sc.xml_to_shit(xv['xml'])
    assert xw == xv['expected_wire'] and sc.shit_to_xml(xw) == xv['xml']
for sv in V['sanitizer']:
    assert sc.sanitize_boundary(sv['dirty']) == sv['expected']
for nv in V['negative']:
    ok = False
    try:
        if nv['op'] == 'tree': sc.parse_tree(nv['wire'])
        elif nv['op'] == 'frame': sc.decode_frame(nv['wire'])
        else: sc.parse_stream(nv['wire'])
    except Exception:
        ok = True
    assert ok, f"expected failure for {nv['id']}"
for md in V['mutable_shebang']['directives']:
    if md['op'] == 'json': assert sc.shit_to_json_str(md['wire']) == md['expected_json']
    elif md['op'] == 'xml': assert sc.shit_to_xml(md['wire']) == md['expected_xml']
    elif md['op'] == 'kv': assert [[k, v] for k, v in sc.decode_kv(md['wire'])] == md['expected_pairs']
    elif md['op'] == 'tab':
        cols, rows = sc.decode_tab(md['wire'])
        assert cols == md['expected_columns'] and rows == md['expected_rows']
for ex in V['mutable_shebang']['extract']:
    assert sc.extract_sheet(ex['raw']) == ex['expected'], f"extract mismatch for {ex['id']}"
print('  Python: PASS')
"@
    if ($LASTEXITCODE -ne 0) { throw 'Python conformance failed' }
}

if (Get-Command node -ErrorAction SilentlyContinue) {
    Write-Host '[3/6] Node/TypeScript conformance...'
    & node --experimental-strip-types -e @"
import fs from 'node:fs';
import assert from 'node:assert/strict';
import * as sc from './codecs/ts/shitCodec.ts';
const V = JSON.parse(fs.readFileSync('./conformance/vectors.json', 'utf8'));
assert.equal(Buffer.byteLength(V.bootstrap.wire, 'utf8'), V.bootstrap.expected_utf8_bytes);
const b = sc.parseStream(V.bootstrap.wire);
assert.equal(b.directives.length, V.bootstrap.expected_directive_count);
assert.equal(b.closedInline, V.bootstrap.expected_closed_inline);
for (const cf of V.compact_frames) {
  const wb = sc.encodeFrameBytes(cf.path, cf.payload, cf.use_rs);
  assert.equal(Buffer.from(wb).toString('hex'), cf.expected_wire_hex);
  const dec = sc.decodeFrame(wb);
  assert.equal(dec.path, cf.path);
  assert.equal(dec.payload, cf.payload);
  assert.equal(dec.usedRs, cf.use_rs);
}
for (const ce of V.cell_escapes) {
  if ('raw' in ce) {
    assert.equal(sc.escapeCell(ce.raw), ce.wire);
    assert.equal(sc.unescapeCell(ce.wire), ce.raw);
  } else {
    assert.equal(sc.unescapeCell(ce.wire), ce.expected_raw);
  }
}
for (const st of V.streams) {
  const inp = 'wire_hex' in st ? Uint8Array.from(Buffer.from(st.wire_hex, 'hex')) : st.wire;
  if (st.mode === 'kv') {
    assert.deepEqual(sc.decodeKv(inp), st.expected_pairs);
  } else {
    const res = sc.parseStream(inp);
    assert.equal(res.rows.length, st.expected_rows.length);
  }
}
for (const tb of V.tabular) {
  const tw = sc.encodeTab(tb.columns, tb.rows);
  assert.equal(tw, tb.expected_wire);
  const dt = sc.decodeTab(tw);
  assert.deepEqual(dt.columns, tb.columns);
  assert.deepEqual(dt.rows, tb.rows);
}
for (const jv of V.json) {
  const jw = sc.jsonStrToShit(jv.json);
  assert.equal(jw, jv.expected_wire);
  assert.equal(sc.shitToJsonStr(jw), jv.json);
}
for (const xv of V.xml) {
  const xw = sc.xmlToShit(xv.xml);
  assert.equal(xw, xv.expected_wire);
  assert.equal(sc.shitToXml(xw), xv.xml);
}
for (const sv of V.sanitizer) {
  assert.equal(sc.sanitizeBoundary(sv.dirty), sv.expected);
}
for (const nv of V.negative) {
  assert.throws(() => {
    if (nv.op === 'tree') sc.parseTree(nv.wire);
    else if (nv.op === 'frame') sc.decodeFrame(nv.wire);
    else sc.parseStream(nv.wire);
  });
}
for (const md of V.mutable_shebang.directives) {
  if (md.op === 'json') assert.equal(sc.shitToJsonStr(md.wire), md.expected_json);
  else if (md.op === 'xml') assert.equal(sc.shitToXml(md.wire), md.expected_xml);
  else if (md.op === 'kv') assert.deepEqual(sc.decodeKv(md.wire), md.expected_pairs);
  else if (md.op === 'tab') {
    const dt = sc.decodeTab(md.wire);
    assert.deepEqual(dt.columns, md.expected_columns);
    assert.deepEqual(dt.rows, md.expected_rows);
  }
}
for (const ex of V.mutable_shebang.extract) {
  assert.equal(sc.extractSheet(ex.raw), ex.expected, 'extract mismatch: ' + ex.id);
}
console.log('  TypeScript: PASS');
"@
    if ($LASTEXITCODE -ne 0) { throw 'Node/TypeScript conformance failed' }
}

if (Get-Command lua -ErrorAction SilentlyContinue) { $luaBin = 'lua' } elseif (Get-Command luajit -ErrorAction SilentlyContinue) { $luaBin = 'luajit' } else { $luaBin = $null }
if ($luaBin) {
    Write-Host '[4/6] Lua self-test conformance...'
    & $luaBin (Join-Path $repoRoot 'codecs/lua/shit_codec.lua')
    if ($LASTEXITCODE -ne 0) { throw 'Lua self-test failed' }
    Write-Host '  Lua: PASS'
}

if (Get-Command dotnet -ErrorAction SilentlyContinue) {
    Write-Host '[5/6] C# codec and SHITSTORM server build check...'
    & dotnet build (Join-Path $repoRoot 'codecs/csharp/R21D.Shit.csproj') -nologo -v quiet
    if ($LASTEXITCODE -ne 0) { throw 'C# codec build failed' }
    & dotnet build (Join-Path $repoRoot 'server/ShitServer.csproj') -nologo -v quiet
    if ($LASTEXITCODE -ne 0) { throw 'C# server build failed' }
    $udpProj = Join-Path $repoRoot 'tests/dotnet/UdpTest.csproj'
    if (Test-Path -LiteralPath $udpProj) {
        & dotnet test $udpProj -nologo
        $udpExit = $LASTEXITCODE
        Remove-Item (Join-Path $repoRoot 'tests/dotnet/bin'), (Join-Path $repoRoot 'tests/dotnet/obj') -Recurse -Force -ErrorAction SilentlyContinue
        if ($udpExit -ne 0) { throw 'C# UdpTest failed' }
    }
    Write-Host '  C#: BUILD PASS'
}

if ($py -and (Test-Path -LiteralPath (Join-Path $repoRoot 'tests/test_skeleton_python.py'))) {
    & $py (Join-Path $repoRoot 'tests/test_skeleton_python.py')
    if ($LASTEXITCODE -ne 0) { throw 'Python skeleton test failed' }
}

if ($luaBin -and (Test-Path -LiteralPath (Join-Path $repoRoot 'tests/test_lua_roundtrip.lua'))) {
    & $luaBin (Join-Path $repoRoot 'tests/test_lua_roundtrip.lua')
    if ($LASTEXITCODE -ne 0) { throw 'Lua roundtrip test failed' }
}

if (Test-Path -LiteralPath (Join-Path $repoRoot 'tests/test_win_interop.ps1')) {
    & (Join-Path $repoRoot 'tests/test_win_interop.ps1')
    if ($LASTEXITCODE -ne 0) { throw 'Windows interop test failed' }
}

if ((Get-Command g++ -ErrorAction SilentlyContinue) -or (Get-Command clang++ -ErrorAction SilentlyContinue) -or (Get-Command cl.exe -ErrorAction SilentlyContinue)) {
    Write-Host '[6/7] C++20 codec and skeleton build check...'
    & (Join-Path $PSScriptRoot '..\skeleton\cpp\build.ps1')
    & (Join-Path $PSScriptRoot '..\skeleton\cpp\build.ps1') -Clean
    Write-Host '  C++20: PASS'
}

Write-Host '[7/7] Conformance suite complete.'
