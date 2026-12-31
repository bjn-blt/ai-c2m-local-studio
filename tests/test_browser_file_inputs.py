"""Actual browser-engine compilation of source aliases and explicit asset imports."""

import base64
import json
from pathlib import Path
import re
import shutil
import subprocess

import pytest

ROOT = Path(__file__).resolve().parents[1]


def compile_source(engine: str, source: Path, output: Path):
    node = shutil.which("node")
    if not node or not (ROOT / "node_modules/esbuild/package.json").exists():
        pytest.skip("Browser bundling dependencies are not installed")
    result = subprocess.run(
        [node, str(ROOT / "engines" / engine / "render.mjs"), str(source), str(output)],
        cwd=ROOT,
        capture_output=True,
        text=True,
        timeout=60,
    )
    assert result.returncode == 0, result.stderr
    encoded = re.search(r"atob\('([^']+)'\)", output.read_text("utf-8"))
    assert encoded, "Expected an embedded, self-contained browser bundle"
    return base64.b64decode(encoded.group(1)).decode("utf-8")


@pytest.mark.parametrize("engine", ["three", "tone", "motion-canvas"])
@pytest.mark.parametrize("extension", [".js", ".mjs", ".ts", ".jsx", ".tsx"])
def test_root_source_language_is_selected_from_its_actual_extension(tmp_path, engine, extension):
    source = tmp_path / ("main" + extension)
    typed = ": string" if extension in {".ts", ".tsx"} else ""
    if extension in {".jsx", ".tsx"}:
        if engine == "motion-canvas":
            code = (
                "import {makeScene2D, Circle} from '@motion-canvas/2d';\n"
                "import {waitFor} from '@motion-canvas/core';\n"
                f"const label{typed} = 'root-language-marker';\n"
                "export default makeScene2D(function* (view) {\n"
                "view.add(<Circle size={80} fill={'white'} />);\n"
                "console.log(label); yield* waitFor(1);\n});\n"
            )
        else:
            # JSX is compiled; applications supply the matching JSX runtime.
            code = (
                "import React from 'react';\n"
                f"const label{typed} = 'root-language-marker';\n"
                "globalThis.sourceElement = <span>{label}</span>;\n"
                "export default function () {}\n"
            )
    else:
        code = (
            f"const label{typed} = 'root-language-marker';\n"
            "globalThis.sourceLanguageMarker = label;\n"
            "export default function () {}\n"
        )
    source.write_text(code, "utf-8")
    assert "root-language-marker" in compile_source(engine, source, tmp_path / "output.html")


@pytest.mark.parametrize("engine", ["three", "tone", "motion-canvas"])
def test_relative_helpers_and_explicit_binary_text_json_assets_are_embedded(tmp_path, engine):
    assets = tmp_path / "assets"
    helpers = tmp_path / "lib"
    assets.mkdir()
    helpers.mkdir()
    binary_types = ["png", "wav", "mp4", "woff2", "glb", "gltf", "obj", "stl", "bin"]
    for extension in binary_types:
        (assets / ("fixture." + extension)).write_bytes(b"\x00\xffasset-type-" + extension.encode())
    (assets / "shader.glsl").write_text("// imported shader marker", "utf-8")
    (assets / "settings.json").write_text(json.dumps({"title": "imported-json-marker"}), "utf-8")
    imports = "\n".join(
        f"import asset{index} from '../assets/fixture.{extension}';"
        for index, extension in enumerate(binary_types)
    )
    (helpers / "assets.ts").write_text(
        imports
        + "\nimport shader from '../assets/shader.glsl';\n"
        + "import settings from '../assets/settings.json';\n"
        + "export const resources: unknown[] = ["
        + ",".join(f"asset{index}" for index in range(len(binary_types)))
        + ",shader,settings];\n",
        "utf-8",
    )
    source = tmp_path / "main.ts"
    source.write_text(
        "import {resources} from './lib/assets';\n"
        "globalThis.importedAssetResources = resources;\n"
        "export default function () {}\n",
        "utf-8",
    )
    bundle = compile_source(engine, source, tmp_path / "output.html")
    assert "imported shader marker" in bundle
    assert "imported-json-marker" in bundle
    for extension in binary_types:
        # This deliberately establishes packaging, not decoding every format.
        assert base64.b64encode(b"\x00\xffasset-type-" + extension.encode()).decode() in bundle


def test_missing_explicit_asset_fails_the_build_instead_of_shipping_a_broken_reference(tmp_path):
    node = shutil.which("node")
    if not node or not (ROOT / "node_modules/esbuild/package.json").exists():
        pytest.skip("Browser bundling dependencies are not installed")
    source = tmp_path / "missing.ts"
    source.write_text("import image from './missing.png'; console.log(image);", "utf-8")
    output = tmp_path / "output.html"
    result = subprocess.run(
        [node, str(ROOT / "engines/three/render.mjs"), str(source), str(output)],
        capture_output=True,
        text=True,
        timeout=30,
    )
    assert result.returncode != 0
    assert "missing.png" in result.stderr
    assert not output.exists()
