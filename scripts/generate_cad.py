"""Generate the 20-storey bare-shell building DXF set (R2010, mm, model space 1:1)."""

from __future__ import annotations

from pathlib import Path

import ezdxf

MM = 1000
GRID_X = [0, 6000, 12000, 18000, 24000, 30000]   # 6 条轴线
GRID_Y = [0, 6000, 12000, 18000]                  # 4 条轴线
FLOOR_H = 3600
TOTAL_FLOORS = 20
COL_SIZE = 600
EXT_WALL_T = 200
INT_WALL_T = 100
CORE_X = (12000, 18000)
CORE_Y = (6000, 12000)
LAYERS = {
    "AXIS": 8, "COLUMN": 1, "BEAM": 5, "WALL_EXT": 7,
    "WALL_INT": 3, "CORE": 6, "STAIR": 4, "DIM": 2,
    "TEXT": 7, "TITLE": 7,
}

ROOT = Path(__file__).resolve().parents[1]
CAD_DIR = ROOT / "cad"


def setup_layers():
    """Create a fresh R2010 document in mm with the 10 prescribed layers."""
    doc = ezdxf.new("R2010", setup=True)
    doc.header["$INSUNITS"] = 4  # millimetres
    for name, color in LAYERS.items():
        doc.layers.add(name, color=color)
    return doc


def _line(msp, start, end, layer):
    return msp.add_line(start, end, dxfattribs={"layer": layer})


def _rect(msp, x0, y0, x1, y1, layer):
    return msp.add_lwpolyline(
        [(x0, y0), (x1, y0), (x1, y1), (x0, y1)],
        close=True,
        dxfattribs={"layer": layer},
    )


def _text(msp, value, x, y, layer="TEXT", height=300):
    return msp.add_text(
        str(value),
        dxfattribs={"layer": layer, "height": height, "insert": (x, y)},
    )


def draw_axes(msp):
    """6 X + 4 Y grid lines with bubbles/labels, all on AXIS layer."""
    for i, x in enumerate(GRID_X, start=1):
        _line(msp, (x, -1500), (x, GRID_Y[-1] + 1500), "AXIS")
        msp.add_circle((x, -2500), 400, dxfattribs={"layer": "AXIS"})
        _text(msp, str(i), x - 120, -2650, "AXIS", 350)
    for i, y in enumerate(GRID_Y):
        _line(msp, (-1500, y), (GRID_X[-1] + 1500, y), "AXIS")
        msp.add_circle((-2500, y), 400, dxfattribs={"layer": "AXIS"})
        _text(msp, chr(ord("A") + i), -2620, y - 130, "AXIS", 350)


def draw_columns(msp):
    half = COL_SIZE / 2
    for x in GRID_X:
        for y in GRID_Y:
            _rect(msp, x - half, y - half, x + half, y + half, "COLUMN")


def draw_core(msp):
    """6 x 6 m core: double wall, 2 lifts, stair with treads — all inside CORE bounds."""
    cx0, cx1 = CORE_X
    cy0, cy1 = CORE_Y
    wall = 200
    _rect(msp, cx0, cy0, cx1, cy1, "CORE")
    _rect(msp, cx0 + wall, cy0 + wall, cx1 - wall, cy1 - wall, "CORE")
    # 电梯井 2.4 x 2.2 m（右侧上下布置）
    _rect(msp, 15300, 6300, 17700, 8500, "CORE")
    _rect(msp, 15300, 8900, 17700, 11100, "CORE")
    # 楼梯间 2.6 x 5.2 m（左侧）
    _rect(msp, 12300, 6300, 14900, 11500, "CORE")
    for i in range(1, 16):
        y = 6300 + i * 5200 / 16
        _line(msp, (12300, y), (14900, y), "STAIR")


def draw_ext_walls(msp):
    x1, y1 = GRID_X[-1], GRID_Y[-1]
    _rect(msp, 0, 0, x1, y1, "WALL_EXT")
    _rect(msp, EXT_WALL_T, EXT_WALL_T, x1 - EXT_WALL_T, y1 - EXT_WALL_T, "WALL_EXT")


def draw_int_walls(msp, zone):
    """Room partition locating lines (100 mm, single line) per zone."""
    x1, y1 = GRID_X[-1], GRID_Y[-1]
    core_x0, core_x1 = CORE_X
    core_y0, core_y1 = CORE_Y
    if zone == "lobby":
        # 2 段服务隔墙，主空间通透
        _line(msp, (core_x0 - 3000, core_y0), (core_x0 - 3000, core_y0 + 2000), "WALL_INT")
        _line(msp, (core_x1 + 3000, core_y0), (core_x1 + 3000, core_y0 + 2000), "WALL_INT")
    elif zone == "A":
        # 每 6 m 一道分隔（8 段）+ 走道两侧（4 段）= 12 段
        for x in GRID_X[1:-1]:
            if x in (core_x0, core_x1):
                _line(msp, (x, 200), (x, core_y0), "WALL_INT")
                _line(msp, (x, core_y1), (x, y1 - 200), "WALL_INT")
            else:
                _line(msp, (x, 200), (x, 8400), "WALL_INT")
                _line(msp, (x, 9600), (x, y1 - 200), "WALL_INT")
        for y in (8400, 9600):
            _line(msp, (200, y), (core_x0, y), "WALL_INT")
            _line(msp, (core_x1, y), (x1 - 200, y), "WALL_INT")
    elif zone == "B":
        # 每 9 m 一道分隔（6 段）+ 走道两侧（2 段）= 8 段
        for x in (9000, 18000, 27000):
            if x in (core_x0, core_x1):
                _line(msp, (x, 200), (x, core_y0), "WALL_INT")
                _line(msp, (x, core_y1), (x, y1 - 200), "WALL_INT")
            else:
                _line(msp, (x, 200), (x, 8400), "WALL_INT")
                _line(msp, (x, 9600), (x, y1 - 200), "WALL_INT")
        _line(msp, (200, 8400), (core_x0, 8400), "WALL_INT")
        _line(msp, (core_x1, 9600), (x1 - 200, 9600), "WALL_INT")
    else:
        raise ValueError(f"unknown zone: {zone}")


def draw_beams(msp):
    for x in GRID_X:
        _line(msp, (x - 125, 0), (x - 125, GRID_Y[-1]), "BEAM")
        _line(msp, (x + 125, 0), (x + 125, GRID_Y[-1]), "BEAM")
    for y in GRID_Y:
        _line(msp, (0, y - 125), (GRID_X[-1], y - 125), "BEAM")
        _line(msp, (0, y + 125), (GRID_X[-1], y + 125), "BEAM")


def draw_dimensions(msp):
    x1, y1 = GRID_X[-1], GRID_Y[-1]
    dim_y, dim_x = -6000, -6000
    _line(msp, (0, dim_y), (x1, dim_y), "DIM")
    for x in GRID_X:
        _line(msp, (x, dim_y - 300), (x, dim_y + 300), "DIM")
    for a, b in zip(GRID_X, GRID_X[1:]):
        _text(msp, str(b - a), (a + b) / 2 - 350, dim_y + 400, "DIM", 300)
    _text(msp, f"TOTAL {x1}", x1 / 2 - 1000, dim_y - 1400, "DIM", 400)
    _line(msp, (dim_x, 0), (dim_x, y1), "DIM")
    for y in GRID_Y:
        _line(msp, (dim_x - 300, y), (dim_x + 300, y), "DIM")
    for a, b in zip(GRID_Y, GRID_Y[1:]):
        _text(msp, str(b - a), dim_x - 1300, (a + b) / 2, "DIM", 300)
    _text(msp, f"TOTAL {y1}", dim_x - 1300, y1 / 2 - 500, "DIM", 400)


ZONE_INFO = {
    "lobby": ("大厅平面 1-3F", "1F-3F", "大堂 / 服务间"),
    "A": ("标准层A平面 4-15F", "4F-15F", "客房 / 走道"),
    "B": ("标准层B平面 16-20F", "16F-20F", "大开间 / 走道"),
}


def draw_text(msp, zone):
    title, floors, rooms = ZONE_INFO[zone]
    _text(msp, title, 0, GRID_Y[-1] + 3500, "TITLE", 700)
    _text(msp, f"楼层范围: {floors}", 0, GRID_Y[-1] + 2300, "TEXT", 450)
    _text(msp, f"层高: {FLOOR_H} mm / 板厚: 120 mm", 0, GRID_Y[-1] + 1500, "TEXT", 350)
    _text(msp, rooms, 3000, 1500, "TEXT", 400)
    _text(msp, "比例 1:1 (mm) / 图号 " + zone.upper(), 21000, 1500, "TEXT", 350)
    _text(msp, "核心筒: 2 电梯井 + 1 楼梯间", 12500, 12500, "TEXT", 300)


def generate_plan(zone, path, floors_label):
    doc = setup_layers()
    msp = doc.modelspace()
    draw_axes(msp)
    draw_beams(msp)
    draw_ext_walls(msp)
    draw_int_walls(msp, zone)
    draw_core(msp)
    draw_columns(msp)
    draw_dimensions(msp)
    draw_text(msp, zone)
    _text(msp, floors_label, 200, GRID_Y[-1] + 900, "TITLE", 350)
    doc.saveas(str(path))


def generate_elevation(path):
    doc = setup_layers()
    msp = doc.modelspace()
    height = FLOOR_H * TOTAL_FLOORS
    _rect(msp, 0, 0, GRID_X[-1], height, "WALL_EXT")
    for x in GRID_X:
        _line(msp, (x, 0), (x, height), "AXIS")
    for floor in range(TOTAL_FLOORS + 1):
        _line(msp, (0, floor * FLOOR_H), (GRID_X[-1], floor * FLOOR_H), "BEAM")
    for floor in range(1, TOTAL_FLOORS + 1):
        _text(msp, f"{floor:02d}F", -3000, (floor - 1) * FLOOR_H + 1500, "TEXT", 450)
    _line(msp, (0, 3 * FLOOR_H), (GRID_X[-1], 3 * FLOOR_H), "CORE")
    _line(msp, (0, 15 * FLOOR_H), (GRID_X[-1], 15 * FLOOR_H), "CORE")
    _text(msp, "1F-3F 大厅", 3000, 1.5 * FLOOR_H, "TEXT", 550)
    _text(msp, "4F-15F 标准层 A", 3000, 9 * FLOOR_H, "TEXT", 550)
    _text(msp, "16F-20F 标准层 B", 3000, 17.5 * FLOOR_H, "TEXT", 550)
    _line(msp, (GRID_X[-1] + 3000, 0), (GRID_X[-1] + 3000, height), "DIM")
    _text(msp, f"总高 {height} mm = {TOTAL_FLOORS} 层 x {FLOOR_H} mm",
          GRID_X[-1] + 4000, height / 2, "DIM", 400)
    _text(msp, "南立面 1:1 (mm)", 0, height + 2500, "TITLE", 800)
    doc.saveas(str(path))


def generate_section(path):
    doc = setup_layers()
    msp = doc.modelspace()
    height = FLOOR_H * TOTAL_FLOORS
    for x in (CORE_X[0], CORE_X[1]):
        _line(msp, (x, 0), (x, height), "CORE")
    for floor in range(TOTAL_FLOORS + 1):
        y = floor * FLOOR_H
        _line(msp, (0, y), (GRID_X[-1], y), "BEAM")
        _line(msp, (CORE_X[0] + 200, y), (CORE_X[1] - 200, y), "WALL_EXT")
    _rect(msp, 15300, 0, 17700, height, "CORE")
    _rect(msp, 12300, 0, 14900, height, "CORE")
    for floor in range(1, TOTAL_FLOORS + 1):
        _text(msp, f"{floor:02d}F", -3000, (floor - 1) * FLOOR_H + 1500, "TEXT", 450)
    _text(msp, "核心筒贯通 20F", 12500, height - 2000, "TEXT", 500)
    _text(msp, "大厅 1-3F / 标准层A 4-15F / 标准层B 16-20F",
          3000, height / 2, "TEXT", 450)
    _text(msp, f"剖面 总高 {height} mm / 板厚 120 mm", 0, height + 2500, "TITLE", 800)
    doc.saveas(str(path))


def main():
    CAD_DIR.mkdir(parents=True, exist_ok=True)
    generate_plan("lobby", CAD_DIR / "01_lobby_L1-L3.dxf", "1-3F")
    generate_plan("A", CAD_DIR / "02_typical_A_L4-L15.dxf", "4-15F")
    generate_plan("B", CAD_DIR / "03_typical_B_L16-L20.dxf", "16-20F")
    generate_elevation(CAD_DIR / "04_elevation.dxf")
    generate_section(CAD_DIR / "05_section.dxf")
    for path in sorted(CAD_DIR.glob("*.dxf")):
        print(f"generated {path.name}")


if __name__ == "__main__":
    main()
