// STUB (pseudocode only): stream_rows
// PSEUDO read fixed buffer; scan bytes with cell_start flag
// PSEUDO  at cell start if '@' digits '!': skip N bytes (may span buffers: read more)
// PSEUDO  on 0x1E or C2 A4 emit row minus CR/LF; keep tail; at EOF tail must be empty or '!'
// PSEUDO  ref: skeleton/python/stream_rows.py
// Copyright (c) 2026 r21d. Licensed under the Apache License, Version 2.0.

export function stream_rows(..._a: unknown[]): never {
  throw new Error("stream_rows: not implemented");
}
