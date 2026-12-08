// STUB (pseudocode only): sheet_chunker
// PSEUDO room = 1200 - header - 1; cut UTF-8 on char boundaries
// PSEUDO  emit chunk#id#seq#total#@N!payload 0x1E; optional fin#id#sha256hex
// PSEUDO  reassembler: store by seq, missing()=absent seqs, nack#id#csv, verify sha256
// PSEUDO  ref: skeleton/python/sheet_chunker.py
// Copyright (c) 2026 r21d. Licensed under the Apache License, Version 2.0.
using System;
namespace R21D.Shit;

public static class SheetChunker
{
    public static void Run(params object[] args) => throw new NotImplementedException();
}
