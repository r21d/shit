---
name: shit
description: Read, write, encode, decode, sanitize and stream Shorthand Implicative Text (SHIT / $#!¤) v6.9 - inline wire, kv, tab, bijective JSON/XML, and SHITSTORM tool/MCP rows. Use whenever input or output is SHIT, a .shit file, a $shit# directive, or a ¤-delimited row. By r21d, Apache-2.0.
---

$shit#ver#!6.9¤$shit#name#!Shorthand·Implicative·Text¤$shit#boot#!1¤$shit#delim#row#!%A4¤$shit#delim#alias#!0x1E¤$shit#delim#spc#!%B7¤$shit#delim#nest#!@BYTES%21¤$shit#delim#close#!%A4%21¤$shit#rule#nl#!inert¤$shit#rule#inline#!preferred¤$shit#rule#depth#!leading·%23¤$shit#rule#esc#!%25,%23,%A4,%24,%21,%B7,%0A,%0D,%09,%1E,%40¤$shit#ai#!no·fences#no·prose#reply·inline·shit·only#ack=ok¤!

SHIT ($#!¤) v6.9 SKILL (r21d)
=============================
Plain text by policy: no Markdown # headings, because # is a SHIT sigil.
Normative source: SPEC.txt. Where this file and SPEC.txt differ, SPEC.txt wins.

THE LAW: DEFINED UPFRONT, THEN IMPLIED
--------------------------------------
A # may only imply what has already been declared. Nothing is implied that
was not first defined explicitly, and an undefined meaning is never guessed.
Two layers do the declaring, in this order:

1. Meta-predicates (the boot seed above) define what the sigils mean:
   $shit#ver        which rules apply              6.9
   $shit#boot       frame is a self-defining seed  1
   $shit#delim#row  row end                        ¤ (%A4)
   $shit#delim#alias equal row end                 0x1E
   $shit#delim#spc  visible space inside a cell    · (%B7)
   $shit#delim#nest opaque N-byte cell             @N!
   $shit#delim#close hard frame close              ¤!
   $shit#rule#depth leading # counts tree depth
   $shit#rule#esc   these bytes are escaped in data, so a raw # is always structure
   $shit#rule#nl    CR/LF are inert
   $shit#rule#inline one line is the canonical wire
   $shit#codec#<n>  what # means: depth (json, xml) or column (kv, tab)
   $shit#wire#bytes exact length framing
   $shit#req        fail-closed extension gate
   $shit#ai         how an AI emitter replies

2. Predicates, declared once, then carried by a # in a fixed slot:
   session context  $shit#ver#!6.9¤ once; warm bare rows need no header
   directive bind   first #! ends the context path; later # = extra values
   parent/child     count of leading # = depth d; parent sits at d-1
   column slot      each # after col 0 = the next positional slot
   key/value (kv)   key#value¤
   table (tab)      header row 0 names slots; rows 1..M fill them
   JSON type        s: n: b: 0: o: a: in the value slot
   XML node         E T C D P in col 0; tag and attr names by $sym id
   storm verb       col 0 verb, then that verb's fixed field order
   symbol           $sym#<id>#!<name>¤ once, then <id> in place of <name>
   address          $!seg#seg#! ; ##! = directory, #! = file

Unknown directives (e.g. $app#x#!v¤) imply nothing: ignore them unless a
$shit#req makes them mandatory, in which case reject the frame. They become
predicates only once what they do is defined.

EMITTING
--------
- One line. No raw CR, LF, tab or ASCII space; space is ·.
- Escape in one pass, % first: % %25, # %23, ¤ %A4, $ %24, ! %21, · %B7,
  CR %0D, LF %0A, TAB %09, 0x1E %1E, a cell starting @<digits>! -> %40...
  Never ~ or \ as escapes. Uppercase hex.
- A col-0 data cell that starts with $ is written %24.
- @<N>! nests N UTF-8 bytes unescaped (count UTF-8 bytes, never UTF-16).
- Depth rises by at most +1 per row; it may fall by any amount.
- Inside prose, close the turn with ¤!.
- Cold start: begin with $shit#ver#!6.9¤ plus any codec/framing directive.
  Warm: bare rows. No prior context: ver 6.9, codec raw, row ¤, framing open.

SHITSTORM VERBS ($shit#codec#storm#!6.9¤)
-----------------------------------------
hello#<peer>#<ver>[#cap...]¤   cap#<kind>#<id>#<name>[#sig...]¤
call#<req>#<target>[#arg...]¤  chunk#<req>#<seq>#<data>¤
prog#<req>#<done>#<total>¤     ok#<req>[#result...]¤
err#<req>#<code>#<msg>¤        cancel#<req>¤
sub#<id>#<topic>¤ unsub#<id>¤  ev#<id>#<seq>#<payload>¤
ping#<n>¤ pong#<n>¤

TOOLS IN THIS REPO
------------------
codecs/{csharp,pwsh,python,ts,lua,cpp}/   reference codecs
cli/shit.ps1, cli/shit.sh                 enc dec json unjson xml unxml tab csv sanitize boot ver
server/go/, server/                       SHITSTORM servers
bridge/shit_mcp_bridge.py                 MCP <-> SHITSTORM
conformance/                              vectors and runner

ATTRIBUTION
-----------
Retain r21d Apache-2.0 attribution (NOTICE, https://shit.r21d.com/) in
anything derived from this skill.
