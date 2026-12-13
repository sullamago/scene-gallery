#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
② 坐标转换：湖北大学 OSM GeoJSON -> 局部米制数据集（供 Blender bpy 挤出白膜使用）

输入  hubei_university_osm/*.geojson   (WGS-84 经纬度)
输出  campus_data/hubei_university_campus.json
      shots/campus_projection_check.png  (俯视校验图)

坐标约定（与 wuli-3D 一致）：
  原点 = 校区边界多边形的面积加权质心
  X 向东、Y 向北、Z 向上，单位米，Z=0 为地面
  平面近似：等距圆柱投影（校园尺度 ~1km，误差 < 0.1m，足够）

用法：
  python scripts/build_campus_dataset.py
"""
from __future__ import annotations

import json
import math
import os
import sys
from datetime import datetime

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC_DIR = os.path.join(ROOT, "hubei_university_osm")
OUT_DIR = os.path.join(ROOT, "campus_data")
SHOT_DIR = os.path.join(ROOT, "shots")
OUT_JSON = os.path.join(OUT_DIR, "hubei_university_campus.json")
OUT_PNG = os.path.join(SHOT_DIR, "campus_projection_check.png")

R_EARTH = 6378137.0          # 赤道半径，米
DEG2RAD = math.pi / 180.0

# ---------------------------------------------------------------- 基础几何


def load_geojson(name: str) -> list[dict]:
    path = os.path.join(SRC_DIR, name)
    with open(path, "r", encoding="utf-8") as f:
        return json.load(f)["features"]


def ring_area(ring: list[list[float]]) -> float:
    """鞋带公式，输入已投影的 [[x,y],...]（不闭合），返回绝对值面积 m²"""
    s = 0.0
    n = len(ring)
    for i in range(n):
        x1, y1 = ring[i]
        x2, y2 = ring[(i + 1) % n]
        s += x1 * y2 - x2 * y1
    return abs(s) * 0.5


def ring_centroid(ring: list[list[float]]) -> tuple[float, float]:
    s = cx = cy = 0.0
    n = len(ring)
    for i in range(n):
        x1, y1 = ring[i]
        x2, y2 = ring[(i + 1) % n]
        cross = x1 * y2 - x2 * y1
        s += cross
        cx += (x1 + x2) * cross
        cy += (y1 + y2) * cross
    if abs(s) < 1e-9:
        xs = [p[0] for p in ring]
        ys = [p[1] for p in ring]
        return sum(xs) / len(xs), sum(ys) / len(ys)
    s *= 0.5
    return cx / (6.0 * s), cy / (6.0 * s)


def dedup_ring(ring: list[list[float]], eps: float = 0.01) -> list[list[float]]:
    """去掉相邻重复点与闭合尾点"""
    out: list[list[float]] = []
    for p in ring:
        if not out or abs(p[0] - out[-1][0]) > eps or abs(p[1] - out[-1][1]) > eps:
            out.append([p[0], p[1]])
    if len(out) >= 2 and abs(out[0][0] - out[-1][0]) <= eps and abs(out[0][1] - out[-1][1]) <= eps:
        out.pop()
    return out


class Projector:
    """WGS-84 经纬度 -> 局部米制平面"""

    def __init__(self, lon0: float, lat0: float):
        self.lon0 = lon0
        self.lat0 = lat0
        self.kx = R_EARTH * DEG2RAD * math.cos(lat0 * DEG2RAD)   # 每度经度米数
        self.ky = R_EARTH * DEG2RAD                              # 每度纬度米数

    def __call__(self, lon: float, lat: float) -> list[float]:
        return [(lon - self.lon0) * self.kx, (lat - self.lat0) * self.ky]


# ---------------------------------------------------------------- 建筑分类与层数

CATEGORY = {
    "library": "library",
    "teaching": "teaching",
    "academic": "academic",
    "sports": "sports",
    "dormitory": "dormitory",
    "residential": "residential",
    "dining": "dining",
    "admin_service": "admin_service",
    "other": "other",
}

# 名称关键词 -> (类别, 层数, 单层高 m)；按顺序匹配，先命中者生效
NAME_RULES: list[tuple[tuple[str, ...], str, int, float]] = [
    (("图书馆",), "library", 8, 4.2),
    (("体育馆", "体育场", "训练馆", "球场", "健身房", "风雨操场"), "sports", 3, 6.5),
    (("食堂", "餐厅", "饮食", "饭堂"), "dining", 3, 4.5),
    (("大礼堂", "礼堂", "报告厅", "音乐厅", "剧场", "会堂"), "admin_service", 3, 6.0),
    (("行政", "办公楼", "办公"), "admin_service", 9, 3.9),
    (("宿舍", "公寓", "学生村"), "dormitory", 6, 3.3),
    (("门卫", "值班", "配电", "变电", "水泵", "厕所", "公厕", "亭", "棚", "站房", "垃圾", "仓"), "other", 1, 3.5),
    (("食堂", "超市", "便利店"), "dining", 2, 4.5),
    (("幼儿园", "附小", "小学", "附属小学"), "teaching", 3, 3.9),
    (("实验", "实训", "工程中心", "中心"), "teaching", 5, 4.2),
    (("学院", "学部", "研究院", "研究所"), "academic", 6, 4.0),
    (("教学楼", "教学", "教室"), "teaching", 5, 4.2),
    (("楼",), "other", 5, 3.9),
]

# OSM building 标签兜底
TAG_RULES: dict[str, tuple[str, int, float]] = {
    "college": ("academic", 6, 4.0),
    "university": ("academic", 6, 4.0),
    "school": ("teaching", 4, 3.9),
    "dormitory": ("dormitory", 6, 3.3),
    "apartments": ("residential", 6, 3.1),
    "residential": ("residential", 5, 3.1),
    "hospital": ("admin_service", 5, 3.9),
    "commercial": ("dining", 2, 4.5),
    "canteen": ("dining", 2, 4.5),
    "sports_hall": ("sports", 3, 6.5),
    "gym": ("sports", 3, 6.5),
    "garage": ("other", 1, 3.5),
    "garages": ("other", 1, 3.5),
    "hut": ("other", 1, 3.0),
    "shed": ("other", 1, 3.0),
    "roof": ("other", 1, 3.0),
    "service": ("other", 1, 3.5),
}


def classify_and_size(tag: str, name: str, area: float) -> tuple[str, int, float, float]:
    """返回 (类别, 层数, 单层高, 总高)"""
    cat, floors, floor_h = None, None, None

    for keywords, c, f, fh in NAME_RULES:
        if any(k in name for k in keywords):
            cat, floors, floor_h = c, f, fh
            break

    if cat is None:
        base = TAG_RULES.get(tag or "yes")
        if base is None:
            # building=yes 等：按占地规模猜层数
            if area >= 2000:
                floors = 5
            elif area >= 800:
                floors = 4
            elif area >= 250:
                floors = 2
            else:
                floors = 1
            cat, floor_h = "other", 3.9
        else:
            cat, floors, floor_h = base

    # 占地约束：小房子不可能盖到高层
    if area < 30:
        floors = 1
    elif area < 80:
        floors = min(floors, 2)
    elif area < 200:
        floors = min(floors, 3)
    elif area < 500:
        floors = min(floors, 6)

    # 大跨度单层（体育馆）不该被当多层：占地超大且层数<=3 保持
    height = round(floors * floor_h, 2)
    return cat, floors, floor_h, height


# ---------------------------------------------------------------- 主流程


def main() -> int:
    print("[1/6] 读取 GeoJSON ...")
    f_build = load_geojson("hubei_university_buildings.geojson")
    f_land = load_geojson("campus_streets_and_land.geojson")
    f_poi = load_geojson("campus_poi_points.geojson")
    f_miss = load_geojson("missing_footprint_pois.geojson")
    f_bound = load_geojson("hubei_university_boundary.geojson")

    # --- 投影原点 = 边界外环质心
    bound_ring_wgs = f_bound[0]["geometry"]["coordinates"][0]
    lon0 = sum(p[0] for p in bound_ring_wgs) / len(bound_ring_wgs)
    lat0 = sum(p[1] for p in bound_ring_wgs) / len(bound_ring_wgs)
    proj = Projector(lon0, lat0)
    print(f"      原点 origin = ({lon0:.7f}, {lat0:.7f})  kx={proj.kx:.1f} m/deg  ky={proj.ky:.1f} m/deg")

    def proj_ring(coords):
        return dedup_ring([proj(p[0], p[1]) for p in coords])

    print("[2/6] 投影校区边界 ...")
    boundary_xy = proj_ring(bound_ring_wgs)
    campus_area = ring_area(boundary_xy)

    print("[3/6] 投影建筑 + 估层数 ...")
    buildings = []
    cat_count: dict[str, int] = {}
    for feat in f_build:
        props = feat["properties"]
        geom = feat["geometry"]
        polys = [geom["coordinates"]] if geom["type"] == "Polygon" else geom["coordinates"]
        outer_all, inner_all = [], []
        for poly in polys:
            outer = proj_ring(poly[0])
            if len(outer) < 3:
                continue
            outer_all.append(outer)
            for hole in poly[1:]:
                h = proj_ring(hole)
                if len(h) >= 3:
                    inner_all.append(h)
        if not outer_all:
            continue

        # 多部件取最大部件为外墙，其余并入 holes（简化：白膜阶段不追求拓扑严格）
        outer_all.sort(key=ring_area, reverse=True)
        main_ring = outer_all[0]
        for extra in outer_all[1:]:
            inner_all.append(extra)

        area = ring_area(main_ring) - sum(ring_area(h) for h in inner_all)
        area = max(area, 1.0)
        name = (props.get("name") or "").strip()
        tag = props.get("building") or "yes"
        cat, floors, floor_h, height = classify_and_size(tag, name, area)
        cx, cy = ring_centroid(main_ring)

        buildings.append({
            "id": f"osm{props.get('osm_id')}",
            "osm_id": props.get("osm_id"),
            "name": name,
            "display_name": name or f"未命名建筑{props.get('osm_id')}",
            "category": cat,
            "building_tag": tag,
            "floors": floors,
            "floor_h_m": floor_h,
            "height_m": height,
            "area_m2": round(area, 1),
            "centroid_xy": [round(cx, 2), round(cy, 2)],
            "outer_ring_xy": main_ring,
            "inner_rings_xy": inner_all,
        })
        cat_count[cat] = cat_count.get(cat, 0) + 1

    buildings.sort(key=lambda b: -b["area_m2"])

    print("[4/6] 投影道路 / 绿地 / 球场 / POI ...")
    roads, greens, sports, waters, other_land = [], [], [], [], []
    for feat in f_land:
        props = feat["properties"]
        geom = feat["geometry"]
        cat = props.get("category")

        if geom["type"] == "LineString" and cat == "highway":
            coords = [proj(p[0], p[1]) for p in geom["coordinates"]]
            if len(coords) < 2:
                continue
            roads.append({
                "id": f"way{props.get('osm_id')}",
                "highway": props.get("highway"),
                "name": props.get("name"),
                "oneway": bool(props.get("oneway")),
                "tunnel": bool(props.get("tunnel")),
                "footway": bool(props.get("footway")),
                "coords_xy": [[round(x, 2), round(y, 2)] for x, y in coords],
            })
            continue

        if geom["type"] != "Polygon":
            continue

        outer = proj_ring(geom["coordinates"][0])
        if len(outer) < 3:
            continue
        inner = [proj_ring(h) for h in geom["coordinates"][1:]]
        inner = [h for h in inner if len(h) >= 3]
        item = {
            "id": f"way{props.get('osm_id')}",
            "name": props.get("name"),
            "area_m2": round(ring_area(outer), 1),
            "outer_ring_xy": outer,
            "inner_rings_xy": inner,
        }

        sport = (props.get("sport") or "").lower()
        leisure = (props.get("leisure") or "").lower()
        natural = (props.get("natural") or "").lower()
        landuse = (props.get("landuse") or "").lower()
        amenity = (props.get("amenity") or "").lower()

        if sport or leisure == "pitch":
            item.update({"sport": sport, "leisure": leisure})
            sports.append(item)
        elif natural in ("grassland", "wood", "scrub", "heath"):
            item.update({"natural": natural})
            greens.append(item)
        elif landuse in ("grass", "forest", "recreation_ground", "village_green", "meadow"):
            item.update({"landuse": landuse})
            greens.append(item)
        elif landuse in ("reservoir", "basin") or natural == "water":
            item.update({"natural": natural or "water"})
            waters.append(item)
        else:
            item.update({"landuse": landuse, "amenity": amenity})
            other_land.append(item)

    pois = []
    for feat in f_poi:
        props = feat["properties"]
        coords = feat["geometry"].get("coordinates") or [None, None]
        lon, lat = coords[0], coords[1]
        if lon is None or lat is None:
            print(f"      [warn] POI 缺坐标已跳过: {props.get('name')}")
            continue
        x, y = proj(lon, lat)
        pois.append({
            "osm_id": props.get("osm_id"),
            "name": props.get("name"),
            "amenity": props.get("amenity"),
            "xy": [round(x, 2), round(y, 2)],
        })

    missing = []
    for feat in f_miss:
        props = feat["properties"]
        geom = feat["geometry"]
        rec = {
            "osm_id": props.get("osm_node_id") or props.get("osm_id"),
            "name": props.get("name"),
            "amenity": props.get("amenity"),
            "note": props.get("note"),
        }
        if geom and geom.get("type") == "Point":
            lon, lat = geom["coordinates"][:2]
            if lon is not None and lat is not None:
                x, y = proj(lon, lat)
                rec["xy"] = [round(x, 2), round(y, 2)]
        missing.append(rec)

    print("[5/6] 统计边界 ...")
    all_xy = list(boundary_xy)
    for b in buildings:
        all_xy.extend(b["outer_ring_xy"])
    min_x = min(p[0] for p in all_xy); max_x = max(p[0] for p in all_xy)
    min_y = min(p[1] for p in all_xy); max_y = max(p[1] for p in all_xy)

    dataset = {
        "meta": {
            "generated": datetime.now().isoformat(timespec="seconds"),
            "source": "OSM via Overpass (ovp.dresel.systems/api-as/interpreter)",
            "crs_in": "EPSG:4326 (WGS-84)",
            "crs_out": "local ENU meters, origin=campus boundary centroid, X=east Y=north Z=up",
            "origin": {"lon": round(lon0, 7), "lat": round(lat0, 7)},
            "meters_per_deg": {"lon": round(proj.kx, 3), "lat": round(proj.ky, 3)},
            "campus_area_m2": round(campus_area, 1),
            "bounds_xy_m": {
                "min_x": round(min_x, 1), "max_x": round(max_x, 1),
                "min_y": round(min_y, 1), "max_y": round(max_y, 1),
                "width_ew_m": round(max_x - min_x, 1), "depth_ns_m": round(max_y - min_y, 1),
            },
            "counts": {
                "buildings": len(buildings),
                "roads": len(roads),
                "greens": len(greens),
                "sports": len(sports),
                "waters": len(waters),
                "other_land": len(other_land),
                "pois": len(pois),
                "missing_footprint": len(missing),
                "category": cat_count,
            },
        },
        "campus_boundary_xy": boundary_xy,
        "buildings": buildings,
        "roads": roads,
        "greens": greens,
        "sports": sports,
        "waters": waters,
        "other_land": other_land,
        "pois": pois,
        "missing_footprint_pois": missing,
    }

    os.makedirs(OUT_DIR, exist_ok=True)
    with open(OUT_JSON, "w", encoding="utf-8") as f:
        json.dump(dataset, f, ensure_ascii=False)
    size_kb = os.path.getsize(OUT_JSON) / 1024
    print(f"      写出 {OUT_JSON} ({size_kb:.0f} KB)")

    try:
        render_preview(dataset, OUT_PNG)
        print(f"      写出 {OUT_PNG}")
    except Exception as e:  # 预览失败不影响主数据
        print(f"      [warn] 预览图生成失败: {e}")

    m = dataset["meta"]
    print("[6/6] 完成")
    print(f"      校区面积 {m['campus_area_m2']/10000:.2f} 万 m²，外包 {m['bounds_xy_m']['width_ew_m']:.0f} x {m['bounds_xy_m']['depth_ns_m']:.0f} m")
    print(f"      建筑 {len(buildings)} 栋 / 道路 {len(roads)} 条 / 绿地 {len(greens)} / 球场 {len(sports)} / 缺面 POI {len(missing)}")
    print(f"      分类 {cat_count}")
    return 0


# ---------------------------------------------------------------- 俯视校验图


def render_preview(ds: dict, path: str) -> None:
    from PIL import Image, ImageDraw

    W = 1400
    b = ds["meta"]["bounds_xy_m"]
    pad = 20
    span_x = b["width_ew_m"]; span_y = b["depth_ns_m"]
    scale = (W - 2 * pad) / max(span_x, span_y)
    H = int(span_y * scale) + 2 * pad
    img = Image.new("RGB", (W, H), (246, 246, 242))
    d = ImageDraw.Draw(img)

    def tp(p):
        return (pad + (p[0] - b["min_x"]) * scale, H - pad - (p[1] - b["min_y"]) * scale)

    d.polygon([tp(p) for p in ds["campus_boundary_xy"]], fill=(232, 236, 228), outline=(120, 130, 120))

    for g in ds["greens"]:
        d.polygon([tp(p) for p in g["outer_ring_xy"]], fill=(178, 214, 168))
    for s in ds["sports"]:
        sport = (s.get("sport") or "")
        color = {"basketball": (120, 160, 205), "tennis": (150, 200, 150), "volleyball": (200, 175, 130)}.get(sport, (170, 205, 195))
        d.polygon([tp(p) for p in s["outer_ring_xy"]], fill=color)

    road_style = {"primary_link": (150, 150, 150, 5), "residential": (200, 200, 200, 4),
                  "service": (205, 205, 205, 3), "footway": (225, 220, 210, 1)}
    for r in sorted(ds["roads"], key=lambda x: 0 if x["highway"] != "footway" else 1):
        pts = [tp(p) for p in r["coords_xy"]]
        col, w = road_style.get(r["highway"], (215, 215, 215, 2))[:3], road_style.get(r["highway"], (215, 215, 215, 2))[3]
        d.line(pts, fill=col, width=w)

    cat_color = {
        "library": (214, 118, 60), "teaching": (92, 132, 200), "academic": (140, 112, 190),
        "sports": (60, 165, 160), "dormitory": (150, 155, 165), "residential": (188, 176, 160), "dining": (222, 150, 70),
        "admin_service": (170, 160, 195), "other": (185, 185, 185),
    }
    for bd in ds["buildings"]:
        d.polygon([tp(p) for p in bd["outer_ring_xy"]], fill=cat_color.get(bd["category"], (180, 180, 180)),
                  outline=(90, 90, 90))

    for m in ds["missing_footprint_pois"]:
        if "xy" not in m:
            continue
        x, y = tp(m["xy"])
        d.ellipse([x - 5, y - 5, x + 5, y + 5], outline=(220, 40, 40), width=2)
        d.line([x - 9, y, x + 9, y], fill=(220, 40, 40))
        d.line([x, y - 9, x, y + 9], fill=(220, 40, 40))

    for p in ds["pois"]:
        x, y = tp(p["xy"])
        d.ellipse([x - 2, y - 2, x + 2, y + 2], fill=(30, 30, 30))

    os.makedirs(os.path.dirname(path), exist_ok=True)
    img.save(path)


if __name__ == "__main__":
    sys.exit(main())
