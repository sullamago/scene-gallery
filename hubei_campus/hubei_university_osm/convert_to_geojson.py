"""Convert Overpass JSON (out geom) to GeoJSON FeatureCollection."""
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent


def convert(src_name: str, dst_name: str) -> None:
    data = json.loads((ROOT / src_name).read_text(encoding="utf-8"))
    features = []
    for element in data.get("elements", []):
        geometry = element.get("geometry")
        if not geometry:
            continue
        coords = [[p["lon"], p["lat"]] for p in geometry]
        if len(coords) > 3 and coords[0] == coords[-1]:
            geom = {"type": "Polygon", "coordinates": [coords]}
        else:
            geom = {"type": "LineString", "coordinates": coords}
        props = {"osm_id": element.get("id")}
        props.update(element.get("tags", {}))
        features.append({"type": "Feature", "properties": props, "geometry": geom})
    out = {"type": "FeatureCollection", "features": features}
    (ROOT / dst_name).write_text(
        json.dumps(out, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    print(f"{dst_name}: {len(features)} features")


if __name__ == "__main__":
    convert("boundary_raw.json", "hubei_university_boundary.geojson")
    convert("buildings_raw.json", "hubei_university_buildings.geojson")
