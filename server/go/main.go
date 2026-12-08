// SHITSTORM v6.9 server (SPEC.txt Section 12.5).
// Copyright (c) 2026 r21d. Licensed under the Apache License, Version 2.0.
// Zero module dependencies. Go 1.22+.
package main

import (
	"bufio"
	"flag"
	"fmt"
	"io"
	"net"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"unicode/utf8"
)

const (
	version   = "6.9"
	maxFrame  = 16 << 20
	chunkSize = 96
	handshake = "$shit#ver#!6.9\u00a4$shit#codec#storm#!6.9\u00a4$sym#0#!fs.read\u00a4$sym#1#!fs.list\u00a4$sym#2#!tab.query\u00a4$sym#3#!echo\u00a4hello#shitserver-go#6.9#stream#cancel\u00a4cap#tool#0#fs.read#path\u00a4cap#tool#1#fs.list#dir\u00a4cap#tool#2#tab.query#file#col#val\u00a4cap#tool#3#echo#args\u00a4"
)

var defaultSyms = map[string]string{
	"0": "fs.read",
	"1": "fs.list",
	"2": "tab.query",
	"3": "echo",
}

type cell struct {
	opaque bool
	val    string
	raw    []byte
}

func main() {
	listen := flag.String("listen", "", "optional TCP listen address; default is stdio")
	root := flag.String("root", ".", "sandboxed workspace root")
	flag.Parse()
	abs, err := filepath.Abs(*root)
	if err != nil {
		fmt.Fprintf(os.Stderr, "root: %v\n", err)
		os.Exit(1)
	}
	info, err := os.Stat(abs)
	if err != nil || !info.IsDir() {
		fmt.Fprintf(os.Stderr, "root is not a directory\n")
		os.Exit(1)
	}
	if *listen == "" {
		if err := serve(os.Stdin, os.Stdout, abs); err != nil && err != io.EOF {
			fmt.Fprintf(os.Stderr, "%v\n", err)
			os.Exit(1)
		}
		return
	}
	ln, err := net.Listen("tcp", *listen)
	if err != nil {
		fmt.Fprintf(os.Stderr, "listen: %v\n", err)
		os.Exit(1)
	}
	defer ln.Close()
	for {
		conn, err := ln.Accept()
		if err != nil {
			continue
		}
		go func(c net.Conn) {
			defer c.Close()
			_ = serve(c, c, abs)
		}(conn)
	}
}

func serve(r io.Reader, w io.Writer, root string) error {
	bw := bufio.NewWriter(w)
	if _, err := io.WriteString(bw, handshake); err != nil {
		return err
	}
	if err := bw.Flush(); err != nil {
		return err
	}
	br := bufio.NewReader(r)
	var canon []byte
	syms := map[string]string{}
	for k, v := range defaultSyms {
		syms[k] = v
	}
	cancelled := map[string]bool{}
	for {
		b, err := br.ReadByte()
		if err == io.EOF {
			if len(canon) > 0 {
				_, werr := dispatchAll(bw, canon, root, syms, cancelled, true)
				if werr != nil {
					return werr
				}
			}
			return nil
		}
		if err != nil {
			return err
		}
		if b == '\n' || b == '\r' {
			continue
		}
		canon = append(canon, b)
		rest, err := dispatchAll(bw, canon, root, syms, cancelled, false)
		if err != nil {
			return err
		}
		canon = rest
	}
}

func dispatchAll(bw *bufio.Writer, buf []byte, root string, syms map[string]string, cancelled map[string]bool, atEOF bool) ([]byte, error) {
	for len(buf) > 0 {
		rows, rest, need, err := takeRows(buf)
		if need && !atEOF {
			return buf, nil
		}
		if err != nil {
			if werr := writeString(bw, row("err", "sys", "PARSE", err.Error())); werr != nil {
				return nil, werr
			}
			return nil, nil
		}
		if len(rows) == 0 {
			if atEOF && len(rest) > 0 {
				_ = writeString(bw, row("err", "sys", "TRUNCATED", "incomplete row"))
			}
			return rest, nil
		}
		for _, cells := range rows {
			if len(cells) == 0 {
				continue
			}
			out := handleRow(cells, root, syms, cancelled)
			if out == "" {
				continue
			}
			if err := writeString(bw, out); err != nil {
				return nil, err
			}
		}
		buf = rest
		if len(rows) == 0 {
			break
		}
	}
	return buf, nil
}

func writeString(bw *bufio.Writer, s string) error {
	if _, err := io.WriteString(bw, s); err != nil {
		return err
	}
	return bw.Flush()
}

func handleRow(cells []cell, root string, syms map[string]string, cancelled map[string]bool) string {
	if strings.HasPrefix(cells[0].val, "$") {
		noteSym(cells, syms)
		return ""
	}
	verb := cells[0].val
	if verb == "" {
		return ""
	}
	switch verb {
	case "hello", "cap", "pong", "ok", "err", "chunk", "prog", "ev", "sub", "unsub":
		return ""
	case "ping":
		nonce := ""
		if len(cells) > 1 {
			nonce = cells[1].val
		}
		return row("pong", nonce)
	case "cancel":
		id := "cancel"
		if len(cells) > 1 {
			id = cells[1].val
		}
		cancelled[id] = true
		return row("err", id, "CANCELLED", "request cancelled")
	case "call":
		if len(cells) < 3 {
			return row("err", "sys", "BAD_CALL", "call requires id and target")
		}
		id := cells[1].val
		if cancelled[id] {
			return row("err", id, "CANCELLED", "request cancelled")
		}
		target := resolve(cells[2].val, syms)
		return runTool(id, target, cells[3:], root, cancelled)
	default:
		id := verb
		return runTool(id, verb, cells[1:], root, cancelled)
	}
}

func noteSym(cells []cell, syms map[string]string) {
	if cells[0].val != "$sym" || len(cells) < 3 {
		return
	}
	id := cells[1].val
	name := cells[2].val
	if strings.HasPrefix(name, "!") {
		name = name[1:]
	}
	if id != "" && name != "" {
		syms[id] = name
	}
}

func resolve(target string, syms map[string]string) string {
	if name, ok := syms[target]; ok {
		return name
	}
	return target
}

func runTool(id, name string, args []cell, root string, cancelled map[string]bool) string {
	if cancelled[id] {
		return row("err", id, "CANCELLED", "request cancelled")
	}
	switch name {
	case "echo":
		var b strings.Builder
		for i, a := range args {
			if cancelled[id] {
				return b.String() + row("err", id, "CANCELLED", "request cancelled")
			}
			val := a.val
			if a.opaque {
				b.WriteString(opaqueRow([]string{"chunk", id, strconv.Itoa(i)}, a.raw))
				continue
			}
			b.WriteString(row("chunk", id, strconv.Itoa(i), val))
		}
		b.WriteString(row("ok", id, "done"))
		return b.String()
	case "fs.list":
		dir := arg(args, "dir", ".")
		if dir == "" {
			dir = "."
		}
		full, err := safeJoin(root, dir)
		if err != nil {
			return row("err", id, "EPERM", err.Error())
		}
		entries, err := os.ReadDir(full)
		if err != nil {
			return row("err", id, "EIO", err.Error())
		}
		names := make([]string, 0, len(entries))
		for _, e := range entries {
			names = append(names, e.Name())
		}
		sort.Strings(names)
		var b strings.Builder
		for i, name := range names {
			if cancelled[id] {
				return b.String() + row("err", id, "CANCELLED", "request cancelled")
			}
			b.WriteString(row("chunk", id, strconv.Itoa(i), name))
		}
		b.WriteString(row("ok", id, "count="+strconv.Itoa(len(names))))
		return b.String()
	case "fs.read":
		p := arg(args, "path", "")
		if p == "" {
			return row("err", id, "EINVAL", "path required")
		}
		full, err := safeJoin(root, p)
		if err != nil {
			return row("err", id, "EPERM", err.Error())
		}
		f, err := os.Open(full)
		if err != nil {
			return row("err", id, "ENOENT", err.Error())
		}
		defer f.Close()
		st, err := f.Stat()
		if err != nil {
			return row("err", id, "EIO", err.Error())
		}
		if st.IsDir() {
			return row("err", id, "EISDIR", "path is a directory")
		}
		if st.Size() > maxFrame {
			return row("err", id, "E2BIG", "file exceeds frame cap")
		}
		data, err := io.ReadAll(f)
		if err != nil {
			return row("err", id, "EIO", err.Error())
		}
		var b strings.Builder
		seq := 0
		for off := 0; off < len(data); {
			if cancelled[id] {
				return b.String() + row("err", id, "CANCELLED", "request cancelled")
			}
			n := chunkSize
			if off+n > len(data) {
				n = len(data) - off
			}
			for n > 0 && !utf8.Valid(data[off:off+n]) {
				n--
			}
			if n == 0 {
				n = 1
			}
			part := data[off : off+n]
			b.WriteString(opaqueRow([]string{"chunk", id, strconv.Itoa(seq)}, part))
			seq++
			off += n
		}
		b.WriteString(row("ok", id, "bytes="+strconv.Itoa(len(data))))
		return b.String()
	case "tab.query":
		file := arg(args, "file", "")
		col := arg(args, "col", "")
		val := arg(args, "val", "")
		pos := positional(args)
		if file == "" && len(pos) > 0 {
			file = pos[0]
		}
		if col == "" && len(pos) > 1 {
			col = pos[1]
		}
		if val == "" && len(pos) > 2 {
			val = pos[2]
		}
		if file == "" || col == "" {
			return row("err", id, "EINVAL", "file and col required")
		}
		full, err := safeJoin(root, file)
		if err != nil {
			return row("err", id, "EPERM", err.Error())
		}
		raw, err := os.ReadFile(full)
		if err != nil {
			return row("err", id, "ENOENT", err.Error())
		}
		if len(raw) > maxFrame {
			return row("err", id, "E2BIG", "file exceeds frame cap")
		}
		clean := stripInert(raw)
		body, err := filterTab(clean, col, val)
		if err != nil {
			return row("err", id, "EBADTAB", err.Error())
		}
		return opaqueRow([]string{"ok", id}, []byte(body))
	default:
		return row("err", id, "NOT_FOUND", "unknown tool: "+name)
	}
}

func arg(args []cell, key, fallback string) string {
	prefix := key + "="
	for _, a := range args {
		if a.opaque {
			continue
		}
		if strings.HasPrefix(a.val, prefix) {
			return a.val[len(prefix):]
		}
	}
	return fallback
}

func positional(args []cell) []string {
	var out []string
	for _, a := range args {
		if a.opaque || strings.Contains(a.val, "=") {
			continue
		}
		out = append(out, a.val)
	}
	return out
}

func safeJoin(root, rel string) (string, error) {
	rel = strings.ReplaceAll(rel, "\\", "/")
	if strings.Contains(rel, "\x00") {
		return "", fmt.Errorf("path escapes sandbox")
	}
	clean := filepath.Clean(rel)
	if filepath.IsAbs(clean) {
		return "", fmt.Errorf("path escapes sandbox")
	}
	full := filepath.Join(root, clean)
	absRoot, err := filepath.Abs(root)
	if err != nil {
		return "", err
	}
	absFull, err := filepath.Abs(full)
	if err != nil {
		return "", err
	}
	if absFull != absRoot && !strings.HasPrefix(absFull, absRoot+string(os.PathSeparator)) {
		return "", fmt.Errorf("path escapes sandbox")
	}
	return absFull, nil
}

func filterTab(clean []byte, col, val string) (string, error) {
	rows, rest, _, err := takeRowsMode(clean, true)
	if err != nil {
		return "", err
	}
	if len(rest) != 0 {
		return "", fmt.Errorf("truncated tabular wire")
	}
	var data [][]cell
	for _, r := range rows {
		if len(r) == 0 || strings.HasPrefix(r[0].val, "$") {
			continue
		}
		data = append(data, r)
	}
	if len(data) == 0 {
		return "", fmt.Errorf("no tabular rows")
	}
	idx := -1
	for i, c := range data[0] {
		if c.val == col {
			idx = i
			break
		}
	}
	if idx < 0 {
		return "", fmt.Errorf("unknown column")
	}
	width := len(data[0])
	var b strings.Builder
	b.WriteString("$shit#ver#!6.9")
	b.WriteString("\u00a4$shit#codec#tab#!6.9\u00a4")
	b.WriteString(joinCells(data[0]))
	b.WriteString("\u00a4")
	matched := 0
	for _, r := range data[1:] {
		if len(r) != width {
			return "", fmt.Errorf("tabular row width mismatch")
		}
		if r[idx].val == val {
			b.WriteString(joinCells(r))
			b.WriteString("\u00a4")
			matched++
		}
	}
	_ = matched
	return b.String(), nil
}

func joinCells(cells []cell) string {
	parts := make([]string, len(cells))
	for i, c := range cells {
		if c.opaque {
			parts[i] = "@" + strconv.Itoa(len(c.raw)) + "!" + string(c.raw)
			continue
		}
		parts[i] = escapeCell(c.val)
	}
	return strings.Join(parts, "#")
}

func row(cells ...string) string {
	esc := make([]string, len(cells))
	for i, c := range cells {
		esc[i] = escapeCell(c)
	}
	return strings.Join(esc, "#") + "\u00a4"
}

func opaqueRow(prefix []string, payload []byte) string {
	esc := make([]string, len(prefix))
	for i, c := range prefix {
		esc[i] = escapeCell(c)
	}
	var b strings.Builder
	b.WriteString(strings.Join(esc, "#"))
	b.WriteByte('#')
	b.WriteByte('@')
	b.WriteString(strconv.Itoa(len(payload)))
	b.WriteByte('!')
	b.Write(payload)
	b.WriteString("\u00a4")
	return b.String()
}

func escapeCell(raw string) string {
	var b strings.Builder
	i := 0
	rs := []rune(raw)
	if len(rs) > 0 && rs[0] == '@' {
		j := 1
		for j < len(rs) && rs[j] >= '0' && rs[j] <= '9' {
			j++
		}
		if j > 1 && j < len(rs) && rs[j] == '!' {
			b.WriteString("%40")
			i = 1
		}
	}
	for _, r := range rs[i:] {
		switch r {
		case '%':
			b.WriteString("%25")
		case ' ':
			b.WriteString("\u00b7")
		case '\u00b7':
			b.WriteString("%B7")
		case '#':
			b.WriteString("%23")
		case '\u00a4':
			b.WriteString("%A4")
		case '$':
			b.WriteString("%24")
		case '!':
			b.WriteString("%21")
		case '\r':
			b.WriteString("%0D")
		case '\n':
			b.WriteString("%0A")
		case '\t':
			b.WriteString("%09")
		case 0x1e:
			b.WriteString("%1E")
		default:
			if r < 0x20 || r == 0x7f {
				fmt.Fprintf(&b, "%%%02X", r)
			} else {
				b.WriteRune(r)
			}
		}
	}
	return b.String()
}

func unescape(raw []byte) (string, error) {
	var b strings.Builder
	var pending []byte
	flush := func() error {
		if len(pending) == 0 {
			return nil
		}
		if !utf8.Valid(pending) {
			return fmt.Errorf("invalid UTF-8")
		}
		b.Write(pending)
		pending = pending[:0]
		return nil
	}
	for i := 0; i < len(raw); {
		if raw[i] == 0xc2 && i+1 < len(raw) && raw[i+1] == 0xb7 {
			if err := flush(); err != nil {
				return "", err
			}
			b.WriteByte(' ')
			i += 2
			continue
		}
		if raw[i] == '%' {
			if i+2 >= len(raw) || !isHex(raw[i+1]) || !isHex(raw[i+2]) {
				return "", fmt.Errorf("malformed percent escape")
			}
			v := hexVal(raw[i+1])<<4 | hexVal(raw[i+2])
			if v == 0xb7 {
				if err := flush(); err != nil {
					return "", err
				}
				b.WriteRune('\u00b7')
			} else if v == 0xa4 {
				if err := flush(); err != nil {
					return "", err
				}
				b.WriteRune('\u00a4')
			} else {
				pending = append(pending, v)
			}
			i += 3
			continue
		}
		pending = append(pending, raw[i])
		i++
	}
	if err := flush(); err != nil {
		return "", err
	}
	return b.String(), nil
}

func isHex(b byte) bool {
	return (b >= '0' && b <= '9') || (b >= 'A' && b <= 'F') || (b >= 'a' && b <= 'f')
}

func hexVal(b byte) byte {
	switch {
	case b <= '9':
		return b - '0'
	case b <= 'F':
		return b - 'A' + 10
	default:
		return b - 'a' + 10
	}
}

func stripInert(in []byte) []byte {
	out := make([]byte, 0, len(in))
	for _, b := range in {
		if b != '\n' && b != '\r' {
			out = append(out, b)
		}
	}
	return out
}

func sepLen(buf []byte, i int) int {
	if i < len(buf) && buf[i] == 0x1e {
		return 1
	}
	if i+1 < len(buf) && buf[i] == 0xc2 && buf[i+1] == 0xa4 {
		return 2
	}
	return 0
}

func takeRows(buf []byte) (rows [][]cell, rest []byte, need bool, err error) {
	return takeRowsMode(buf, false)
}

func takeRowsMode(buf []byte, tab bool) (rows [][]cell, rest []byte, need bool, err error) {
	i := 0
	n := len(buf)
	for i < n {
		if l := sepLen(buf, i); l > 0 {
			i += l
			if i < n && buf[i] == '!' {
				i++
			}
			continue
		}
		startRow := i
		if !tab {
			for i < n && buf[i] == '#' {
				i++
			}
		}
		var cells []cell
		rowDone := false
		if l := sepLen(buf, i); l > 0 {
			i += l
			rowDone = true
			cells = append(cells, cell{val: ""})
		}
		for !rowDone {
			if i >= n {
				return rows, buf[startRow:], true, nil
			}
			if buf[i] == '@' {
				j := i + 1
				for j < n && buf[j] >= '0' && buf[j] <= '9' {
					j++
				}
				if j == n {
					return rows, buf[startRow:], true, nil
				}
				if j > i+1 && buf[j] == '!' {
					num, convErr := strconv.Atoi(string(buf[i+1 : j]))
					if convErr != nil || num < 0 || num > maxFrame {
						return nil, nil, false, fmt.Errorf("bad opaque length")
					}
					pStart := j + 1
					pEnd := pStart + num
					if pEnd > n {
						return rows, buf[startRow:], true, nil
					}
					if !utf8.Valid(buf[pStart:pEnd]) {
						return nil, nil, false, fmt.Errorf("opaque span is not UTF-8")
					}
					raw := append([]byte(nil), buf[pStart:pEnd]...)
					cells = append(cells, cell{opaque: true, val: string(raw), raw: raw})
					i = pEnd
					if i >= n {
						return rows, buf[startRow:], true, nil
					}
					if buf[i] == 0xc2 && i+1 >= n {
						return rows, buf[startRow:], true, nil
					}
					if buf[i] == '#' {
						i++
						if i >= n {
							return rows, buf[startRow:], true, nil
						}
						if l := sepLen(buf, i); l > 0 {
							cells = append(cells, cell{val: ""})
							i += l
							rowDone = true
						}
						continue
					}
					if l := sepLen(buf, i); l > 0 {
						i += l
						rowDone = true
						continue
					}
					return nil, nil, false, fmt.Errorf("invalid byte after opaque cell")
				}
			}
			cStart := i
			closed := false
			for !closed {
				if i >= n {
					return rows, buf[startRow:], true, nil
				}
				if buf[i] == '#' {
					val, uerr := unescape(buf[cStart:i])
					if uerr != nil {
						return nil, nil, false, uerr
					}
					cells = append(cells, cell{val: val})
					i++
					if i >= n {
						return rows, buf[startRow:], true, nil
					}
					if l := sepLen(buf, i); l > 0 {
						cells = append(cells, cell{val: ""})
						i += l
						rowDone = true
					}
					closed = true
					continue
				}
				if l := sepLen(buf, i); l > 0 {
					val, uerr := unescape(buf[cStart:i])
					if uerr != nil {
						return nil, nil, false, uerr
					}
					cells = append(cells, cell{val: val})
					i += l
					rowDone = true
					closed = true
					continue
				}
				i++
			}
		}
		if i < n && buf[i] == '!' {
			i++
		}
		rows = append(rows, cells)
	}
	return rows, buf[i:], false, nil
}
