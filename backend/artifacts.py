"""Artifact format recognition uses content before a declared MIME or extension."""

from __future__ import annotations

import json
import re
import struct
from pathlib import Path


def detect_format(path: Path, declared: str = "application/octet-stream") -> tuple[str, str]:
    with path.open("rb") as stream:
        head = stream.read(8192)
    ext = path.suffix.lower()
    if head.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png", "image"
    if head.startswith(b"\xff\xd8\xff"):
        return "image/jpeg", "image"
    if head.startswith((b"GIF87a", b"GIF89a")):
        return "image/gif", "image"
    if head.startswith(b"BM"):
        return "image/bmp", "image"
    if head.startswith(b"fLaC"):
        return "audio/flac", "audio"
    if head[:4] == b"RIFF" and head[8:12] == b"WEBP":
        return "image/webp", "image"
    if head[:4] == b"RIFF" and head[8:12] == b"WAVE":
        return "audio/wav", "audio"
    if head.startswith(b"OggS"):
        return (
            "audio/ogg" if b"theora" not in head else "video/ogg",
            "audio" if b"theora" not in head else "video",
        )
    if head.startswith(b"ID3") or len(head) > 1 and head[0] == 0xFF and head[1] & 0xE0 == 0xE0:
        return "audio/mpeg", "audio"
    if head[4:8] == b"ftyp":
        if head[8:12] in {b"avif", b"avis"}:
            return "image/avif", "image"
        if head[8:12] in {b"M4A ", b"M4B ", b"F4A "}:
            return "audio/mp4", "audio"
        return "video/mp4", "video"
    if head.startswith(b"\x1aE\xdf\xa3"):
        return "video/webm", "video"
    if head.startswith(b"%PDF-"):
        return "application/pdf", "document"
    if head.startswith(b"glTF"):
        return "model/gltf-binary", "model"
    if re.search(rb"<svg(?:\s|>)", head, re.I):
        return "image/svg+xml", "image"
    if re.match(rb"\s*(?:<!doctype\s+html|<html|<!--)", head, re.I):
        return "text/html", "interactive"
    if ext == ".stl":
        binary = (
            len(head) >= 84 and 84 + struct.unpack("<I", head[80:84])[0] * 50 == path.stat().st_size
        )
        if binary or head.lstrip().startswith(b"solid") and b"facet" in head:
            return "model/stl", "model"
    if ext == ".obj" and re.search(rb"(?m)^v\s+[-.\d]", head):
        return "model/obj", "model"
    if ext == ".gltf":
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
            if isinstance(data.get("asset"), dict) and "version" in data["asset"]:
                return "model/gltf+json", "model"
        except (ValueError, UnicodeError, AttributeError):
            pass
    # Unknown text stays downloadable, never executed because of an unverified declaration.
    return "application/octet-stream", "unknown"
