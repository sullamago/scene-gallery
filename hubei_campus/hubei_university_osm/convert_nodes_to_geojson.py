"""Convert Overpass node JSON (lat/lon 直接挂在 element 上) to GeoJSON Point FeatureCollection.

修复：原 campus_poi_points.geojson 由只处理 way 的 convert_to_geojson.py 生成，
节点没有 geometry 字段，导致所有 POI 坐标变成 [null, null]。
"""
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent


def convert_nodes(src_name: str, dst_name: str, category: str) -> None:
    data = json.loads((ROOT / src_name).read_text(encoding="utf-8"))
    features = []
    for el in data.get("elements", []):
        if el.get("type") != "node":
            continue
        lat, lon = el.get("lat"), el.get("lon")
        if lat is None or lon is None:
            continue
        props = {"category": category, "osm_id": el["id"], "osm_type": "node"}
        props.update(el.get("tags", {}))
        features.append({
            "type": "Feature",
            "properties": props,
            "geometry": {"type": "Point", "coordinates": [lon, lat]},
        })
    out = {"type": "FeatureCollection", "features": features}
    (ROOT / dst_name).write_text(json.dumps(out, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"{dst_name}: {len(features)} features")


if __name__ == "__main__":
    convert_nodes("poi_nodes_raw.json", "campus_poi_points.geojson", "poi")
    convert_nodes("named_nodes_raw.json", "campus_named_nodes.geojson", "named")
