# Copyright (c) 2026 r21d. Licensed under the Apache License, Version 2.0.
"""Python value <-> SHIT JSON profile (empty keys via @0!)."""
from common import codec
def to_shit(v): return codec.encode_json(v, include_header=True)
def from_shit(w): return codec.decode_json(w)
