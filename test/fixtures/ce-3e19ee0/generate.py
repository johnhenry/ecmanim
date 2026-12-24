# Regenerates brace-surface.json: python3 generate.py > brace-surface.json
# Needs Manim CE installed at commit 3e19ee0 (MIT): it is imported, not copied.

import json
from manim import (
    Arc, ArcBrace, Brace, BraceBetweenPoints, Cylinder,
    Rectangle, Sphere, Square, LEFT, PI, TAU,
)


def pts(a):
    return [[round(float(v), 9) + 0.0 for v in p] for p in a]


def brace(b):
    return {"points": pts(b.points), "tip": pts([b.get_tip()])[0], "direction": pts([b.get_direction()])[0]}


def faces(s):
    return [pts(f.get_start_anchors()) for f in s.submobjects]


out = {
    "braces": {
        "square": brace(Brace(Square())),
        "short": brace(Brace(Rectangle(width=0.3, height=1))),
        "wide": brace(Brace(Rectangle(width=10, height=1))),
        "sharpness1": brace(Brace(Rectangle(width=4, height=1), sharpness=1)),
        "left": brace(Brace(Square(), direction=LEFT)),
        "between": brace(BraceBetweenPoints([0, 0, 0], [1, 2, 0])),
    },
    "arcBraces": {
        "inside": brace(ArcBrace(Arc(radius=1.5, start_angle=0, angle=2 * PI / 3), LEFT)),
        "outside": brace(ArcBrace(Arc(radius=3, start_angle=0, angle=5 * PI / 6))),
        "small": brace(ArcBrace(Arc(radius=0.5, start_angle=0, angle=PI))),
        "tiny": brace(ArcBrace(Arc(radius=0.2, start_angle=0, angle=3 * PI / 2))),
        "default": brace(ArcBrace()),
        "offCentre": brace(ArcBrace(Arc(radius=2, start_angle=0.5, angle=1, arc_center=[1, -1, 0]))),
    },
    "sphere": {
        "full": faces(Sphere(radius=2, resolution=(4, 3))),
        "patch": faces(Sphere(resolution=(2, 2), u_range=(3 * TAU / 4, TAU), v_range=(TAU / 4, TAU / 2))),
    },
    "cylinder": {
        "full": faces(Cylinder(radius=2, height=3, resolution=(2, 4), show_ends=False)),
        "half": faces(Cylinder(resolution=(1, 3), v_range=(0, PI), show_ends=False)),
    },
}
print(json.dumps(out, separators=(",", ":")))
