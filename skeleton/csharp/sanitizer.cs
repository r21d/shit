// STUB (pseudocode only): sanitizer
// PSEUDO 1 strip fences; 2 extract span from '$shit#' to '¤!'; 3 drop CR/LF
// PSEUDO  4 space -> U+00B7; 5 recount @N! innermost first then wire#bytes
// PSEUDO  return (text, sha256 of original bytes)
// PSEUDO  ref: skeleton/python/sanitizer.py (step 5 still TODO there)
// Copyright (c) 2026 r21d. Licensed under the Apache License, Version 2.0.
using System;
namespace R21D.Shit;

public static class Sanitizer
{
    public static void Run(params object[] args) => throw new NotImplementedException();
}
