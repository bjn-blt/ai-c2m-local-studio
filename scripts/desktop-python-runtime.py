"""Stage a relocatable Windows Python runtime without copying a virtualenv."""

from __future__ import annotations

import argparse
import importlib.metadata as metadata
import json
from pathlib import Path
import platform
import shutil
import sys

from packaging.markers import default_environment
from packaging.requirements import Requirement
from packaging.utils import canonicalize_name


CORE = ("fastapi", "uvicorn", "httpx", "httpcore", "anyio")
IGNORED = {"__pycache__", "site-packages", "test", "tests", "idlelib", "tkinter", "ensurepip"}


def copy_stdlib(source: Path, target: Path) -> None:
    def ignore(_directory: str, names: list[str]) -> set[str]:
        return {name for name in names if name in IGNORED or name.endswith((".pyc", ".pyo"))}

    shutil.copytree(source, target, ignore=ignore)


def dependencies(names: tuple[str, ...]) -> list[metadata.Distribution]:
    """Resolve active, non-extra requirements from the build environment."""
    environment = {**default_environment(), "extra": ""}
    pending = list(names)
    selected: dict[str, metadata.Distribution] = {}
    while pending:
        name = pending.pop()
        key = canonicalize_name(name)
        if key in selected:
            continue
        distribution = metadata.distribution(name)
        selected[key] = distribution
        for value in distribution.requires or []:
            requirement = Requirement(value)
            if requirement.marker and not requirement.marker.evaluate(environment):
                continue
            installed = metadata.distribution(requirement.name)
            if requirement.specifier and installed.version not in requirement.specifier:
                raise RuntimeError(f"{name} requires {requirement}, installed {installed.version}")
            if requirement.extras:
                raise RuntimeError(f"Explicit dependency extras need review: {name}: {requirement}")
            pending.append(requirement.name)
    return [selected[key] for key in sorted(selected)]


def copy_distribution(distribution: metadata.Distribution, target: Path) -> dict[str, str]:
    base = Path(distribution.locate_file("")).resolve()
    files = distribution.files
    if files is None:
        raise RuntimeError(f"No file inventory for {distribution.metadata['Name']}")
    copied = 0
    for relative in files:
        source = Path(distribution.locate_file(relative))
        # RECORD can reference host Scripts executables; these are never needed
        # when the packaged interpreter starts uvicorn with python -m.
        if source.is_symlink() or not source.resolve().is_relative_to(base):
            continue
        path = source.relative_to(base)
        if "__pycache__" in path.parts or path.suffix in {".pyc", ".pyo"}:
            continue
        if not source.is_file():
            raise RuntimeError(f"Installed distribution file is missing: {relative}")
        destination = target / path
        destination.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(source, destination)
        copied += 1
    if not copied:
        raise RuntimeError(f"No files copied for {distribution.metadata['Name']}")
    info = distribution.metadata
    license_value = info.get("License-Expression") or info.get("License")
    if not license_value:
        license_value = "; ".join(
            value.removeprefix("License :: ")
            for value in info.get_all("Classifier", [])
            if value.startswith("License :: ")
        )
    return {
        "name": info["Name"],
        "version": distribution.version,
        "license": license_value or "UNKNOWN",
    }


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("target", type=Path)
    parser.add_argument("--typst-site-packages", type=Path)
    args = parser.parse_args()
    if sys.platform != "win32" or platform.machine().lower() not in {"amd64", "x86_64"}:
        raise RuntimeError("The desktop runtime currently supports Windows x64 only.")
    if sys.version_info[:2] != (3, 12):
        raise RuntimeError(
            "The desktop build requires Python 3.12; review runtime DLLs before changing it."
        )
    target = args.target.resolve()
    target.mkdir(parents=True, exist_ok=False)
    base = Path(sys.base_prefix).resolve()
    for name in ("python.exe", "python3.dll", "python312.dll", "vcruntime140.dll"):
        if not (base / name).is_file():
            raise RuntimeError(f"Required base interpreter file is missing: {name}")
    for source in base.iterdir():
        if source.is_file() and (
            source.suffix.lower() == ".dll"
            or source.name in {"python.exe", "pythonw.exe"}
            or source.name.upper().startswith(("LICENSE", "COPYING"))
        ):
            shutil.copy2(source, target / source.name)
    shutil.copytree(
        base / "DLLs", target / "DLLs", ignore=shutil.ignore_patterns("__pycache__", "*.pyc")
    )
    copy_stdlib(base / "Lib", target / "Lib")
    packages = target / "Lib" / "site-packages"
    packages.mkdir()
    inventory = [copy_distribution(item, packages) for item in dependencies(CORE)]
    if args.typst_site_packages:
        candidates = list(metadata.distributions(path=[str(args.typst_site_packages)]))
        typst = next(
            (item for item in candidates if canonicalize_name(item.metadata["Name"]) == "typst"),
            None,
        )
        if typst is None or typst.requires:
            raise RuntimeError("Optional Typst wheel is absent or its dependency contract changed.")
        inventory.append(copy_distribution(typst, packages))
    # The DLL-named _pth file disables registry, PYTHONPATH and user-site lookup.
    # All entries are relative to the interpreter, so the app can move machines.
    (target / "python312._pth").write_text(
        "Lib\nLib/site-packages\nDLLs\n../../studio\nimport site\n", encoding="utf-8"
    )
    (target / "runtime-manifest.json").write_text(
        json.dumps(
            {"python": platform.python_version(), "platform": "win32-x64", "packages": inventory},
            indent=2,
        )
        + "\n",
        encoding="utf-8",
    )
    print(f"Staged Python {platform.python_version()} with {len(inventory)} runtime distributions.")


if __name__ == "__main__":
    main()
