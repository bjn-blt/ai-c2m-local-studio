"""A black-and-white Manim scene. No LaTeX installation required."""

from manim import (
    BLACK,
    WHITE,
    UP,
    Circle,
    Create,
    Dot,
    FadeIn,
    FadeOut,
    MoveAlongPath,
    Scene,
    Square,
    Text,
    Transform,
    linear,
)


class StudioScene(Scene):
    def construct(self):
        self.camera.background_color = BLACK
        title = Text("From code to motion", font_size=38, color=WHITE).to_edge(UP)
        circle = Circle(radius=1.45, color=WHITE, stroke_width=3)
        square = Square(side_length=2.9, color=WHITE, stroke_width=3)
        dot = Dot(circle.point_at_angle(0), color=WHITE)
        self.play(FadeIn(title), Create(circle), run_time=1)
        self.play(MoveAlongPath(dot, circle), run_time=1.5, rate_func=linear)
        self.play(FadeOut(dot), Transform(circle, square), run_time=1)
        self.wait(0.5)
