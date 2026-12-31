"""Runs inside Blender's Python interpreter, after command-line setup."""

from pathlib import Path
import os
import runpy
import sys

import bpy


def main():
    arguments = sys.argv[sys.argv.index("--") + 1 :]
    if len(arguments) != 2:
        raise ValueError("Blender driver requires a scene.py path and output path.")
    source, output = (Path(arg).resolve() for arg in arguments)
    sys.path.insert(0, str(source.parent))
    os.chdir(source.parent)
    sys.argv = [str(source)]
    # Source remains ordinary Blender Python. It describes the scene; the
    # adapter performs the chosen export after source evaluation.
    runpy.run_path(str(source), run_name="__main__", init_globals={"STUDIO_OUTPUT": str(output)})
    scene = bpy.context.scene
    extension = output.suffix.lower()
    if extension in {".png", ".mp4"} and scene.camera is None:
        raise ValueError("The scene has no active camera. Assign scene.camera before rendering.")
    scene.render.filepath = str(output)
    scene.render.use_file_extension = True
    if extension == ".png":
        scene.render.image_settings.file_format = "PNG"
        scene.render.image_settings.color_mode = "RGBA"
        bpy.ops.render.render(write_still=True)
    elif extension == ".mp4":
        if scene.frame_end < scene.frame_start:
            raise ValueError("The animation frame range is empty.")
        scene.render.image_settings.file_format = "FFMPEG"
        scene.render.ffmpeg.format = "MPEG4"
        scene.render.ffmpeg.codec = "H264"
        scene.render.ffmpeg.constant_rate_factor = "MEDIUM"
        bpy.ops.render.render(animation=True)
    elif extension == ".glb":
        bpy.ops.export_scene.gltf(filepath=str(output), export_format="GLB", use_visible=True)
    elif extension == ".blend":
        bpy.ops.wm.save_as_mainfile(filepath=str(output), check_existing=False)
    else:
        raise ValueError("Unsupported Blender export format: " + extension)


if __name__ == "__main__":
    main()
