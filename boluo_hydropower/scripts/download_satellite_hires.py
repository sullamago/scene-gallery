#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""下载坝址附近局部高清卫星影像（z17, ~1.2m/px），供近景 LOD 使用。

输出：boluo_viewer/assets/sat/hires.jpg + hires_meta.json
meta 记录影像覆盖的地形局部米制范围（x0,x1,z0,z1）与 Web Mercator UV 范围。
"""
from __future__ import annotations

import json
import math
import os
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
UA = {"User-Agent": "Mozilla/5.0"}
OUT_DIR = os.path.join(ROOT, "boluo_viewer", "assets", "sat")
TILE = 256
ZOOM = 17
RADIUS_M = 1400  # 坝址周围 ±1400m（约 2.8km 见方）

DATA = json.load(open(os.path.join(ROOT, "boluo_data", "boluo_terrain.json"), encoding="utf-8"))
LAT0, LON0 = DATA["meta"]["origin_wgs84"]
R = 6378137.0
KX = R * math.cos(math.radians(LAT0)) * math.pi / 180
KY = R * math.pi / 180


def lonlat_to_tile(lat, lon, z):
    n = 2 ** z
    x = (lon + 180) / 360 * n
    y = (1 - math.log(math.tan(math.radians(lat)) + 1 / math.cos(math.radians(lat))) / math.pi) / 2 * n
    return x, y


def main():
    from PIL import Image

    os.makedirs(OUT_DIR, exist_ok=True)
    # 坝址 = 地形原点 (0,0) → 经纬度
    lon0, lon1 = LON0 - RADIUS_M / KX, LON0 + RADIUS_M / KX
    lat0, lat1 = LAT0 - RADIUS_M / KY, LAT0 + RADIUS_M / KY
    xf0, yf0 = lonlat_to_tile(lat1, lon0, ZOOM)  # 左上
    xf1, yf1 = lonlat_to_tile(lat0, lon1, ZOOM)  # 右下
    tx0, ty0, tx1, ty1 = int(xf0), int(yf0), int(xf1), int(yf1)
    cols, rows = tx1 - tx0 + 1, ty1 - ty0 + 1
    print(f"z{ZOOM}: {cols}×{rows}={cols*rows} tiles, x{tx0}-{tx1} y{ty0}-{ty1}")

    canvas = Image.new("RGB", (cols * TILE, rows * TILE))
    for r, ty in enumerate(range(ty0, ty1 + 1)):
        for c, tx in enumerate(range(tx0, tx1 + 1)):
            url = f"https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{ZOOM}/{ty}/{tx}"
            dest = os.path.join(OUT_DIR, f"hi_z{ZOOM}_{tx}_{ty}.jpg")
            if os.path.isfile(dest) and os.path.getsize(dest) > 0:
                im = Image.open(dest).convert("RGB")
            else:
                data = None
                for attempt in range(4):
                    try:
                        req = urllib.request.Request(url, headers=UA)
                        with urllib.request.urlopen(req, timeout=25) as resp:
                            data = resp.read()
                        break
                    except Exception as e:  # noqa: BLE001
                        print(f"    retry {attempt+1}: {type(e).__name__}")
                if data is None:
                    im = Image.new("RGB", (TILE, TILE), (128, 128, 128))
                else:
                    open(dest, "wb").write(data)
                    im = Image.open(dest).convert("RGB")
            canvas.paste(im, (c * TILE, r * TILE))
        print(f"  row {r+1}/{rows}")

    out_img = os.path.join(OUT_DIR, "hires.jpg")
    canvas.save(out_img, quality=92, optimize=True)
    print(f"saved {out_img} {canvas.size} ({os.path.getsize(out_img)//1024}KB)")

    # 影像覆盖的地形局部米制范围（x东 z=-北，原点在坝址）
    # 瓦片左边缘经度 → east_m；瓦片上边缘纬度 → north_m
    def tile_to_lonlat(x, y, z):
        n = 2 ** z
        lon = x / n * 360 - 180
        lat = math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * y / n))))
        return lat, lon

    lat_top, lon_left = tile_to_lonlat(tx0, ty0, ZOOM)
    lat_bot, lon_right = tile_to_lonlat(tx1 + 1, ty1 + 1, ZOOM)
    x_left = (lon_left - LON0) * KX          # 地形 x（东）
    x_right = (lon_right - LON0) * KX
    z_top = -(lat_top - LAT0) * KY           # 地形 z（=-北）
    z_bot = -(lat_bot - LAT0) * KY

    meta = {
        "zoom": ZOOM,
        "image_size": list(canvas.size),
        "tile_size": TILE,
        "x0": x_left, "x1": x_right,          # 地形局部 x 范围
        "z0": z_top, "z1": z_bot,             # 地形局部 z 范围
        "su0": tx0 / (2 ** ZOOM), "su1": (tx1 + 1) / (2 ** ZOOM),
        "sv0": ty0 / (2 ** ZOOM), "sv1": (ty1 + 1) / (2 ** ZOOM),
        "origin_wgs84": [LAT0, LON0], "kx": KX, "ky": KY,
        "attribution": "Esri World Imagery"
    }
    with open(os.path.join(OUT_DIR, "hires_meta.json"), "w", encoding="utf-8") as f:
        json.dump(meta, f, ensure_ascii=False, indent=1)
    print("saved hires_meta.json")
    print(json.dumps(meta, ensure_ascii=False)[:500])


if __name__ == "__main__":
    main()
