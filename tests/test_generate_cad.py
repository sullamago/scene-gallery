"""TDD tests for scripts/generate_cad.py (written before the implementation)."""
from __future__ import annotations

import importlib.util
from pathlib import Path

import ezdxf

ROOT = Path(__file__).resolve().parents[1]
CAD_DIR = ROOT / "cad"
MODULE_PATH = ROOT / "scripts" / "generate_cad.py"

PLAN_FILES = [
    "01_lobby_L1-L3.dxf",
    "02_typical_A_L4-L15.dxf",
    "03_typical_B_L16-L20.dxf",
]
ALL_FILES = PLAN_FILES + ["04_elevation.dxf", "05_section.dxf"]


def _cad():
    """Import the generator; raises ImportError while the implementation is absent."""
    if not MODULE_PATH.is_file():
        raise ImportError(f"implementation not found: {MODULE_PATH}")
    spec = importlib.util.spec_from_file_location("generate_cad", MODULE_PATH)
    module = importlib.util.module_from_spec(spec)
    assert spec.loader is not None
    spec.loader.exec_module(module)
    return module


def _count_layer(msp, layer: str) -> int:
    return sum(1 for entity in msp if entity.dxf.layer == layer)


def test_layers_complete():
    cad = _cad()
    doc = cad.setup_layers()
    names = {layer.dxf.name for layer in doc.layers}
    assert set(cad.LAYERS).issubset(names)
    for name, color in cad.LAYERS.items():
        assert doc.layers.get(name).dxf.color == color


def test_axis_count():
    cad = _cad()
    doc = cad.setup_layers()
    cad.draw_axes(doc.modelspace())
    axis_lines = [e for e in doc.modelspace() if e.dxf.layer == "AXIS" and e.dxftype() == "LINE"]
    axis_circles = [e for e in doc.modelspace() if e.dxf.layer == "AXIS" and e.dxftype() == "CIRCLE"]
    assert len(axis_lines) == len(cad.GRID_X) + len(cad.GRID_Y) == 10
    assert len(axis_circles) == 10
    assert len(cad.GRID_X) == 6 and len(cad.GRID_Y) == 4


def test_column_count():
    cad = _cad()
    doc = cad.setup_layers()
    cad.draw_columns(doc.modelspace())
    assert _count_layer(doc.modelspace(), "COLUMN") == 24


def test_core_bounds():
    cad = _cad()
    doc = cad.setup_layers()
    cad.draw_core(doc.modelspace())
    entities = [e for e in doc.modelspace() if e.dxf.layer in ("CORE", "STAIR")]
    assert entities
    xs = []
    ys = []
    for entity in entities:
        if entity.dxftype() == "LINE":
            xs.extend([entity.dxf.start.x, entity.dxf.end.x])
            ys.extend([entity.dxf.start.y, entity.dxf.end.y])
        elif entity.dxftype() == "LWPOLYLINE":
            xs.extend([p[0] for p in entity.get_points("xy")])
            ys.extend([p[1] for p in entity.get_points("xy")])
    x0, x1 = cad.CORE_X
    y0, y1 = cad.CORE_Y
    assert all(x0 <= x <= x1 for x in xs)
    assert all(y0 <= y <= y1 for y in ys)


def test_zone_int_wall_diff():
    cad = _cad()
    counts = {}
    for zone in ("lobby", "A", "B"):
        doc = cad.setup_layers()
        cad.draw_int_walls(doc.modelspace(), zone)
        counts[zone] = _count_layer(doc.modelspace(), "WALL_INT")
    assert len(set(counts.values())) == 3, counts
    assert counts["lobby"] < counts["B"] < counts["A"], counts


def test_dxf_roundtrip():
    _cad()
    assert len(ALL_FILES) == 5
    for name in ALL_FILES:
        path = CAD_DIR / name
        assert path.is_file(), name
        doc = ezdxf.readfile(path)
        assert doc.dxfversion == "AC1024", name
        assert doc.header.get("$INSUNITS") == 4, name
        assert len(list(doc.modelspace())) > 0, name


def test_elevation_floors():
    _cad()
    path = CAD_DIR / "04_elevation.dxf"
    assert path.is_file()
    doc = ezdxf.readfile(path)
    texts = [
        entity.dxf.text
        for entity in doc.modelspace().query("TEXT")
        if entity.dxf.layer == "TEXT"
    ]
    assert any("20F" in text for text in texts), texts


def test_plan_files_exist():
    _cad()
    for name in PLAN_FILES:
        assert (CAD_DIR / name).is_file(), name
