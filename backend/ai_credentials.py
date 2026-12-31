"""Endpoint-scoped API keys: session memory, or user-bound Windows DPAPI blobs."""

from __future__ import annotations

import base64
import ctypes
import hashlib
import json
import os
from pathlib import Path
import threading
import uuid

LOCK = threading.RLock()
_SESSION: dict[tuple[str, str], str] = {}


def remember_available() -> bool:
    return os.name == "nt"


def scope(kind: str, endpoint: str) -> str:
    return hashlib.sha256((kind + "\0" + endpoint).encode("utf-8")).hexdigest()


def _identity(data: Path, identity: str) -> tuple[str, str]:
    return str(data.resolve()), identity


def _sealed(data: Path) -> dict[str, str]:
    try:
        path = data / "ai-credentials.json"
        if path.is_symlink() or path.stat().st_size > 1024 * 1024:
            return {}
        value = json.loads(path.read_text(encoding="utf-8"))
        if value.get("version") != 1 or not isinstance(value.get("keys"), dict):
            return {}
        return {
            key: blob
            for key, blob in value["keys"].items()
            if isinstance(key, str) and isinstance(blob, str)
        }
    except (OSError, ValueError, AttributeError):
        return {}


def _persist(data: Path, keys: dict[str, str]) -> None:
    data.mkdir(parents=True, exist_ok=True)
    path = data / "ai-credentials.json"
    if path.is_symlink():
        raise OSError("Credential storage is unavailable")
    temporary = data / (".ai-credentials-" + uuid.uuid4().hex + ".tmp")
    try:
        temporary.write_text(json.dumps({"version": 1, "keys": keys}), encoding="utf-8")
        temporary.replace(path)
    finally:
        temporary.unlink(missing_ok=True)


class _Blob(ctypes.Structure):
    _fields_ = [("length", ctypes.c_ulong), ("data", ctypes.POINTER(ctypes.c_ubyte))]


def _dpapi(payload: bytes, identity: str, *, encrypt: bool) -> bytes:
    if not remember_available():
        raise OSError("Encrypted credential storage is only available on Windows")
    from ctypes import wintypes

    crypt = ctypes.WinDLL("crypt32", use_last_error=True)
    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    source_buffer = ctypes.create_string_buffer(payload)
    entropy_buffer = ctypes.create_string_buffer(identity.encode("ascii"))
    source = _Blob(len(payload), ctypes.cast(source_buffer, ctypes.POINTER(ctypes.c_ubyte)))
    entropy = _Blob(len(identity), ctypes.cast(entropy_buffer, ctypes.POINTER(ctypes.c_ubyte)))
    output = _Blob()
    function = crypt.CryptProtectData if encrypt else crypt.CryptUnprotectData
    function.argtypes = [
        ctypes.POINTER(_Blob),
        wintypes.LPCWSTR if encrypt else ctypes.POINTER(wintypes.LPWSTR),
        ctypes.POINTER(_Blob),
        ctypes.c_void_p,
        ctypes.c_void_p,
        wintypes.DWORD,
        ctypes.POINTER(_Blob),
    ]
    function.restype = wintypes.BOOL
    kernel.LocalFree.argtypes = [ctypes.c_void_p]
    kernel.LocalFree.restype = ctypes.c_void_p
    try:
        if not function(
            ctypes.byref(source), None, ctypes.byref(entropy), None, None, 1, ctypes.byref(output)
        ):
            raise OSError("Encrypted credential storage is unavailable")
        return ctypes.string_at(output.data, output.length)
    finally:
        ctypes.memset(source_buffer, 0, len(source_buffer))
        if output.data:
            ctypes.memset(output.data, 0, output.length)
            kernel.LocalFree(output.data)


def get(data: Path, identity: str) -> tuple[str | None, str]:
    with LOCK:
        key = _SESSION.get(_identity(data, identity))
        if key is not None:
            return key, "session"
        encoded = _sealed(data).get(identity)
        if encoded and remember_available():
            try:
                value = _dpapi(base64.b64decode(encoded, validate=True), identity, encrypt=False)
                return value.decode("utf-8"), "encrypted"
            except (OSError, ValueError, UnicodeError):
                pass
        return None, "none"


def put(data: Path, identity: str, key: str, *, remember: bool) -> None:
    with LOCK:
        sealed = _sealed(data)
        if remember:
            encoded = base64.b64encode(_dpapi(key.encode("utf-8"), identity, encrypt=True)).decode(
                "ascii"
            )
            sealed[identity] = encoded
            _persist(data, sealed)
            _SESSION.pop(_identity(data, identity), None)
        else:
            if identity in sealed:
                del sealed[identity]
                _persist(data, sealed)
            _SESSION[_identity(data, identity)] = key


def clear(data: Path, identity: str) -> None:
    with LOCK:
        sealed = _sealed(data)
        if identity in sealed:
            del sealed[identity]
            _persist(data, sealed)
        _SESSION.pop(_identity(data, identity), None)
