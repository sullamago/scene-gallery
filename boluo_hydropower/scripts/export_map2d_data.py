"""导出波罗二维地图矢量数据：OSM WGS-84 -> GCJ-02 -> 前端 JS 数据文件。

坐标转换调用 WebGIS 技能的 coords.py（不在此重写转换算法）：
    python scripts/export_map2d_data.py
    WEBGIS_COORDS_SCRIPT=/path/to/coords.py python scripts/export_map2d_data.py

输出：boluo_viewer/map2d_data.js（window.BOLUO_MAP_DATA，坐标顺序 [lat, lng]）。
"""
import json
import os
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SOURCES = ["boluo_data/osm_raw.json", "rivers_tmp.json"]
OUT = ROOT / "boluo_viewer" / "map2d_data.js"
DEFAULT_COORDS = Path.home() / ".workbuddy" / "skills" / "webgis" / "scripts" / "coords.py"
COORDS = Path(os.environ.get("WEBGIS_COORDS_SCRIPT", str(DEFAULT_COORDS)))


def collect_ways():
    features, seen = [], set()
    for rel in SOURCES:
        path = ROOT / rel
        if not path.exists():
            continue
        data = json.loads(path.read_text(encoding="utf-8"))
        for el in data.get("elements", []):
            if el.get("type") != "way" or el.get("id") in seen:
                continue
            tags = el.get("tags") or {}
            kind = "waterway" if "waterway" in tags else ("highway" if "highway" in tags else None)
            if not kind:
                continue
            geom = el.get("geometry") or []
            coords = [
                [round(float(p["lon"]), 6), round(float(p["lat"]), 6)]
                for p in geom if isinstance(p, dict) and "lon" in p and "lat" in p
            ]
            if len(coords) < 2:
                continue
            seen.add(el["id"])
            features.append({
                "type": "Feature",
                "properties": {
                    "id": el["id"],
                    "kind": kind,
                    "type": tags.get(kind, ""),
                    "name": tags.get("name:zh") or tags.get("name") or "",
                    "ref": tags.get("ref", ""),
                },
                "geometry": {"type": "LineString", "coordinates": coords},
            })
    return features


def main():
    if not COORDS.exists():
        sys.exit(f"找不到 WebGIS 坐标转换脚本：{COORDS}（用 WEBGIS_COORDS_SCRIPT 指定路径）")
    features = collect_ways()
    if not features:
        sys.exit("没有找到可用的 OSM 线要素")

    with tempfile.TemporaryDirectory() as tmp:
        src, dst = Path(tmp) / "wgs84.geojson", Path(tmp) / "gcj02.geojson"
        src.write_text(json.dumps({"type": "FeatureCollection", "features": features}), encoding="utf-8")
        subprocess.run(
            [sys.executable, str(COORDS), "geojson", str(src), str(dst),
             "--from", "wgs84", "--to", "gcj02"],
            check=True,
        )
        converted = json.loads(dst.read_text(encoding="utf-8"))

    meta = json.loads((ROOT / "boluo_data" / "boluo_terrain.json").read_text(encoding="utf-8"))["meta"]

    def line(feature):
        return [[round(p[1], 6), round(p[0], 6)] for p in feature["geometry"]["coordinates"]]

    waterways, roads = [], []
    for f in converted["features"]:
        p = f["properties"]
        item = {"id": p["id"], "name": p["name"], "type": p["type"], "path": line(f)}
        (waterways if p["kind"] == "waterway" else roads).append(item)

    data = {
        "meta": {
            "title": "波罗水电站 · 二维地图",
            "damName": "波罗水电站坝址",
            "damWgs84": meta["origin_wgs84"],
            "damGcj02": meta["origin_gcj02"],
            "confluenceWgs84": [31.1936723, 98.6007847],
            "confluenceGcj02": [31.191114, 98.601048],
            "damHeightM": meta["dam_height_m"],
            "poolLevelM": meta["normal_pool_m"],
            "datum": "GCJ-02（腾讯地图底图坐标系）",
            "convertedBy": "WebGIS 技能 coords.py：WGS-84 -> GCJ-02",
            "attribution": "水系/道路数据 © OpenStreetMap contributors (ODbL)",
        },
        "waterways": waterways,
        "roads": roads,
    }
    OUT.write_text(
        "// 自动生成，请勿手改；运行 scripts/export_map2d_data.py 重建。\n"
        "// 坐标已由 WGS-84 转为 GCJ-02，数组顺序 [lat, lng]，匹配 TMap.LatLng。\n"
        "window.BOLUO_MAP_DATA = " + json.dumps(data, ensure_ascii=False, separators=(",", ":")) + ";\n",
        encoding="utf-8",
    )
    print(f"[map2d] 水系 {len(waterways)} 条 / 道路 {len(roads)} 条 -> {OUT} ({OUT.stat().st_size} bytes)")


if __name__ == "__main__":
    main()
