# Copyright (c) 2026 r21d. Licensed under the Apache License, Version 2.0.
"""Boundary sanitizer: core sanitize_boundary (steps 1-5) plus sha256 audit digest of the original bytes."""
import hashlib
from common import codec
def sanitize(text):
    return codec.sanitize_boundary(text), hashlib.sha256(text.encode("utf-8")).hexdigest()
