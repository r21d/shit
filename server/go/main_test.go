package main

import (
	"bytes"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestHandshakeExact(t *testing.T) {
	want := "$shit#ver#!6.9\u00a4$shit#codec#storm#!6.9\u00a4$sym#0#!fs.read\u00a4$sym#1#!fs.list\u00a4$sym#2#!tab.query\u00a4$sym#3#!echo\u00a4hello#shitserver-go#6.9#stream#cancel\u00a4cap#tool#0#fs.read#path\u00a4cap#tool#1#fs.list#dir\u00a4cap#tool#2#tab.query#file#col#val\u00a4cap#tool#3#echo#args\u00a4"
	if handshake != want {
		t.Fatalf("handshake mismatch\n got %q\nwant %q", handshake, want)
	}
	if strings.ContainsAny(handshake, "\r\n~\\") {
		t.Fatal("handshake contains forbidden bytes")
	}
}

func TestPingEchoOpaqueAndInert(t *testing.T) {
	dir := t.TempDir()
	// inner currency sign is 2 bytes and must not close the outer row
	in := "ping#n1\r\n\u00a4echo#hello\u00b7world\u00a4call#r9#3#@2!\u00a4\u00a4"
	var out bytes.Buffer
	if err := serve(strings.NewReader(in), &out, dir); err != nil {
		t.Fatal(err)
	}
	got := out.String()
	if !strings.HasPrefix(got, handshake) {
		t.Fatalf("missing handshake: %q", got)
	}
	body := strings.TrimPrefix(got, handshake)
	if strings.ContainsAny(body, "\r\n") {
		t.Fatalf("response has raw newline: %q", body)
	}
	if !strings.Contains(body, "pong#n1\u00a4") {
		t.Fatalf("missing pong: %q", body)
	}
	if !strings.Contains(body, "chunk#echo#0#hello\u00b7world\u00a4") {
		t.Fatalf("missing echo chunk: %q", body)
	}
	if !strings.Contains(body, "chunk#r9#0#@2!\u00a4\u00a4") {
		t.Fatalf("opaque slice failed: %q", body)
	}
}

func TestSandboxListReadQueryCancel(t *testing.T) {
	dir := t.TempDir()
	tab := "$shit#ver#!6.9\u00a4$shit#codec#tab#!6.9\u00a4id#name\u00a4#ada\u00a41#lin\u00a4"
	if err := os.WriteFile(filepath.Join(dir, "people.shit"), []byte(tab), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "note.txt"), []byte("abc"), 0o644); err != nil {
		t.Fatal(err)
	}
	in := strings.Join([]string{
		"fs.list#dir=.",
		"fs.read#path=note.txt",
		"tab.query#file=people.shit#col=name#val=ada",
		"fs.read#path=../note.txt",
		"cancel#r7",
	}, "\u00a4") + "\u00a4"
	var out bytes.Buffer
	if err := serve(strings.NewReader(in), &out, dir); err != nil {
		t.Fatal(err)
	}
	body := strings.TrimPrefix(out.String(), handshake)
	if !strings.Contains(body, "chunk#fs.list#") || !strings.Contains(body, "note.txt") {
		t.Fatalf("list: %q", body)
	}
	if !strings.Contains(body, "chunk#fs.read#0#@3!abc\u00a4") || !strings.Contains(body, "ok#fs.read#bytes=3\u00a4") {
		t.Fatalf("read: %q", body)
	}
	if !strings.Contains(body, "ok#tab.query#@") || !strings.Contains(body, "id#name\u00a4#ada\u00a4") {
		t.Fatalf("query: %q", body)
	}
	if strings.Contains(body, "1#lin") && strings.Contains(strings.Split(body, "ok#tab.query#")[1], "1#lin") {
		t.Fatalf("filter leaked lin: %q", body)
	}
	if !strings.Contains(body, "err#fs.read#EPERM#") {
		t.Fatalf("sandbox: %q", body)
	}
	if !strings.Contains(body, "err#r7#CANCELLED#") {
		t.Fatalf("cancel: %q", body)
	}
}
