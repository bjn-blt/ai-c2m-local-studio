"""Portable API v1 Python adapter; the studio runner provides the SDK import."""
import html
import json

from backend.plugin_sdk import BaseAdapter, RenderContext


class Adapter(BaseAdapter):
    def discover(self):
        return {"api_version": 1, "name": "Python SVG SDK example"}

    def get_capabilities(self):
        return {"formats": ["image/svg+xml"], "modes": ["default", "draft"]}

    def validate_source(self, context: RenderContext):
        try:
            value = json.loads(context.input.read_text(encoding="utf-8"))
        except (ValueError, OSError) as error:
            return ["Read a JSON object with a title: " + str(error)]
        if not isinstance(value, dict) or not isinstance(value.get("title"), str):
            return ["title must be a string."]
        if len(value["title"]) > 100:
            return ["title must contain at most 100 characters."]
        return []

    def prepare(self, context: RenderContext):
        print("Python adapter: prepare", flush=True)

    def render(self, context: RenderContext):
        value = json.loads(context.input.read_text(encoding="utf-8"))
        title = html.escape(value["title"])
        mode = html.escape(context.mode)
        context.output.write_text(
            '<svg xmlns="http://www.w3.org/2000/svg" width="720" height="400" viewBox="0 0 720 400">'
            '<rect width="720" height="400" fill="#000"/>'
            '<rect x="32" y="32" width="656" height="336" fill="none" stroke="#555"/>'
            f'<text x="64" y="180" fill="white" font-family="sans-serif" font-size="32">{title}</text>'
            f'<text x="64" y="230" fill="#999" font-family="sans-serif" font-size="16">Python SDK · {mode}</text>'
            '</svg>', encoding="utf-8")
        print("Python adapter: render", flush=True)

    def cleanup(self, context: RenderContext):
        print("Python adapter: cleanup", flush=True)
